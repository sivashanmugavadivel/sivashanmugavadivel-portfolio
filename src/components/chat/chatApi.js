/*
 * SIVA's AI Assistant client — talks to the Cloudflare Worker that proxies Google Gemini
 * (its code: cloudflare/siva-ai/worker.js).
 *
 * The Worker only answers requests whose Origin is the live site, so under
 * `pnpm dev` the call goes to /api/siva-ai and Vite's dev proxy forwards it
 * (see vite.config.js). Builds call the Worker directly.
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

const TIMEOUT_MS = 30_000

export class ChatError extends Error {}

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

/**
 * Ask SIVA AI a question. `previous` is the conversation so far (not including
 * `message`). Resolves with the reply text; rejects with a ChatError whose
 * message is safe to show, or with an AbortError if `signal` was aborted.
 */
export async function askSivaAI(message, previous, signal) {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, TIMEOUT_MS)
  const forwardAbort = () => controller.abort()
  signal?.addEventListener('abort', forwardAbort)

  let res
  let data
  try {
    res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, history: toHistory(previous) }),
      signal: controller.signal,
    })
    data = await res.json().catch(() => null)
  } catch (err) {
    if (signal?.aborted) throw err
    if (timedOut) throw new ChatError('The AI Assistant is taking too long to answer. Please try again.')
    throw new ChatError("Couldn't reach the AI Assistant. Check your connection and try again.")
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', forwardAbort)
  }

  if (res.ok && data?.success && typeof data.reply === 'string' && data.reply.trim()) {
    return data.reply.trim()
  }
  if (res.status === 429) {
    throw new ChatError('Lots of questions right now. Give it a few seconds and try again.')
  }
  // The Worker's 400 messages ("Message must contain 1-2000 characters") are
  // written for people; anything else is an internal detail.
  if (res.status === 400 && typeof data?.error === 'string') throw new ChatError(data.error)
  throw new ChatError('The AI Assistant is temporarily unavailable. Please try again shortly.')
}
