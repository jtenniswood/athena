// The pinned renderer registers pane contributions, plugins, routing, and
// overlay bindings while its controller module is evaluated. Athena uses those
// registrations without mounting the desktop controller. Keep this dependency
// behind startBrowserHost, after bridge installation and profile restoration.
import '../../../desktop/src/app/contrib/controller'

import { SIDEBAR_NAV_PREFS_AREA, type SidebarNavPrefsContribution } from '@hermes/plugin-sdk'
import { registry } from '@/contrib/registry'

// The browser shell provides these destinations through its own controls.
registry.register({
  area: SIDEBAR_NAV_PREFS_AREA,
  id: 'athena:sidebar-nav',
  data: { hide: ['new-session', 'skills', 'messaging', 'artifacts', 'inbox', 'cron'] } satisfies SidebarNavPrefsContribution
})
