/*
 * SIVA's AI Assistant client — talks to the Cloudflare Worker that proxies Google Gemini
 * (its code: cloudflare/siva-ai/worker.js).
 *
 * The Worker only answers requests whose Origin is the live site, so under
 * `pnpm dev` the call goes to /api/siva-ai and Vite's dev proxy forwards it
 * (see vite.config.js). Builds call the Worker directly.
 *
 * Answers stream: the Worker sends one JSON object per line as the answer
 * is written ({ t: 'delta', text }), then { t: 'done', … } or
 * { t: 'error', message }. A Worker from before streaming answers with one
 * JSON reply instead, which is read the same way.
 */

const DEFAULT_URL = 'https://siva-ai-backend.sshanmuga71.workers.dev/'

const ENDPOINT = import.meta.env.DEV
  ? '/api/siva-ai'
  : (import.meta.env.VITE_SIVA_AI_URL || DEFAULT_URL)

// Must match MAX_MESSAGE_LENGTH in the Worker.
export const MAX_MESSAGE_LENGTH = 2000

// How much of the conversation goes along with each question, so follow-ups
// ("tell me more about that") have context. Kept small: every turn is billed.
const HISTORY_MAX_TURNS = 10
const HISTORY_MAX_CHARS = 6000

// Until the answer starts, and then between its pieces (the Worker cuts an
// answer off itself after 10 seconds without a piece).
const TIMEOUT_MS = 30_000
const IDLE_MS = 20_000

const TOO_SLOW = 'The AI Assistant is taking too long to answer. Please try again.'
const OFFLINE = "Couldn't reach the AI Assistant. Check your connection and try again."
const CUT_OFF = 'The answer was cut off. Please try again.'
const UNAVAILABLE = 'The AI Assistant is temporarily unavailable. Please try again shortly.'

/* An error whose message is safe to show. `code` is 'rate' (this visitor
   asked too many questions), 'verify' (the Turnstile check failed: a fresh
   token may pass), 'cutoff' (the answer stopped partway), 'busy' (no
   answer: Google's AI is overloaded at times, and asking again often
   works) or ''. */
export class ChatError extends Error {
  constructor(message, code = '') {
    super(message)
    this.code = code
  }
}

/* Question/answer pairs that succeeded (a question that ended in an error is
   left out), newest last, trimmed to the limits above, in the shape the
   Worker expects: [{ role: 'user' | 'model', text }]. Always whole pairs, so
   the turns alternate and open with the user, as Gemini wants. */
function toHistory(messages) {
  const pairs = []
  for (let i = 0; i < messages.length - 1; i++) {
    const q = messages[i]
    const a = messages[i + 1]
    if (q.role === 'user' && a.role === 'bot' && !a.error) pairs.push([q.text, a.text])
  }

  let recent = pairs.slice(-HISTORY_MAX_TURNS / 2)
  let total = recent.reduce((n, [q, a]) => n + q.length + a.length, 0)
  while (recent.length && total > HISTORY_MAX_CHARS) {
    const [q, a] = recent[0]
    total -= q.length + a.length
    recent = recent.slice(1)
  }
  return recent.flatMap(([q, a]) => [{ role: 'user', text: q }, { role: 'model', text: a }])
}

/* Up to three follow-up questions the model suggested, tidied. */
export function cleanFollowUps(list) {
  if (!Array.isArray(list)) return []
  const seen = new Set()
  return list
    .filter((q) => typeof q === 'string')
    .map((q) => q.trim().replace(/\s+/g, ' '))
    .filter((q) => q.length >= 4 && q.length <= 120 && !seen.has(q.toLowerCase()) && seen.add(q.toLowerCase()))
    .slice(0, 3)
}

const reply = (text, data) => ({
  text: text.trim(),
  model: typeof data?.model === 'string' ? data.model.trim() : '',
  followUps: cleanFollowUps(data?.followUps),
  contact: data?.contact === true,
})

/* Reads the Worker's lines until the answer is done. */
async function readStream(res, onText, keepWaiting) {
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let text = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      keepWaiting()
      buffer += decoder.decode(value, { stream: true })
      let end
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end).trim()
        buffer = buffer.slice(end + 1)
        if (!line) continue
        let event
        try { event = JSON.parse(line) } catch { continue }
        if (event.t === 'delta' && typeof event.text === 'string') {
          text += event.text
          onText?.(text)
        } else if (event.t === 'done') {
          const final = typeof event.text === 'string' && event.text.trim() ? event.text : text
          if (!final.trim()) throw new ChatError(UNAVAILABLE, 'busy')
          return reply(final, event)
        } else if (event.t === 'error') {
          throw new ChatError(typeof event.message === 'string' && event.message ? event.message : CUT_OFF, 'cutoff')
        }
      }
    }
  } finally {
    reader.cancel().catch(() => {})
  }
  throw new ChatError(CUT_OFF, 'cutoff') // the stream ended without 'done'
}

/**
 * Ask SIVA AI a question. `previous` is the conversation so far (not including
 * `message`). Options:
 *   signal    — aborts the request
 *   turnstile — a Turnstile token (see turnstile.js), when the site has one
 *   onText    — called with the answer so far, each time more of it arrives
 * Resolves with `{ text, model, followUps, contact }`: the whole reply; the
 * Gemini model that wrote it ('' if the Worker didn't say; it falls back
 * through several, so it can change from one reply to the next); up to three
 * questions to suggest next; and whether to offer ways to contact Siva.
 * Rejects with a ChatError whose message is safe to show, or with an
 * AbortError if `signal` was aborted.
 */
export async function askSivaAI(message, previous, { signal, turnstile, onText } = {}) {
  const controller = new AbortController()
  let timedOut = false
  let timer
  const wait = (ms) => {
    clearTimeout(timer)
    timer = setTimeout(() => { timedOut = true; controller.abort() }, ms)
  }
  const forwardAbort = () => controller.abort()
  signal?.addEventListener('abort', forwardAbort)
  wait(TIMEOUT_MS)

  let started = false
  const fail = (err) => {
    if (err instanceof ChatError || signal?.aborted) return err
    if (started) return new ChatError(CUT_OFF, 'cutoff')
    return new ChatError(timedOut ? TOO_SLOW : OFFLINE)
  }

  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message,
        history: toHistory(previous),
        stream: true,
        ...(turnstile ? { turnstile } : {}),
      }),
      signal: controller.signal,
    })

    if (res.ok && (res.headers.get('Content-Type') || '').includes('ndjson')) {
      return await readStream(res, (text) => { started = true; onText?.(text) }, () => wait(IDLE_MS))
    }

    const data = await res.json().catch(() => null)

    if (res.ok && data?.success && typeof data.reply === 'string' && data.reply.trim()) {
      return reply(data.reply, data)
    }
    if (res.status === 429) {
      throw data?.code === 'rate'
        ? new ChatError("You're asking questions very quickly. Please wait a minute and try again.", 'rate')
        : new ChatError('Lots of questions right now. Give it a few seconds and try again.')
    }
    if (res.status === 403 && data?.code === 'verify') {
      throw new ChatError("Couldn't confirm this chat is a person. Reload the page and try again.", 'verify')
    }
    // The Worker's 400 messages ("Message must contain 1-2000 characters") are
    // written for people; anything else is an internal detail.
    if (res.status === 400 && typeof data?.error === 'string') throw new ChatError(data.error)
    throw new ChatError(UNAVAILABLE, 'busy')
  } catch (err) {
    throw fail(err)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', forwardAbort)
  }
}
