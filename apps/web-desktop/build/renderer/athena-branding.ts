import type { Plugin } from 'vite'

const WING_IMPORT = "import { Wing } from './wing'"
const WING = '<Wing className="mb-3" />'
const INTRO_BODY = 'const body = bodies?.[Math.abs(rotationSeed) % bodies.length] ?? copy.body'

/** Apply Athena's browser-only name and fixed empty-chat tagline upstream. */
export function athenaBranding(): Plugin {
  return {
    name: 'athena:empty-chat-branding',
    enforce: 'pre',
    transform(code, id) {
      const normalized = id.replaceAll('\\', '/').split('?')[0]
      if (!normalized.endsWith('/desktop/src/components/chat/intro.tsx')) return null
      if (code.split(WING_IMPORT).length !== 2 || code.split(WING).length !== 2 || code.split(INTRO_BODY).length !== 2) {
        throw new Error('Athena intro branding contract changed in the pinned renderer')
      }
      return {
        code: code
          .replace(WING_IMPORT, "import { Wordmark } from './wordmark'")
          .replace(WING, '<Wordmark className="mb-1" text="ATHENA" />')
          .replace(INTRO_BODY, "const body = 'Athena for Hermes Agent'"),
        map: null
      }
    }
  }
}
