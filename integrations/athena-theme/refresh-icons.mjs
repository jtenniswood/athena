import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Run after preparing the pinned renderer. Pass --check to verify the bundled data.
const repo = fileURLToPath(new URL('../..', import.meta.url))
const material = path.join(repo, 'apps/web-desktop/src/overrides/material-icons')
const args = process.argv.slice(2)
const renderer = args.find(arg => arg !== '--check') ?? path.join(repo, 'apps/desktop')
const read = (directory, file) => readFileSync(path.join(directory, file), 'utf8')
const names = JSON.parse(read(material, 'names.json'))
const paths = JSON.parse(read(material, 'outlined-paths.json'))
const library = path.join(renderer, 'src/lib')

// Supplemental Material Symbols (Google, Apache 2.0) and the GitHub mark (Simple Icons, CC0).
const supplemental = [
  [
    "person-add",
    "0 -960 960 960",
    "M720-400v-120H600v-80h120v-120h80v120h120v80H800v120h-80Zm-360-80q-66 0-113-47t-47-113q0-66 47-113t113-47q66 0 113 47t47 113q0 66-47 113t-113 47ZM40-160v-112q0-34 17.5-62.5T104-378q62-31 126-46.5T360-440q66 0 130 15.5T616-378q29 15 46.5 43.5T680-272v112H40Zm80-80h480v-32q0-11-5.5-20T580-306q-54-27-109-40.5T360-360q-56 0-111 13.5T140-306q-9 5-14.5 14t-5.5 20v32Zm240-320q33 0 56.5-23.5T440-640q0-33-23.5-56.5T360-720q-33 0-56.5 23.5T280-640q0 33 23.5 56.5T360-560Zm0-80Zm0 400Z"
  ],
  [
    "person-remove",
    "0 -960 960 960",
    "M640-520v-80h240v80H640Zm-280 40q-66 0-113-47t-47-113q0-66 47-113t113-47q66 0 113 47t47 113q0 66-47 113t-113 47ZM40-160v-112q0-34 17.5-62.5T104-378q62-31 126-46.5T360-440q66 0 130 15.5T616-378q29 15 46.5 43.5T680-272v112H40Zm80-80h480v-32q0-11-5.5-20T580-306q-54-27-109-40.5T360-360q-56 0-111 13.5T140-306q-9 5-14.5 14t-5.5 20v32Zm240-320q33 0 56.5-23.5T440-640q0-33-23.5-56.5T360-720q-33 0-56.5 23.5T280-640q0 33 23.5 56.5T360-560Zm0-80Zm0 400Z"
  ],
  [
    "github",
    "0 0 24 24",
    "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"
  ]
]
const glyphs = new Map(supplemental.map(([name, viewBox, shape]) => [name, { viewBox, shape }]))

function table(source, name) {
  const body = source.match(new RegExp('export const ' + name + '[^=]*= \\{([\\s\\S]*?)^\\}', 'm'))?.[1]
  if (!body) throw new Error(`Missing renderer icon table ${name}`)
  return [...body.matchAll(/^\s*(?:'([^']+)'|([A-Za-z][\w-]*)):\s*(?:'([^']+)'|(\w+))(?=[,\s]|$)/gm)]
    .map(([, quoted, plain, quotedValue, value]) => [quoted ?? plain, quotedValue ?? value])
}

const rendererIcons = read(library, 'pixel-icons.ts')
const tablerAliases = new Map([...read(library, 'icons.ts').matchAll(
  /^export const (\w+) = shellIcon\((Icon\w+), '\w+'\)/gm
)].map(([, alias, component]) => [alias, component]))

// Preserve the distinct rail glyphs and the variants where several renderer
// aliases share a pixel icon with slightly different meanings.
const materialForPixel = new Map(Object.entries({
  'arrow-bar-right': 'left_panel_open',
  'circle-square': 'category',
  'file': 'description',
  'github': 'github',
  'message': 'chat_bubble',
  'robot': 'smart_toy',
  'settings-2': 'tune',
  'settings-cog': 'settings',
  'user-minus': 'person-remove',
  'user-plus': 'person-add',
}))

function assign(pixel, symbol) {
  if (!materialForPixel.has(pixel) && Object.hasOwn(paths, symbol)) materialForPixel.set(pixel, symbol)
}

for (const [alias, pixel] of table(rendererIcons, 'TABLER_PIXEL')) {
  assign(pixel, names.tabler[tablerAliases.get(alias)])
}
for (const [alias, pixel] of table(rendererIcons, 'CODICON_PIXEL')) {
  assign(pixel, names.codicon[alias])
}

const pixelNames = table(read(library, 'pixel-icon-registry.ts'), 'PIXEL_ICONS').map(([name]) => name)
const pixelsBySymbol = new Map()
for (const pixel of pixelNames) {
  const symbol = materialForPixel.get(pixel)
  if (!glyphs.has(symbol) && !Object.hasOwn(paths, symbol)) {
    throw new Error(`Add a smooth glyph for the renderer's "${pixel}" icon`)
  }
  if (!pixelsBySymbol.has(symbol)) pixelsBySymbol.set(symbol, [])
  pixelsBySymbol.get(symbol).push(pixel)
}

const rows = [...pixelsBySymbol.keys()].sort().map(symbol => {
  const pixels = pixelsBySymbol.get(symbol)
  const asset = glyphs.get(symbol) ?? { shape: paths[symbol] }
  const row = [pixels.sort(), asset.shape]
  if (asset.viewBox) row.push(asset.viewBox)
  return `  ${JSON.stringify(row)}, // ${symbol}`
})

const plugin = path.join(fileURLToPath(new URL('.', import.meta.url)), 'plugin.js')
const source = readFileSync(plugin, 'utf8')
const block = /(const smoothIcons = \[\n)[\s\S]*?(\n\] \/\/ regenerated by refresh-icons\.mjs)/
if (!block.test(source)) throw new Error('Generated icon table is missing from the theme')
const updated = source.replace(block, (_, before, after) => before + rows.join('\n') + after)
if (args.includes('--check')) {
  if (source !== updated) throw new Error('Run refresh-icons.mjs to update the Athena theme glyphs')
} else {
  writeFileSync(plugin, updated)
}
console.log(`Mapped ${pixelNames.length} Hermes pixel icons to ${rows.length} smooth glyphs`)
