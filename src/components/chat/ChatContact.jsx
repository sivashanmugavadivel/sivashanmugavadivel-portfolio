import { useEffect, useRef, useState } from 'react'
import cfg from '../../data/config.json'
import Icon from './Icon'

/*
 * Ways to reach Siva, under a reply when the visitor asks about contacting,
 * hiring or working with him (the Worker says so with `contact`): WhatsApp,
 * LinkedIn and email, and a short form that reaches him through the same
 * Formspree inbox as the Contact page.
 */

const FORMSPREE_URL = 'https://formspree.io/f/xlgopnra'

const LINKS = [
  cfg.whatsapp?.href && { href: cfg.whatsapp.href, icon: 'messageCircle', label: 'WhatsApp' },
  cfg.social?.linkedin?.href && { href: cfg.social.linkedin.href, icon: 'linkedin', label: 'LinkedIn' },
  cfg.contact?.email && { href: `mailto:${cfg.contact.email}`, icon: 'mail', label: 'Email' },
].filter(Boolean)

const EMPTY = { name: '', email: '', message: '', _gotcha: '' }

export default function ChatContact({ onGrow }) {
  const [formOpen, setFormOpen] = useState(false)
  const [status, setStatus] = useState('idle') // idle | sending | sent | error
  const [form, setForm] = useState(EMPTY)
  const nameRef = useRef(null)

  // Keep the newly shown part in view.
  useEffect(() => { onGrow?.() }, [formOpen, status, onGrow])

  const openForm = () => {
    setFormOpen(true)
    setTimeout(() => nameRef.current?.focus({ preventScroll: true }), 50)
  }

  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }))

  const submit = async (e) => {
    e.preventDefault()
    if (status === 'sending') return
    setStatus('sending')
    try {
      const res = await fetch(FORMSPREE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          email: form.email.trim(),
          message: form.message.trim(),
          _gotcha: form._gotcha, // filled in only by bots: Formspree drops those
          _subject: `Message from the AI Assistant chat: ${form.name.trim()}`,
          source: 'AI Assistant chat',
          page: window.location.href,
        }),
      })
      if (!res.ok) throw new Error(`Formspree ${res.status}`)
      setStatus('sent')
      setForm(EMPTY)
    } catch {
      setStatus('error')
    }
  }

  return (
    <div className="soc-contact">
      <div className="soc-contact-links">
        {LINKS.map((l) => (
          <a
            key={l.label}
            className="soc-cbtn"
            href={l.href}
            {...(l.href.startsWith('mailto:') ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
          >
            <Icon name={l.icon} />
            {l.label}
          </a>
        ))}
      </div>

      {status === 'sent' ? (
        <p className="soc-contact-done" role="status">
          <Icon name="check" /> Sent! Siva will reply to your email.
        </p>
      ) : !formOpen ? (
        <button type="button" className="soc-contact-open" onClick={openForm}>
          <Icon name="send" /> Send Siva a message
        </button>
      ) : (
        <form className="soc-cform" onSubmit={submit}>
          <input
            ref={nameRef}
            className="soc-cfield"
            name="name"
            value={form.name}
            onChange={set('name')}
            placeholder="Your name"
            aria-label="Your name"
            autoComplete="name"
            maxLength={80}
            required
          />
          <input
            className="soc-cfield"
            type="email"
            name="email"
            value={form.email}
            onChange={set('email')}
            placeholder="Your email"
            aria-label="Your email"
            autoComplete="email"
            maxLength={120}
            required
          />
          <textarea
            className="soc-cfield"
            name="message"
            value={form.message}
            onChange={set('message')}
            placeholder="What would you like to talk about?"
            aria-label="Your message"
            rows={3}
            maxLength={2000}
            required
          />
          <input
            className="soc-hp"
            type="text"
            name="_gotcha"
            value={form._gotcha}
            onChange={set('_gotcha')}
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
          />
          {status === 'error' && (
            <p className="soc-contact-err" role="alert">Couldn&apos;t send that. Try again, or use a button above.</p>
          )}
          <div className="soc-cform-row">
            <button type="button" className="soc-cform-cancel" onClick={() => { setFormOpen(false); setStatus('idle') }}>
              Cancel
            </button>
            <button type="submit" className="soc-cform-send" disabled={status === 'sending'}>
              {status === 'sending' ? 'Sending…' : <><Icon name="send" /> Send</>}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
