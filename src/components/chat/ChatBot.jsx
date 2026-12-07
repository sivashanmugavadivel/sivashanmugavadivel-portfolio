import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo, useSyncExternalStore } from 'react'
import { Link } from 'react-router-dom'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { askSivaAI, ChatError, cleanFollowUps, MAX_MESSAGE_LENGTH } from './chatApi'
import { TITLE, RING_TEXT, QUESTIONS, welcomeText } from './chatText'
import { createTurnstile, turnstileEnabled } from './turnstile'
import ChatGreeting from './ChatGreeting'
import ChatContact from './ChatContact'
import Icon from './Icon'
import './ChatBot.css'

/*
 * ChatBot — "SIVA's AI Assistant", in the "Soft orbit" design: Siva's
 * character in the bottom-left corner inside a turning ring of text. Tapping
 * it opens a clay-style chat beside it (full screen on phones), and the
 * character switches from waving to thinking. Back to top sits just above the
 * ring; the social FAB owns bottom-right. On the home page it also greets
 * visitors (ChatGreeting) when `greet` is set.
 *
 * Answers come from Google Gemini through the Cloudflare Worker (chatApi.js),
 * as Markdown, and appear as they are written; links to the site's own pages
 * open in this tab. With each answer the model suggests what to ask next (the
 * chips above the message box), and when the visitor wants to reach Siva the
 * answer ends with ways to (ChatContact). The conversation lives in
 * sessionStorage: it survives page changes and reloads in this tab, and is
 * gone when the tab closes or Clear is pressed.
 */

// Waving while closed, thinking while open: 256 px WebPs made from the GIFs
// in public/AI, with still frames for visitors who turn off motion.
const ASSET = `${import.meta.env.BASE_URL}AI/`
const CHARACTER = {
  closed: `${ASSET}siva-ai.webp`,
  open: `${ASSET}siva-ai-thinking.webp`,
  closedStill: `${ASSET}siva-ai-still.webp`,
  openStill: `${ASSET}siva-ai-thinking-still.webp`,
}
const AVATAR = `${ASSET}siva-ai-avatar.webp`

const STORAGE_KEY = 'siva_ai_chat'
const QUICK_CHIPS = 2 // suggested questions above the message box

// Keep in step with the animations in ChatBot.css.
const OPEN_MS = 800 // .soc-win.is-opening
const CLOSE_MS = 300 // .soc-win.is-closing
const GIF_FADE_MS = 150 // .soc-gif opacity
const HOP_MS = 950 // .soc-char.is-hop
const CLEAR_MS = 300 // .soc-msgs.is-clearing
const WELCOME_DELAY_MS = 500
// A question that failed quicker than this is asked once more by itself;
// one that took longer has kept the visitor waiting enough.
const ASK_AGAIN_WITHIN_MS = 15_000
const now = () => Date.now()
const AFTER_CLEAR_DELAY_MS = 350

const timeFormat = new Intl.DateTimeFormat(undefined, {
  weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
})

let idCounter = 0
const newMessage = (role, text, extra) => ({
  id: `${Date.now().toString(36)}-${(idCounter++).toString(36)}`,
  role,
  text,
  at: Date.now(),
  ...extra,
})

function loadMessages() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY))
    if (!Array.isArray(saved)) return []
    return saved
      .filter((m) => m && typeof m.id === 'string' && typeof m.text === 'string'
        && (m.role === 'user' || m.role === 'bot') && !m.streaming)
      .map((m) => ({
        ...m,
        model: typeof m.model === 'string' ? m.model : undefined,
        followUps: m.followUps === undefined ? undefined : cleanFollowUps(m.followUps),
        contact: m.contact === true || undefined,
      }))
  } catch {
    return []
  }
}

function saveMessages(messages) {
  try {
    // An answer still arriving isn't kept: after a reload it would stay half written.
    const done = messages.filter((m) => !m.streaming)
    if (!done.length) { sessionStorage.removeItem(STORAGE_KEY); return }
    // `fresh` (still typing out) is display state; a restored chat never retypes.
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(done, (key, value) => (key === 'fresh' ? undefined : value)))
  } catch { /* storage unavailable (private mode) — the chat just won't survive a reload */ }
}

function useMediaQuery(query) {
  const subscribe = useCallback((onChange) => {
    const mq = window.matchMedia(query)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [query])
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false)
}

const SITE_HOSTS = new Set(['sivashanmugavadivel.in', 'www.sivashanmugavadivel.in'])
// Pages the app's router doesn't show: files such as
// /appshare/privacy-policy.html, and /emergency (a page of its own).
const NOT_ROUTER_PAGE = /\.[a-z0-9]+$|^\/emergency(\/|$)/i

/* A link to a page of this site as a router path ("/about#journey"), or null
   for anything else. Links to the live site count as this site's in dev too. */
function sitePath(href) {
  try {
    const url = new URL(href, window.location.origin)
    if (url.origin !== window.location.origin && !SITE_HOSTS.has(url.hostname)) return null
    if (NOT_ROUTER_PAGE.test(url.pathname)) return null
    return url.pathname + url.search + url.hash
  } catch {
    return null
  }
}

/* Replies link to pages of the site ("More: [Rides & Routes](…)"). Those open
   in this tab without a reload, so the chat keeps its conversation; other
   links open in a new tab. onSiteLink runs when a site link is followed. */
function Markdown({ text, onSiteLink }) {
  const components = useMemo(() => ({
    a: ({ href = '', children }) => {
      const path = sitePath(href)
      return path
        ? <Link to={path} onClick={onSiteLink}>{children}</Link>
        : <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
    },
  }), [onSiteLink])
  return <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>{text}</ReactMarkdown>
}

/* A reply that types itself out. The parent passes animate=false once it's
   done (or skipped by clicking the bubble), which shows the full text. A
   streamed reply isn't animated (it grows as it arrives) but shows the caret
   while `streaming`. */
function TypedReply({ text, animate, streaming, onDone, onProgress, onSiteLink }) {
  const [shown, setShown] = useState(0)
  const callbacks = useRef({ onDone, onProgress })
  useEffect(() => { callbacks.current = { onDone, onProgress } })

  useEffect(() => {
    if (!animate) return
    // ~70 characters a second, but never longer than 2.6 s for a long answer.
    const duration = Math.min(2600, Math.max(500, text.length * 14))
    let raf
    let start
    const tick = (now) => {
      start ??= now
      const n = Math.min(text.length, Math.ceil((text.length * (now - start)) / duration))
      setShown(n)
      callbacks.current.onProgress?.()
      if (n < text.length) raf = requestAnimationFrame(tick)
      else callbacks.current.onDone?.()
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [animate, text])

  const typing = streaming || (animate && shown < text.length)
  return (
    <div className={`soc-md${typing ? ' is-typing' : ''}`}>
      <Markdown text={animate ? text.slice(0, shown) : text} onSiteLink={onSiteLink} />
    </div>
  )
}

export default function ChatBot({ open, onOpenChange, greet = false }) {
  const [messages, setMessages] = useState(loadMessages)
  // The first message, shown above the conversation but never sent with it.
  // A restored conversation shows it as it is; a new one types it out.
  const [welcome, setWelcome] = useState(() => (messages.length ? { text: welcomeText(), at: null, typing: false } : null))
  const [input, setInput] = useState('')
  const [pending, setPending] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const [panelOpen, setPanelOpen] = useState(false)
  const [timesShown, setTimesShown] = useState(() => new Set())
  const [clearing, setClearing] = useState(false)
  const [cleared, setCleared] = useState(false)

  const isPhone = useMediaQuery('(max-width: 640px)')
  const finePointer = useMediaQuery('(pointer: fine)')
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)')

  const charRef = useRef(null)
  const ringTextRef = useRef(null)
  const ringPathRef = useRef(null)
  const winRef = useRef(null)
  const listRef = useRef(null)
  const panelRef = useRef(null)
  const formRef = useRef(null)
  const qbtnRef = useRef(null)
  const inputRef = useRef(null)
  const abortRef = useRef(null)
  const turnstileBoxRef = useRef(null)
  const turnstileRef = useRef(null)
  const hopTimer = useRef(0)
  const clearTimer = useRef(0)
  const stickToBottom = useRef(true)

  /* ── window: opening → open → closing → closed, so it can animate both ways ── */
  const [phase, setPhase] = useState(open ? 'open' : 'closed')
  const [phaseFor, setPhaseFor] = useState(open)
  if (open !== phaseFor) {
    setPhaseFor(open)
    setPhase(reduceMotion ? (open ? 'open' : 'closed') : (open ? 'opening' : 'closing'))
  }
  useEffect(() => {
    if (phase !== 'opening' && phase !== 'closing') return
    const t = setTimeout(() => setPhase(phase === 'opening' ? 'open' : 'closed'), phase === 'opening' ? OPEN_MS : CLOSE_MS)
    return () => clearTimeout(t)
  }, [phase])

  /* ── character: fade out, swap waving ⇄ thinking, fade back in ── */
  const wantGif = CHARACTER[(open ? 'open' : 'closed') + (reduceMotion ? 'Still' : '')]
  const [gif, setGif] = useState(wantGif)
  useEffect(() => {
    if (gif === wantGif) return
    const t = setTimeout(() => setGif(wantGif), reduceMotion ? 0 : GIF_FADE_MS)
    return () => clearTimeout(t)
  }, [gif, wantGif, reduceMotion])
  // Load the open-state character early so the swap is instant.
  useEffect(() => { new Image().src = CHARACTER[reduceMotion ? 'openStill' : 'open'] }, [reduceMotion])

  // Space the ring's letters so the text goes exactly once round the circle.
  useLayoutEffect(() => {
    const text = ringTextRef.current
    const path = ringPathRef.current
    let live = true
    const fit = () => {
      if (!live || !text || !path) return
      text.style.letterSpacing = '0px'
      let length = 0
      try { length = text.getComputedTextLength() } catch { /* not rendered yet */ }
      if (!length) return
      const gap = (path.getTotalLength() - length) / RING_TEXT.length
      text.style.letterSpacing = `${Math.max(0, gap).toFixed(3)}px`
    }
    fit()
    document.fonts?.load("500 7px 'JetBrains Mono'").then(fit, () => {})
    return () => { live = false }
  }, [])

  useEffect(() => { saveMessages(messages) }, [messages])

  // Cancel an in-flight request and timers if the whole app unmounts.
  useEffect(() => () => {
    abortRef.current?.abort()
    clearTimeout(hopTimer.current)
    clearTimeout(clearTimer.current)
  }, [])

  /* ── scrolling ── follow new content unless the reader has scrolled up */
  const scrollToBottom = useCallback(() => {
    const el = listRef.current
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight
  }, [])

  const onListScroll = () => {
    const el = listRef.current
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
  }

  useLayoutEffect(() => {
    if (open) scrollToBottom()
  }, [open, messages, pending, welcome, scrollToBottom])

  /* ── open / close ── */
  const hop = () => {
    const el = charRef.current
    if (!el || reduceMotion) return
    clearTimeout(hopTimer.current)
    el.classList.remove('is-hop')
    void el.offsetWidth // restart the animation
    el.classList.add('is-hop')
    hopTimer.current = setTimeout(() => el.classList.remove('is-hop'), HOP_MS)
  }

  const shake = () => {
    const el = formRef.current
    if (!el) return
    el.classList.remove('is-shake')
    void el.offsetWidth
    el.classList.add('is-shake')
  }

  const openChat = () => {
    stickToBottom.current = true
    hop()
    onOpenChange(true)
  }

  const closeChat = useCallback(({ refocus = false } = {}) => {
    // Anything still typing out finishes now; reopening shouldn't retype it.
    setMessages((ms) => (ms.some((m) => m.fresh) ? ms.map((m) => (m.fresh ? { ...m, fresh: false } : m)) : ms))
    setWelcome((w) => (w?.typing ? { ...w, typing: false } : w))
    setPanelOpen(false)
    onOpenChange(false)
    if (refocus) charRef.current?.focus({ preventScroll: true })
  }, [onOpenChange])

  // Following a link to one of the site's pages: on phones the chat covers
  // most of the screen, so close it to show the page. Elsewhere it stays open
  // beside the page, ready for the next question.
  const onSiteLink = useCallback(() => {
    if (isPhone) closeChat()
  }, [isPhone, closeChat])

  // The welcome types itself out shortly after the chat first opens (and
  // again after Clear).
  useEffect(() => {
    if (!open || welcome || clearing) return
    const delay = reduceMotion ? 0 : cleared ? AFTER_CLEAR_DELAY_MS : WELCOME_DELAY_MS
    const t = setTimeout(() => setWelcome({ text: welcomeText(), at: Date.now(), typing: !reduceMotion }), delay)
    return () => clearTimeout(t)
  }, [open, welcome, clearing, cleared, reduceMotion])

  // Focus the box on open — not on touch screens, where it would throw up the
  // keyboard over the welcome and suggestions.
  useEffect(() => {
    if (!open || !finePointer) return
    const t = setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 300)
    return () => clearTimeout(t)
  }, [open, finePointer])

  // Phones: the window floats above the corner buttons, 60% of the screen
  // high (ChatBot.css), and the page still scrolls beside it. The on-screen
  // keyboard would cover it, and iOS doesn't shrink the layout viewport for
  // the keyboard, so while the keyboard is up the window fills the visible
  // space above it instead, and goes back to its own size when it closes.
  useEffect(() => {
    if (!open || !isPhone) return
    const vv = window.visualViewport
    const el = winRef.current
    if (!vv || !el) return
    const SIZES = ['top', 'height', 'min-height', 'max-height']
    const reset = () => SIZES.forEach((p) => el.style.removeProperty(p))
    const fit = () => {
      // The keyboard is up when the visible area is well short of the page's
      // (vv.scale keeps a pinch-zoom from counting as a keyboard).
      const keyboard = document.documentElement.clientHeight - vv.height * vv.scale > 120
      if (!keyboard) { reset(); return }
      el.style.top = `${vv.offsetTop + 8}px`
      el.style.height = `${vv.height - 16}px`
      el.style.minHeight = '0px'
      el.style.maxHeight = 'none'
    }
    fit()
    vv.addEventListener('resize', fit)
    vv.addEventListener('scroll', fit)
    return () => {
      vv.removeEventListener('resize', fit)
      vv.removeEventListener('scroll', fit)
      reset() // back to the stylesheet's sizes, also if the screen widens past phone size
    }
  }, [open, isPhone])

  // The bot check (turnstile.js) starts when the chat first opens, so a token
  // is usually ready by the first question, and stays for later questions.
  useEffect(() => {
    if (!open || !turnstileEnabled || turnstileRef.current || !turnstileBoxRef.current) return
    turnstileRef.current = createTurnstile(turnstileBoxRef.current)
  }, [open])
  useEffect(() => () => {
    turnstileRef.current?.destroy()
    turnstileRef.current = null
  }, [])

  // The suggested-questions list takes focus when it opens.
  useEffect(() => {
    if (panelOpen) panelRef.current?.querySelector('.soc-q')?.focus({ preventScroll: true })
  }, [panelOpen])

  /* ── talking to SIVA AI ── */
  async function request(text, previous) {
    const controller = new AbortController()
    abortRef.current = controller
    setPending(true)
    setAnnouncement(`${TITLE} is thinking`)

    // The answer appears as it arrives, in a message that grows; screen
    // readers hear it once it's whole.
    const replyId = newMessage('bot', '').id
    let streamed = false
    const onText = (soFar) => {
      if (controller.signal.aborted) return
      const first = !streamed
      streamed = true
      setMessages((ms) => (first
        ? [...ms, newMessage('bot', soFar, { id: replyId, streaming: true })]
        : ms.map((m) => (m.id === replyId ? { ...m, text: soFar } : m))))
    }

    try {
      let reply
      const askedAt = now()
      for (let attempt = 1; ; attempt++) {
        const turnstile = await turnstileRef.current?.take(controller.signal)
        if (controller.signal.aborted) return
        try {
          reply = await askSivaAI(text, previous, { signal: controller.signal, turnstile, onText })
          break
        } catch (err) {
          const code = err instanceof ChatError ? err.code : ''
          if (attempt === 1) {
            // A token that didn't pass (expired, say) gets one more try with a fresh one.
            if (code === 'verify' && !streamed) continue
            // Google's AI is overloaded at times. An answer that stopped
            // partway, or a quick "unavailable", is asked for once more
            // (the Worker then tries another model first) before an error shows.
            if (code === 'cutoff' || (code === 'busy' && now() - askedAt < ASK_AGAIN_WITHIN_MS)) {
              if (streamed) {
                streamed = false
                setMessages((ms) => ms.filter((m) => m.id !== replyId))
              }
              continue
            }
          }
          throw err
        }
      }
      const { text: answer, model, followUps, contact } = reply
      const extra = {
        model,
        ...(followUps.length ? { followUps } : {}),
        ...(contact ? { contact } : {}),
      }
      setMessages((ms) => (streamed
        ? ms.map((m) => (m.id === replyId ? { id: m.id, role: 'bot', text: answer, at: m.at, ...extra } : m))
        : [...ms, newMessage('bot', answer, { fresh: !reduceMotion, ...extra })]))
      setAnnouncement(`${TITLE}: ${answer}`)
    } catch (err) {
      if (controller.signal.aborted) return // cleared while waiting
      const msg = err instanceof ChatError ? err.message : 'Something went wrong. Please try again.'
      // A half-written answer goes; Try again asks for it afresh.
      setMessages((ms) => [...ms.filter((m) => m.id !== replyId), newMessage('bot', msg, { error: true })])
      setAnnouncement(msg)
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
        setPending(false)
      }
    }
  }

  function send(raw) {
    const text = raw.trim().slice(0, MAX_MESSAGE_LENGTH)
    if (!text) return
    if (pending) { shake(); return }
    setPanelOpen(false)
    // Anything still typing out finishes now.
    const previous = messages.map((m) => (m.fresh ? { ...m, fresh: false } : m))
    setMessages([...previous, newMessage('user', text)])
    setWelcome((w) => (w?.typing ? { ...w, typing: false } : w))
    stickToBottom.current = true
    request(text, previous)
  }

  function retry() {
    const last = messages.at(-1)
    if (pending || !last?.error) return
    const userIndex = messages.findLastIndex((m) => m.role === 'user')
    if (userIndex < 0) return
    setMessages(messages.slice(0, -1)) // drop the error bubble
    stickToBottom.current = true
    request(messages[userIndex].text, messages.slice(0, userIndex))
  }

  function clearChat() {
    abortRef.current?.abort()
    abortRef.current = null
    clearTimeout(clearTimer.current)
    setPending(false)
    setMessages((ms) => (ms.some((m) => m.streaming) ? ms.map((m) => (m.streaming ? { ...m, streaming: false } : m)) : ms))
    setPanelOpen(false)
    setTimesShown(new Set())
    setAnnouncement('Chat cleared')
    // Messages drop away, "Chat cleared" appears, then the welcome retypes.
    const restart = () => {
      setMessages([])
      setWelcome(null)
      setCleared(true)
      setClearing(false)
    }
    if (reduceMotion || (!messages.length && !welcome)) { restart(); return }
    setClearing(true)
    clearTimer.current = setTimeout(restart, CLEAR_MS)
  }

  const finishTyping = useCallback((id) => {
    if (id === 'welcome') {
      setWelcome((w) => (w?.typing ? { ...w, typing: false } : w))
      return
    }
    setMessages((ms) => ms.map((m) => (m.id === id && m.fresh ? { ...m, fresh: false } : m)))
  }, [])

  // Clicking a message shows its date and time; clicking a reply that is
  // still typing out shows the rest at once.
  const toggleTime = (id) => {
    setTimesShown((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    setTimeout(scrollToBottom, 260)
  }
  const onBubble = (m, e) => {
    if (e.target.closest('a, button')) return
    if (m.fresh) finishTyping(m.id)
    else if (m.at) toggleTime(m.id)
  }
  const onBubbleKey = (m, e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
      e.preventDefault()
      onBubble(m, e)
    }
  }

  /* ── keyboard and clicks around the window ── */
  const onSubmit = (e) => {
    e.preventDefault()
    if (!input.trim() || pending) { shake(); return }
    send(input)
    setInput('')
  }

  const onKeyDown = (e) => {
    if (e.key !== 'Escape' || !open) return
    e.stopPropagation()
    if (panelOpen) { setPanelOpen(false); qbtnRef.current?.focus(); return }
    closeChat({ refocus: true })
  }

  // A click anywhere else in the window closes the suggested-questions list.
  const onWinClick = (e) => {
    if (!panelOpen || panelRef.current?.contains(e.target) || qbtnRef.current?.contains(e.target)) return
    setPanelOpen(false)
  }

  /* ── what to show ── */
  const items = welcome
    ? [{ id: 'welcome', role: 'bot', text: welcome.text, at: welcome.at, fresh: welcome.typing }, ...messages]
    : messages
  const lastMessage = messages.at(-1)
  const streaming = messages.some((m) => m.streaming)
  const typing = !!welcome?.typing || messages.some((m) => m.fresh)
  const status = streaming ? 'Typing…' : pending ? 'Thinking…' : typing ? 'Typing…' : 'Online'

  const asked = useMemo(() => new Set(messages.filter((m) => m.role === 'user').map((m) => m.text)), [messages])
  const notAsked = QUESTIONS.filter((q) => !asked.has(q))
  // After an answer: the follow-up questions the model suggested with it.
  // Otherwise (and with older answers that came without), the fixed ones.
  const followUps = lastMessage?.role === 'bot' && !lastMessage.error
    ? (lastMessage.followUps || []).filter((q) => !asked.has(q))
    : []
  const chips = welcome && !welcome.typing && !clearing
    ? (followUps.length ? followUps : (notAsked.length ? notAsked : QUESTIONS).slice(0, QUICK_CHIPS))
    : []
  // The ways to reach Siva go under the latest answer that offered them.
  const contactId = useMemo(() => messages.findLast((m) => m.role === 'bot' && m.contact)?.id, [messages])

  return (
    <div className={`soc${phase !== 'closed' ? ' is-open' : ''}`} onKeyDown={onKeyDown}>
      {/* Screen readers hear each reply once, whole — not the typing animation. */}
      <div className="soc-sr" aria-live="polite" aria-atomic="true">{announcement}</div>

      {/* ── The character, inside its turning ring ── */}
      <button
        ref={charRef}
        type="button"
        className="soc-char"
        onClick={() => (open ? closeChat() : openChat())}
        aria-label={open ? 'Close chat' : `Chat with ${TITLE}`}
        aria-expanded={open}
        aria-controls="soc-win"
      >
        <span className="soc-aura" aria-hidden="true">
          <svg className="soc-ring" viewBox="0 0 100 100">
            <defs>
              <path ref={ringPathRef} id="soc-ring-path" d="M50,50 m-43,0 a43,43 0 1,1 86,0 a43,43 0 1,1 -86,0" />
              <linearGradient id="soc-ring-grad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" style={{ stopColor: 'var(--soc-ring-1)' }} />
                <stop offset=".5" style={{ stopColor: 'var(--soc-ring-2)' }} />
                <stop offset="1" style={{ stopColor: 'var(--soc-ring-3)' }} />
              </linearGradient>
            </defs>
            <text ref={ringTextRef} fill="url(#soc-ring-grad)">
              <textPath href="#soc-ring-path">{RING_TEXT}</textPath>
            </text>
          </svg>
        </span>
        <img
          className="soc-gif"
          src={gif}
          style={gif !== wantGif ? { opacity: 0 } : undefined}
          alt=""
          draggable="false"
          decoding="async"
        />
      </button>

      <ChatGreeting enabled={greet} chatOpen={open} reduceMotion={reduceMotion} />

      {/* ── Chat window ── */}
      <section
        ref={winRef}
        id="soc-win"
        className={`soc-win${phase === 'opening' ? ' is-opening' : ''}${phase === 'closing' ? ' is-closing' : ''}`}
        role="dialog"
        aria-label={`Chat with ${TITLE}`}
        hidden={phase === 'closed'}
        onClick={onWinClick}
      >
        <header className="soc-head">
          <img className="soc-avatar" src={AVATAR} alt="" />
          <div className="soc-title">
            <b>{TITLE}</b>
            <small className="soc-status">{status}</small>
          </div>
          <button type="button" className="soc-hbtn soc-clear" onClick={clearChat} aria-label="Clear chat" title="Clear chat">
            <Icon name="eraser" />
          </button>
          <button type="button" className="soc-hbtn soc-close" onClick={() => closeChat({ refocus: true })} aria-label="Close chat" title="Close">
            <Icon name="x" />
          </button>
        </header>

        <div className={`soc-msgs${clearing ? ' is-clearing' : ''}`} ref={listRef} onScroll={onListScroll}>
          {cleared && <div className="soc-note">Chat cleared</div>}

          {items.map((m) => {
            const clickable = !!(m.fresh || m.at)
            return (
              <div
                key={m.id}
                className={`soc-m soc-m--${m.role === 'user' ? 'me' : 'bot'}${m.error ? ' soc-m--error' : ''}${timesShown.has(m.id) ? ' show-time' : ''}`}
              >
                <div
                  className="soc-b"
                  role={m.error ? 'alert' : undefined}
                  tabIndex={clickable ? 0 : undefined}
                  title={m.fresh ? 'Show the full answer' : m.at ? 'Show time' : undefined}
                  onClick={clickable ? (e) => onBubble(m, e) : undefined}
                  onKeyDown={clickable ? (e) => onBubbleKey(m, e) : undefined}
                >
                  {m.role === 'user' ? m.text : m.error ? (
                    <>
                      <span>{m.text}</span>
                      {m === lastMessage && !pending && (
                        <button type="button" className="soc-retry" onClick={retry}>Try again</button>
                      )}
                    </>
                  ) : (
                    <TypedReply
                      text={m.text}
                      animate={!!m.fresh}
                      streaming={!!m.streaming}
                      onDone={() => finishTyping(m.id)}
                      onProgress={scrollToBottom}
                      onSiteLink={onSiteLink}
                    />
                  )}
                </div>
                {/* which Gemini model wrote the answer, once it has typed out */}
                {m.model && !m.fresh && <span className="soc-model">via {m.model}</span>}
                {m.at && (
                  <time className="soc-time" dateTime={new Date(m.at).toISOString()}>{timeFormat.format(m.at)}</time>
                )}
                {m.id === contactId && !m.fresh && <ChatContact onGrow={scrollToBottom} />}
              </div>
            )
          })}

          {pending && !streaming && (
            <div className="soc-m soc-m--think">
              <div className="soc-b" aria-hidden="true"><span className="soc-dots"><i /><i /><i /></span></div>
            </div>
          )}
        </div>

        <div ref={panelRef} className="soc-panel" id="soc-panel" role="dialog" aria-label="Suggested questions" hidden={!panelOpen}>
          <div className="soc-panel-head"><Icon name="bulb" /> Suggested questions</div>
          <div className="soc-panel-list">
            {QUESTIONS.map((q, i) => {
              const done = asked.has(q)
              return (
                <button
                  key={q}
                  type="button"
                  className={`soc-q${done ? ' is-asked' : ''}`}
                  style={{ '--i': i }}
                  onClick={() => send(q)}
                >
                  <span>{q}</span>
                  <Icon name={done ? 'check' : 'arrowUpRight'} />
                </button>
              )
            })}
          </div>
        </div>

        {/* Turnstile's checkbox, on the rare occasions Cloudflare asks for one */}
        <div ref={turnstileBoxRef} className="soc-ts" />

        <div className={`soc-chips${pending || typing ? ' is-hidden' : ''}`}>
          {chips.map((q, i) => (
            // Keyed by the conversation's length too, so they replay their entrance after each answer.
            <button key={`${messages.length}-${q}`} type="button" className="soc-chip" style={{ '--i': i }} onClick={() => send(q)}>
              {q}
            </button>
          ))}
        </div>

        <form ref={formRef} className="soc-form" onSubmit={onSubmit}>
          <button
            ref={qbtnRef}
            type="button"
            className="soc-qbtn"
            onClick={() => setPanelOpen((v) => !v)}
            aria-label="Suggested questions"
            title="Suggested questions"
            aria-expanded={panelOpen}
            aria-controls="soc-panel"
          >
            <Icon name="bulb" />
          </button>
          <input
            ref={inputRef}
            className="soc-input"
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            maxLength={MAX_MESSAGE_LENGTH}
            autoComplete="off"
            enterKeyHint="send"
            placeholder="Type a message…"
            aria-label={`Message ${TITLE}`}
          />
          <button type="submit" className="soc-send" aria-label="Send message">
            <Icon name="arrowUp" />
          </button>
        </form>
      </section>
    </div>
  )
}
