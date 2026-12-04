import { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'

export default function BackToTop({ hidden = false }) {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const onScroll = () => setVisible(window.scrollY > 400)
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  const scrollUp = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return (
    <AnimatePresence>
      {visible && !hidden && (
        <motion.button
          initial={{ opacity: 0, y: 20, scale: 0.8 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.8 }}
          transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
          onClick={scrollUp}
          whileHover={{ y: -4, boxShadow: '0 8px 28px rgba(167,139,250,0.4)' }}
          whileTap={{ scale: 0.9 }}
          style={{
            position: 'fixed',
            // Centred just above the AI Assistant's character and its text
            // ring, which reaches about 1.2× its size up (chat/ChatBot.css).
            bottom: 'calc(var(--soc-size, 139px) * 1.2 + 12px)',
            left: 'calc(var(--soc-edge, 24px) + var(--soc-size, 139px) / 2 - 21px)',
            zIndex: 80,
            width: 42,
            height: 42,
            borderRadius: '50%',
            border: '1px solid var(--accent-border)',
            background: 'var(--card-bg)',
            color: 'var(--accent)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
            boxShadow: '0 4px 16px rgba(0,0,0,0.15)',
            backdropFilter: 'blur(8px)',
          }}
          aria-label="Back to top"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 19V5M5 12l7-7 7 7" />
          </svg>
        </motion.button>
      )}
    </AnimatePresence>
  )
}
