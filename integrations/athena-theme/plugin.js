import { THEMES_AREA } from '@hermes/plugin-sdk'

const lightColors = {
  background: '#f7f8fa',
  foreground: '#17202b',
  card: '#ffffff',
  cardForeground: '#17202b',
  muted: '#e7ecf2',
  mutedForeground: '#505e70',
  popover: '#ffffff',
  popoverForeground: '#17202b',
  primary: '#265ec4',
  primaryForeground: '#ffffff',
  secondary: '#e7ecf2',
  secondaryForeground: '#253346',
  accent: '#dce8fa',
  accentForeground: '#1f407c',
  border: '#c9d2dd',
  input: '#aab7c7',
  ring: '#265ec4',
  destructive: '#b42332',
  destructiveForeground: '#ffffff',
  sidebarBackground: '#edf0f4',
  userBubble: '#e3ebf7',
}

const darkColors = {
  background: '#11151b',
  foreground: '#edf1f7',
  card: '#1a2029',
  cardForeground: '#edf1f7',
  muted: '#242d39',
  mutedForeground: '#a8b5c7',
  popover: '#202833',
  popoverForeground: '#edf1f7',
  primary: '#8bb5ff',
  primaryForeground: '#101b2d',
  secondary: '#242d39',
  secondaryForeground: '#edf1f7',
  accent: '#283e5e',
  accentForeground: '#e0ebff',
  border: '#344151',
  input: '#4c5a6d',
  ring: '#8bb5ff',
  destructive: '#ff9f9f',
  destructiveForeground: '#301115',
  sidebarBackground: '#161c24',
  userBubble: '#22324a',
}

// Hermes owns the responsive layout and applies this stylesheet with the theme.
const customCSS = `
  :root[data-hermes-theme='athena'][data-shell='portal'] {
    --portal-font-body: var(--dt-font-sans);
    --portal-sidebar-row-selected: color-mix(in srgb, var(--theme-primary) 16%, transparent);
    --portal-sidebar-chat-radius: .5rem;
  }

  :root[data-hermes-theme='athena'][data-shell='portal']:not([data-portal-accent]) {
    --portal-raw-accent: var(--theme-primary);
    --portal-raw-accent-on: var(--dt-primary-foreground);
    --portal-raw-accent-ink-light: var(--theme-primary);
    --portal-raw-accent-ink-dark: var(--theme-primary);
  }

  :root[data-hermes-theme='athena'][data-shell='portal']
    :is([data-slot='aui_thread-content'], [data-room-transcript]) {
    --portal-conversation-fill: var(--theme-bubble-seed);
  }

  :root[data-hermes-theme='athena'][data-shell='portal'] [data-redesigned-composer] {
    --portal-spectrum-red: var(--portal-surface-brand);
    --portal-spectrum-yellow: var(--portal-surface-brand);
  }

  :root[data-hermes-theme='athena'][data-shell='portal'] [data-portal-composer] {
    --portal-composer-fill: var(--theme-elevated-seed);
    --portal-stroke-hairline: var(--dt-border);
    --portal-stroke-control: var(--dt-input);
    --portal-stroke-field: var(--dt-composer-ring);
  }

  @media (min-width: 1024px) {
    :root[data-hermes-theme='athena'][data-shell='portal']:not([data-portal-reading-width]) {
      --portal-column-conversation: 52rem;
    }
  }
`

const theme = {
  name: 'athena',
  label: 'Athena',
  description: 'Slate surfaces and blue accents for the Hermes workspace.',
  colors: lightColors,
  darkColors,
  typography: {
    fontSans: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  },
  customCSS,
}

export default {
  id: 'athena-theme',
  name: 'Athena Theme',
  register(ctx) {
    ctx.register({ id: 'athena', area: THEMES_AREA, data: theme })
  },
}
