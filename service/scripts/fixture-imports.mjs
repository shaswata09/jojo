/**
 * Who may import the demo fixtures, and what the fixtures package may export —
 * the pure half of the fixtures section of `check-layers.mjs`.
 *
 * ## The rule, in two halves
 *
 *   (1) APPS    no file under an app's `src` imports `@jojo/service/data/…`
 *               unless it is named in FIXTURE_READERS, for the module and the
 *               names listed there. Tests are governed too.
 *   (2) PACKAGE no module in `service/data` re-exports anything. What it
 *               exports is what it declares, and what it declares is demo data.
 *
 * ## What it is a mechanism for
 *
 * `service/data` is the demo dataset: twelve invented applications, a timeline,
 * a vault, a profile. Its headers said "fixtures only" for months while it was
 * the import path for the domain itself. `data/seed.ts` re-exported `Stage`,
 * `Application`, `displayName` and `STAGE_LABEL` and declared `STAGES` and
 * `PERIODS`; `data/timeline.ts` re-exported eleven functions from `core/dates`;
 * `data/vault.ts` declared the three orderings the filters render. Each of
 * those was put there "so no call site moved", and no call site did: measured
 * on 2026-11-29, 195 app files — 135 on web, 60 on the phone — held 310 import
 * statements spelled `@jojo/service/data/…` or, on web, `@/data/…`, a façade
 * folder that was `export * from` the package and "marked for deletion". Not
 * one of those files wanted a fixture.
 *
 * Two things follow from an import path like that. A screen that needs six
 * stage names takes a module graph with two hundred lines of invented job
 * applications in it, and `import { STAGES, applications }` is one autocomplete
 * from shipping demo rows into a real screen. And `kg` may not read `data` at
 * all (DATA_READERS in `check-layers.mjs`), so every helper the service itself
 * needed had to move down to `kg/core` one at a time, each leaving a re-export
 * stub behind for the apps — which is how the stubs came to outnumber the
 * fixtures.
 *
 * All of it was repointed in one change: the vocabulary is declared in
 * `kg/core/model-*.ts`, the apps import `core/model`, `core/dates` and
 * `core/profile` by name, and the façade folder is gone. Half (2) is what stops
 * the stubs growing back, and half (1) is what stops an app reaching the
 * dataset — for a domain name or for a fixture — without saying so here.
 *
 * ## Why per file and per name
 *
 * The shape `APP_SEAMS` in `check-layers.mjs` and `EXCEPTIONS` in web's
 * `lib-imports.mjs` use: an entry excuses exactly what it names, so an excused
 * file that starts importing a second fixture still fails, and an entry whose
 * import has gone FAILS until it is deleted. The list can only shrink.
 *
 * ## Why regex
 *
 * For the reason `import-specifiers.mjs` gives, and built on its `CLAUSE`: what
 * is read is an import statement's clause and specifier, at a fixed position in
 * a statement. Unlike that file this one needs the NAMES too, so the clause is
 * captured rather than skipped, and `statementsIn` deals with the one thing
 * that file documents and can ignore — a match that begins at an earlier
 * `export`/`import` line and swallows the lines between.
 *
 * Nothing here reads a disk or exits, so `test/fixture-imports.test.ts` runs
 * the same code the lint does against planted trees and against both apps as
 * they were on the day before the repoint.
 */

import { BARE_IMPORT, CLAUSE, DYNAMIC } from './import-specifiers.mjs'

/** The fixtures package, as an app spells it. */
export const FIXTURES = '@jojo/service/data'

/**
 * The app files that may import a fixture, each for the module and names listed.
 *
 * EMPTY, and that is a measurement rather than an aspiration. After the repoint
 * no file in `web/src` or `mobile/src` — production or test — imports a fixture:
 * both apps load the demo by handing `seedToGraph` from `@jojo/service/repo/seed`
 * to the repository (`lib/data-set.ts`, `lib/store.tsx`), so the arrays are
 * compiled inside the package and never cross into an app as arrays. The one
 * app import left on the day was a test taking `toLabelId` from `data/labels`,
 * which was a rule and not a fixture; it lives in that test now.
 *
 * An entry is `{ file, module, names, why }`: `file` repo-relative and
 * '/'-separated, `module` the name after `@jojo/service/data/`, `names` the
 * imported names exactly (`'*'` for a namespace import, a re-exported star, a
 * side-effect import or an `import()`), and `why` one line saying what the file
 * needs the demo rows for that `seedToGraph` cannot give it. A test that wants
 * "some applications" should build them, or seed a repository and read them
 * back: a fixture imported into an app test pins that test to the demo's
 * wording.
 */
export const FIXTURE_READERS = []

/**
 * `import … from '…'` and `export … from '…'` with the clause captured.
 *
 * `[ \t]*` rather than `\s*` before the keyword so the keyword's own line is
 * where the match starts; the clause still crosses newlines, as it must.
 */
const STATEMENT = new RegExp(
  `(?:^|\\n)[ \\t]*(import|export)\\b(${CLAUSE})\\bfrom\\s*['"]([^'"]+)['"]`,
  'g',
)

/** A later statement keyword inside a captured clause: the real statement starts there. */
const LATER_KEYWORD = /\n[ \t]*(import|export)\b/g

/**
 * Every `import`/`export … from` statement in `source`: keyword, clause, specifier.
 *
 * The clause pattern stops at the first quote, so the specifier it reaches is
 * always a real one — but the scan can BEGIN too early. `export type X = Y`
 * on the line above an import holds no quote and no semicolon, so the match
 * starts at that `export` and runs through to the import's `from`. For reading
 * a specifier that is harmless. For reading names and telling an import from a
 * re-export it is not: the statement would be reported as `export … from` with
 * a type alias for a clause. So the clause is cut at the last line that starts
 * with a statement keyword, and that keyword is the one reported.
 */
export function statementsIn(source) {
  const out = []
  for (const match of source.matchAll(STATEMENT)) {
    let keyword = match[1]
    let clause = match[2]
    const later = [...clause.matchAll(LATER_KEYWORD)].pop()
    if (later) {
      keyword = later[1]
      clause = clause.slice(later.index + later[0].length)
    }
    out.push({ keyword, clause, spec: match[3] })
  }
  return out
}

/**
 * The names a clause binds from its module, as the MODULE spells them.
 *
 * `{ a, type B, c as d }` is `a`, `B`, `c` — the alias is the importer's
 * business and `type` does not change which export is reached. A namespace
 * (`* as ns`), a bare star (`export * from`) and anything that is not a brace
 * list are `'*'`: the whole module, which no entry should be granting lightly.
 * A default binding is `'default'`.
 */
export function namesIn(clause) {
  const text = clause.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ')
  const names = []
  const open = text.indexOf('{')
  const head = (open < 0 ? text : text.slice(0, open)).replace(/^\s*type\b/, '')
  if (head.includes('*')) names.push('*')
  else if (/[A-Za-z_$]/.test(head)) names.push('default')
  if (open >= 0) {
    for (const part of text.slice(open + 1, text.lastIndexOf('}')).split(',')) {
      const name = part
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)[0]
        .trim()
      if (name !== '') names.push(name)
    }
  }
  return names.length > 0 ? names : ['*']
}

/**
 * The fixture module a specifier reaches, or null: `'timeline'` for
 * `@jojo/service/data/timeline`, `''` for the bare `@jojo/service/data`.
 *
 * A relative path that lands in `service/data` counts as well. `check-no-copies`
 * already refuses an app reaching the package relatively, but that is a rule
 * about spelling, and this one should not depend on it to see the import.
 */
function fixtureModule(spec, from) {
  const bare = spec.replace(/\?.*$/, '')
  if (bare === FIXTURES) return ''
  if (bare.startsWith(`${FIXTURES}/`)) return bare.slice(FIXTURES.length + 1)
  if (bare.startsWith('.')) {
    const target = decodeURI(new URL(bare, `file:///${from}`).pathname.slice(1))
    if (target === 'service/data') return ''
    if (target.startsWith('service/data/'))
      return target.slice('service/data/'.length).replace(/\.tsx?$/, '')
  }
  return null
}

/** Every fixture import in one file: `[{ module, names }]`, one per statement. */
export function fixtureImportsIn(source, file) {
  const out = []
  for (const { clause, spec } of statementsIn(source)) {
    const module = fixtureModule(spec, file)
    if (module !== null) out.push({ module, names: namesIn(clause) })
  }
  for (const pattern of [BARE_IMPORT, DYNAMIC]) {
    for (const match of source.matchAll(pattern)) {
      const module = fixtureModule(match[1], file)
      if (module !== null) out.push({ module, names: ['*'] })
    }
  }
  return out
}

const isSource = (file) => /\.tsx?$/.test(file) && !file.endsWith('.d.ts')

/**
 * Half (1): every app import of a fixture, sorted into what nothing excuses,
 * what `readers` excuses, and the entries in `readers` that excuse nothing.
 *
 * `files` are repo-relative and '/'-separated; `read` returns a file's text or
 * null. Type-only imports count: a screen typed against the demo module is a
 * screen that imports it, and it was `import type { Application } from
 * '…/data/seed'` — two hundred times — that this rule was written about.
 *
 * `stale` FAILS the check, where `APP_SEAMS` only warns. A stale seam means a
 * file moved behind a hook, which is what that list asks for. A stale entry
 * here would be a standing permission to import the demo rows that nothing
 * uses, waiting for the next import to arrive unremarked.
 */
export function findFixtureImports({ files, read, readers = FIXTURE_READERS }) {
  const granted = new Map()
  for (const entry of readers) {
    granted.set(`${entry.file}|${entry.module}`, new Set(entry.names))
  }
  const offenders = []
  const allowed = []
  const seen = new Map()
  let checked = 0

  for (const file of [...files].sort()) {
    if (!isSource(file)) continue
    checked += 1
    const byModule = new Map()
    for (const { module, names } of fixtureImportsIn(read(file) ?? '', file)) {
      if (!byModule.has(module)) byModule.set(module, new Set())
      for (const name of names) byModule.get(module).add(name)
    }
    for (const [module, names] of byModule) {
      seen.set(`${file}|${module}`, names)
      const excused = granted.get(`${file}|${module}`)
      const refused = [...names].filter((name) => excused?.has(name) !== true).sort()
      const kept = [...names].filter((name) => excused?.has(name) === true).sort()
      if (refused.length > 0) offenders.push({ file, module, names: refused })
      if (kept.length > 0) allowed.push({ file, module, names: kept })
    }
  }

  const stale = []
  for (const entry of readers) {
    const used = seen.get(`${entry.file}|${entry.module}`)
    const gone = entry.names.filter((name) => used?.has(name) !== true)
    if (gone.length > 0) stale.push({ file: entry.file, module: entry.module, names: gone })
  }

  return { checked, offenders, allowed, stale }
}

/**
 * Half (2): every `export … from` in a fixtures module — `[{ file, spec, names }]`.
 *
 * ANY re-export, not only one from `kg/core`. A re-export of a sibling fixture
 * is harmless on its face, and it is also how `data/seed.ts` came to be two
 * modules under one name; the fixtures are few enough that each can be imported
 * from the file that declares it. Tests are not governed: a test exports
 * nothing anybody imports.
 */
export function findFixtureReexports({ files, read }) {
  const out = []
  for (const file of [...files].sort()) {
    if (!isSource(file) || /\.test\.tsx?$/.test(file)) continue
    for (const { keyword, clause, spec } of statementsIn(read(file) ?? '')) {
      if (keyword === 'export') out.push({ file, spec, names: namesIn(clause) })
    }
  }
  return out
}
