/**
 * The code flow graph is computed at build time from the source, so what can
 * rot is the RULES that compute it: a resolver that stops following an alias
 * draws a module with no arrows and nobody notices. The first half holds the
 * rules on small fixtures; the second builds the real graph, the same way the
 * build does, and checks what has to be true of it.
 */

import { describe, expect, it } from 'vitest'
import {
  TIERS,
  buildCodeGraph,
  collectSources,
  groupOf,
  importsOf,
  resolveImport,
} from '../../../scripts/code-graph.mjs'
import { CHANNELS } from './flow-map'
import { layoutCodeGraph } from './flow-layout'

// @ts-expect-error TS2307 — node:fs has no types under tsconfig.app.json; a tree on disk is the point.
const fs = (await import('node:fs')) as {
  mkdtempSync: (prefix: string) => string
  mkdirSync: (p: string, o: { recursive: true }) => void
  writeFileSync: (p: string, text: string) => void
  symlinkSync: (target: string, p: string) => void
  rmSync: (p: string, o: { recursive: true; force: true }) => void
  existsSync: (p: string) => boolean
  readFileSync: (p: string, encoding: 'utf8') => string
}
// @ts-expect-error TS2307 — as above.
const os = (await import('node:os')) as { tmpdir: () => string }

describe('reading imports', () => {
  it('finds static, re-export, side-effect and dynamic imports', () => {
    const source = [
      "import { a } from './a'",
      "export { b } from '../b'",
      "import './side'",
      "const C = lazy(() => import('@/c'))",
    ].join('\n')
    expect(importsOf(source).sort()).toEqual(['../b', './a', './side', '@/c'])
  })

  it('leaves out type-only imports, which are not code that runs', () => {
    const source = [
      "import type { A } from './a'",
      "import { type B, type C } from './b'",
      "export type { D } from './d'",
      "import { type E, f } from './e'",
    ].join('\n')
    expect(importsOf(source)).toEqual(['./e'])
  })

  it('ignores imports inside comments and imports that load text', () => {
    const source = [
      "// import { x } from './x'",
      '/* import y from "./y" */',
      "import css from './z.css?raw'",
    ].join('\n')
    expect(importsOf(source)).toEqual([])
  })

  it('finds an import that follows another statement on the same line', () => {
    expect(importsOf("const a = 1; import { b } from './b'")).toEqual(['./b'])
  })

  // The regex reader got both of these wrong, and the first cost the real graph
  // an edge: mobile/src/lib/timeline-visuals.ts → service/kg/core/timeline-view.ts.
  it('does not let a type alias swallow the re-export after it', () => {
    expect(importsOf("export type A = B\n\nexport { c } from './kept'", 'x.ts')).toEqual(['./kept'])
  })

  it('draws no arrow for the words of an import inside a string, a template or JSX text', () => {
    const source = [
      'const doc = `',
      "import fake from './template-fake'",
      '`',
      'const s = \'import x from "./string-fake"\'',
      'export function P() { return <p>import x from "./jsx-fake"</p> }',
    ].join('\n')
    expect(importsOf(source, 'x.tsx')).toEqual([])
  })

  it('reads each dialect by its extension', () => {
    // `<T>(v) => v` is a generic arrow in .ts and an unclosed tag in .tsx.
    const source = "const f = (<T>(v: T): T => v)\nimport { g } from './g'"
    expect(importsOf(source, 'x.ts')).toEqual(['./g'])
    expect(importsOf("import { h } from './h'\nexport const J = () => <div />", 'x.tsx')).toEqual([
      './h',
    ])
    expect(importsOf("import k from './k.js'\nconst l = import('./l.js')", 'x.js')).toEqual([
      './k.js',
      './l.js',
    ])
  })

  it('keeps a re-export whose names are not all types', () => {
    expect(
      importsOf("export { type A, b } from './b'\nexport * as ns from './ns'", 'x.ts'),
    ).toEqual(['./b', './ns'])
    expect(importsOf("export { type A } from './a'", 'x.ts')).toEqual([])
  })
})

describe('resolving an import', () => {
  const known = new Set([
    'service/kg/core/model.ts',
    'service/kg/react/kg.tsx',
    'service/kg/log.ts',
    'service/data/timeline.ts',
    'web/src/lib/links.ts',
    'web/src/components/guide/flow-map.ts',
    'mobile/src/lib/links.ts',
    'web/extension/serialise.js',
  ])

  it('follows relative paths, with or without an extension', () => {
    expect(resolveImport('./flow-map', 'web/src/components/guide/x.ts', known)).toBe(
      'web/src/components/guide/flow-map.ts',
    )
    expect(resolveImport('./serialise.js', 'web/extension/background.js', known)).toBe(
      'web/extension/serialise.js',
    )
  })

  it("resolves each app's own @/ alias", () => {
    expect(resolveImport('@/lib/links', 'web/src/routes/A.tsx', known)).toBe('web/src/lib/links.ts')
    expect(resolveImport('@/lib/links', 'mobile/src/screens/A.tsx', known)).toBe(
      'mobile/src/lib/links.ts',
    )
  })

  it("follows the service's exports map", () => {
    expect(resolveImport('@jojo/service/core/model', 'web/src/x.ts', known)).toBe(
      'service/kg/core/model.ts',
    )
    expect(resolveImport('@jojo/service/react/kg', 'web/src/x.ts', known)).toBe(
      'service/kg/react/kg.tsx',
    )
    expect(resolveImport('@jojo/service/data/timeline', 'web/src/x.ts', known)).toBe(
      'service/data/timeline.ts',
    )
    expect(resolveImport('@jojo/service/log', 'web/src/x.ts', known)).toBe('service/kg/log.ts')
  })

  it('returns null for a package', () => {
    expect(resolveImport('react', 'web/src/x.ts', known)).toBeNull()
  })
})

describe('grouping files', () => {
  it('puts each file in its module and its layer', () => {
    expect(groupOf('service/kg/agent/loop.ts')).toEqual({
      id: 'service/kg/agent',
      band: 'service',
      tier: 'agent',
    })
    expect(groupOf('web/src/components/vault/FilesTool.tsx')).toMatchObject({
      id: 'web/components/vault',
      tier: 'components',
    })
    expect(groupOf('web/src/routes/Graph.tsx')).toMatchObject({ id: 'web/routes', tier: 'screens' })
    expect(groupOf('web/src/lib/pdf/document.ts')).toMatchObject({
      id: 'web/lib/pdf',
      tier: 'app-lib',
    })
    expect(groupOf('web/src/kg/storage/idb-driver.ts')).toMatchObject({
      id: 'web/kg/storage',
      tier: 'storage',
    })
    expect(groupOf('mobile/App.tsx')).toMatchObject({ id: 'mobile/entry', band: 'mobile' })
    expect(groupOf('web/extension/background.js')).toMatchObject({
      id: 'web/extension',
      tier: 'entry',
    })
  })
})

describe('collecting the sources', () => {
  it('skips symbolic links, so nothing outside the repo is named and a loop cannot throw', () => {
    const base = fs.mkdtempSync(`${os.tmpdir()}/jojo-code-graph-`)
    try {
      const root = `${base}/repo`
      for (const dir of [
        'service/kg/core',
        'service/data',
        'web/src',
        'web/extension',
        'web/public',
        'mobile/src',
      ]) {
        fs.mkdirSync(`${root}/${dir}`, { recursive: true })
      }
      for (const file of [
        'web/public/jojo-bridge.mjs',
        'mobile/App.tsx',
        'mobile/index.ts',
        'web/src/main.tsx',
      ]) {
        fs.writeFileSync(`${root}/${file}`, 'export {}\n')
      }
      fs.mkdirSync(`${base}/outside`, { recursive: true })
      fs.writeFileSync(`${base}/outside/private-notes.ts`, 'export const secret = 1\n')
      fs.symlinkSync(`${base}/outside`, `${root}/web/src/linked`)
      fs.symlinkSync(`${base}/outside/private-notes.ts`, `${root}/web/src/notes.ts`)
      fs.symlinkSync('..', `${root}/web/src/loop`)

      const names = Object.keys(collectSources(root)).sort()
      expect(names).toEqual([
        'mobile/App.tsx',
        'mobile/index.ts',
        'web/public/jojo-bridge.mjs',
        'web/src/main.tsx',
      ])
    } finally {
      fs.rmSync(base, { recursive: true, force: true })
    }
  })
})

describe('the real code flow graph', () => {
  // `collectSources` reads from disk exactly as the build's plugin does, so this
  // is the graph the page draws, not a reconstruction of it.
  const root = new URL('../../../../', import.meta.url).pathname
  const graph = buildCodeGraph(collectSources(root))
  const tierOf = new Map(graph.groups.map((g) => [g.id, TIERS.indexOf(g.tier)]))

  it('covers every part of the code, so a missing module would show', () => {
    const ids = new Set(graph.groups.map((g) => g.id))
    for (const layer of ['core', 'storage', 'repo', 'tools', 'agent', 'react']) {
      expect(ids.has(`service/kg/${layer}`), layer).toBe(true)
    }
    for (const id of [
      'web/routes',
      'web/lib',
      'web/extension',
      'jojo-bridge',
      'mobile/screens',
      'mobile/lib',
    ]) {
      expect(ids.has(id), id).toBe(true)
    }
    expect(graph.files.length).toBeGreaterThan(500)
  })

  it('draws jojo-bridge from the copy the app serves, and no second copy is tracked at the root', () => {
    // The bridge was tracked twice, byte for byte: `web/public/` (served, and
    // imported by the bridge tests) and the repository root (read by this
    // graph and nothing else). Nothing compared them, so a fix to one left the
    // other describing a file nobody runs. One copy cannot drift from itself.
    const bridge = graph.files.filter((f) => f.group === 'jojo-bridge').map((f) => f.path)
    expect(bridge).toEqual(['web/public/jojo-bridge.mjs'])
    expect(fs.existsSync(`${root}jojo-bridge.mjs`)).toBe(false)
  })

  it("follows every entry of the service's exports map, as package.json declares it", () => {
    // The builder kept a list of the layers beside the map, and a layer added
    // to `exports` but not to the list resolved to nothing: every arrow into it
    // left the drawing and no check went red. It reads the map now
    // (`service/scripts/exports-map.mjs`); this reads `package.json` itself, a
    // second witness, and asks for one real file through each entry.
    const declared = (
      JSON.parse(fs.readFileSync(`${root}service/package.json`, 'utf8')) as {
        exports: Record<string, string>
      }
    ).exports
    const known = new Set(graph.files.map((f) => f.path))
    const keys = Object.keys(declared)
    expect(keys.length).toBeGreaterThan(5)
    for (const key of keys) {
      const target = `service/${(declared[key] ?? '').replace(/^\.\//, '')}`
      const subpath = key.replace(/^\.\//, '')
      if (!key.endsWith('/*')) {
        expect(resolveImport(`@jojo/service/${subpath}`, 'web/src/x.ts', known), key).toBe(target)
        continue
      }
      // A star: any one file directly in the directory it lands in.
      const dir = target.replace(/\*\.ts$/, '')
      const file = [...known].find(
        (p) => p.startsWith(dir) && /^[^/]+\.ts$/.test(p.slice(dir.length)),
      )
      expect(file, `${key}: no source file under ${dir}`).toBeDefined()
      const name = (file ?? '').slice(dir.length).replace(/\.ts$/, '')
      expect(
        resolveImport(`@jojo/service/${subpath.replace(/\*$/, name)}`, 'mobile/src/x.ts', known),
        key,
      ).toBe(file)
    }
  })

  it('resolves most imports — a broken alias would leave modules unconnected', () => {
    const withImports = graph.files.filter((f) => f.imports.length > 0).length
    expect(withImports / graph.files.length).toBeGreaterThan(0.6)
  })

  it('never has a service layer importing from a layer above it', () => {
    const upward = graph.edges.filter(
      (e) =>
        e.from.startsWith('service/') &&
        e.to.startsWith('service/') &&
        (tierOf.get(e.to) ?? 0) < (tierOf.get(e.from) ?? 0),
    )
    expect(upward).toEqual([])
  })

  it('never has the shared service importing from an app', () => {
    expect(
      graph.edges.filter((e) => e.from.startsWith('service/') && !e.to.startsWith('service/')),
    ).toEqual([])
  })

  it('joins the hand-drawn channels to groups the graph has', () => {
    const ids = new Set(graph.groups.map((g) => g.id))
    for (const c of CHANNELS) {
      expect(ids.has(c.from), c.from).toBe(true)
      expect(ids.has(c.to), c.to).toBe(true)
    }
  })

  it('lays every group out once, with no two in the same place', () => {
    const layout = layoutCodeGraph(graph)
    expect(layout.nodes).toHaveLength(graph.groups.length)
    const spots = new Set(layout.nodes.map((n) => `${n.x},${n.y}`))
    expect(spots.size).toBe(layout.nodes.length)
  })
})
