import { THEMES_AREA } from '@hermes/plugin-sdk'

// The Webapp loads the theme as one file. This is the 64 px version of public/athena.png.
const railLogo = 'data:image/png;base64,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'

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

  :root[data-hermes-theme='athena'][data-shell='portal'] [data-slot='global-nav-badge'] {
    background-color: transparent;
    background-image: url("${railLogo}");
    background-position: center;
    background-repeat: no-repeat;
    background-size: contain;
  }

  :root[data-hermes-theme='athena'][data-shell='portal'] [data-slot='global-nav-badge'] .portal-nav-wing-glyph {
    display: none;
  }

  :root[data-hermes-theme='athena'][data-shell='portal'] .portal-sidebar [data-slot='new-session-split'] {
    display: none;
  }

  @media (hover: none), (pointer: coarse) {
    :root[data-hermes-theme='athena'][data-shell='portal'] .portal-sidebar .portal-agent-new {
      display: inline-flex;
      width: var(--portal-touch-target);
      height: var(--portal-touch-target);
      opacity: 1;
    }
  }

  :root[data-hermes-theme='athena'][data-shell='portal'] [data-slot='agent-section'] > .portal-section-header .portal-section-count {
    display: none;
  }

  /* Keep the real Hermes actions and their popovers. When one expanded device is
     listed, the section header serves as its toolbar and the agent list still scrolls. */
  :root[data-hermes-theme='athena'][data-shell='portal']
    [data-slot='agent-section']:has(> .portal-section-body > .portal-section-scroll > [data-slot='gateway-group']:only-child[data-open='true']) {
    --athena-device-action-size: 1.75rem;
    --athena-agent-heading-size: var(--portal-sidebar-label-line);
    --athena-device-action-space: calc(2 * var(--athena-device-action-size) + var(--portal-device-heading-gap));

    position: relative;

    @media (hover: none), (pointer: coarse) {
      &:is([data-hermes-desktop-host='browser'] *) {
        --athena-device-action-size: var(--portal-touch-target);
        --athena-agent-heading-size: var(--portal-touch-target);
      }
    }

    > .portal-section-header {
      padding-inline-end: calc(0.5rem + var(--athena-device-action-space));
    }

    > .portal-section-body > .portal-section-scroll {
      /* The absolutely positioned toolbar belongs to the section, outside this scrolling mask. */
      mask-image: none;
    }

    > .portal-section-body > .portal-section-scroll > [data-slot='gateway-group'] {
      position: static;
      background: none;
    }

    > .portal-section-body [data-slot='gateway-heading'] {
      position: absolute;
      inset-block-start: calc(var(--portal-sidebar-label-top) + (var(--athena-agent-heading-size) - var(--athena-device-action-size)) / 2);
      inset-inline-end: 0.25rem;
      gap: var(--portal-device-heading-gap);
      margin: 0;
      padding: 0;
      background: none;
    }

    > .portal-section-body [data-slot='gateway-heading'] > :is(.portal-machine-row, .portal-device-caret),
    > .portal-section-body .portal-status-value {
      display: none;
    }

    > .portal-section-body :is(.portal-machine-status, .portal-status-more, .portal-device-add) {
      width: var(--athena-device-action-size);
      height: var(--athena-device-action-size);
    }

    > .portal-section-body .portal-status-more {
      color: var(--portal-sidebar-label);
      opacity: 1;
    }

    > .portal-section-body .portal-device-add {
      margin-block: 0;
    }

    /* Agents can still fold. Keep only the device toolbar available when it does,
       and suppress the extra New agent button Hermes adds to a folded section. */
    &[data-open='false'] {
      > .portal-section-header > .portal-section-action:has([data-pixel-icon='plus']) {
        display: none;
      }

      > .portal-section-body[hidden] > .portal-section-scroll {
        display: contents;
      }

      > .portal-section-body :is(.portal-machine-agents-clip, .portal-hidden-agents) {
        display: none;
      }
    }
  }

  /* Match Tailwind preflight's layer for its !important [hidden] rule. */
  @layer base {
    :root[data-hermes-theme='athena'][data-shell='portal']
      [data-slot='agent-section'][data-open='false']:has(> .portal-section-body > .portal-section-scroll > [data-slot='gateway-group']:only-child[data-open='true'])
      > .portal-section-body[hidden] {
      display: contents !important;
    }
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
