/**
 * The lib-imports check, run on this app and on planted trees.
 *
 * A guard is only worth its line in `lint` if it demonstrably fails on what it
 * names. So the walk — `scripts/lib-imports.mjs`, the same file the lint runs —
 * is exercised here against this app's own sources, then against those sources
 * with each of the 2026-11-29 edges planted back in, then against small trees
 * built for one rule each. Everything is held in memory, as
 * `check-outside-router.test.ts` does it and for the same reason: nothing on
 * disk is touched, which matters in a tree another session may be editing.
 */
import { describe, expect, it } from 'vitest'
import { EXCEPTIONS, findLibImports } from '../../scripts/lib-imports.mjs'

type Files = Record<string, string>

const check = (files: Files, exceptions?: typeof EXCEPTIONS) =>
  findLibImports({ files: Object.keys(files), read: (path) => files[path] ?? null, exceptions })

/** This app's sources as the build sees them, keyed relative to `src`. */
const APP_SOURCES: Files = Object.fromEntries(
  Object.entries(
    import.meta.glob('/src/**/*.{ts,tsx}', {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>,
  ).map(([key, text]) => [key.replace(/^\/src\//, ''), text]),
)

describe('the check, on this app', () => {
  it('passes: lib imports no feature component it has not named', () => {
    const out = check(APP_SOURCES)
    expect(out.offenders).toEqual([])
    expect(out.stale).toEqual([])
    // If this reads 0 the glob has drifted, and an empty tree passes anything.
    expect(out.checked).toBeGreaterThan(100)
  })

  it('names the store provider mounting its gate as the one exception', () => {
    expect(check(APP_SOURCES).excepted).toEqual([
      {
        file: 'lib/store.tsx',
        imports: ['components/common/FirstRunChoice', 'components/common/StoreGate'],
      },
    ])
  })

  /**
   * The five edges the review found, each as the line that made it. A guard
   * that passes with any of them back in is not guarding that one.
   */
  it.each([
    ['lib/dialogs.tsx', "import { DraftDialog } from '@/components/draft/DraftDialog'"],
    ['lib/handoff-pull.ts', "import type { RestoreReport } from '@/components/settings/DataPanel'"],
    ['lib/search-places.ts', "import { GuideNav } from '@/components/guide/GuideNav'"],
    ['lib/use-spotlight.ts', "import { Chip } from '@/components/common/Chip'"],
    ['lib/roles-scope.ts', "import { EmptyState } from '@/components/common/EmptyState'"],
  ])('would have caught %s reaching into a feature folder', (file, line) => {
    const planted = { ...APP_SOURCES, [file]: `${line}\n${APP_SOURCES[file] ?? ''}` }
    expect(check(planted).offenders.map((o) => o.file)).toEqual([file])
  })

  it('does not let the excepted file grow a third feature import', () => {
    const planted = {
      ...APP_SOURCES,
      'lib/store.tsx': `import { Panel } from '@/components/common/Panel'\n${APP_SOURCES['lib/store.tsx'] ?? ''}`,
    }
    expect(check(planted).offenders).toEqual([
      { file: 'lib/store.tsx', imports: ['components/common/Panel'] },
    ])
  })
})

describe('the check, on planted trees', () => {
  it('lets lib import the primitives under components/ui', () => {
    const out = check({ 'lib/toast.tsx': "import { Toast } from '@/components/ui/toast'\n" }, [])
    expect(out).toEqual({ checked: 1, offenders: [], excepted: [], stale: [] })
  })

  it('fails on a feature component, and says which', () => {
    const out = check(
      {
        'lib/host.tsx':
          "import { Button } from '@/components/ui/button'\nimport { Panel } from '@/components/common/Panel'\n",
      },
      [],
    )
    expect(out.offenders).toEqual([{ file: 'lib/host.tsx', imports: ['components/common/Panel'] }])
  })

  it('is not walked round by a relative path, in lib or a folder under it', () => {
    const out = check(
      {
        'lib/a.ts': "import { x } from '../components/vault/x'\n",
        'lib/pdf/b.ts': "import { y } from '../../components/vault/y.ts'\n",
        'lib/pdf/c.ts': "import { z } from '../../components/ui/z'\nimport { d } from './d'\n",
      },
      [],
    )
    expect(out.offenders).toEqual([
      { file: 'lib/a.ts', imports: ['components/vault/x'] },
      { file: 'lib/pdf/b.ts', imports: ['components/vault/y'] },
    ])
  })

  it('counts a type import: knowing a feature’s shape is the same edge', () => {
    const out = check(
      { 'lib/pull.ts': "import type { Report } from '@/components/settings/report'\n" },
      [],
    )
    expect(out.offenders.map((o) => o.file)).toEqual(['lib/pull.ts'])
  })

  it('counts a re-export and a lazy import() as the imports they are', () => {
    const out = check(
      {
        'lib/barrel.ts': "export { Panel } from '@/components/common/Panel'\n",
        'lib/later.tsx': "const Later = lazy(() => import('@/components/guide/Later'))\n",
      },
      [],
    )
    expect(out.offenders.map((o) => o.file)).toEqual(['lib/barrel.ts', 'lib/later.tsx'])
  })

  it('is not fooled by a folder that only starts with the allowed name', () => {
    const out = check({ 'lib/a.ts': "import { x } from '@/components/ui-kit/x'\n" }, [])
    expect(out.offenders).toEqual([{ file: 'lib/a.ts', imports: ['components/ui-kit/x'] }])
  })

  it('leaves tests alone — they read the sources of what they pin', () => {
    const out = check(
      {
        'lib/a.test.ts': "import source from '@/components/layout/Topbar.tsx?raw'\n",
        'lib/b.requests.test.tsx': "import { Panel } from '@/components/common/Panel'\n",
      },
      [],
    )
    expect(out).toEqual({ checked: 0, offenders: [], excepted: [], stale: [] })
  })

  it('governs lib only: a component importing lib, or another component, is the right way up', () => {
    const out = check(
      {
        'components/common/Panel.tsx':
          "import { cn } from '@/lib/utils'\nimport { Chip } from '@/components/common/Chip'\n",
        'routes/Home.tsx': "import { Panel } from '@/components/common/Panel'\n",
      },
      [],
    )
    expect(out).toEqual({ checked: 0, offenders: [], excepted: [], stale: [] })
  })

  it('excuses exactly the imports an exception names', () => {
    const files = {
      'lib/store.tsx':
        "import { Gate } from '@/components/common/Gate'\nimport { Other } from '@/components/common/Other'\n",
    }
    const out = check(files, [{ file: 'lib/store.tsx', imports: ['components/common/Gate'] }])
    expect(out.excepted).toEqual([{ file: 'lib/store.tsx', imports: ['components/common/Gate'] }])
    expect(out.offenders).toEqual([{ file: 'lib/store.tsx', imports: ['components/common/Other'] }])
  })

  it('reports an exception whose import has gone, so the list can only shrink', () => {
    const out = check({ 'lib/store.tsx': "import { cn } from '@/lib/utils'\n" }, [
      { file: 'lib/store.tsx', imports: ['components/common/Gate'] },
      { file: 'lib/deleted.tsx', imports: ['components/common/Panel'] },
    ])
    expect(out.offenders).toEqual([])
    expect(out.stale).toEqual([
      { file: 'lib/store.tsx', imports: ['components/common/Gate'] },
      { file: 'lib/deleted.tsx', imports: ['components/common/Panel'] },
    ])
  })
})
