/**
 * Which way imports run between `src/lib` and `src/components` — the pure half
 * of `check-lib-imports.mjs`.
 *
 * No file system and no process, so the web workspace's own tests run the same
 * code the lint does, against planted trees and against this app's real
 * sources. `outside-router.mjs` set the precedent, and its `scan` — TypeScript's
 * parser, for the reasons that file gives — is what reads the imports here too.
 * The CLI's header carries the rule and what it is for.
 *
 * Paths here are relative to `src` and always '/'-separated. The CLI reads the
 * disk and translates, so nothing in this file knows what an OS path is.
 */
import { scan } from './outside-router.mjs'

/** The one folder under `components` that `lib` may read. */
const ALLOWED = 'components/ui/'

/**
 * The edges that are known, argued for, and not yet gone.
 *
 * Per FILE and per IMPORT, the shape `service/scripts/check-layers.mjs` uses for
 * its own allowlist: an entry excuses exactly the imports it names, so a second
 * feature import in an excepted file is still an offence, and an entry whose
 * import has gone fails the check until it is deleted — the list can only
 * shrink. Targets are spelled as the import spells them, without an extension.
 *
 * `lib/store.tsx` — `StoreProvider` IS the boot gate: between mount and
 * "IndexedDB has answered" it has to draw something, and what it draws is
 * `StoreGate` (still reading, unavailable, corrupt) or `FirstRunChoice` (the
 * demo-or-empty fork) IN PLACE of its children. Clearing the edge is not a
 * move. Either the provider leaves `lib`, which is where every other provider
 * `main.tsx` stacks lives, or the two screens are handed in as props and
 * `main.tsx` learns the boot states. That is a design decision, so it is
 * written down here rather than made by a lint fix.
 */
export const EXCEPTIONS = [
  {
    file: 'lib/store.tsx',
    imports: ['components/common/FirstRunChoice', 'components/common/StoreGate'],
  },
]

/** A test: `x.test.ts`, `x.requests.test.tsx`. */
const isTest = (path) => /\.test\.tsx?$/.test(path)

/** A module this rule governs: source under `lib`, not a test, not a declaration. */
const isLibModule = (path) =>
  path.startsWith('lib/') && /\.tsx?$/.test(path) && !path.endsWith('.d.ts') && !isTest(path)

/**
 * Where a specifier points, relative to `src`, or null for a package.
 *
 * `@/x` is the app's one alias for `src/x`. A relative specifier is resolved
 * against its importer, so `../components/x` cannot walk round the rule. A
 * `?raw` suffix and a written-out extension are dropped: the question is which
 * module is reached, not how.
 */
function targetOf(spec, from) {
  const bare = spec.replace(/\?.*$/, '')
  const path = bare.startsWith('@/')
    ? bare.slice(2)
    : bare.startsWith('.')
      ? decodeURI(new URL(bare, `file:///${from}`).pathname.slice(1))
      : null
  return path === null ? null : path.replace(/\.tsx?$/, '')
}

/** Under `components`, and not under `components/ui`. */
const isFeatureComponent = (target) =>
  (target === 'components' || target.startsWith('components/')) && !`${target}/`.startsWith(ALLOWED)

/**
 * Every import from a `lib` module into `components` outside `components/ui`.
 *
 * Counts a TYPE import the same as a value. The rule is about which folder
 * knows about which, and a type edge is the same knowledge with the runtime
 * cost removed: `lib/handoff-pull.ts` took only the `RestoreReport` type from
 * `components/settings`, and that was enough to make a Settings panel's file
 * the definition a transport module is written against. Counts `export … from`
 * and a literal `import()` too, as `scan` does.
 *
 * Tests are not governed. A test under `lib` reads the SOURCE of the components
 * it pins (`?raw`) — that is the house way of asserting on JSX without mounting
 * it — and nothing imports a test, so it cannot close a cycle.
 *
 * Returns three lists. `offenders` are edges nothing excuses. `excepted` are the
 * edges `exceptions` excuses and the tree still has. `stale` are entries in
 * `exceptions` whose edge is gone, which fail the check so the list is deleted
 * from rather than left to describe a tree that no longer exists.
 */
export function findLibImports({ files, read, exceptions = EXCEPTIONS }) {
  const allowed = new Map(exceptions.map((entry) => [entry.file, new Set(entry.imports)]))
  const offenders = []
  const excepted = []
  const seen = new Map()
  let checked = 0

  for (const file of [...files].sort()) {
    if (!isLibModule(file)) continue
    checked += 1
    const targets = []
    for (const spec of scan(read(file) ?? '', file).edges) {
      const target = targetOf(spec, file)
      if (target !== null && isFeatureComponent(target) && !targets.includes(target))
        targets.push(target)
    }
    seen.set(file, targets)
    const excused = allowed.get(file)
    const refused = targets.filter((target) => excused?.has(target) !== true)
    const kept = targets.filter((target) => excused?.has(target) === true)
    if (refused.length > 0) offenders.push({ file, imports: refused })
    if (kept.length > 0) excepted.push({ file, imports: kept })
  }

  const stale = []
  for (const entry of exceptions) {
    const gone = entry.imports.filter((target) => seen.get(entry.file)?.includes(target) !== true)
    if (gone.length > 0) stale.push({ file: entry.file, imports: gone })
  }

  return { checked, offenders, excepted, stale }
}
