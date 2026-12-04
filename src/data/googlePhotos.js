/**
 * Google Photos shared albums, read live by the photos Worker.
 *
 * A ride file names its album with `album` — the album's SHARE link, which
 * Google Photos gives under Share → Create link. The ride's page, the vlog that
 * points at the ride, and the Ride Gallery on /mygarage then load photos from
 * that album when they open, so a photo added to the album appears on the site
 * without a rebuild (within the Worker's cache time, an hour).
 *
 * The Worker (cloudflare/google-photos/worker.js) does the reading, because a
 * browser cannot fetch Google's album page itself. It returns bare image
 * addresses; `sized` below turns one into a picture of a given size.
 *
 * Loading is all-or-nothing per album and never throws into a page: an album
 * that fails to load (unshared, Worker down, Google changed its page) simply
 * contributes no photos, and its "View full album" link still works.
 */

const DEFAULT_URL = 'https://siva-photos.sshanmuga71.workers.dev/'

/* Under `pnpm dev`, Vite runs the Worker's own code at this path (see
   vite.config.js), so albums load locally before the Worker is deployed. */
const ENDPOINT = import.meta.env.DEV
  ? '/api/google-photos'
  : (import.meta.env.VITE_GOOGLE_PHOTOS_URL || DEFAULT_URL)

const TIMEOUT_MS = 20_000

/**
 * The share link as given, or '' if it isn't one. The same two forms the
 * Worker accepts — anything else would only ever come back as an error.
 */
export function albumLinkOf(raw) {
  const s = String(raw ?? '').trim()
  return /^https:\/\/(photos\.app\.goo\.gl\/[\w-]+|photos\.google\.com\/share\/[\w-]+\?(.+&)?key=[\w-]+)/.test(s)
    ? s
    : ''
}

/**
 * An album image at a size. `crop` cuts it to exactly w×h; without it the
 * image is scaled to fit inside w×h, keeping its shape.
 */
export const sized = (url, w, h = w, crop = false) =>
  `${url}=w${Math.round(w)}-h${Math.round(h)}${crop ? '-c' : ''}`

/* One request per album and pick count for the life of the page, however many
   components ask — /mygarage and a ride page can share an album. A failed
   request is forgotten, so the next visit to that page tries again. */
const requests = new Map()

/**
 * The album's photos, from the Worker.
 *
 * @param {string} link   the album's share link
 * @param {number} pick   only this many, spread evenly through the album;
 *                        0 for every photo the share page carries
 * @returns {Promise<{ title, count, more, photos: { id, url, width, height, taken }[] }>}
 */
export function loadAlbum(link, pick = 0) {
  const key = `${link}|${pick}`
  if (!requests.has(key)) {
    const qs = `album=${encodeURIComponent(link)}${pick ? `&pick=${pick}` : ''}`
    const req = fetch(`${ENDPOINT}?${qs}`, { signal: AbortSignal.timeout(TIMEOUT_MS) })
      .then(async res => {
        const body = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(body.error || `Photos ${res.status}`)
        return body
      })
      .catch(err => {
        requests.delete(key)
        throw err
      })
    requests.set(key, req)
  }
  return requests.get(key)
}
