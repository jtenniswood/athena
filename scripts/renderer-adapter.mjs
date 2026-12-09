import { createRequire } from 'node:module'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import ts from 'typescript'
import { repositoryRoot } from './renderer.mjs'
import { rendererAliases, compatibilityAliases } from './aliases.mjs'
import { loadRegistry, checkGeneratedRegistryFiles, verifyInstalledInputs } from './compatibility-registry.mjs'

// Evaluate only wrapper-owned build adapters. Renderer modules are never run
// to construct this graph, and their fetched source directories stay untouched.
export function createBuildModuleLoader() {
  const cache = new Map()
  const load = file => {
    if (cache.has(file)) return cache.get(file)
    const exports = {}, module = { exports }
    cache.set(file, exports)
    const require = createRequire(file)
    const context = vm.createContext({ exports, module, console, process, Buffer, URL,
      __filename: file, __dirname: path.dirname(file), require: specifier => {
        if (specifier.startsWith('.')) {
          const target = path.resolve(path.dirname(file), specifier)
          if (target.endsWith('.ts')) return load(target)
          if (!path.extname(target) && existsSync(target + '.ts')) return load(target + '.ts')
          if (target.endsWith('.json')) return JSON.parse(readFileSync(target, 'utf8'))
        }
        return require(specifier)
      }
    })
    const source = ts.transpileModule(readFileSync(file, 'utf8'), {
      fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true }
    }).outputText
    vm.runInContext(source, context, { filename: file })
    return module.exports
  }
  return { load, files: () => [...cache.keys()] }
}

export function adapterAliases(root, env = process.env) {
  const compatibility = compatibilityAliases(root, env)
  return [
    ...compatibility.filter(alias => alias.find === '@/debug/dev-only'),
    ...rendererAliases(root),
    ...compatibility.filter(alias => alias.find !== '@/debug/dev-only')
  ]
}

/** One ordered source graph and replacement policy for TypeScript and Vite. */
export function createRendererAdapter(root = path.join(repositoryRoot, 'apps/web-desktop')) {
  const registry = loadRegistry(path.resolve(root, '../..'))
  checkGeneratedRegistryFiles(registry, path.resolve(root, '../..'))
  verifyInstalledInputs(registry, path.resolve(root, '../..'))
  const loader = createBuildModuleLoader()
  const definitions = ['athena-branding.ts', 'browser-plugin.ts', 'transforms.ts']
    .map(file => path.join(root, 'build/renderer', file))
  const [branding, browser, renderer] = definitions.map(loader.load)
  const stages = [
    { checked: branding.athenaBranding() },
    { checked: browser.browserPlugin(root), preview: (code, id) => browser.previewBrowserTransform(code, id, root, 20) },
    { checked: renderer.rendererCompatibilityPlugin(path.resolve(root, '../desktop/src')), preview: renderer.previewRendererTransform },
    { checked: browser.browserActivityNotificationsPlugin(root), preview: (code, id) => browser.previewBrowserTransform(code, id, root, 40) }
  ]
  const aliases = adapterAliases(root)
  const roots = ['desktop', 'shared'].map(name => ({
    actual: realpathSync(path.resolve(root, '..', name)), logical: path.resolve(root, '..', name)
  }))
  const logicalId = file => {
    const normalized = file.replaceAll('\\', '/').split('?')[0]
    const alias = roots.find(root => normalized.startsWith(root.actual + '/'))
    return alias ? alias.logical + normalized.slice(alias.actual.length) : normalized
  }
  // Index the reviewed policy once per adapter. A module can have several
  // ordered replacements with different importer scopes.
  const virtualModules = new Map(registry.filter(entry => entry.kind === 'virtual-module')
    .map(entry => [entry.specifier, path.resolve(root, '../desktop/src', entry.module)]))
  const replacements = Map.groupBy(
    registry.filter(entry => entry.kind === 'replacement').sort((a, b) => a.order - b.order),
    entry => entry.module
  )
  const virtual = specifier => virtualModules.get(specifier) ?? null
  const replacement = (id, importer) => {
    const resolved = logicalId(id)
    const prefix = '/desktop/src/'
    const start = resolved.lastIndexOf(prefix)
    if (start < 0) return id
    const candidates = replacements.get(resolved.slice(start + prefix.length))
    if (!candidates) return id

    const owner = importer ? logicalId(importer) : ''
    const entry = candidates.find(entry =>
      (!entry.importers || entry.importers.some(module => owner.endsWith(prefix + module))) &&
      !entry.bypassImporters?.some(suffix => owner.endsWith(suffix)))
    return entry ? path.resolve(root, entry.replacement) : id
  }
  const alias = specifier => {
    for (const entry of aliases) {
      if (typeof entry.find === 'string' && entry.find === specifier) return entry.replacement
      if (entry.find instanceof RegExp && entry.find.test(specifier)) return specifier.replace(entry.find, entry.replacement)
    }
    return specifier
  }
  const transform = (source, file, preview = false) => {
    const id = logicalId(file)
    let code = source
    for (const { checked, preview: inspect } of stages) {
      const result = (preview && inspect ? inspect : checked.transform)?.(code, id)
      if (result) {
        const output = typeof result === 'string' ? result : result.code
        if (typeof output !== 'string') throw new Error(`Adapter stage must produce synchronous source: ${checked.name}`)
        code = output
      }
    }
    return code
  }
  return { root, registry, definitions: loader.files(), stages: stages.map(stage => stage.checked), aliases, logicalId, virtual, replacement, alias, transform,
    previewTransform: (source, file) => transform(source, file, true) }
}

export function rendererAdapterPlugin(root) {
  const adapter = createRendererAdapter(root)
  return {
    name: 'athena:renderer-adapter', enforce: 'pre',
    buildStart() {
      const repository = path.resolve(root, '../..')
      checkGeneratedRegistryFiles(adapter.registry, repository)
      verifyInstalledInputs(adapter.registry, repository)
      for (const stage of adapter.stages) stage.buildStart?.call(this)
    },
    async resolveId(source, importer) {
      const virtual = adapter.virtual(source)
      if (virtual) return virtual
      const resolved = await this.resolve(source, importer, { skipSelf: true })
      if (!resolved) return null
      const replacement = adapter.replacement(resolved.id, importer)
      return replacement === resolved.id ? null : replacement
    },
    transform(code, id) {
      const output = adapter.transform(code, id)
      return output === code ? null : { code: output, map: null }
    },
    configureServer(server) {
      const watched = [...adapter.definitions, path.join(root, 'build/renderer/compatibility-registry.json')]
      server.watcher.add(watched)
      server.watcher.on('change', file => { if (watched.includes(file)) void server.restart() })
    }
  }
}
