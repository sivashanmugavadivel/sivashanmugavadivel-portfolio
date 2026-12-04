/* The words SIVA's AI Assistant uses, shared by the chat and its greeting. */

export const TITLE = "SIVA's AI Assistant"

// Text on the ring that turns around the character. The letter spacing is
// worked out so it fills the circle exactly, whatever its length.
export const RING_TEXT = "SIVA'S AI ASSISTANT ✦ ASK ME ANYTHING ✦ TAP TO CHAT ✦ "

// Questions the Worker's knowledge base can answer well: the list behind the
// bulb button, and the source of the quick chips above the message box.
export const QUESTIONS = [
  "What's Siva's industrial automation experience?",
  'Which PLCs and tools has he worked with?',
  "What's his software development stack?",
  'What projects has Siva built?',
  'How can I work with Siva?',
  'Tell me something fun about Siva',
]

export function timeOfDay() {
  const hour = new Date().getHours()
  return {
    greeting: hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening',
    icon: hour >= 6 && hour < 18 ? 'sun' : 'moon',
  }
}

export function welcomeText() {
  return `${timeOfDay().greeting}! I'm Siva's AI assistant. Ask me about his work, his projects or how to get in touch.`
}
