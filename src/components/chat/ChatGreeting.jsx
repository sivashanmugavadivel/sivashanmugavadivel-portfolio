import { useState, useEffect } from 'react'
import { hintDismissed } from '../../hooks/useOnboarding'
import Icon from './Icon'
import { TITLE, timeOfDay } from './chatText'

/*
 * ChatGreeting — on the home page the AI Assistant says hello beside the
 * character: "Good evening (moon) Welcome!", a thought, then "Tap me to chat".
 * The first time, each line types itself out (bouncing dots); after that it
 * pops straight back whenever the chat closes or the visitor returns home.
 * Opening the chat squishes it away; ✕ hides it for the rest of the visit.
 *
 * First-time visitors get it after closing the welcome tour, whose backdrop
 * covers the character until then.
 */

const DISMISS_KEY = 'siva_ai_greet_hidden'
const START_DELAY_MS = 800 // after the page has loaded, or the tour has closed
const AWAY_MS = 400 // .soc-greet.is-away in ChatBot.css

// [ms after it starts, bubbles shown, bubble showing typing dots (-1: none)]
const TIMELINE = [[400, 1, 0], [1200, 1, -1], [1580, 2, 1], [2380, 2, -1], [2760, 3, -1]]
const NONE = { shown: 0, typing: -1 }
const ALL = { shown: 3, typing: -1 }

function wasDismissed() {
  try { return sessionStorage.getItem(DISMISS_KEY) === '1' } catch { return false }
}

function rememberDismissed() {
  try { sessionStorage.setItem(DISMISS_KEY, '1') } catch { /* private mode: it may greet again */ }
}

export default function ChatGreeting({ enabled, chatOpen, reduceMotion }) {
  const [ready, setReady] = useState(false)
  const [dismissed, setDismissed] = useState(wasDismissed)
  const [mode, setMode] = useState('hidden') // hidden | on | away
  const [progress, setProgress] = useState(NONE)
  const [played, setPlayed] = useState(false)
  const [animating, setAnimating] = useState(false)

  // Show or hide as the conditions change.
  const want = enabled && ready && !dismissed && !chatOpen
  const [wanted, setWanted] = useState(false)
  if (want !== wanted) {
    setWanted(want)
    if (want) {
      const animate = !played && !reduceMotion
      setMode('on')
      setProgress(animate ? NONE : ALL)
      setAnimating(animate)
      setPlayed(true)
    } else if (mode === 'on') {
      setMode('away')
      setAnimating(false)
    }
  }

  // Start once, after the welcome tour if it's showing.
  useEffect(() => {
    if (!enabled || ready || dismissed) return
    let timer
    const begin = () => { timer = setTimeout(() => setReady(true), START_DELAY_MS) }
    if (!hintDismissed('welcome')) {
      window.addEventListener('welcome-tour-closed', begin, { once: true })
      return () => { window.removeEventListener('welcome-tour-closed', begin); clearTimeout(timer) }
    }
    begin()
    return () => clearTimeout(timer)
  }, [enabled, ready, dismissed])

  // Type the lines out, one after another.
  useEffect(() => {
    if (!animating) return
    const timers = TIMELINE.map(([ms, shown, typing], i) => setTimeout(() => {
      setProgress({ shown, typing })
      if (i === TIMELINE.length - 1) setAnimating(false)
    }, ms))
    return () => timers.forEach(clearTimeout)
  }, [animating])

  // Squish away, then hide.
  useEffect(() => {
    if (mode !== 'away') return
    const t = setTimeout(() => setMode('hidden'), reduceMotion ? 0 : AWAY_MS)
    return () => clearTimeout(t)
  }, [mode, reduceMotion])

  // Tell the social FAB, whose own hint would sit near the bubbles on phones.
  const visible = mode !== 'hidden'
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('siva-ai-greeting', { detail: visible }))
  }, [visible])
  useEffect(() => () => window.dispatchEvent(new CustomEvent('siva-ai-greeting', { detail: false })), [])

  const dismiss = () => {
    rememberDismissed()
    setDismissed(true)
  }

  const { greeting, icon } = timeOfDay()
  const lines = [
    { key: 'hello', typed: true, content: <>{greeting} <Icon name={icon} /> Welcome!</> },
    { key: 'thought', typed: true, content: <>Progress, not perfection. <Icon name="target" /></> },
    { key: 'hint', typed: false, content: <><Icon name="arrowLeft" /> Tap me to chat</> },
  ]

  return (
    <div
      className={`soc-greet${mode === 'on' ? ' is-on' : ''}${mode === 'away' ? ' is-away' : ''}`}
      hidden={mode === 'hidden'}
    >
      <div className="soc-greet-head">
        <span className="soc-greet-title">{TITLE}</span>
        <button type="button" className="soc-greet-x" onClick={dismiss} aria-label="Hide greeting">
          <Icon name="x" />
        </button>
      </div>
      {lines.map((line, i) => (
        <div
          key={line.key}
          className={[
            'soc-bubble',
            !line.typed && 'soc-bubble--hint',
            i < progress.shown && 'is-in',
            i === progress.typing && 'is-typing',
          ].filter(Boolean).join(' ')}
        >
          {line.typed && <span className="soc-dots"><i /><i /><i /></span>}
          <span className="soc-bt">{line.content}</span>
        </div>
      ))}
    </div>
  )
}
