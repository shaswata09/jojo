/**
 * `scripts/check-compositions.mjs`, run against trees it should and should not
 * pass.
 *
 * The guard keeps the one hand-written table in `kg/agent/tool-graph.ts` honest
 * against the `ctx.call` sites in `kg/tools`. It used to read that table as a
 * flat set of names, so a callee passed if ANY tool listed it — and
 * `application.delete`, which calls `timeline.item.delete`, had no entry at all
 * while lint stayed green, because `application.create` lists the same name.
 *
 * A guard is only known to work on the day somebody breaks the thing it guards
 * and watches it go red. That was done by hand to find the hole; this does it
 * on every run, on a COPY of the tool sources and the table, so the real tree
 * is never edited. The script takes the copy's root as its argument.
 *
 * Its own file rather than a case in `lint-guards.requests.test.ts`: that one
 * runs each guard once, on the real tree, and these need a tree of their own.
 */
import { spawnSync } from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'

const SERVICE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = path.join(SERVICE, 'scripts', 'check-compositions.mjs')

const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

/** A copy of exactly what the guard reads: the tool sources and the table. */
function copyOfTheTree(): { root: string; graph: string; tool: (file: string) => string } {
  const root = mkdtempSync(path.join(tmpdir(), 'jojo-compositions-'))
  made.push(root)
  mkdirSync(path.join(root, 'kg', 'agent'), { recursive: true })
  mkdirSync(path.join(root, 'kg', 'tools'), { recursive: true })
  cpSync(
    path.join(SERVICE, 'kg', 'agent', 'tool-graph.ts'),
    path.join(root, 'kg', 'agent', 'tool-graph.ts'),
  )
  for (const file of readdirSync(path.join(SERVICE, 'kg', 'tools'))) {
    if (!file.endsWith('.ts') || file.includes('.test.')) continue
    cpSync(path.join(SERVICE, 'kg', 'tools', file), path.join(root, 'kg', 'tools', file))
  }
  return {
    root,
    graph: path.join(root, 'kg', 'agent', 'tool-graph.ts'),
    tool: (file) => path.join(root, 'kg', 'tools', file),
  }
}

function guard(root?: string): { status: number | null; output: string } {
  const run = spawnSync(process.execPath, root === undefined ? [SCRIPT] : [SCRIPT, root], {
    cwd: SERVICE,
    encoding: 'utf8',
  })
  return { status: run.status, output: `${run.stdout}${run.stderr}` }
}

/** Rewrites one file of a copy, and fails loudly when the text to replace is not there. */
function edit(file: string, from: string, to: string): void {
  const text = readFileSync(file, 'utf8')
  if (!text.includes(from))
    throw new Error(`${path.basename(file)} no longer contains ${JSON.stringify(from)}`)
  writeFileSync(file, text.replace(from, to))
}

describe('check-compositions', () => {
  it('passes the real tree, and an untouched copy of it', () => {
    const real = guard()
    expect(real.status, real.output).toBe(0)
    const copy = guard(copyOfTheTree().root)
    expect(copy.status, copy.output).toBe(0)
  }, 60_000)

  it('fails when a tool’s own entry is missing, though another tool lists the same callee', () => {
    // The hole itself: `timeline.item.delete` stays listed under
    // `application.create` and `application.update`.
    const tree = copyOfTheTree()
    edit(tree.graph, "  ['application.delete', ['timeline.item.delete']],\n", '')
    const { status, output } = guard(tree.root)
    expect(status, output).toBe(1)
    expect(output).toContain(
      "'application.delete' calls 'timeline.item.delete', and it has no entry",
    )
    expect(output).toContain('listed under application.create, application.update')
  }, 60_000)

  it('fails when a tool’s entry exists but leaves out one of its calls', () => {
    const tree = copyOfTheTree()
    edit(
      tree.graph,
      "['scout.match.promote', ['application.create']]",
      "['scout.match.promote', []]",
    )
    const { status, output } = guard(tree.root)
    expect(status, output).toBe(1)
    expect(output).toContain(
      "'scout.match.promote' calls 'application.create', and its entry lists []",
    )
  }, 60_000)

  it('does not count a name that is only near the table: a comment, or code after it', () => {
    // Both passed once. The table was sliced from the first occurrence of the
    // WORD `COMPOSES`, which is in the header comment, to the end of the file.
    const tree = copyOfTheTree()
    edit(
      tree.tool('application-fields.ts'),
      "  ctx.call('keyword.record.set',",
      "  ctx.call('keyword.create', { name: 'x' })\n  ctx.call('keyword.record.set',",
    )
    edit(
      tree.graph,
      'export const COMPOSES',
      "// COMPOSES could list 'keyword.create'.\nexport const COMPOSES",
    )
    edit(
      tree.graph,
      "  [\n    'application.create',",
      "  // 'keyword.create' is not an entry\n  [\n    'application.create',",
    )
    writeFileSync(
      tree.graph,
      `${readFileSync(tree.graph, 'utf8')}\nexport const LATER = ['keyword.create']\n`,
    )
    const { status, output } = guard(tree.root)
    expect(status, output).toBe(1)
    expect(output).toContain("kg/tools/application-fields.ts calls 'keyword.create'")
  }, 60_000)

  it('still accepts a helper’s call under any parent, since a helper has no one caller', () => {
    // `syncKeywords` is reached from two tools; listing its call under either
    // is as much as reading text can establish.
    const tree = copyOfTheTree()
    const text = readFileSync(tree.graph, 'utf8')
    const first = text.indexOf("      'keyword.record.set',\n")
    expect(first).toBeGreaterThan(-1)
    writeFileSync(
      tree.graph,
      text.slice(0, first) + text.slice(first + "      'keyword.record.set',\n".length),
    )
    const { status, output } = guard(tree.root)
    expect(status, output).toBe(0)
  }, 60_000)

  it('refuses a table it cannot read, rather than passing everything', () => {
    const tree = copyOfTheTree()
    edit(tree.graph, 'export const COMPOSES', 'export const COMPOSED')
    const { status, output } = guard(tree.root)
    expect(status, output).toBe(1)
    expect(output).toContain('could not read COMPOSES')
  }, 60_000)
})
