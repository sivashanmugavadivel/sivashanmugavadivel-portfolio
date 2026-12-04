import { useEffect, useState } from 'react'
import { loadAlbum } from '../data/googlePhotos'

/*
 * Photos from Google Photos shared albums, loaded when the page opens.
 * See ../data/googlePhotos.js for where they come from.
 *
 * Each album is reported on its own as it arrives, so one slow or broken album
 * never holds back the others:
 *
 *   { status: 'idle' | 'loading' | 'ready' | 'error',
 *     photos: [{ id, url, width, height, taken }], title, count, more }
 *
 * 'idle' is an empty link — a ride with no album. An album starts as 'loading'
 * on the very first render, so a section can tell "nothing yet" from "nothing
 * at all" without a flash of the empty state.
 */

const EMPTY = { status: 'idle', photos: [], title: '', count: 0, more: false }
const LOADING = { ...EMPTY, status: 'loading' }
const FAILED = { ...EMPTY, status: 'error' }

/**
 * @param {string[]} links  share links; empty entries are allowed and stay idle
 * @param {number}   pick   per album, how many photos to take, spread evenly
 *                          through it; 0 for every photo the album page carries
 * @returns one result per link, in the same order
 */
export function useGoogleAlbums(links, pick = 0) {
  /* the effect is keyed on the links' text, not the array, so a caller can
     pass a fresh array every render without refetching */
  const key = `${pick}\n${links.filter(Boolean).join('\n')}`
  const [byLink, setByLink] = useState({})

  useEffect(() => {
    const [n, ...list] = key.split('\n')
    if (!list.length) return undefined
    let live = true
    list.forEach(link => {
      loadAlbum(link, Number(n)).then(
        album => live && setByLink(s => ({
          ...s,
          [link]: {
            status: 'ready',
            photos: Array.isArray(album.photos) ? album.photos : [],
            title: album.title || '',
            count: album.count || 0,
            more: !!album.more,
          },
        })),
        () => live && setByLink(s => ({ ...s, [link]: FAILED })),
      )
    })
    return () => { live = false }
  }, [key])

  return links.map(link => (link ? byLink[link] ?? LOADING : EMPTY))
}

/** One album; see useGoogleAlbums. */
export const useGoogleAlbum = (link, pick = 0) => useGoogleAlbums([link || ''], pick)[0]
