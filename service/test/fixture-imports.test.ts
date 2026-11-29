/**
 * The fixtures rule — `scripts/fixture-imports.mjs` — run on this repository
 * and on trees planted to break it.
 *
 * WHY THIS FILE EXISTS.
 *
 * `service/data` is the demo dataset, and for months it was also where both
 * apps imported the domain from: `Stage`, `Application`, `displayName`,
 * `addDays`, `STAGES`, each through a re-export "so no call site moved". 195 app
 * files did it, and no guard had an opinion — `check-layers.mjs` asked who under
 * `kg` read the fixtures (DATA_READERS) and never who outside the package did.
 * All of it was repointed on 2026-11-29, and the rule that keeps it repointed is
 * the one under test here: no app file imports `@jojo/service/data/…` unless it
 * is named, and no module in `service/data` re-exports anything.
 *
 * A guard is only known to work on the day somebody breaks the thing it guards
 * and watches it go red. So the cases below are the imports that were really
 * there — quoted from the tree as it stood the day before — planted back into
 * small trees held in memory, plus the real tree, which has to pass.
 *
 * In `service/test/` for the reason `import-specifiers.test.ts` is:
 * `check-layers.mjs` exits at import time, so the rule lives in a module with
 * nothing to run, and reading both apps off the disk needs this package's one
 * project with a Node host.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

type Reader = { file: string; module: string; names: string[]; why: string }
type Found = { file: string; module: string; names: string[] }
type Report = { checked: number; offenders: Found[]; allowed: Found[]; stale: Found[] }

// Loaded by URL: `.mjs` has no declarations and this project does not set `allowJs`.
const rule = (await import(new URL('../scripts/fixture-imports.mjs', import.meta.url).href)) as {
  FIXTURE_READERS: Reader[]
  statementsIn: (source: string) => { keyword: string; clause: string; spec: string }[]
  namesIn: (clause: string) => string[]
  fixtureImportsIn: (source: string, file: string) => { module: string; names: string[] }[]
  findFixtureImports: (input: {
    files: string[]
    read: (file: string) => string | null
    readers?: Reader[]
  }) => Report
  findFixtureReexports: (input: {
    files: string[]
    read: (file: string) => string | null
  }) => { file: string; spec: string; names: string[] }[]
}
const { ROOT, SERVICE, appRoots, walk } = (await import(
  new URL('../scripts/workspace.mjs', import.meta.url).href
)) as { ROOT: string; SERVICE: string; appRoots: () => string[]; walk: (dir: string) => string[] }

type Files = Record<string, string>

const check = (files: Files, readers: Reader[] = []) =>
  rule.findFixtureImports({
    files: Object.keys(files),
    read: (file) => files[file] ?? null,
    readers,
  })

const reexports = (files: Files) =>
  rule.findFixtureReexports({ files: Object.keys(files), read: (file) => files[file] ?? null })

/** A directory of this repository as the rule is handed it: repo-relative path -> text. */
function onDisk(dir: string): Files {
  const out: Files = {}
  for (const file of walk(dir)) {
    out[path.relative(ROOT, file).split(path.sep).join('/')] = readFileSync(file, 'utf8')
  }
  return out
}

describe('the rule, on this repository', () => {
  const apps: Files = Object.assign({}, ...appRoots().map(onDisk)) as Files

  it('finds no app file importing the demo fixtures', () => {
    const out = check(apps, rule.FIXTURE_READERS)
    expect(out.offenders).toEqual([])
    expect(out.stale).toEqual([])
    // If this reads 0 the walk has drifted, and an empty tree passes anything.
    expect(out.checked).toBeGreaterThan(900)
  })

  it('reads both apps, tests included', () => {
    const files = Object.keys(apps)
    expect(files.some((file) => file.startsWith('web/src/'))).toBe(true)
    expect(files.some((file) => file.startsWith('mobile/src/'))).toBe(true)
    expect(files.some((file) => file.endsWith('.test.ts'))).toBe(true)
  })

  it('names no reader, because nothing in either app needs the demo rows as arrays', () => {
    // Both apps load the demo through `seedToGraph`, inside the package. An
    // entry added here is a decision; this is the line that makes it one.
    expect(rule.FIXTURE_READERS).toEqual([])
  })

  it('finds no re-export in service/data, and does find its fixtures', () => {
    const data = onDisk(path.join(SERVICE, 'data'))
    expect(reexports(data)).toEqual([])
    expect(Object.keys(data)).toContain('service/data/demo-applications.ts')
  })

  /**
   * The imports that were there, each as the line that made it and in the file
   * that held it. Planted on top of the real tree, so what is shown is the
   * guard going red on THIS repository with one line put back.
   */
  it.each([
    [
      'mobile/src/screens/ApplicationsScreen.tsx',
      "import { addDays, compareItems, daysBetween } from '@jojo/service/data/timeline'",
      { module: 'timeline', names: ['addDays', 'compareItems', 'daysBetween'] },
    ],
    [
      'mobile/src/lib/graph.ts',
      "import type { Snippet, VaultFile, VaultLink } from '@jojo/service/data/vault'",
      { module: 'vault', names: ['Snippet', 'VaultFile', 'VaultLink'] },
    ],
    [
      'web/src/components/assistant/ThreadBar.tsx',
      "import { displayName } from '@jojo/service/data/seed'",
      { module: 'seed', names: ['displayName'] },
    ],
    [
      'web/src/lib/ids.test.ts',
      "import { toLabelId } from '@jojo/service/data/labels'",
      { module: 'labels', names: ['toLabelId'] },
    ],
  ])('goes red when %s imports through the fixtures again', (file, line, found) => {
    expect(apps[file], `${file} is no longer in the tree`).toBeDefined()
    const planted = { ...apps, [file]: `${line}\n${apps[file] ?? ''}` }
    expect(check(planted).offenders).toEqual([{ file, ...found }])
  })

  it('goes red when the web façade folder comes back', () => {
    // What `web/src/data/seed.ts` was: one star, and behind it every name the
    // fixtures package exported.
    const planted = { ...apps, 'web/src/data/seed.ts': "export * from '@jojo/service/data/seed'\n" }
    expect(check(planted).offenders).toEqual([
      { file: 'web/src/data/seed.ts', module: 'seed', names: ['*'] },
    ])
  })

  it('goes red when a fixtures module re-exports the model again', () => {
    const data = onDisk(path.join(SERVICE, 'data'))
    const file = 'service/data/timeline.ts'
    const planted = {
      ...data,
      [file]: `export { addDays, daysBetween } from '../kg/core/dates'\n${data[file] ?? ''}`,
    }
    expect(reexports(planted)).toEqual([
      { file, spec: '../kg/core/dates', names: ['addDays', 'daysBetween'] },
    ])
  })
})

describe('the rule, on planted trees', () => {
  it('passes app code that imports the domain from core', () => {
    const out = check({
      'web/src/routes/Calendar.tsx':
        "import { compareItems, isoOf } from '@jojo/service/core/dates'\n" +
        "import type { TimelineItem } from '@jojo/service/core/model'\n",
      'mobile/src/lib/store.tsx': "import { seedToGraph } from '@jojo/service/repo/seed'\n",
    })
    expect(out).toEqual({ checked: 2, offenders: [], allowed: [], stale: [] })
  })

  it('counts a type-only import, which is what nearly all of them were', () => {
    const out = check({
      'mobile/src/ui/Chip.tsx': "import type { Stage } from '@jojo/service/data/seed'\n",
      'web/src/a.ts': "import { type Label, seedLabels } from '@jojo/service/data/labels'\n",
    })
    expect(out.offenders).toEqual([
      { file: 'mobile/src/ui/Chip.tsx', module: 'seed', names: ['Stage'] },
      { file: 'web/src/a.ts', module: 'labels', names: ['Label', 'seedLabels'] },
    ])
  })

  it('sees an import Prettier wrapped across lines', () => {
    // The hole `import-specifiers.mjs` records: a rule that reads one line at a
    // time enforces a formatting convention, not an import.
    const source =
      'import {\n  people as seedPeople,\n  vaultFiles,\n  type VaultLink,\n} from ' +
      "'@jojo/service/data/vault'\n"
    expect(check({ 'web/src/a.ts': source }).offenders).toEqual([
      { file: 'web/src/a.ts', module: 'vault', names: ['VaultLink', 'people', 'vaultFiles'] },
    ])
  })

  it('counts a namespace import, a re-export, a side-effect import and import() as the whole module', () => {
    const out = check({
      'web/src/a.ts': "import * as vault from '@jojo/service/data/vault'\n",
      'web/src/b.ts': "export { timeline } from '@jojo/service/data/timeline'\n",
      'web/src/c.ts': "import '@jojo/service/data/scout'\n",
      'web/src/d.ts': "const load = () => import('@jojo/service/data/profile')\n",
    })
    expect(out.offenders).toEqual([
      { file: 'web/src/a.ts', module: 'vault', names: ['*'] },
      { file: 'web/src/b.ts', module: 'timeline', names: ['timeline'] },
      { file: 'web/src/c.ts', module: 'scout', names: ['*'] },
      { file: 'web/src/d.ts', module: 'profile', names: ['*'] },
    ])
  })

  it('sees a relative path into service/data as the same import', () => {
    const out = check({
      'web/src/lib/a.ts':
        "import { applications } from '../../../service/data/demo-applications'\n",
    })
    expect(out.offenders).toEqual([
      { file: 'web/src/lib/a.ts', module: 'demo-applications', names: ['applications'] },
    ])
  })

  it('is not fooled by a comment, a string or an app folder that happens to be called data', () => {
    const out = check({
      'web/src/a.ts':
        "// used to be: import { STAGES } from '@jojo/service/data/seed'\n" +
        'const was = "import { STAGES } from \'@jojo/service/data/seed\'"\n' +
        "import { rows } from '@/data/local'\n" +
        "import { thing } from './data/thing'\n" +
        'export const x = [was, rows, thing]\n',
    })
    expect(out.offenders).toEqual([])
  })

  it('reads the names off the real statement when an earlier line is swallowed', () => {
    // `export type A = B` holds no quote and no semicolon, so the pattern's
    // scan starts there and runs to the import's `from`. Reported as an export,
    // this line would be a re-export of "type A = B import { STAGES }".
    const source =
      "export type A = number\nimport { STAGES, type Stage } from '@jojo/service/data/seed'\n"
    expect(rule.statementsIn(source).map((s) => [s.keyword, s.spec])).toEqual([
      ['import', '@jojo/service/data/seed'],
    ])
    expect(rule.fixtureImportsIn(source, 'web/src/a.ts')).toEqual([
      { module: 'seed', names: ['STAGES', 'Stage'] },
    ])
    expect(
      reexports({ 'service/data/a.ts': "export type A = number\nimport type { B } from './b'\n" }),
    ).toEqual([])
  })

  it('spells a name as the module does, not as the importer aliased it', () => {
    expect(rule.namesIn('{ applications as seedApplications, type Label }')).toEqual([
      'applications',
      'Label',
    ])
    expect(rule.namesIn(' type { A, B, }')).toEqual(['A', 'B'])
    expect(rule.namesIn(' * as ns ')).toEqual(['*'])
    expect(rule.namesIn(' * ')).toEqual(['*'])
    expect(rule.namesIn(' seed, { timeline } ')).toEqual(['default', 'timeline'])
  })
})

describe('the named readers', () => {
  const reader: Reader = {
    file: 'web/src/lib/demo-tour.ts',
    module: 'timeline',
    names: ['SEED_TODAY'],
    why: 'a planted entry: the tour pins its copy to the day the demo was authored',
  }
  const tree: Files = {
    'web/src/lib/demo-tour.ts': "import { SEED_TODAY } from '@jojo/service/data/timeline'\n",
  }

  it('lets a named file import exactly the names it was given', () => {
    expect(check(tree, [reader])).toEqual({
      checked: 1,
      offenders: [],
      allowed: [{ file: reader.file, module: 'timeline', names: ['SEED_TODAY'] }],
      stale: [],
    })
  })

  it('does not let a named file import a second name, or a second module', () => {
    const grown: Files = {
      [reader.file]:
        "import { SEED_TODAY, timeline } from '@jojo/service/data/timeline'\n" +
        "import { people } from '@jojo/service/data/vault'\n",
    }
    expect(check(grown, [reader]).offenders).toEqual([
      { file: reader.file, module: 'timeline', names: ['timeline'] },
      { file: reader.file, module: 'vault', names: ['people'] },
    ])
  })

  it('does not let a grant for one file excuse another', () => {
    const elsewhere: Files = { 'mobile/src/lib/demo-tour.ts': tree[reader.file] ?? '' }
    const out = check(elsewhere, [reader])
    expect(out.offenders.map((o) => o.file)).toEqual(['mobile/src/lib/demo-tour.ts'])
  })

  it('reports an entry whose import has gone, so the list can only shrink', () => {
    const moved: Files = { [reader.file]: "import { TODAY } from '@/lib/today'\n" }
    expect(check(moved, [reader]).stale).toEqual([
      { file: reader.file, module: 'timeline', names: ['SEED_TODAY'] },
    ])
    // The file deleted outright is the same finding.
    expect(check({}, [reader]).stale).toHaveLength(1)
    // And a name dropped from a still-listed import is stale on its own.
    const two: Reader = { ...reader, names: ['SEED_TODAY', 'seedOffset'] }
    expect(check(tree, [two]).stale).toEqual([
      { file: reader.file, module: 'timeline', names: ['seedOffset'] },
    ])
  })
})

describe('what service/data may export', () => {
  it('passes a module that declares its fixtures and imports its types', () => {
    expect(
      reexports({
        'service/data/scout.ts':
          "import type { Pipeline } from '../kg/core/model'\nexport const pipelines: Pipeline[] = []\n",
      }),
    ).toEqual([])
  })

  it('refuses a type re-export, a value re-export and a star alike', () => {
    expect(
      reexports({
        'service/data/a.ts': "export type { Stage } from '../kg/core/model'\n",
        'service/data/b.ts': "export {\n  addDays,\n  isoOf,\n} from '../kg/core/dates'\n",
        'service/data/c.ts': "export * from './demo-applications'\n",
      }),
    ).toEqual([
      { file: 'service/data/a.ts', spec: '../kg/core/model', names: ['Stage'] },
      { file: 'service/data/b.ts', spec: '../kg/core/dates', names: ['addDays', 'isoOf'] },
      { file: 'service/data/c.ts', spec: './demo-applications', names: ['*'] },
    ])
  })

  it('leaves the tests beside the fixtures alone', () => {
    expect(
      reexports({ 'service/data/seed.test.ts': "export { x } from '../kg/core/model'\n" }),
    ).toEqual([])
  })
})
