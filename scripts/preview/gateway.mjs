import { createServer } from 'node:http'
import { WebSocketServer } from 'ws'
import { fileURLToPath } from 'node:url'
import { createFaultControls } from './faults.mjs'
import { createPreviewConfig } from './config.mjs'

/** Deterministic review backend. No model provider, external API or real user data. */
export function createPreviewGateway({ log = () => {}, delay = 95, strict = false } = {}) {
  const controls = createFaultControls()
  const now = () => Math.floor(Date.now() / 1000)
  // Match the pinned renderer's REQUIRED_BACKEND_CONTRACT. A stale fixture
  // otherwise produces a persistent upgrade notice that blocks phone controls.
  const info = { desktop_contract: 8, model: 'hermes-preview', provider: 'custom', version: 'synthetic-preview-v1', cwd: '/workspace', tools: {}, skills: [], reasoning_effort: 'medium' }
  const modelOptions = { model: info.model, provider: 'custom', providers: [{ slug: 'custom', name: 'Preview', models: [info.model], authenticated: true, is_current: true, capabilities: { [info.model]: { fast: false, reasoning: false } } }] }
  const profiles = [
    { name: 'default', display_name: 'Hermes', description: 'Your everyday assistant', is_default: true, model: info.model },
    { name: 'research', display_name: 'Research', description: 'Explore questions and connect ideas', model: info.model },
    { name: 'writer', display_name: 'Writer', description: 'Shape rough notes into clear writing', model: info.model }
  ]
  const skills = [{ name: 'preview-planning', category: 'Productivity', description: 'A synthetic planning skill for interface review.', enabled: true, provenance: 'bundled' }]
  const toolsets = [{ name: 'preview', label: 'Preview tools', description: 'Synthetic tools; no external services are called.', enabled: true, configured: true, tools: ['preview_note'] }]
  const platforms = [{ id: 'discord', name: 'Discord', description: 'Synthetic preview only. No external messages are sent.', docs_url: '', enabled: false, configured: true, env_vars: [], gateway_running: true, state: 'disabled' }]
  const config = createPreviewConfig(profiles, info.model)
  const sessions = new Map(), messages = new Map(), timers = new Map(), inflight = new Map(), clients = new Set()
  let count = 0
  function addSession(id, title, profile = 'default', text = '') {
    const rows = text ? [{ id: `${id}-u`, role: 'user', content: 'Help me make a thoughtful plan.', timestamp: now() - 60 }, { id: `${id}-a`, role: 'assistant', content: text, timestamp: now() - 40 }] : []
    const session = { id, title, profile, source: 'desktop', created_at: now() - 3600, started_at: now() - 3600, last_active: now(), ended_at: null, is_active: false, model: info.model, message_count: rows.length, input_tokens: 48, output_tokens: 120, cwd: '/workspace', hidden: title === 'Bot Chat' }
    sessions.set(id, session); messages.set(id, rows); return session
  }
  addSession('preview-week', 'Plan a calmer working week', 'default', '## A little more room to think\n\nStart with three things that matter most this week. Give each one a clear block of time, and leave some space between meetings.\n\n- **Monday:** choose priorities and protect focus time.\n- **Midweek:** check what changed and adjust.\n- **Friday:** close loose ends and write down what worked.\n\nWhat would you like to make more time for?')
  addSession('preview-idea', 'Explore a product idea', 'default', 'A useful starting point is one person, one problem, and one small experiment. Tell me what you have in mind and we can turn it into a testable idea.')
  addSession('preview-research', 'Bot Chat', 'research', 'I can help you investigate a question, compare approaches, and organize your findings. What are you curious about?')
  addSession('preview-writer', 'Bot Chat', 'writer', 'Bring a rough outline or a first draft. We can work on its structure, clarity, and voice together.')
  const roster = () => profiles.map(profile => ({ ...profile, running: false, session_count: 1, canonical_session: profile.name === 'default' ? null : sessions.get(`preview-${profile.name}`), last_session: profile.name === 'default' ? sessions.get('preview-week') : sessions.get(`preview-${profile.name}`) }))
  const page = (profile = 'all', all = false, archived = 'exclude') => {
    const rows = [...sessions.values()].filter(row => (archived === 'include' || Boolean(row.archived) === (archived === 'only')) && (all || !row.hidden) && (profile === 'all' || row.profile === profile))
    return { sessions: rows, total: rows.length, has_more: false, limit: 40, offset: 0 }
  }
  function event(type, id, payload = {}) {
    const frame = JSON.stringify({ jsonrpc: '2.0', method: 'event', params: { type, session_id: id, payload, timestamp: Date.now() } })
    for (const client of clients) if (client.readyState === 1) client.send(frame)
  }
  function snapshot(id) {
    const session = sessions.get(id) || addSession(id, 'New conversation')
    return { session_id: id, revision: session.revision || 0, execution_generation: 0,
      resumed: id, stored_session_id: id, messages: messages.get(id), message_count: messages.get(id).length,
      info: { ...info, profile: session.profile }, running: timers.has(id), pending_approval: null, open_requests: [], inflight: inflight.get(id) || null }
  }
  function complete(id, status = 'complete', text = '') {
    clearInterval(timers.get(id)); timers.delete(id)
    inflight.delete(id)
    if (text) messages.get(id)?.push({ id: `${id}-${Date.now()}`, role: 'assistant', content: text, timestamp: now() })
    const session = sessions.get(id)
    if (session) { session.is_active = false; session.message_count = messages.get(id).length }
    event('message.complete', id, { text, status, usage: { input_tokens: 48, output_tokens: 75 } })
    event('sessions.changed', null, {})
  }
  function rpc(method, params = {}, profile = 'default') {
    log('RPC', method)
    const id = params.session_id || params.id
    if (method === 'session.control.read') return { control: { goal: null, loop: null, heartbeat: null, revision: '', updated_at: 0 } }
    if (method === 'model.options') return modelOptions
    if (method === 'setup.status') return { provider_configured: true, ready: true, inference_provider: 'custom' }
    if (method === 'setup.runtime_check') return { ok: true, provider: 'custom', model: info.model, source: 'config' }
    if (method === 'session.active_list') return { sessions: [...sessions.values()].filter(s => s.is_active) }
    if (method === 'llm.oneshot' && params.task === 'title_generation' && !params.session_id &&
        typeof params.instructions === 'string' && typeof params.input === 'string' && params.max_tokens === 160) {
      return { text: 'Develop a thoughtful plan with clear priorities and a small experiment to test the idea.' }
    }
    if (method === 'commands.catalog') return { commands: [] }
    if (method === 'mcp.servers.status') return { servers: [] }
    if (method === 'plugins.manage' && params.action === 'list') return { plugins: [] }
    if (method === 'ping' || method === 'gateway.ping') return { pong: true }
    // Optional probes from the pinned renderer, with explicit synthetic support.
    if (method === 'client.capabilities') return { declines_not_shown: true }
    if (method === 'groups.capabilities') return { driver: false, persistent_process: false }
    if (method === 'groups.list') return { rooms: [], next_offset: null }
    if (method === 'inbox.list') return { items: [], unread_count: 0 }
    if (method === 'i18n.languages') return []
    if (method === 'shared_metrics.status') return { decided: true, enabled: false, send: false }
    if (method === 'shared_metrics.slash_command' && typeof params.command === 'string' && /^[a-z][a-z0-9_-]*$/.test(params.command) && (params.session_id == null || sessions.has(params.session_id))) return { ok: true }
    if (method === 'bot_relay.roster.sync' && Array.isArray(params.agents)) return { ok: true }
    if (method === 'billing.state' || method === 'subscription.state') throw new Error('Billing is unavailable in the synthetic gateway')
    const configProfile = params.profile || profile
    if (method === 'config.set' && ['approvals.mode', 'approval_mode', 'display.in_app_tips', 'display.in_app_tours', 'display.message_reactions'].includes(params.key)) return config.set(configProfile, params.key, params.value)
    if (method === 'config.get' && ['approvals.mode', 'approval_mode'].includes(params.key)) return { value: config.read(configProfile).approvals.mode }
    if (method === 'config.get' && params.key === 'busy') return { value: config.read(configProfile).display.busy_input_mode ?? 'queue' }
    if (method === 'config.get' && params.key === 'full') return { config: config.read(configProfile) }
    // Explicit optional startup probes from the pinned renderer. These have no
    // provider, running process, local pet, or speech service in the fixture.
    if (method === 'free_tier.status') return { has_guest: false, enabled: false, available: false }
    if (method === 'wake.status') return { available: false, enabled: false, listening: false }
    if (method === 'pet.info' || method === 'pet.info.meta') return { enabled: false, active: '', spritesheet: null }
    if (method === 'subagent.list') return { subagents: [] }
    if (method === 'bot_delivery.list') return { deliveries: [] }
    if (method === 'subagent.roster') return { sessions: [] }
    if (method === 'approval.pending' && sessions.has(params.session_id)) return { approvals: [] }
    if (method === 'process.list') return { processes: [] }
    if (method === 'complete.path') return { items: [] }
    if (method === 'complete.slash' && typeof params.text === 'string' && params.text.startsWith('/')) return { items: [], replace_from: 1 }
    if (method === 'profiles.set_asset' && params.asset === 'avatar') return { ok: true }
    if (method === 'image.generate') throw new Error('Image generation is unavailable in the synthetic gateway')
    if (method === 'profiles.list') return { profiles: roster(), bot_mode_protocol: true }
    if (method === 'profiles.configure' && params.name === 'default' && Object.keys(params.ui_meta || {}).length === 1 && params.ui_meta['hermes-bots-groups']) {
      const snapshot = params.ui_meta['hermes-bots-groups']
      if (snapshot.version !== 3 || !snapshot.rooms || typeof snapshot.rooms !== 'object' || Array.isArray(snapshot.rooms)) throw new Error('Invalid group room projection')
      const owner = profiles.find(item => item.name === 'default')
      owner.ui_meta = { ...owner.ui_meta, 'hermes-bots-groups': structuredClone(snapshot) }
      return { applied: { ui_meta: true } }
    }
    if (method === 'profiles.configure' && Object.keys(params.ui_meta || {}).length === 1 && params.ui_meta['hermes-bots']) {
      const owner = profiles.find(item => item.name === params.name)
      const metadata = params.ui_meta['hermes-bots']
      if (!owner || typeof metadata !== 'object' || Array.isArray(metadata)) throw new Error('Invalid Bot metadata')
      if ('groups' in metadata && (!Array.isArray(metadata.groups) || metadata.groups.some(group => typeof group !== 'string'))) throw new Error('Invalid Bot group membership')
      if (Object.keys(metadata).some(key => !['groups', 'group', 'pinned', 'hidden', 'sectionId'].includes(key)) ||
        ['pinned', 'hidden'].some(key => key in metadata && typeof metadata[key] !== 'boolean') ||
        ['group', 'sectionId'].some(key => key in metadata && metadata[key] !== null && typeof metadata[key] !== 'string')) throw new Error('Invalid Bot metadata')
      owner.ui_meta = { ...owner.ui_meta, 'hermes-bots': structuredClone(metadata) }
      return { applied: { ui_meta: true } }
    }
    if (method === 'session.list') {
      if (params.limit !== undefined && (!Number.isInteger(params.limit) || params.limit < 1 || params.limit > 200)) {
        throw Object.assign(new Error('invalid_params'), { code: 4001 })
      }
      if (params.title !== undefined) {
        const targetProfile = params.profile || profile
        const match = [...sessions.values()].find(row => row.profile === targetProfile && row.title === params.title && !row.archived)
        return { sessions: match ? [{ ...match, resolved_id: match.resolved_id || match.id }] : [], scope: 'stored' }
      }
      return page(params.profile || 'all', true)
    }
    if (method === 'session.info') {
      const session = sessions.get(id)
      if (!session) throw Object.assign(new Error('Session not found'), { code: 4001 })
      return session
    }
    if (method === 'session.resume' || method === 'session.activate') return snapshot(id)
    if (method === 'session.worktrees' && sessions.has(params.session_id)) return { worktrees: [] }
    if (method === 'session.usage') return { calls: 1, input: 48, output: 120, total: 168 }
    if (method === 'session.context_breakdown') return { context_used: 168, context_max: 128000, context_estimated: true, categories: [] }
    if (method === 'projects.tree') return { projects: [], active_id: null, scoped_session_ids: [] }
    if (method === 'session.create') {
      const session = addSession(`preview-new-${++count}`, params.title || 'New conversation', params.profile || profile)
      event('sessions.changed', null, {})
      return { session_id: session.id, stored_session_id: session.id, info, ...session, messages: [] }
    }
    if (method === 'model.info') return { ...info, model: info.model, provider: 'custom' }
    if (method === 'profiles.get') return { ...profiles.find(p => p.name === params.name), config: config.read(params.name) }
    if (method === 'pet.gallery') return { enabled: false, active: '', pets: [] }
    if (method === 'prompt.submit') {
      if (!sessions.has(id)) addSession(id, 'New conversation', profile)
      messages.get(id).push({ id: `${id}-${Date.now()}`, role: 'user', content: params.text || '', timestamp: now() })
      const session = sessions.get(id); session.is_active = true; session.last_active = now()
      if (session.title === 'New conversation') session.title = (params.text || 'New conversation').slice(0, 48)
      const text = 'This is a synthetic response for the interface preview. Your message reached the shared Hermes chat engine and its normal streaming flow.\n\nTry reopening this conversation, switching between Sessions and Bots, or changing the Experience after this response finishes. No external model was called.'
      const parts = text.match(/.{1,9}|\n/g) || [text]
      const turn = { user: params.text || '', assistant: '', streaming: true }
      inflight.set(id, turn)
      let index = 0, sent = ''
      setTimeout(() => event('message.start', id, { role: 'assistant' }), 20)
      const timer = setInterval(() => {
        if (index >= parts.length) { complete(id, 'complete', sent); return }
        const piece = parts[index++]; sent += piece; turn.assistant = sent; event('message.delta', id, { text: piece })
      }, delay)
      timers.set(id, timer)
      return { status: 'started', session_id: id, submission_id: params.submission_id,
        admission_id: params.input_id || params.submission_id || `preview-admission-${id}`,
        ref: { session_id: id, profile: sessions.get(id).profile } }
    }
    if (method === 'session.redirect') {
      if (!timers.has(id)) return { status: 'rejected', text: params.text }
      messages.get(id).push({ id: `${id}-correction-${Date.now()}`, role: 'user', content: params.text, display_kind: 'steer', timestamp: now() })
      return { status: 'redirected', text: params.text }
    }
    if (/cancel|interrupt/.test(method)) { complete(id, 'interrupted', 'Response cancelled.'); return { ok: true } }
    if (method === 'file.attach') {
      if (!sessions.has(id) || !params.name || !params.data_url) throw new Error('File attachment requires a session, name, and bytes')
      return { attached: true, ref_text: `@file:/workspace/${params.name}`, path: `/workspace/${params.name}` }
    }
    if (method === 'session.attach') return { ok: true, path: `/workspace/${params.filename || 'attachment'}` }
    if (['session.title', 'session.rename'].includes(method) && sessions.has(id)) { sessions.get(id).title = params.title; return { ok: true, title: params.title } }
    if (method === 'session.close') return { ok: true }
    if (method === 'events.replay') return { events: [], cursor: 0 }
    if (strict) return controls.unknown({ transport: 'rpc', method, params, profile })
    if (method.includes('list')) return { items: [], sessions: [], skills: [], jobs: [], tools: [] }
    return { ok: true }
  }
  const uploads = new Map()
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://fixture'), pathname = url.pathname
    log(req.method, pathname)
    const parts = []; for await (const part of req) parts.push(part)
    const bytes = Buffer.concat(parts), body = bytes.toString('utf8')
    let parsed = {}; try { parsed = JSON.parse(body || '{}') } catch { /* Text/multipart attachments are accepted by this fixture. */ }
    const send = (data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)) }
    try {
      await controls.before({ transport: 'http', method: req.method, path: pathname, query: Object.fromEntries(url.searchParams), body: parsed })
      if (pathname === '/api/status') return send({ status: 'ok', auth_required: false, version: info.version, profile: 'default', desktop_contract: info.desktop_contract })
      if (pathname === '/api/hermes/update/check') return send({ install_method: 'synthetic', current_version: info.version, behind: 0, update_available: false, can_apply: false, update_command: null, message: null, commits: [] })
      if (req.method === 'GET' && pathname === '/api/config/defaults') return send(config.defaults())
      if (req.method === 'GET' && pathname === '/api/config/schema') return send(config.schema())
      if (req.method === 'GET' && pathname === '/api/config') return send(config.read(url.searchParams.get('profile') || 'default', url.searchParams.get('include_defaults') !== 'false'))
      if (req.method === 'PUT' && pathname === '/api/config') return send(config.write(parsed.profile || url.searchParams.get('profile') || 'default', parsed.config))
      if (req.method === 'GET' && pathname === '/api/actions/hermes-update/status') return send({ name: 'hermes-update', running: false, pid: null, exit_code: null, lines: [] })
      if (req.method === 'GET' && pathname === '/api/config/issues') return send({ issues: [] })
      if (req.method === 'GET' && pathname === '/api/env') return send({})
      if (pathname === '/api/audio/voice-live/status') return send({ mode: 'chained', available: false, reason: 'Synthetic fixture has no voice service', model: '', voice: '' })
      if (pathname === '/api/audio/elevenlabs/voices') return send({ voices: [] })
      if (pathname === '/api/fs/default-cwd') return send({ branch: '', cwd: '/workspace' })
      if (pathname === '/api/git/worktrees') return send({ worktrees: [] })
      if (pathname === '/api/profiles/projects/tree') return send({ projects: [], active_id: null, scoped_session_ids: [] })
      if (pathname === '/api/mcp/catalog') return send({ entries: [], diagnostics: [] })
      if (pathname === '/api/git/status') return send({ is_repo: false, files: [], branch: '' })
      if (req.method === 'GET' && pathname === '/api/git/review/rev-parse') return send({ sha: null })
      if (/^\/api\/sessions\/[^/]+\/timeline$/.test(pathname)) return send({ events: [], has_more: false })
      if (pathname === '/auth/me' || pathname === '/api/auth/me') return send({ authenticated: true, user_id: 'preview-user', provider: 'preview', org_id: '' })
      if (pathname === '/api/webapp/socket-ticket' || pathname === '/auth/ws-ticket' || pathname === '/api/auth/ws-ticket') return send({ ticket: `preview-${Date.now()}` })
      if (pathname === '/auth/logout') return send({ ok: true })
      if (pathname === '/login') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<p>Synthetic gateway: signed in. You can close this window.</p>') }
      if (pathname === '/api/profiles/sessions/sidebar') return send({ recents: page(url.searchParams.get('recents_profile') || 'all'), cron: page('none'), messaging: page('none') })
      if (pathname === '/api/sessions' || pathname === '/api/profiles/sessions') return send(page(url.searchParams.get('profile') || 'all', false, url.searchParams.get('archived') || 'exclude'))
      // This fixture models the legacy REST gateway, which has no mutation
      // snapshots. A route-level 404 selects the renderer's legacy write path.
      if (/^\/api\/sessions\/[^/]+\/mutation-snapshot$/.test(pathname)) return send({ error: 'No such API endpoint' }, 404)
      const match = /^\/api\/sessions\/([^/]+)(\/messages)?$/.exec(pathname)
      if (match) {
        const id = decodeURIComponent(match[1])
        if (req.method === 'DELETE') { sessions.delete(id); messages.delete(id); return send({ ok: true }) }
        if (req.method === 'PATCH') { Object.assign(sessions.get(id) || {}, parsed); return send({ ok: true }) }
        return send(match[2] ? { session_id: id, messages: messages.get(id) || [], profile: sessions.get(id)?.profile } : sessions.get(id) || {})
      }
      if (pathname === '/api/profiles') return send({ profiles: profiles.map(p => ({ ...p, is_active: p.name === 'default', path: `/workspace/${p.name}`, has_config: true, has_soul: true })) })
      if (pathname === '/api/profile' || pathname === '/api/profiles/active') return send({ profile: 'default', current: 'default' })
      if (pathname === '/api/model/info') return send({ ...info, context_length: 128000, provider_configured: true })
      if (pathname === '/api/model/options') return send(modelOptions)
      if (req.method === 'GET' && pathname === '/api/model/auxiliary') return send({ main: { model: info.model, provider: 'custom' }, tasks: [] })
      if (req.method === 'GET' && pathname === '/api/model/moa') return send({ error: 'Synthetic gateway has no mixture-of-agents presets' }, 501)
      if (pathname === '/api/tools/terminal/backends') return send({ backends: [] })
      if (pathname === '/api/projects') return send({ projects: [], active_id: null })
      if (pathname === '/api/skills') return send(skills)
      if (pathname === '/api/skills/content') return send({ name: 'preview-planning', path: '/workspace/skills/preview-planning/SKILL.md', content: '# Preview planning\n\nChoose three priorities and leave room for changes.' })
      if (pathname === '/api/skills/toggle') { const skill = skills.find(item => item.name === parsed.name); if (skill) skill.enabled = Boolean(parsed.enabled); return send({ ok: Boolean(skill), ...skill }) }
      if (pathname === '/api/skills/hub/official') return send({ skills: [] })
      if (pathname === '/api/tools/toolsets') return send(toolsets)
      if (pathname === '/api/tools/toolsets/preview' && req.method === 'PUT') { toolsets[0].enabled = Boolean(parsed.enabled); return send({ ok: true, ...toolsets[0] }) }
      if (pathname === '/api/tools/toolsets/preview/config') return send({ name: 'preview', providers: [], env_vars: [], configured: true })
      if (pathname === '/api/messaging/platforms') return send({ platforms })
      if (pathname === '/api/messaging/platforms/discord' && req.method === 'PUT') { platforms[0].enabled = Boolean(parsed.enabled); platforms[0].state = platforms[0].enabled ? 'connected' : 'disabled'; return send({ ok: true, platform: 'discord', hot_served: true }) }
      if (pathname === '/api/messaging/platforms/discord/test') return send({ ok: true, message: 'Synthetic preview connection; no external service was contacted.', state: platforms[0].state })
      if (pathname === '/api/pairing') return send({ approved: [], pending: [] })
      if (pathname === '/api/webhooks') return send({ base_url: 'https://preview.invalid', enabled: false, subscriptions: [] })
      if (pathname === '/api/learning/graph') return send({ nodes: [], edges: [], clusters: [], memory: [], stats: {} })
      if (pathname === '/api/cron/jobs') return send([])
      if (pathname === '/api/cron/blueprints') return send({ blueprints: [] })
      if (pathname === '/api/cron/delivery-targets') return send({ targets: [] })
      if (pathname === '/api/cron') return send({ jobs: [] })
      if (req.method === 'POST' && pathname === '/api/chat/file-upload') {
        const form = await new Request('http://fixture', { method: 'POST', headers: { 'content-type': req.headers['content-type'] }, body: bytes }).formData()
        const file = form.get('file')
        if (!file || typeof file === 'string') return send({ detail: 'Missing file' }, 400)
        const path = '/workspace/uploads/' + file.name.replace(/[\\/]/g, '_')
        uploads.set(path, { name: file.name, type: file.type, bytes: Buffer.from(await file.arrayBuffer()) })
        return send({ path })
      }
      if (req.method === 'GET' && pathname === '/api/fs/read-data-url') {
        const file = uploads.get(url.searchParams.get('path'))
        return file ? send({ dataUrl: `data:${file.type || 'application/octet-stream'};base64,${file.bytes.toString('base64')}` }) : send({ detail: 'Missing file' }, 404)
      }
      if (strict) return controls.unknown({ transport: 'http', method: req.method, path: pathname })
      if (pathname.includes('plugins')) return send({ plugins: [] })
      if (pathname.includes('soul')) return send({ content: 'A helpful synthetic assistant for interface review.', exists: true })
      if (pathname.includes('files') || pathname.includes('browse')) return send({ entries: [], files: [], path: '/workspace' })
      if (pathname.includes('toolsets')) return send({ toolsets: [], enabled: [] })
      if (pathname.includes('upload') || pathname.includes('attach')) return send({ ok: true, path: '/workspace/preview-attachment.txt' })
      if (pathname.includes('onboarding')) return send({ complete: true, completed: true, required: false, enabled: false, stage: 'completed' })
      return send({ ok: true, items: [], entries: [], tools: [], providers: [], channels: [], jobs: [], models: [], configured: true })
    } catch (error) { return send({ error: error.message }, error.status || 500) }
  })
  const sockets = new WebSocketServer({ server })
  sockets.on('connection', (client, request) => {
    const profile = new URL(request.url, 'http://fixture').searchParams.get('profile') || 'default'
    clients.add(client)
    client.send(JSON.stringify({ jsonrpc: '2.0', method: 'event', params: { type: 'gateway.ready', payload: { version: info.version, profile, cwd: '/workspace', skin: {}, change_events: true, replay_epoch: 'preview', ...info } } }))
    client.on('close', () => clients.delete(client))
    client.on('message', async data => {
      let message
      try {
        message = JSON.parse(String(data))
        await controls.before({ transport: 'rpc', id: message.id, method: message.method, params: message.params || {}, profile })
        const result = rpc(message.method, message.params, profile)
        if (message.id !== undefined && client.readyState === 1) client.send(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }))
      } catch (error) {
        log('ERROR', error.message)
        if (message?.id !== undefined && client.readyState === 1) client.send(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code: error.code || -32000, message: error.message } }))
      }
    })
  })
  const disconnect = () => { for (const client of clients) client.terminate() }
  return { server, sessions, messages, profiles, controls, disconnect, completeResponse: (id, text) => complete(id, 'complete', text), close: async () => { controls.releaseAll(); for (const timer of timers.values()) clearInterval(timer); disconnect(); sockets.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) } }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const gateway = createPreviewGateway({ log: (method, route) => console.log(method, route) })
  gateway.server.listen(Number(process.env.PORT || 9129), process.env.HOST || '127.0.0.1', () => console.log('Synthetic review gateway ready'))
}
