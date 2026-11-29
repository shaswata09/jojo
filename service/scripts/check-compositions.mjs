/**
 * Fails when the one hand-written half of the tool graph falls behind the code.
 *
 * `kg/agent/tool-graph.ts` derives almost everything it knows from the registry:
 * which tools consume an id of which type, and which produce one. That
 * derivation cannot drift, because it reads the same schemas the tools run on.
 *
 * One thing cannot be derived. A tool that calls another tool inside its own
 * `run` — `application.create` minting an organisation, `application.stage.advance`
 * minting a timeline item — declares that nowhere a type can see. It is a
 * function body. So `COMPOSES` lists them by hand, and a hand-written list of
 * facts about code is exactly the shape of thing this repo has been bitten by
 * before.
 *
 * This is what stops it being one. Every `ctx.call` on a string literal in the
 * tool sources must appear in `COMPOSES`. Add a composing call and forget the
 * table, and lint goes red on the first run rather than the table quietly
 * under-reporting what that tool can change.
 *
 * (It said "rather than the retriever quietly offering a model a tool whose
 * helper it never mentioned". The retriever does not read the table: it
 * imports `closeOver` and nothing else from that file. What reads `COMPOSES`
 * today is `shrinkable` in `kg/agent/bench-fixtures.test.ts`, which uses it to
 * know which record types a benchmark conversation could legitimately end up
 * with fewer of.)
 *
 * ## Under WHICH tool, not only whether
 *
 * This read the table as one flat set of names: a callee passed if it appeared
 * under ANY parent. `application.delete` calls `timeline.item.delete` and had
 * no entry at all, and this script printed success, because the name is listed
 * under `application.create`. Its own failure text asked for the entry "under
 * the tool whose run reaches them" and never looked. It was also reading more
 * than the table: the slice began at the first occurrence of the WORD
 * `COMPOSES`, which is in that file's header comment, so every quoted dotted
 * name from line 18 to the end of the file counted as declared.
 *
 * So the table is now read as what it is — parent to children, from
 * `export const COMPOSES` to the bracket that closes it, comments excluded —
 * and there are two rules:
 *
 *   - A `ctx.call('x')` written directly inside a `defineTool({ name: 'T' … })`
 *     block must be listed under `T`. The caller is not in doubt there.
 *   - A `ctx.call('x')` in a shared helper (`syncDeadline`, `settleDeadline`,
 *     `syncKeywords` in `application-fields.ts`) must be listed under SOME
 *     parent. Which tools reach a helper is a question about the call graph of
 *     plain functions, and answering it by reading text would be guessing; the
 *     any-parent rule is the half that can be checked honestly.
 *
 * ## All three spellings of a string, because the guard is only as wide as it reads
 *
 * This scanned `'…'` alone. An audit copied the tool tree, added
 * `ctx.call("organisation.not.declared")` to it and ran this script: it printed
 * success. The same call in single quotes failed it. So one keystroke was the
 * difference between a guarded composition and an unguarded one, and the only
 * thing holding the line was Prettier's `singleQuote` — which `npm run lint`
 * does not run, and which `gate.sh` did not run either at the time. A guard
 * whose soundness rests on a formatter nobody executes is not a guard. (The
 * gate has checked formatting since 2026-11-29; this still reads all three
 * spellings, so it does not come to rest on that check.)
 *
 * Backticks are read for the same reason. A template literal with a `${}` in it
 * is deliberately NOT matched: there is no name to read, so half-reading one
 * would invent a target rather than report a real call.
 *
 * ## Why here rather than in a vitest test
 *
 * It was written as one first, and `check-platform` refused it — correctly.
 * Reading source files needs `node:fs`, and `kg/` is mounted unchanged inside
 * React Native and a browser, neither of which can resolve it. A guard that
 * reads the repo belongs beside the other guards that read the repo, which is
 * here.
 *
 * ## What it deliberately does NOT check
 *
 * That every entry in `COMPOSES` has a matching call site. The table is allowed
 * to name a composition that a refactor has since inlined — that over-states
 * what a tool reaches, which is the direction that hides nothing. The unsafe
 * direction is a call site with no entry, and that is the only thing failed on.
 *
 * Nor that every tool reaching a shared helper lists the helper's calls: see
 * the second rule above.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tokens } from './test-titles.mjs'

/*
 * The package root, or the one named on the command line.
 *
 * The argument exists for `test/check-compositions.test.ts`, which runs this
 * against a copy of the tool tree with an entry taken out — the experiment the
 * header describes an audit doing by hand, kept as a test so the hole it found
 * cannot reopen unnoticed.
 */
const root = process.argv[2]
  ? resolve(process.argv[2])
  : join(dirname(fileURLToPath(import.meta.url)), '..')
const toolsDir = join(root, 'kg', 'tools')
const graphFile = join(root, 'kg', 'agent', 'tool-graph.ts')

const sources = readdirSync(toolsDir)
  .filter((f) => f.endsWith('.ts') && !f.includes('.test.'))
  .map((f) => ({ file: f, text: readFileSync(join(toolsDir, f), 'utf8') }))

/**
 * `ctx.call` on a plain string literal, in any of the three ways JS spells one.
 *
 * `[^`$]` on the template arm is what keeps `ctx.call(`${x}.create`)` from
 * matching: an interpolated name is not a literal, and the one dynamic dispatch
 * in the registry — `pipeline.proposal.approve` — is recorded in `COMPOSES` as
 * a deliberately empty entry precisely because its callees are data.
 */
const CALL_SITE = /ctx\.call\(\s*(?:'([^']+)'|"([^"]+)"|`([^`$]+)`)/g

/**
 * The target name out of a match, from whichever arm of `CALL_SITE` caught it.
 *
 * Shared with the self-test below rather than written out twice. It was written
 * twice, and a mutation test found the copies could disagree without anything
 * noticing: dropping `?? match[3]` from the scan alone left the self-test green
 * while a backtick call read as the literal name `undefined`. That direction
 * fails loudly rather than silently — an undeclared `undefined` is still a
 * failure — but it fails with the wrong reason attached, and a scanner nothing
 * exercises is the thing this file exists to not be.
 */
const nameOf = (match) => match[1] ?? match[2] ?? match[3]

/*
 * Guards the guard, first half: the pattern above is the whole soundness of
 * this check, so it is run against a call written each of the three ways before
 * it is trusted on real files. The double-quoted case is here because it was
 * missing for real — see the header — and a fix to a scanner that nothing
 * exercises is a fix that the next regex edit silently removes.
 */
for (const spelling of [
  "ctx.call('probe.name', {})",
  'ctx.call("probe.name", {})',
  'ctx.call(`probe.name`, {})',
]) {
  const found = [...spelling.matchAll(CALL_SITE)].map(nameOf)
  if (found.length !== 1 || found[0] !== 'probe.name') {
    console.error(
      `check-compositions: the call-site pattern no longer reads ${spelling} — it found ${JSON.stringify(found)}. Every quote style has to be read, or a composition hides behind the one that is not.`,
    )
    process.exit(1)
  }
}
// …and an interpolated target must stay unread rather than half-read.
if ([...'ctx.call(`${x}.create`, {})'.matchAll(CALL_SITE)].length !== 0) {
  console.error('check-compositions: the pattern is inventing a name out of a template literal.')
  process.exit(1)
}

/** Every `ctx.call` on a literal, with the file it sits in. */
const called = []
for (const { file, text } of sources) {
  for (const match of text.matchAll(CALL_SITE)) {
    called.push({ file, name: nameOf(match) })
  }
}

/*
 * Guards the guard, second half. The pattern is known to read a call by now;
 * this catches the calls having MOVED — `ctx.call` renamed, or the composing
 * hops pulled behind a helper — which would make every check below vacuously
 * pass, the failure mode a lint rule can least afford.
 */
if (called.length < 5) {
  console.error(
    `check-compositions: found only ${called.length} ctx.call sites, which means the pattern has rotted rather than that the compositions are gone.`,
  )
  process.exit(1)
}

/* --------------------------- whose call it is ----------------------------- */

const OPEN = new Set(['(', '[', '{'])
const CLOSE = new Set([')', ']', '}'])

/**
 * Every `ctx.call` on a literal, with the tool whose `defineTool` block it is
 * written in — `null` for one in a helper outside any block.
 *
 * Read from the token stream rather than with a second pattern, because "inside
 * which block" is a question about brackets, and brackets in comments, strings
 * and regular expressions are exactly what a pattern over raw text miscounts.
 * `tokens` (shared with `check-requests`) drops comments and hands back each
 * string as one token, so a depth counter over what is left is exact.
 *
 * A tool is named by the `name:` key written directly in the object handed to
 * `defineTool` — one level inside its parenthesis, so a `name:` on a nested
 * schema field is not mistaken for it.
 */
function attributed(text) {
  const t = tokens(text)
  const sites = []
  /** Open `defineTool(` calls, innermost last. `depth` is the bracket depth inside its `(`. */
  const blocks = []
  let depth = 0
  for (let k = 0; k < t.length; k += 1) {
    const tok = t[k]
    if (tok.kind === 'punct' && OPEN.has(tok.text)) depth += 1
    else if (tok.kind === 'punct' && CLOSE.has(tok.text)) {
      depth -= 1
      while (blocks.length > 0 && depth < blocks[blocks.length - 1].depth) blocks.pop()
    }
    if (tok.kind !== 'word') continue
    const member = t[k - 1]?.text === '.'
    if (tok.text === 'defineTool' && !member && t[k + 1]?.text === '(') {
      blocks.push({ depth: depth + 1, name: null })
      continue
    }
    const block = blocks[blocks.length - 1]
    if (
      block !== undefined &&
      block.name === null &&
      tok.text === 'name' &&
      !member &&
      depth === block.depth + 1 &&
      t[k + 1]?.text === ':' &&
      t[k + 2]?.kind === 'string'
    ) {
      block.name = t[k + 2].text
      continue
    }
    if (
      tok.text === 'ctx' &&
      t[k + 1]?.text === '.' &&
      t[k + 2]?.text === 'call' &&
      t[k + 3]?.text === '(' &&
      t[k + 4]?.kind === 'string' &&
      // An interpolated template is one string token too; it names nothing.
      !t[k + 4].text.includes('${')
    ) {
      // The block object, not its name: `name:` may come after `run` in the
      // literal, so the name is read off once the whole file has been walked.
      sites.push({ name: t[k + 4].text, block: block ?? null })
    }
  }
  return sites.map((site) => ({
    name: site.name,
    tool: site.block === null ? null : (site.block.name ?? ''),
  }))
}

/**
 * The `COMPOSES` table, parent to children — the table and nothing else.
 *
 * From `export const COMPOSES` to the bracket that closes the array handed to
 * `new Map(`. Anchored on the declaration because the bare word also appears in
 * that file's header comment, 170 lines earlier, and slicing from there made
 * every dotted name in the file a declared composition. Tokenised, so a name
 * mentioned in one of the table's own comments is not an entry either.
 *
 * Returns `null` when the text is not shaped like the table, which the caller
 * turns into a failure: a table this cannot read is a table it is not checking.
 */
function readTable(text) {
  const at = text.indexOf('export const COMPOSES')
  if (at === -1) return null
  const t = tokens(text.slice(at))
  let k = t.findIndex(
    (tok, i) => tok.text === 'Map' && t[i - 1]?.text === 'new' && t[i + 1]?.text === '(',
  )
  if (k === -1 || t[k + 2]?.text !== '[') return null
  k += 3
  const table = new Map()
  // `[ 'parent' , [ 'child' , … ] ]`, with a comma allowed after anything.
  while (t[k]?.text !== ']') {
    if (
      t[k]?.text !== '[' ||
      t[k + 1]?.kind !== 'string' ||
      t[k + 2]?.text !== ',' ||
      t[k + 3]?.text !== '['
    ) {
      return null
    }
    const parent = t[k + 1].text
    const children = []
    k += 4
    while (t[k]?.text !== ']') {
      if (t[k]?.kind !== 'string') return null
      children.push(t[k].text)
      k += 1
      if (t[k]?.text === ',') k += 1
    }
    k += 1
    if (t[k]?.text === ',') k += 1
    if (t[k]?.text !== ']') return null
    k += 1
    if (t[k]?.text === ',') k += 1
    if (table.has(parent)) return null
    table.set(parent, children)
  }
  return table
}

/*
 * Guards the guard, a third time: the two readers above are new, and each can
 * fail in the direction that passes everything — a block never recognised
 * makes every call a helper's, a table read too widely declares everything.
 * So both are run on a text whose right answer is known before either is
 * trusted with the real files.
 */
{
  const probe = [
    "export const a = defineTool({ name: 'probe.parent', input: s.object({ name: s.string() }), run(ctx) {",
    "  // ctx.call('probe.comment', {})",
    "  ctx.call('probe.child', { at: [1, 2] })",
    '} })',
    'function helper(ctx) { ctx.call("probe.shared", {}) }',
    'export const b = defineTool({',
    '  run(ctx) { ctx.call(`probe.second`, {}); ctx.call(`${x}.create`, {}) },',
    '  name: `probe.late`,',
    '})',
  ].join('\n')
  const got = JSON.stringify(attributed(probe))
  const want = JSON.stringify([
    { name: 'probe.child', tool: 'probe.parent' },
    { name: 'probe.shared', tool: null },
    { name: 'probe.second', tool: 'probe.late' },
  ])
  if (got !== want) {
    console.error(
      `check-compositions: the reader that says which tool a ctx.call belongs to no longer reads its own probe — it found ${got}, not ${want}.`,
    )
    process.exit(1)
  }

  const tableProbe = [
    "// COMPOSES is described here, with a name: 'probe.header'",
    'export const COMPOSES: ReadonlyMap<string, readonly string[]> = new Map([',
    "  /* a comment naming 'probe.comment' */",
    "  ['probe.parent', ['probe.child', \"probe.other\"]],",
    '  [',
    "    'probe.long',",
    "    ['probe.child'],",
    '  ],',
    "  ['probe.empty', []],",
    '])',
    "export const ROOTS = ['probe.after']",
  ].join('\n')
  const table = readTable(tableProbe)
  const gotTable = table === null ? 'null' : JSON.stringify([...table])
  const wantTable = JSON.stringify([
    ['probe.parent', ['probe.child', 'probe.other']],
    ['probe.long', ['probe.child']],
    ['probe.empty', []],
  ])
  if (gotTable !== wantTable) {
    console.error(
      `check-compositions: the reader for the COMPOSES table no longer reads its own probe — it found ${gotTable}, not ${wantTable}.`,
    )
    process.exit(1)
  }
}

const composes = readTable(readFileSync(graphFile, 'utf8'))
if (composes === null || composes.size === 0) {
  console.error(
    "check-compositions: could not read COMPOSES out of kg/agent/tool-graph.ts. It is expected as `export const COMPOSES … = new Map([ ['parent', ['child', …]], … ])`; a table this script cannot read is a table it is not checking.",
  )
  process.exit(1)
}

/** Names listed as a callee under at least one parent. */
const declared = new Set([...composes.values()].flat())

const missing = called.filter((c) => !declared.has(c.name))
if (missing.length > 0) {
  console.error('check-compositions: these ctx.call targets are not in COMPOSES.\n')
  for (const { file, name } of missing) console.error(`  kg/tools/${file} calls '${name}'`)
  console.error(
    '\nAdd them to COMPOSES in kg/agent/tool-graph.ts, under the tool whose run reaches them.',
  )
  console.error(
    'That table is the only record that a tool reaches into another one: `shrinkable` in kg/agent/bench-fixtures.test.ts reads it to know what a benchmark conversation may remove, and a missing entry under-reports what the tool can change.',
  )
  process.exit(1)
}

/* The second rule: a call written inside a tool is listed under THAT tool. */
const owned = []
for (const { file, text } of sources) {
  const sites = attributed(text)
  /*
   * The two readers have to agree on how many calls a file makes. The pattern
   * reads raw text and the token reader reads code, so they part company when a
   * call is hidden from one of them — a tokeniser thrown by something it has
   * not met, which would quietly move a tool's call to the lenient rule, or a
   * `ctx.call('…')` quoted in a comment, which only the pattern sees. Neither
   * is guessed at.
   */
  const patternCount = called.filter((c) => c.file === file).length
  if (sites.length !== patternCount) {
    console.error(
      `check-compositions: kg/tools/${file} has ${patternCount} ctx.call sites by pattern and ${sites.length} by token, so one reader is missing a call. If a comment quotes a call as code — ctx.call('…') — reword it; otherwise the tokeniser in scripts/test-titles.mjs has met something it misreads.`,
    )
    process.exit(1)
  }
  for (const site of sites) if (site.tool !== null) owned.push({ file, ...site })
}

const unnamed = owned.filter((site) => site.tool === '')
if (unnamed.length > 0) {
  console.error(
    'check-compositions: these ctx.call sites are inside a defineTool block whose `name` is not a string literal.\n',
  )
  for (const { file, name } of unnamed) console.error(`  kg/tools/${file} calls '${name}'`)
  console.error(
    '\nWithout the name there is no saying which COMPOSES entry the call belongs under.',
  )
  process.exit(1)
}

/*
 * Guards the guard, a fourth time. Most compositions are in shared helpers, so the
 * per-tool rule binds only the handful written directly in a tool — and a
 * handful is easy to lose all of: `defineTool` renamed or wrapped, and every
 * call would read as a helper's, leaving this rule passing over nothing.
 */
if (owned.length < 3) {
  console.error(
    `check-compositions: only ${owned.length} ctx.call sites were found inside a defineTool block, which means the block reader has rotted rather than that tools stopped composing.`,
  )
  process.exit(1)
}

const misfiled = owned.filter((site) => !(composes.get(site.tool) ?? []).includes(site.name))
if (misfiled.length > 0) {
  console.error(
    'check-compositions: these ctx.call targets are not listed under the tool that makes them.\n',
  )
  for (const { file, tool, name } of misfiled) {
    const elsewhere = [...composes]
      .filter(([, children]) => children.includes(name))
      .map(([parent]) => parent)
    const entry = composes.has(tool)
      ? `its entry lists ${JSON.stringify(composes.get(tool))}`
      : 'it has no entry'
    console.error(`  kg/tools/${file}: '${tool}' calls '${name}', and ${entry}`)
    if (elsewhere.length > 0)
      console.error(`    (listed under ${elsewhere.join(', ')}, which does not cover this tool)`)
  }
  console.error(
    `\nAdd each to its own tool's entry in COMPOSES in kg/agent/tool-graph.ts — ['<tool>', ['<callee>', …]].`,
  )
  console.error(
    'That table is the only record that a tool reaches into another one: `shrinkable` in kg/agent/bench-fixtures.test.ts reads it to know what a benchmark conversation may remove, and a missing entry under-reports what the tool can change.',
  )
  process.exit(1)
}

console.log(
  `check-compositions: every ctx.call target is declared in the tool graph, and the ${owned.length} written inside a tool are under that tool`,
)
