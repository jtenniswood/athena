import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { createBuildModuleLoader, createRendererAdapter } from './renderer-adapter.mjs'
import { registryPath, sourceRoots } from './compatibility-registry.mjs'
import { rendererLock, repositoryRoot, verifyRenderer } from './renderer.mjs'

const hash = source => createHash('sha256').update(source).digest('hex')
const inspectable = entry => entry.module && ['renderer', 'shared'].includes(entry.sourceRoot)

/** Export the shared adapter's source output, keeping resolution policies explicit. */
export function inspectRenderer({ entries = [], root = repositoryRoot } = {}) {
  verifyRenderer(root)
  const webRoot = path.join(root, 'apps/web-desktop')
  const adapter = createRendererAdapter(webRoot)
  for (const name of entries) {
    if (!adapter.registry.some(entry => entry.name === name && inspectable(entry))) throw new Error(`No inspectable renderer module for entry: ${name}`)
  }
  const selected = adapter.registry.filter(entry => inspectable(entry) && (!entries.length || entries.includes(entry.name)))
  const targets = [...new Set(selected.map(entry => `${entry.sourceRoot}/${entry.module}`))].sort()
  const files = {}, modules = []
  for (const target of targets) {
    const [sourceRoot, ...parts] = target.split('/'), module = parts.join('/')
    const file = path.join(root, sourceRoots[sourceRoot], module)
    const input = readFileSync(file, 'utf8'), adapted = adapter.transform(input, file)
    const related = adapter.registry.filter(entry => entry.sourceRoot === sourceRoot && entry.module === module)
    const originalFile = `original/${target}`, adaptedFile = `adapted/${target}`
    files[originalFile] = input
    files[adaptedFile] = adapted
    const replacements = related.filter(entry => entry.kind === 'replacement').map(entry => {
      const artifact = `replacements/${entry.replacement}`
      files[artifact] = readFileSync(path.join(webRoot, entry.replacement), 'utf8')
      return { entry: entry.name, source: `apps/web-desktop/${entry.replacement}`, artifact,
        importers: entry.importers ?? null, bypassImporters: entry.bypassImporters ?? [], sha256: hash(files[artifact]) }
    })
    modules.push({ sourceRoot, module, entries: related.map(entry => entry.name), originalFile, adaptedFile,
      originalHash: hash(input), adaptedHash: hash(adapted),
      normalizedAdaptedHash: hash(adapted.replaceAll(webRoot, '<web-root>')), replacements,
      transforms: related.filter(entry => entry.kind.endsWith('transform')).sort((a, b) => a.order - b.order)
        .map(entry => ({ entry: entry.name, owner: entry.owner, order: entry.order, inputHash: entry.inputHash ?? entry.sourceHash, outputHash: entry.outputHash })) })
  }
  return { manifest: {
    version: 1,
    purpose: 'Diagnostic source snapshots. Adapted files are the shared transform output before module replacement resolution; this is not a standalone build or behavioral verification.',
    hashNormalization: 'normalizedAdaptedHash replaces the absolute web application root with <web-root>; artifact hashes cover exact emitted bytes.',
    wrapperRevision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    rendererRevision: rendererLock(root).rev,
    dependencyLockHash: hash(readFileSync(path.join(root, 'pnpm-lock.yaml'))),
    registryHash: hash(readFileSync(path.join(root, registryPath))),
    adapters: [...new Set([path.join(root, 'scripts/renderer-adapter.mjs'), path.join(root, 'scripts/aliases.mjs'), ...adapter.definitions])]
      .sort().map(file => ({ file: path.relative(root, file).replaceAll('\\', '/'), sha256: hash(readFileSync(file)) })),
    modules
  }, files }
}

/** A new directory prevents stale snapshots and never overwrites source or prior evidence. */
export function writeRendererInspection(inspection, output) {
  mkdirSync(output)
  for (const [file, content] of Object.entries(inspection.files)) {
    const target = path.join(output, file)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, content, { flag: 'wx' })
  }
  writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(inspection.manifest, null, 2) + '\n', { flag: 'wx' })
}

/** Compare a clean candidate checkout with the installed, verified release. */
export function previewRenderer({ candidate, entries = [], root = repositoryRoot }) {
  const checkout = realpathSync(candidate)
  const git = (...args) => execFileSync('git', ['--no-optional-locks', '-C', checkout, ...args], { encoding: 'utf8' })
  if (realpathSync(git('rev-parse', '--show-toplevel').trim()) !== checkout) throw new Error('Candidate must be a Hermes checkout root')
  const candidateRevision = git('rev-parse', 'HEAD').trim()
  if (git('status', '--porcelain', '--untracked-files=all', '--', 'apps/desktop', 'apps/shared')) {
    throw new Error('Candidate renderer sources have local changes')
  }
  const candidatePaths = new Set(git('ls-tree', '-r', '--name-only', '-z', candidateRevision, '--', 'apps/desktop/src', 'apps/shared/src').split('\0'))
  for (const directory of ['apps/desktop/src', 'apps/shared/src']) {
    if (!Array.from(candidatePaths).some(file => file.startsWith(directory + '/'))) throw new Error(`Candidate is missing ${directory}`)
  }

  const baseline = inspectRenderer({ entries, root })
  const webRoot = path.join(root, 'apps/web-desktop')
  const loader = createBuildModuleLoader()
  const load = file => loader.load(path.join(webRoot, 'build/renderer', file))
  const branding = load('athena-branding.ts').athenaBranding()
  const { previewBrowserTransform } = load('browser-plugin.ts')
  const { previewRendererTransform } = load('transforms.ts')
  const files = {}, modules = []
  for (const module of baseline.manifest.modules) {
    const candidatePath = `${sourceRoots[module.sourceRoot]}/${module.module}`
    const id = path.join(checkout, candidatePath)
    const key = `${module.sourceRoot}/${module.module}`
    const currentSource = `current/source/${key}`
    const currentAdapted = `current/adapted/${key}`
    const result = { module: key, entries: module.entries, currentSource, currentAdapted }
    const source = candidatePaths.has(candidatePath) ? git('show', `${candidateRevision}:${candidatePath}`) : undefined
    if (source === baseline.files[module.originalFile] && !entries.length) continue
    modules.push(result)
    files[currentSource] = baseline.files[module.originalFile]
    files[currentAdapted] = baseline.files[module.adaptedFile].replaceAll(webRoot, '<web-root>')
    if (source === undefined) {
      result.status = 'missing'
      continue
    }

    result.candidateSource = `candidate/source/${key}`
    files[result.candidateSource] = source
    try {
      let output = branding.transform(source, id)?.code ?? source
      output = previewBrowserTransform(output, id, webRoot, 20)
      output = previewRendererTransform(output, id)
      output = previewBrowserTransform(output, id, webRoot, 40)
      const parsed = ts.createSourceFile(id, output, ts.ScriptTarget.Latest, true)
      if (parsed.parseDiagnostics.length) {
        throw new Error(ts.flattenDiagnosticMessageText(parsed.parseDiagnostics[0].messageText, '\n'))
      }
      result.candidateAdapted = `candidate/adapted/${key}`
      files[result.candidateAdapted] = output.replaceAll(webRoot, '<web-root>')
      result.status = source === baseline.files[module.originalFile] ? 'unchanged' : 'changed'
    } catch (error) {
      result.status = 'blocked'
      result.error = error.message
    }
  }
  return { manifest: {
    version: 1,
    purpose: 'Review text for a Hermes candidate before accepting fingerprints. The production build verifies the tracked registry.',
    wrapperRevision: baseline.manifest.wrapperRevision,
    currentRevision: baseline.manifest.rendererRevision,
    candidateRevision,
    modules
  }, files }
}

export function inspectionArguments(args) {
  const options = { entries: [], output: null, candidate: null }
  for (let index = 0; index < args.length; index++) {
    const flag = args[index], value = args[++index]
    if (!['--entry', '--output', '--candidate'].includes(flag) || !value || value.startsWith('--')) throw new Error('Usage: inspect-renderer.mjs [--candidate HERMES_CHECKOUT] [--entry NAME ...] [--output NEW_DIRECTORY]')
    if (flag === '--entry') options.entries.push(value)
    else if (flag === '--candidate') {
      if (options.candidate) throw new Error('Specify --candidate only once')
      options.candidate = value
    } else {
      if (options.output) throw new Error('Specify --output only once')
      options.output = value
    }
  }
  return options
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { entries, output: requested, candidate } = inspectionArguments(process.argv.slice(2))
    const inspection = candidate ? previewRenderer({ candidate, entries }) : inspectRenderer({ entries })
    let output
    if (requested) {
      output = path.resolve(requested)
      const parent = realpathSync(path.dirname(output))
      for (const name of ['desktop', 'shared']) {
        const source = realpathSync(path.join(repositoryRoot, 'apps', name))
        const renderer = realpathSync(execFileSync('git', ['-C', source, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim())
        if (parent === renderer || parent.startsWith(renderer + path.sep)) throw new Error('Inspection output must stay outside fetched renderer sources')
      }
      if (candidate) {
        const checkout = realpathSync(candidate)
        if (parent === checkout || parent.startsWith(checkout + path.sep)) throw new Error('Preview output must stay outside the candidate checkout')
      }
      if (existsSync(output)) throw new Error('Inspection output must be a new directory')
    } else if (candidate) {
      output = path.join(mkdtempSync(path.join(tmpdir(), 'athena-renderer-preview-')), 'review')
    } else {
      const base = path.join(repositoryRoot, 'test-results/renderer-inspection')
      mkdirSync(base, { recursive: true })
      output = mkdtempSync(path.join(base, 'snapshot-'))
      // The writer requires a new directory; use a child of the reserved path.
      output = path.join(output, 'sources')
    }
    writeRendererInspection(inspection, output)
    if (candidate) {
      for (const module of inspection.manifest.modules) {
        if (module.status === 'blocked' || module.status === 'missing') {
          console.error(`${module.status} ${module.module}${module.error ? `: ${module.error}` : ''}`)
          process.exitCode = 1
        }
      }
      console.log(`Previewed ${inspection.manifest.modules.length} renderer modules: ${output}`)
    } else {
      console.log(`Inspected ${inspection.manifest.modules.length} renderer modules: ${output}`)
    }
  } catch (error) { console.error(error.message); process.exitCode = 1 }
}
