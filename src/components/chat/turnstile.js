/*
 * Cloudflare Turnstile for SIVA's AI Assistant: proof that a question comes
 * from a person on this site, not a script spending the Gemini quota. The
 * Worker checks the token when it has TURNSTILE_SECRET_KEY.
 * https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/
 *
 * Off unless VITE_TURNSTILE_SITE_KEY is set. The widget is invisible for
 * almost everyone ('interaction-only'); it shows a checkbox only when
 * Cloudflare wants one. Each token works once, so the widget fetches the next
 * as soon as one is used.
 */

const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY || ''
const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

export const turnstileEnabled = !!SITE_KEY

// How long a question waits for a token before going without one.
const TOKEN_WAIT_MS = 15_000
const AFTER_ERROR_WAIT_MS = 8_000

let loading = null

function loadScript() {
  if (window.turnstile) return Promise.resolve(window.turnstile)
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = SCRIPT_URL
    script.async = true
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('Turnstile missing')))
    script.onerror = () => {
      loading = null // try again next time the chat opens
      script.remove()
      reject(new Error('Turnstile failed to load'))
    }
    document.head.appendChild(script)
  })
  return loading
}

/* Renders the widget into `container`. take() resolves with a token for one
   question, or null if none came in time (the Worker then refuses the
   question with code 'verify'). */
export function createTurnstile(container) {
  let widgetId = null
  let token = null
  let failed = false
  let destroyed = false
  let waiters = []

  const wake = () => {
    const list = waiters
    waiters = []
    list.forEach((resolve) => resolve())
  }

  loadScript().then((turnstile) => {
    if (destroyed) return
    widgetId = turnstile.render(container, {
      sitekey: SITE_KEY,
      action: 'chat',
      appearance: 'interaction-only',
      size: 'flexible',
      theme: ['light', 'dark'].includes(document.documentElement.dataset.theme) ? document.documentElement.dataset.theme : 'auto',
      callback: (t) => { token = t; failed = false; wake() },
      'expired-callback': () => { token = null }, // it fetches a new one itself
      'timeout-callback': () => { token = null; turnstile.reset(widgetId) },
      'error-callback': () => { token = null; failed = true; wake() }, // and retries itself
    })
  }).catch(() => { failed = true; wake() })

  const waitForToken = (ms, signal) => new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done)
    waiters.push(done)
  })

  return {
    async take(signal) {
      if (!token && !destroyed) {
        let ms = TOKEN_WAIT_MS
        if (failed) {
          if (widgetId === null) return null // the script didn't load
          failed = false
          window.turnstile?.reset(widgetId)
          ms = AFTER_ERROR_WAIT_MS
        }
        await waitForToken(ms, signal)
      }
      const used = token
      token = null
      if (used && widgetId !== null) window.turnstile?.reset(widgetId) // start on the next one
      return used
    },
    destroy() {
      destroyed = true
      wake()
      if (widgetId !== null) window.turnstile?.remove(widgetId)
      widgetId = null
    },
  }
}
