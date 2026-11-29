/**
 * Fails when `src/lib` imports a feature component.
 *
 * ## The rule
 *
 * `lib` may import `components/ui` only. Everything else under `components`
 * imports `lib`, never the other way round.
 *
 * `lib` is the layer under the screens: the store wiring, the URL codecs, the
 * contexts and the adapters every feature folder reads. `components/ui` is the
 * primitives — a button, a toast — which know nothing about the app and sit
 * under `lib` in the same sense. A feature folder (`applications`, `settings`,
 * `guide`, `common`, …) sits above both.
 *
 * ## What it is a mechanism for
 *
 * Nothing stated a direction, so the two folders imported each other, and a
 * review on 2026-11-29 found six `lib` modules reaching up: the dialog host
 * (filed under `lib`, importing four feature dialogs), a transport module
 * typed against a Settings panel's file, the search index reading the Guide's
 * section lists, a keyboard hook borrowing a predicate from `components/common`,
 * a rendered empty state living in `lib`, and the store provider mounting its
 * gate. There was no cycle that day. But some thirty modules import
 * `@/lib/dialogs-context`, the dialogs that host mounted among them, so each of
 * those edges was one import away from one — and an import cycle in a Vite app
 * is not a lint error. It is a binding that is `undefined` at the moment its
 * importer runs, on one load order and not another.
 *
 * The service package guards its layers with `check-layers.mjs`; this app's
 * lint was oxlint plus `check-outside-router.mjs`, and oxlint has no rule for
 * which folder may import which. Position is what this checks, as the router
 * check does.
 *
 * ## What it does
 *
 * Reads every module under `src/lib` — tests excepted, see `lib-imports.mjs` —
 * and fails on any import that resolves under `src/components` and outside
 * `src/components/ui`: static, `export … from`, a literal `import()`, by the
 * `@/` alias or by a relative path, a value or a type.
 *
 * It also fails on a STALE exception. `EXCEPTIONS` in `lib-imports.mjs` names
 * the edges that are kept on purpose, each with the reason it is not simply a
 * move; when the edge goes, the entry has to go with it, or the list ends up
 * excusing a file for something it no longer does and will quietly excuse it
 * again when it comes back.
 *
 * ## The fix is one of three
 *
 * Something in `lib` that renders a feature is a component: move it under
 * `components`. Something pure in `components` that `lib` needs is not a
 * component: move it under `lib`. Something `lib` needs to READ from a feature —
 * a list, a registry — is handed in by the caller, or lives in a data module
 * under `lib` that the feature reads too.
 *
 * The walk itself is `lib-imports.mjs`, pure, so the web tests run the same code
 * against planted trees and this app's own sources. This file is the part that
 * reads the disk and exits. An optional argument names a different `src`, which
 * is how a copy with an offender planted in it is checked.
 */

import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findLibImports } from './lib-imports.mjs'

const SRC = process.argv[2]
  ? resolve(process.argv[2])
  : resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src')

/** A '/'-separated path relative to `src`, on this machine's disk. */
const onDisk = (path) => join(SRC, ...path.split('/'))

/** Every file under `dir`, '/'-separated and relative to `src`. */
function filesUnder(dir) {
  const out = []
  for (const entry of readdirSync(onDisk(dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`
    if (entry.isDirectory()) out.push(...filesUnder(path))
    else if (entry.isFile()) out.push(path)
  }
  return out
}

let result
try {
  result = findLibImports({
    files: filesUnder('lib'),
    read: (path) => {
      try {
        return readFileSync(onDisk(path), 'utf8')
      } catch {
        return null
      }
    },
  })
} catch (error) {
  console.error(`check-lib-imports: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}

if (result.offenders.length > 0) {
  console.error('check-lib-imports: src/lib imports a feature component.\n')
  console.error('lib may import components/ui only. Everything else under components sits')
  console.error('ABOVE lib and imports it, so each of these is one import away from a cycle.\n')
  for (const { file, imports } of result.offenders) {
    console.error(`  ${file}`)
    for (const target of imports) console.error(`    imports ${target}`)
  }
  console.error('\nIf the lib module renders a feature, it is a component: move it under')
  console.error('components. If what it needs is pure, that is not a component: move it under')
  console.error('lib. If neither is a plain move, name the edge in EXCEPTIONS in')
  console.error('scripts/lib-imports.mjs with the reason, and say so in review.')
}

if (result.stale.length > 0) {
  if (result.offenders.length > 0) console.error('')
  console.error('check-lib-imports: an exception outlived its import.\n')
  for (const { file, imports } of result.stale) {
    console.error(`  ${file}`)
    for (const target of imports) console.error(`    no longer imports ${target}`)
  }
  console.error('\nDelete the entry from EXCEPTIONS in scripts/lib-imports.mjs: an excuse that')
  console.error('stays after the edge has gone excuses it again when it comes back.')
}

if (result.offenders.length > 0 || result.stale.length > 0) process.exit(1)

// The exceptions are printed on a pass, by name: a list nobody is shown is a
// list nobody shortens.
const kept = result.excepted.map(({ file, imports }) => `${file} x${String(imports.length)}`)
console.log(
  `check-lib-imports: lib imports components/ui only (${String(result.checked)} modules; named exceptions: ${kept.length > 0 ? kept.join(', ') : 'none'})`,
)
