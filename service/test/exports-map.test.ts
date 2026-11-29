/**
 * The exports map is written once, in `service/package.json`, and read from
 * there by the two things that need it.
 *
 * WHY THIS FILE EXISTS.
 *
 * It was written three times: the `exports` field, a literal `EXPORTED` object
 * in `check-no-copies.mjs`, and a literal `SERVICE_EXPORTS` in
 * `web/scripts/code-graph.mjs`. The guard therefore checked every app import
 * against its own list rather than against the map, and the Guide's code graph
 * resolved `@jojo/service/…` through a third list nothing compared with
 * either — a layer added to the map and not to that list drops every arrow
 * into it from the drawing, with no red check. `scripts/exports-map.mjs` is
 * the one reader now; these hold its two shapes, its refusal of any other, and
 * the fact that neither caller has grown a list back.
 *
 * In `service/test/` for the reason `import-specifiers.test.ts` is: it reads a
 * script and the disk, and this is the package's one project with a Node host.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

type ExportsMap = { layers: Record<string, string>; exact: Record<string, string> }

// Loaded by URL: `.mjs` has no declarations and this project does not set `allowJs`.
const { readExportsMap, serviceExports } = (await import(
  new URL('../scripts/exports-map.mjs', import.meta.url).href
)) as {
  readExportsMap: (exportsField: unknown) => ExportsMap
  serviceExports: () => ExportsMap
}

const SERVICE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ROOT = path.resolve(SERVICE, '..')

describe('readExportsMap', () => {
  it('reads a layer star as its directory and an exact key as its file', () => {
    const map = readExportsMap({
      './core/*': './kg/core/*.ts',
      './react/kg': './kg/react/kg.tsx',
      './react/*': './kg/react/*.ts',
      './data/*': './data/*.ts',
      './log': './kg/log.ts',
    })
    expect(map.layers).toEqual({ core: 'kg/core', react: 'kg/react', data: 'data' })
    expect(map.exact).toEqual({ 'react/kg': 'kg/react/kg.tsx', log: 'kg/log.ts' })
  })

  it('refuses an entry it cannot read rather than skipping it', () => {
    // The two shapes the `//exports` note says must never be written: a
    // conditions object, and a star whose target leaves the extension to probing.
    expect(() => readExportsMap({ './core/*': { import: './kg/core/*.ts' } })).toThrow(/core/)
    expect(() => readExportsMap({ './core/*': './kg/core/*' })).toThrow(/core/)
    expect(() => readExportsMap(undefined)).toThrow(/exports/)
  })

  it('has no layer called after an Object method', () => {
    const map = readExportsMap({ './core/*': './kg/core/*.ts' })
    expect(map.layers['constructor']).toBeUndefined()
    expect(map.exact['toString']).toBeUndefined()
  })
})

describe('the map service/package.json declares', () => {
  const manifest = JSON.parse(readFileSync(path.join(SERVICE, 'package.json'), 'utf8')) as {
    exports: Record<string, string>
  }
  const map = serviceExports()

  it('is read whole: every key is a layer or an exact file', () => {
    const keys = Object.keys(manifest.exports)
    expect(keys.length).toBeGreaterThan(5)
    expect(Object.keys(map.layers).length + Object.keys(map.exact).length).toBe(keys.length)
    for (const layer of ['core', 'storage', 'repo', 'tools', 'agent', 'react']) {
      expect(map.layers[layer], layer).toBe(`kg/${layer}`)
    }
    expect(map.exact['log']).toBe('kg/log.ts')
  })

  it('lands every star on a directory and every exact key on a file that exists', () => {
    for (const [layer, dir] of Object.entries(map.layers)) {
      expect(existsSync(path.join(SERVICE, dir)), `./${layer}/* -> ${dir}`).toBe(true)
    }
    for (const [key, file] of Object.entries(map.exact)) {
      expect(existsSync(path.join(SERVICE, file)), `./${key} -> ${file}`).toBe(true)
    }
  })

  it('is the only list: the guard and the code graph read it and keep none of their own', () => {
    for (const reader of ['service/scripts/check-no-copies.mjs', 'web/scripts/code-graph.mjs']) {
      const source = readFileSync(path.join(ROOT, reader), 'utf8')
      expect(source, reader).toMatch(/import \{ serviceExports \} from '[\w./]+\/exports-map\.mjs'/)
      // A layer written out as a property — `core: 'kg/core'` — is a second list.
      for (const [layer, dir] of Object.entries(map.layers)) {
        expect(source, `${reader}: ${layer}`).not.toMatch(
          new RegExp(`\\b${layer}:\\s*['"](?:service/)?${dir}['"]`),
        )
      }
    }
  })
})
