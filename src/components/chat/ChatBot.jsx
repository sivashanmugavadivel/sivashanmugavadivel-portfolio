import { useState, useEffect, useLayoutEffect, useRef, useCallback, useSyncExternalStore } from 'react'
import { motion, AnimatePresence, MotionConfig, useReducedMotion } from 'framer-motion'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import InteractiveHint from '../InteractiveHint'
import { useHint } from '../../hooks/useOnboarding'
import { askSivaAI, ChatError, MAX_MESSAGE_LENGTH } from './chatApi'
import './ChatBot.css'

/*
 * ChatBot — "SIVA AI", a floating assistant fixed to the bottom-left corner
 * (Back to top sits just above it; the social FAB owns bottom-right).
 *
 * Answers come from Google Gemini through the Cloudflare Worker (chatApi.js).
 * The conversation lives in sessionStorage: it survives page changes and
 * reloads in this tab, and is gone when the tab closes or "Clear" is pressed.
 * On phones the window fills the screen; elsewhere it floats above the button.
 */

const STORAGE_KEY = 'siva_ai_chat'
// The waving character (public/AI, made from AI_Chatbot-Siva.gif at 144 px).
// The still frame is for the header and for visitors who turn off motion.
const CHARACTER = `${import.meta.env.BASE_URL}AI/siva-ai.webp`
const CHARACTER_STILL = `${import.meta.env.BASE_URL}AI/siva-ai-still.webp`

// Questions the Worker's knowledge base can answer well.
const SUGGESTIONS = [
  "What's Siva's industrial automation experience?",
  'Which PLCs and tools has he worked with?',
  "What's his software development stack?",
  'What projects has Siva built?',
  'How can I work with Siva?',
]

let idCounter = 0
const newId = () => `${Date.now().toString(36)}-${(idCounter++).toString(36)}`

function loadMessages() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY))
    if (!Array.isArray(saved)) return []
    return saved.filter((m) => m && typeof m.id === 'string' && typeof m.text === 'string'
      && (m.role === 'user' || m.role === 'bot'))
  } catch {
    return []
  }
}

function saveMessages(messages) {
  try {
    if (!messages.length) { sessionStorage.removeItem(STORAGE_KEY); return }
    // `fresh` (still typing out) is display state; a restored chat never retypes.
    const plain = messages.map(({ id, role, text, error }) => (error ? { id, role, text, error } : { id, role, text }))
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(plain))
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

// Links in replies open in a new tab so the chat (and the page) stay put.
const MD_COMPONENTS = {
  a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>,
}

function Markdown({ text }) {
  return <ReactMarkdown remarkPlugins={[remarkGfm]} components={MD_COMPONENTS}>{text}</ReactMarkdown>
}

/* A reply that types itself out. Click it to show the rest at once. The
   parent passes animate=false once it's done (or skipped), which shows the
   full text from then on. */
function TypedReply({ text, animate, onDone, onProgress }) {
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

  const typing = animate && shown < text.length
  return (
    <div
      className={`siva-chat__md${typing ? ' is-typing' : ''}`}
      onClick={typing ? () => callbacks.current.onDone?.() : undefined}
      title={typing ? 'Click to show the full answer' : undefined}
    >
      <Markdown text={animate ? text.slice(0, shown) : text} />
    </div>
  )
}

function CloseIcon({ size }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  )
}

export default function ChatBot({ open, onOpenChange }) {
  const [messages, setMessages] = useState(loadMessages)
  const [input, setInput] = useState('')
  const [pending, setPending] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const [hintOn, dismissHint] = useHint('siva-ai')

  const isPhone = useMediaQuery('(max-width: 640px)')
  const isSmall = useMediaQuery('(max-width: 768px)') // matches SocialFAB's sizing
  const finePointer = useMediaQuery('(pointer: fine)')
  const reduceMotion = useReducedMotion()

  const fabRef = useRef(null)
  const panelRef = useRef(null)
  const listRef = useRef(null)
  const inputRef = useRef(null)
  const abortRef = useRef(null)
  const stickToBottom = useRef(true)

  const fabSize = isSmall ? 46 : 54

  useEffect(() => { saveMessages(messages) }, [messages])

  // Cancel an in-flight request if the whole app unmounts.
  useEffect(() => () => abortRef.current?.abort(), [])

  /* ── scrolling ── follow new content unless the reader has scrolled up */
  const scrollToBottom = useCallback(() => {
    const el = listRef.current
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight
  }, [])

  const onListScroll = () => {
    const el = listRef.current
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
  }

  useLayoutEffect(() => { if (open) scrollToBottom() }, [open, messages, pending, scrollToBottom])

  /* ── open / close ── */
  const openChat = () => {
    dismissHint()
    stickToBottom.current = true
    onOpenChange(true)
  }

  const closeChat = useCallback(({ refocus = false } = {}) => {
    // A reply still typing out finishes instantly; reopening shouldn't retype it.
    setMessages((ms) => (ms.some((m) => m.fresh) ? ms.map((m) => (m.fresh ? { ...m, fresh: false } : m)) : ms))
    onOpenChange(false)
    if (refocus) requestAnimationFrame(() => fabRef.current?.focus())
  }, [onOpenChange])

  // Focus the box on open — not on touch screens, where it would throw up the
  // keyboard over the welcome message and suggestions.
  useEffect(() => {
    if (open && finePointer) inputRef.current?.focus({ preventScroll: true })
  }, [open, finePointer])

  // Phones: the window fills the screen, so stop the page scrolling under it,
  // and fit it to the visual viewport so the on-screen keyboard can't cover
  // the message box (iOS doesn't shrink the layout viewport for it).
  useEffect(() => {
    if (!open || !isPhone) return
    const { overflow } = document.body.style
    document.body.style.overflow = 'hidden'

    const vv = window.visualViewport
    const el = panelRef.current
    const fit = () => {
      if (!el || !vv) return
      el.style.top = `${vv.offsetTop}px`
      el.style.height = `${vv.height}px`
    }
    fit()
    vv?.addEventListener('resize', fit)
    vv?.addEventListener('scroll', fit)
    return () => {
      document.body.style.overflow = overflow
      vv?.removeEventListener('resize', fit)
      vv?.removeEventListener('scroll', fit)
      // Back to the stylesheet's sizes if the window widens past phone size.
      el?.style.removeProperty('top')
      el?.style.removeProperty('height')
    }
  }, [open, isPhone])

  /* ── talking to SIVA AI ── */
  async function request(text, previous) {
    const controller = new AbortController()
    abortRef.current = controller
    setPending(true)
    setAnnouncement('SIVA AI is typing')
    try {
      const reply = await askSivaAI(text, previous, controller.signal)
      setMessages((ms) => [...ms, { id: newId(), role: 'bot', text: reply, fresh: !reduceMotion }])
      setAnnouncement(`SIVA AI: ${reply}`)
    } catch (err) {
      if (controller.signal.aborted) return // cleared while waiting
      const msg = err instanceof ChatError ? err.message : 'Something went wrong. Please try again.'
      setMessages((ms) => [...ms, { id: newId(), role: 'bot', text: msg, error: true }])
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
    if (!text || pending) return
    // Any reply still typing out finishes now.
    const previous = messages.map((m) => (m.fresh ? { ...m, fresh: false } : m))
    setMessages([...previous, { id: newId(), role: 'user', text }])
    setInput('')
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
    setPending(false)
    setMessages([])
    setInput('')
    setAnnouncement('Chat cleared')
    inputRef.current?.focus({ preventScroll: true })
  }

  const finishTyping = useCallback((id) => {
    setMessages((ms) => ms.map((m) => (m.id === id && m.fresh ? { ...m, fresh: false } : m)))
  }, [])

  /* ── message box ── */
  // Grow with the text, up to about five lines.
  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`
  }, [input, open])

  const onInputKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      send(input)
    }
  }

  const onPanelKeyDown = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); closeChat({ refocus: true }) }
  }

  const lastMessage = messages.at(-1)
  const nearLimit = input.length > MAX_MESSAGE_LENGTH - 200

  const panelMotion = reduceMotion
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
    : isPhone
      ? { initial: { y: '100%' }, animate: { y: 0 }, exit: { y: '100%' } }
      : { initial: { opacity: 0, scale: 0.92, y: 16 }, animate: { opacity: 1, scale: 1, y: 0 }, exit: { opacity: 0, scale: 0.92, y: 16 } }

  return (
    <MotionConfig reducedMotion="user">
      {/* Screen readers hear each reply once, whole — not the typing animation. */}
      <div className="siva-chat-sr" aria-live="polite" aria-atomic="true">{announcement}</div>

      {/* ── Floating button ── */}
      <div className="siva-chat-fab-wrap" style={{ width: fabSize, height: fabSize }}>
        <InteractiveHint
          show={hintOn && !open}
          label="👋 Ask SIVA AI"
          style={{ left: fabSize + 12, bottom: (fabSize - 36) / 2 }}
          delay={2}
          autoHide={8000}
        />
        <motion.button
          ref={fabRef}
          type="button"
          className={`siva-chat-fab${hintOn && !open ? ' is-new' : ''}`}
          onClick={() => (open ? closeChat() : openChat())}
          initial={{ opacity: 0, scale: 0.6 }}
          animate={{ opacity: 1, scale: 1 }}
          whileHover={{ scale: 1.08 }}
          whileTap={{ scale: 0.92 }}
          transition={{ type: 'spring', stiffness: 300, damping: 22 }}
          style={{ width: fabSize, height: fabSize }}
          aria-label={open ? 'Close SIVA AI chat' : 'Chat with SIVA AI'}
          aria-expanded={open}
          aria-controls="siva-chat-panel"
        >
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={open ? 'close' : 'chat'}
              initial={{ rotate: -90, opacity: 0 }}
              animate={{ rotate: 0, opacity: 1 }}
              exit={{ rotate: 90, opacity: 0 }}
              transition={{ duration: 0.15 }}
              className="siva-chat-fab__face"
            >
              {open
                ? <CloseIcon size={fabSize * 0.4} />
                : <img className="siva-chat-fab__img" src={reduceMotion ? CHARACTER_STILL : CHARACTER} alt="" decoding="async" />}
            </motion.span>
          </AnimatePresence>
        </motion.button>
      </div>

      {/* ── Chat window ── */}
      <AnimatePresence>
        {open && (
          <motion.section
            ref={panelRef}
            id="siva-chat-panel"
            className="siva-chat"
            role="dialog"
            aria-modal={isPhone || undefined}
            aria-label="SIVA AI chat"
            onKeyDown={onPanelKeyDown}
            {...panelMotion}
            transition={isPhone && !reduceMotion
              ? { type: 'spring', stiffness: 320, damping: 34 }
              : { type: 'spring', stiffness: 380, damping: 30 }}
          >
            <header className="siva-chat__header">
              <span className="siva-chat__avatar">
                <img src={CHARACTER_STILL} alt="" />
                <i aria-hidden="true" />
              </span>
              <div className="siva-chat__title">
                <strong>SIVA AI</strong>
                <span>{pending ? 'Typing…' : "Siva's portfolio assistant"}</span>
              </div>
              <button
                type="button"
                className="siva-chat__hbtn"
                onClick={clearChat}
                disabled={!messages.length && !pending}
                title="Clear the conversation"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6" />
                </svg>
                Clear
              </button>
              <button
                type="button"
                className="siva-chat__hbtn siva-chat__hbtn--icon"
                onClick={() => closeChat({ refocus: true })}
                aria-label="Close chat"
              >
                <CloseIcon size={16} />
              </button>
            </header>

            <div className="siva-chat__list" ref={listRef} onScroll={onListScroll}>
              <div className="siva-chat__row">
                <div className="siva-chat__bubble siva-chat__bubble--bot siva-chat__welcome">
                  <strong>Hi! I&apos;m SIVA AI 👋</strong>
                  <p>
                    I can tell you about Siva&apos;s work in industrial automation, his software
                    skills and his projects. What would you like to know?
                  </p>
                </div>
              </div>

              {messages.length === 0 && !pending && (
                <div className="siva-chat__suggestions" role="group" aria-label="Suggested questions">
                  {SUGGESTIONS.map((q, i) => (
                    <motion.button
                      key={q}
                      type="button"
                      className="siva-chat__chip"
                      onClick={() => send(q)}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.12 + i * 0.05, duration: 0.25 }}
                    >
                      {q}
                    </motion.button>
                  ))}
                </div>
              )}

              {messages.map((m) => (
                <motion.div
                  key={m.id}
                  className={`siva-chat__row${m.role === 'user' ? ' siva-chat__row--user' : ''}`}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.22, ease: 'easeOut' }}
                >
                  {m.role === 'user' ? (
                    <div className="siva-chat__bubble siva-chat__bubble--user">{m.text}</div>
                  ) : m.error ? (
                    <div className="siva-chat__bubble siva-chat__bubble--error" role="alert">
                      <span>{m.text}</span>
                      {m === lastMessage && !pending && (
                        <button type="button" className="siva-chat__retry" onClick={retry}>Try again</button>
                      )}
                    </div>
                  ) : (
                    <div className="siva-chat__bubble siva-chat__bubble--bot">
                      <TypedReply
                        text={m.text}
                        animate={!!m.fresh}
                        onDone={() => finishTyping(m.id)}
                        onProgress={scrollToBottom}
                      />
                    </div>
                  )}
                </motion.div>
              ))}

              {pending && (
                <motion.div
                  className="siva-chat__row"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                >
                  <div className="siva-chat__bubble siva-chat__bubble--bot siva-chat__dots" aria-label="SIVA AI is typing">
                    <span /><span /><span />
                  </div>
                </motion.div>
              )}
            </div>

            <form
              className="siva-chat__composer"
              onSubmit={(e) => { e.preventDefault(); send(input) }}
            >
              <div className="siva-chat__field">
                <textarea
                  ref={inputRef}
                  rows={1}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={onInputKeyDown}
                  maxLength={MAX_MESSAGE_LENGTH}
                  placeholder="Ask about Siva…"
                  aria-label="Message SIVA AI"
                  enterKeyHint="send"
                />
                <button
                  type="submit"
                  className="siva-chat__send"
                  disabled={!input.trim() || pending}
                  aria-label="Send message"
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z" />
                  </svg>
                </button>
              </div>
              <p className="siva-chat__note">
                {nearLimit
                  ? `${input.length} / ${MAX_MESSAGE_LENGTH} characters`
                  : 'AI answers can be wrong. Check important details with Siva.'}
              </p>
            </form>
          </motion.section>
        )}
      </AnimatePresence>
    </MotionConfig>
  )
}
