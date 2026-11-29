/**
 * Fails when the fork starts coming back.
 *
 * The other two guards check the code that is here. This one checks that there
 * is only one of it, and it exists because of a measurement rather than a
 * principle: `mobile/src/kg` was a `cp -R` of `web/src/kg` with the specifiers
 * rewritten, it drifted 813 lines over four months, and nothing in either app's
 * lint could see it. The copy was not a mistake anybody made carelessly — it was
 * the cheapest way to share code at the time, because Metro could not resolve a
 * package outside the project root and a workspace had not been set up. The
 * workspace exists now, so the copy is no longer the cheap option, and this file
 * is what makes it the expensive one: a paste that used to cost nothing and be
 * discovered months later now costs a red lint on the first run.
 *
 * Four rules, in the order a recurrence trips them:
 *
 *   (a) CONTENT     no file under web/src or mobile/src may share a normalised
 *                   hash with a file under service/. A `cp -R` is caught by
 *                   identity, in the window before it has had time to drift.
 *   (b) SPECIFIER   the package is reached as `@jojo/service/<layer>/<name>` or
 *                   not at all — never by a relative path, never through a
 *                   subpath the exports map does not declare.
 *   (c) SHAPE       `mobile/src/kg` holds the adapter and its contract test, and
 *                   `mobile/src/data` does not exist.
 *   (d) TWINS       the two apps do not quietly grow a third copy of the same
 *                   file between themselves.
 *
 * Rule (a) is the one with a subtlety. Comparing raw bytes would have missed the
 * copy that actually happened: the fork differed from its origin in the import
 * lines alone on the day it was made, because rewriting `@/kg/…` to a relative
 * path is exactly what a paste into a second app requires. So specifiers are
 * canonicalised to a spelling-independent form before hashing, which is what
 * makes the rule catch the copy on day one rather than on the day someone
 * happens to diff two directories.
 *
 * Deliberately NOT a similarity metric. A near-duplicate detector is a tuning
 * parameter and an argument; identity is neither. Something 90% copied and 10%
 * edited is a fork this file will not catch, and the honest answer is that the
 * layer guards, the conformance contract and the shared test suite are what
 * cover that case — this one covers the paste.
 */

import { readFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
/*
 * Shared with `check-layers.mjs` and `check-platform.mjs`, so the three guards
 * cannot disagree about which apps exist or which files a directory holds.
 * `workspace.mjs` carries the reason the apps are discovered from the root
 * `package.json` rather than named: a literal list is how a third app ends up
 * governed by none of the three.
 */
import { SERVICE, ROOT, appRoots, walk } from './workspace.mjs'
import { serviceExports } from './exports-map.mjs'

const APPS = appRoots()

/**
 * What each app's `src/kg` is allowed to contain, exhaustively.
 *
 * An allowlist rather than a size limit, because the failure this prevents is a
 * directory that grows one plausible file at a time. Every entry was argued for
 * in `docs/SERVICE-LAYER.md`: the driver is genuinely platform-specific, and its
 * contract test names a driver so it cannot live in the package that owns the
 * contract.
 *
 * Web has one too now. It did not, and the asymmetry was not a decision: the
 * mobile list was written when mobile's `src/kg` was an 81-file fork and web's
 * was where the layer had just left from, so nobody wrote the rule for the
 * directory that looked settled. Measured before adding it — a new `.tsx` under
 * `web/src/kg` passed all three guards and failed both under `mobile/src/kg`.
 * Web's list is longer because the IndexedDB driver is genuinely more than one
 * file: `idb` is wrapped, migrated, batched and channelled, and each of those
 * pieces is browser-only. That is a reason for the entries, not for the absence
 * of a list.
 */
const APP_KG_ALLOWED = {
  'mobile/src/kg': new Set(['storage/rn-driver.ts', 'storage/rn-conformance.test.ts']),
  'web/src/kg': new Set([
    'storage/idb-driver.ts',
    'storage/idb-driver.test.ts',
    'storage/idb-conformance.test.ts',
    'storage/idb-batch.ts',
    'storage/idb-events.ts',
    // Beside the module it tests, and browser-only for the same reason: what a
    // committed batch means to OTHER TABS is a question only this driver's
    // `DurableOp` shapes can answer. It is also the one place the boot-time
    // audit prune is told apart from a real write, which is what stopped a
    // second tab wiping the first one's undo stack.
    'storage/idb-events.test.ts',
    'storage/idb-handles.ts',
    'storage/idb-migrate.ts',
    'storage/channel.ts',
    'storage/probe.ts',
    // The FileStore every browser can run. Browser-only for the same reason the
    // driver is — IndexedDB exists in no other host — and it is the DEFAULT
    // rather than a fallback: Brave, Firefox and Safari ship no directory
    // picker, so this is where a user's documents actually live.
    //
    // Its conformance test sits beside it rather than in the package because it
    // needs `fake-indexeddb`, which is a web devDependency.
    'storage/idb-file-store.ts',
    'storage/idb-file-store.test.ts',
  ]),
}

/** Directories that must not come back at all. */
const FORBIDDEN_DIRS = [
  {
    dir: path.join(ROOT, 'mobile', 'src', 'data'),
    why:
      'The demo fixtures are `service/data`, compiled by `repo/seed.ts` inside the package; an app ' +
      'imports the domain from `@jojo/service/core/…` and never the fixtures. Mobile shipped a ' +
      'second copy of them with six names web did not have, and one of those — a `buildMonth` that ' +
      "closed over its own `TODAY` — differed from web's by an ARITY, so every call site compiled " +
      'clean while silently losing the today marker.',
  },
]

/**
 * Pairs of app files that are knowingly the same, with the reason each is.
 *
 * The idiom differs from `PENDING` in `check-platform.mjs` on purpose. A stale
 * PENDING entry is a failure, because it means a violation was fixed and its
 * exemption outlived it. An entry here that stops matching means the two files
 * DIVERGED, which is the normal and permitted end state for a pair of app files
 * — so it is not reported. What is reported is a FIFTH pair appearing, which is
 * the signal that "we'll revisit it" has quietly become "we always do it".
 *
 * All four are UI filter selection: which label chips and which role tabs are
 * active. They are not graph state — the test that decides what belongs in the
 * package is "does a platform event have to act on it", and a filter chip does
 * not pass it. They were left in the apps as an open question rather than as a
 * decision, and this list is where the question is recorded so it is asked
 * again by the guard rather than by nobody.
 *
 * `lib/today.ts` was expected to be the fifth and is not. It reads
 * `partsOf` from `@jojo/service/core/dates` in both apps (it was `@/data/timeline`
 * on web and `@jojo/service/data/timeline` on mobile until 2026-11-29, which
 * canonicalised to the same specifier, so the repoint changed nothing here),
 * and the two files are not the same code: web's exports an `onDayTurn`
 * subscription that mobile's does not. It is a near-twin, not a twin. D26 says
 * the clock is the app shell's decision, so its duplication is intended anyway;
 * the guard simply has nothing to say about it.
 */
const KNOWN_TWINS = [
  {
    file: 'lib/labels.tsx',
    // Was 'UI state, not graph state'. That reason was wrong and the exemption
    // it bought cost a live bug: the two copies drifted 58 lines, web learned
    // to drop a selected keyword that had since been deleted, and mobile did
    // not — so resetting the demo left the phone's list reading "0 shown, 12
    // total" with no chip on screen to explain it. WHICH KEYWORDS ARE LIT is
    // app state; WHICH OF THEM STILL EXIST is a question about the graph, and
    // that half now lives in `kg/core/label-selection` and is shared. What is
    // left twinned is the provider wiring around it.
    why: 'the provider wiring; the rule itself is shared in kg/core/label-selection',
  },
  { file: 'lib/labels-context.ts', why: 'the context object for the above' },
  { file: 'lib/roles.tsx', why: 'role filter selection — same argument' },
  { file: 'lib/roles-context.ts', why: 'the context object for the above' },
  {
    file: 'i18n/domain.ts',
    // The seam again: `domainText` (the logic and the English) is shared in
    // `kg/core/domain-text.ts`. This binds it to `@/i18n/i18n`, which is a
    // different i18next instance in each app, and adds the hook that subscribes
    // a component to that instance's language changes.
    why: "binds the shared kg/core/domain-text to each app's own i18next instance",
    maxLines: 30,
  },
  {
    file: 'i18n/advice.ts',
    // The same seam as `i18n/domain.ts`, for the Statistics advice: the logic
    // and the English are `kg/core/advice-text.ts`, bound here to each app's
    // own i18next instance, with the hook that follows its language changes.
    why: "binds the shared kg/core/advice-text to each app's own i18next instance",
    maxLines: 30,
  },
  {
    file: 'lib/cv-agent.ts',
    // The 122 lines of extraction that used to be here are in
    // `kg/react/use-read-cv.ts` and shared. What is left is the seam: this file
    // names `@/lib/llm` and `@/lib/read-document`, which are the same two
    // spellings in both apps and different modules behind them. That is why the
    // text is identical and why it cannot be shared — and `maxLines` is what
    // keeps the exemption honest, because the labels entry above is the record
    // of what happens when one silently grows a rule back.
    why: 'the platform seam: two `@/`-aliased imports and a call; the reading is shared in kg/react/use-read-cv',
    maxLines: 25,
  },
  {
    file: 'lib/fit-agent.ts',
    // Argued up from 25 on 2026-09-12, which is what the failure message above
    // asks for rather than a quiet edit. The seam grew for one reason: the fit
    // panel's state machine moved into `kg/react/use-fit.ts` — it was 127
    // byte-identical lines in two panel files that nothing compared — and that
    // hook cannot construct its own cancellation, because `kg/react` may not
    // name `AbortSignal` (see `Cancellation` in `agent/loop.ts`). So the seam
    // now wires two hooks and hands over one `AbortController`. Still wiring:
    // there is no rule in it — every line is an import, an export, a call, or
    // the nine that build a controller and hand back its two fields.
    why: 'the same seam for kg/react/use-read-fit, plus the AbortController kg/react may not name',
    maxLines: 45,
  },
  /*
   * The five below surfaced on 2026-11-11, the day `fingerprint` stopped
   * hashing comments. Each pair was already the same CODE and differed only in
   * its header comment (or, for deadline, one `export`), so the guard had never
   * seen them. Recorded rather than refactored: mobile is out of scope for that
   * change, and each is the same kind of platform seam as cv-agent above. The
   * caps are their size on that day plus a little, so they cannot grow a rule
   * back silently.
   */
  {
    file: 'lib/checklist-agent.ts',
    why: 'the transport seam for kg/react/use-draft-checklist — same shape as cv-agent',
    maxLines: 48,
  },
  {
    file: 'lib/duplicate-agent.ts',
    why: 'the transport seam for kg/react/use-duplicate-check',
    maxLines: 20,
  },
  {
    file: 'lib/ids.ts',
    why: 'app-side id helpers over kg/core/ref; candidates to move into the package',
    maxLines: 70,
  },
  {
    file: 'lib/jobs.tsx',
    why: "the provider wiring around kg/react/jobs and each app's toast port",
    maxLines: 80,
  },
  {
    // Different paths in the two apps, hence `twin`: `file` is mobile's,
    // `twin` is web's. Both read the DEADLINE_DETAIL sentinel from kg/tools;
    // the predicate belongs beside it in the package.
    file: 'lib/deadline.ts',
    twin: 'components/applications/deadline.ts',
    why: 'the application-deadline predicate over the DEADLINE_DETAIL sentinel; should move into kg',
    maxLines: 40,
  },
]

/* -------------------------------------------------------------------------- */

const rel = (file) => path.relative(ROOT, file).split(path.sep).join('/')

/**
 * A module specifier reduced to what it POINTS AT, not how it is spelled.
 *
 * `@/kg/core/model`, `@jojo/service/core/model`, `../core/model` and `./model`
 * are four spellings of one module, and rewriting exactly this is what turned
 * `web/src/kg` into `mobile/src/kg`. Reducing them to a common form is what lets
 * rule (a) compare a copy against its original on the day the copy is made
 * rather than months later.
 *
 * The reduction is to the FINAL SEGMENT — `model` — and the first attempt was
 * cleverer than that. It resolved relative paths against the file and expressed
 * them relative to the tree root, which is exact and which made the rule depth
 * sensitive: pasting `service/kg/core/dates.ts` to `mobile/src/lib/dates.ts`
 * turned its `./model` into `lib/model` where the original read `kg/core/model`,
 * and the copy went unreported. The same paste landing at the same depth WAS
 * caught, so the rule was passing or failing on where the copy happened to
 * land. A basename throws away the layer and keeps the shape, which is what a
 * whole-file fingerprint needs. Two different modules with the same basename
 * would have to be identical in every other byte to collide, and if they are,
 * one of them is a copy.
 */
const canonicalSpecifier = (spec) => spec.split('/').pop()

const SPECIFIER_LITERAL = /(['"])((?:@jojo\/service|@\/|\.{1,2}\/)[^'"]*)\1/g

/**
 * Source with its comments removed, so the fingerprint is of the CODE.
 *
 * A small scanner rather than a regex, because the code is full of strings that
 * contain `//` (every URL) and `/*` (glob patterns). Quote, template and
 * regex-literal states are tracked. Regex literals were not, and a quote inside
 * one (`/['"]/`) opened a "string" that ran on past the real comments, which
 * were then hashed as code (R38) — two copies whose comments differed went
 * unreported. A `/` starts a regex where an expression can start: after an
 * operator, an opening bracket, a comma, or a keyword such as `return`; after
 * a name, a number or a closing bracket it is division.
 */
const REGEX_AFTER_WORD = new Set([
  'return',
  'typeof',
  'instanceof',
  'in',
  'of',
  'new',
  'delete',
  'void',
  'throw',
  'case',
  'do',
  'else',
  'yield',
  'await',
])

/** Whether a `/` at `i` (not `//` or `/*`) begins a regex literal, judged from what precedes it in `out`. */
function regexCanStart(out) {
  let j = out.length - 1
  while (j >= 0 && /\s/.test(out[j])) j -= 1
  if (j < 0) return true
  const prev = out[j]
  if (/[\w$]/.test(prev)) {
    let k = j
    while (k >= 0 && /[\w$]/.test(out[k])) k -= 1
    return REGEX_AFTER_WORD.has(out.slice(k + 1, j + 1))
  }
  return !/[)\]}'"`]/.test(prev)
}

/** The index just past a regex literal starting at `i`, honouring escapes and `[...]` classes. */
function regexEnd(text, i) {
  let j = i + 1
  let inClass = false
  while (j < text.length && text[j] !== '\n') {
    const c = text[j]
    if (c === '\\') j += 2
    else {
      if (c === '[') inClass = true
      else if (c === ']') inClass = false
      else if (c === '/' && !inClass) return j + 1
      j += 1
    }
  }
  // Unterminated on its line: not a regex after all. Treat the `/` as division.
  return i + 1
}

function stripComments(text) {
  let out = ''
  let i = 0
  let quote = null
  while (i < text.length) {
    const ch = text[i]
    if (quote !== null) {
      out += ch
      if (ch === '\\') {
        out += text[i + 1] ?? ''
        i += 2
        continue
      }
      if (ch === quote) quote = null
      i += 1
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      out += ch
      i += 1
      continue
    }
    if (ch === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i += 1
      continue
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end === -1 ? text.length : end + 2
      out += ' '
      continue
    }
    if (ch === '/' && regexCanStart(out)) {
      const end = regexEnd(text, i)
      out += text.slice(i, end)
      i = end
      continue
    }
    out += ch
    i += 1
  }
  return out
}

/**
 * The hash rules (a) and (d) compare.
 *
 * Specifiers are canonicalised because a copy that crossed a package boundary
 * always rewrites them. Comments, whitespace and the `export` keyword are
 * dropped, and that is a change of mind: the whole file used to be hashed, on
 * the argument that a paste keeping the doc comments is the one most worth
 * catching. It is — but a paste that EDITS one comment, or adds one `export`,
 * was then a different hash and went unreported: `web/src/components/
 * applications/deadline.ts` and `mobile/src/lib/deadline.ts` differed by a
 * single `export` and passed. A copy is a copy of the code; what the comments
 * say and which names leave the module do not make it a second implementation.
 */
function fingerprint(file) {
  const text = stripComments(
    readFileSync(file, 'utf8')
      .replace(/\r\n/g, '\n')
      .replace(SPECIFIER_LITERAL, (_m, q, spec) => `${q}${canonicalSpecifier(spec)}${q}`),
  )
    .replace(
      /(^|[;{}\s])export\s+(?=(?:default\s+|declare\s+)?(?:async\s+)?(?:const|let|var|function|class|type|interface|enum|abstract)\b)/g,
      '$1',
    )
    .replace(/\s+/g, ' ')
    .trim()
  return createHash('sha256').update(text).digest('hex')
}

const failures = []
const fail = (text) => failures.push(text)

/* --- (a) content ---------------------------------------------------------- */

const service = new Map()
for (const file of walk(SERVICE)) {
  if (rel(file).startsWith('service/scripts/')) continue
  service.set(fingerprint(file), file)
}

for (const app of APPS) {
  for (const file of walk(app)) {
    const twin = service.get(fingerprint(file))
    if (twin === undefined) continue
    fail(
      `${rel(file)} is a copy of ${rel(twin)}.\n` +
        `      Import it — '@jojo/service/…' — rather than pasting it. This is exactly how ` +
        `mobile/src/kg happened,\n      and it drifted 813 lines before anybody looked. If the ` +
        `shared file is nearly right, change the shared file:\n      both suites run against it, ` +
        `which is the point.`,
    )
  }
}

/* --- (b) specifier -------------------------------------------------------- */

/**
 * Where each declared subpath of the exports map lands on disk.
 *
 * Checked against the filesystem rather than trusted, because the failure mode
 * is Metro's: an undeclared or misspelled subpath was measured falling back to
 * file-based resolution with a WARNING rather than an error, so a typo reaches a
 * device as a second module instance instead of as a red build.
 *
 * READ from `package.json` (`exports-map.mjs`), not listed here. This was a
 * literal object, which made the rule below "the specifier is in this script's
 * list" rather than "the specifier is in the map": a layer renamed in `exports`
 * and left in the list kept passing here, and the Guide's code graph kept a
 * third list of its own that nothing compared with either.
 *
 * `EXPORTED` is the layer stars, each layer to the directory it lands in
 * (`core` to `kg/core`). `crypto` is among them and is the one layer whose
 * implementation is shared rather than adapted per app: both ends of a pairing
 * must derive byte-identical keys, so two copies is a correctness bug rather
 * than duplication. See kg/crypto/noble-secrets.ts. `EXACT` is the keys that
 * name one file, `log` and the `.tsx` files under `react/`.
 */
const { layers: EXPORTED, exact: EXACT } = serviceExports()

/** The exact keys with no layer in front of them: `@jojo/service/log`. */
const BARE = Object.keys(EXACT).filter((key) => !key.includes('/'))

/*
 * The map itself, before any import is read against it: a star whose directory
 * is gone, or an exact key whose file is, resolves nowhere for every importer
 * at once, and is cheaper to read here than as that many missing files.
 */
for (const [layer, dir] of Object.entries(EXPORTED)) {
  if (existsSync(path.join(SERVICE, dir))) continue
  fail(
    `service/package.json exports './${layer}/*' from '${dir}/', and service/${dir} does not exist.\n` +
      `      Rename or remove the entry with the directory. Adding or renaming a layer is a manual ` +
      `edit to that map.`,
  )
}
for (const [key, file] of Object.entries(EXACT)) {
  if (existsSync(path.join(SERVICE, file))) continue
  fail(
    `service/package.json exports './${key}' from '${file}', and service/${file} does not exist.\n` +
      `      An exact key names ONE file; remove the entry or point it at where the file went.`,
  )
}

/**
 * Modules the exports map reaches and no app may name.
 *
 * The map is eight stars, one per layer, and a star is a LAYER boundary rather
 * than an API boundary: `@jojo/service/tools/runtime-tx` resolves as readily as
 * `@jojo/service/tools/runtime`. The three transaction internals are the ones
 * that matter. `makeTx` and `stage` write into a buffer, and `repo.commit` being
 * the only path from a buffer to the durable op list is the whole of D12 — an
 * app holding `makeTx` can write to the graph with no journal entry and no
 * before-image, which is a write that cannot be undone and does not appear in
 * the audit log. `boot-live` and `boot-ready` are continuations of `boot`, not
 * entry points, and calling one directly skips the trust boundary in the other.
 *
 * Enforced HERE rather than by narrowing the map, deliberately. Replacing
 * `"./tools/*"` with explicit keys would restrict resolution itself, which is
 * stronger — but it is also a change to how four resolvers behave, on a package
 * whose own `//exports` note records that one character across those four cost
 * two probes to get right. Nothing imports any of these today (measured across
 * both apps), so what is needed is a rule that says so before the first one does,
 * and this file already reads every app specifier. The map stays the shape the
 * bundlers agreed on; the boundary is stated where it can be argued with.
 */
const APP_MAY_NOT_IMPORT = {
  'tools/runtime-tx': 'the transaction writer',
  'tools/runtime-buffer': 'the transaction buffer',
  'tools/runtime-overlay': 'the transaction read overlay',
  'repo/boot-live': 'a continuation of boot(), not an entry point',
  'repo/boot-ready': 'a continuation of boot(), not an entry point',
}

/**
 * The `import.meta.glob(...)` calls in a file that read their matches as TEXT.
 *
 * Returns the source of each call whose options carry `query: '?raw'`, so the
 * relative-path rule can tell a glob that instantiates modules — which it must
 * still refuse — from one that only reads them.
 *
 * A balanced-paren scan rather than a regex: the call spans several lines and
 * contains both quotes and braces, and a regex for that is a regex that is
 * wrong on the first call somebody formats differently.
 */
function rawGlobs(text) {
  const out = []
  const OPEN = 'import.meta.glob('
  for (let at = text.indexOf(OPEN); at !== -1; at = text.indexOf(OPEN, at + 1)) {
    let depth = 0
    let end = at + OPEN.length - 1
    for (; end < text.length; end += 1) {
      if (text[end] === '(') depth += 1
      else if (text[end] === ')') {
        depth -= 1
        if (depth === 0) break
      }
    }
    const call = text.slice(at, end + 1)
    if (/query:\s*(['"])\?raw\1/.test(call)) out.push(call)
  }
  return out
}

const SERVICE_IMPORT = /(['"])(@jojo\/service[^'"]*)\1/g
const RELATIVE_REACH = /(['"])((?:\.\.\/)+service\/[^'"]*)\1/g

for (const app of APPS) {
  for (const file of walk(app)) {
    const text = readFileSync(file, 'utf8')

    for (const [, , spec] of text.matchAll(RELATIVE_REACH)) {
      /*
       * A `?raw` glob is the one exemption, and it is narrow on purpose.
       *
       * The harm this rule names is a second MODULE INSTANCE: Metro does not
       * consult the exports map for a relative path, so the module resolves
       * twice and the graph's singleton quietly becomes two. A `?raw`
       * specifier cannot cause that — the bundler hands back the file's text
       * and instantiates nothing, so there is no instance to duplicate.
       *
       * What reaches for it is `code-structure.test.ts`, which measures the
       * service directories the guide page prints. Those seven rows went
       * unguarded because the glob is app-rooted, and every one of them had
       * drifted by 2026-08-27 — `service/kg/core` printing 77 files for a
       * directory holding 120. Reading the sources as text is the only way to
       * hold that honest from inside the app.
       *
       * Recognised by reading the `import.meta.glob` call the specifier sits
       * in, rather than by a suffix on the string. The suffix would have been
       * simpler to check here — and Vite returns nothing for it, so the
       * placement this guard could read most easily is the one that does not
       * work, and the option is what has to be read.
       */
      if (rawGlobs(text).some((call) => call.includes(spec))) continue
      fail(
        `${rel(file)} reaches into the package with a relative path ('${spec}').\n` +
          `      Write '@jojo/service/<layer>/<name>'. A relative path bypasses the exports map ` +
          `entirely,\n      and Metro does not consult 'exports' for one — so the module arrives ` +
          `as a SECOND copy of\n      something the graph holds as a singleton, with no error ` +
          `anywhere.`,
      )
    }

    for (const [, , spec] of text.matchAll(SERVICE_IMPORT)) {
      if (BARE.some((key) => spec === `@jojo/service/${key}`)) continue
      const parts = spec.slice('@jojo/service/'.length).split('/')
      const dir = EXPORTED[parts[0]]
      const name = parts.slice(1).join('/')
      if (spec === '@jojo/service' || dir === undefined || parts.length !== 2) {
        fail(
          `${rel(file)} imports '${spec}', which the exports map does not declare.\n` +
            `      The map is '@jojo/service/<layer>/<name>' for ${Object.keys(EXPORTED).join(', ')} ` +
            `plus ${BARE.map((key) => `'@jojo/service/${key}'`).join(', ')}.\n      There is no root export and no barrel, deliberately: ` +
            `a barrel blinds layerOf() in check-layers.mjs,\n      and Metro's minifier tree-shakes ` +
            `less than Rollup's, so a core barrel drags statistics.ts into every screen.`,
        )
        continue
      }
      const why = APP_MAY_NOT_IMPORT[`${parts[0]}/${name}`]
      if (why !== undefined) {
        fail(
          `${rel(file)} imports '${spec}' — ${why}.\n` +
            `      The exports map is one star per LAYER, so this resolves; that is a fact about ` +
            `the map rather\n      than permission. Go through the layer's entry point: the tool ` +
            `runtime for a write,\n      'repo/boot' for a boot. A transaction written outside ` +
            `repo.commit has no journal entry and\n      no before-image, which is a write with ` +
            `no undo and no audit row (D12).\n      See APP_MAY_NOT_IMPORT in this script.`,
        )
        continue
      }
      const suffix = ['.ts', '.tsx'].find((ext) => existsSync(path.join(SERVICE, dir, name + ext)))
      if (suffix === undefined) {
        fail(
          `${rel(file)} imports '${spec}', and ${dir}/${name}.ts does not exist.\n` +
            `      Metro was measured resolving an undeclared subpath by falling back to the ` +
            `filesystem with a\n      warning rather than an error, so this class of typo reaches a ` +
            `device rather than a build log.`,
        )
      }
    }
  }
}

/* --- (c) shape ------------------------------------------------------------ */

/*
 * Driven by the discovered apps, not by the keys of APP_KG_ALLOWED.
 *
 * Keying the loop on the allowlist meant an app with no entry was not checked at
 * all — the absence of a rule read as permission, which is backwards. An
 * unlisted app now gets an EMPTY allowlist, so the first file under its `src/kg`
 * fails and says what to do about it. That is the safe direction: a genuinely
 * new adapter is a deliberate act and a one-line edit here, whereas a silent
 * second copy of the layer is the failure this whole file is about.
 */
for (const appSrc of APPS) {
  const appKg = `${rel(appSrc)}/kg`
  const allowed = APP_KG_ALLOWED[appKg] ?? new Set()
  const root = path.join(appSrc, 'kg')
  if (!existsSync(root)) continue
  for (const file of walk(root)) {
    const inside = path.relative(root, file).split(path.sep).join('/')
    if (allowed.has(inside)) continue
    fail(
      `${appKg}/${inside} is not one of the ${allowed.size} files that belong there.\n` +
        `      ${appKg} holds only what is genuinely platform-specific — the driver, the pieces it ` +
        `is built\n      from, and the contract test that names it. Everything else under kg is ` +
        `@jojo/service,\n      shared, and covered by one suite instead of two. If this file really ` +
        `is platform-only,\n      add it to APP_KG_ALLOWED in this script; if it is not, it belongs ` +
        `in the package.`,
    )
  }
}

for (const { dir, why } of FORBIDDEN_DIRS) {
  if (!existsSync(dir)) continue
  fail(`${rel(dir)} exists again.\n      ${why}`)
}

/* --- (d) twins ------------------------------------------------------------ */

/*
 * An exemption is for wiring, and wiring is short.
 *
 * `lib/labels.tsx` is on this list because two copies drifted 58 lines and the
 * exemption was what let them: the entry said "UI state, not graph state", that
 * reason stopped being true, and nothing checked. A line bound does not decide
 * whether an entry's reason is right, but it does mean a file cannot quietly
 * outgrow one — a wrapper that has become a rule fails here and gets argued
 * about again, which is the whole point of the list.
 */
const overgrown = (file, entry) => {
  if (entry.maxLines === undefined) return null
  const lines = readFileSync(file, 'utf8').split('\n').length
  return lines > entry.maxLines ? lines : null
}

/**
 * The exemption for a pair, matched on BOTH paths. Most entries name one path
 * that both apps share; an entry with `twin` names a pair that lives at
 * different paths, in either order.
 */
const exemptionFor = (a, b) =>
  KNOWN_TWINS.find((t) => {
    const other = t.twin ?? t.file
    return (t.file === a && other === b) || (t.file === b && other === a)
  })

/*
 * Every pair of apps, not web against mobile.
 *
 * The comparison was `web/src` on one side and `mobile/src` on the other, which
 * is exhaustive for two apps and silently partial for three: a file shared by
 * mobile and a desktop app, or by web and a desktop app, would never have been
 * looked at. Fingerprints are collected per app and compared across every pair,
 * so a third app costs a third column rather than leaving two thirds of the
 * surface unchecked.
 *
 * A KNOWN_TWINS entry names a path INSIDE an app, so it exempts that path in
 * whichever pair it turns up in — the honest reading of the list, whose four
 * entries say "this file is deliberately duplicated" and not "deliberately
 * duplicated between these two apps specifically".
 */
const printed = new Set()
const byApp = APPS.map((src) => {
  const seen = new Map()
  for (const file of walk(src)) seen.set(fingerprint(file), file)
  return { src, seen }
})

for (let i = 0; i < byApp.length; i += 1) {
  for (let j = i + 1; j < byApp.length; j += 1) {
    for (const [print, file] of byApp[j].seen) {
      const twin = byApp[i].seen.get(print)
      if (twin === undefined) continue
      const inside = path.relative(byApp[j].src, file).split(path.sep).join('/')
      const twinInside = path.relative(byApp[i].src, twin).split(path.sep).join('/')
      const exemption = exemptionFor(inside, twinInside)
      if (exemption) {
        // Either side may grow, so both are measured.
        const grown = [file, twin].find((f) => overgrown(f, exemption) !== null)
        if (grown === undefined) continue
        const lines = overgrown(grown, exemption)
        fail(
          `${rel(grown)} is exempt as "${exemption.why}" but is now ${lines} lines, over its ` +
            `${String(exemption.maxLines)}-line bound.\n      An exemption is for wiring. Either move ` +
            `what grew into @jojo/service, or argue the bound up on purpose.`,
        )
        continue
      }
      const key = `${rel(twin)}|${rel(file)}`
      if (printed.has(key)) continue
      printed.add(key)
      fail(
        `${rel(file)} and ${rel(twin)} are the same file.\n` +
          `      Two apps holding one file is how the last fork started. Either it belongs in ` +
          `@jojo/service —\n      the test is whether a platform event has to act on it — or the ` +
          `duplication is deliberate, in which\n      case add it to KNOWN_TWINS in this script with ` +
          `the reason, so the next one is a decision too.`,
      )
    }
  }
}

/* -------------------------------------------------------------------------- */

if (failures.length > 0) {
  console.error(`\ncheck-no-copies: ${failures.length} finding(s)\n`)
  for (const f of failures) console.error(`  ${f}\n`)
  console.error(
    'The rule: one copy, imported. `cp -R` was the cheapest way to share this code before the\n' +
      'workspace existed. It is not any more, and this guard is what makes that true rather than\n' +
      'aspirational. See docs/SERVICE-LAYER.md §8.\n',
  )
  process.exit(1)
}

console.log('check-no-copies: one copy of the service layer, reached through the exports map')
