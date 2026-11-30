import { describe, expect, it } from 'vitest'
import { TOOLS } from '../tools/index'
import type { AnyTool } from '../tools/tool'
import {
  CATALOG,
  describeEntry,
  entryForWire,
  functionSpecs,
  IRREVERSIBLE,
  mcpSpecs,
  needsConfirming,
  resolveEntry,
  toWireName,
} from './catalog'
import { MCP_WITHHELD } from './mcp'
import { READS } from './queries'
import { EVERYTHING_SAFE, NEVER_IMPLICIT } from './retrieve'
import { NODE_TYPES } from '../core/model'
import { MutableSnapshot } from '../core/snapshot'

describe('coverage', () => {
  const tools = Object.values(TOOLS) as AnyTool[]
  const catalogued = tools.filter((t) => t.catalogued !== false)

  it('exposes every catalogued tool in the registry, plus every read', () => {
    // The claim the whole feature rests on: a tool the app can run is a tool a
    // model can call — unless it is the app's own bookkeeping. A count is what
    // makes adding a tool and forgetting the catalog a failing test rather than
    // a silent gap.
    expect(CATALOG).toHaveLength(catalogued.length + Object.keys(READS).length)
    for (const t of catalogued) {
      expect(CATALOG.some((e) => e.name === t.name)).toBe(true)
    }
  })

  it('hides nothing marked only internal', () => {
    // `Tool.internal` means "hidden from the palette", which is a claim about
    // screen space and not about safety.
    const internal = catalogued.filter((t) => t.internal)
    expect(internal.length).toBeGreaterThan(0)
    for (const t of internal) expect(CATALOG.some((e) => e.name === t.name)).toBe(true)
  })

  /*
   * The app's bookkeeping, which the catalog used to offer like any other
   * write: a model under Semi-auto could replace another conversation's
   * transcript (not undoable), plant a compaction summary, or raise and
   * approve a scout's cards. See `Tool.catalogued`.
   */
  it('leaves out the app’s own bookkeeping, and only that', () => {
    expect(
      tools
        .filter((t) => t.catalogued === false)
        .map((t) => t.name)
        .sort(),
    ).toEqual([
      'assistant.thread.context.set',
      'assistant.thread.set',
      // The fit panel's own write: `system`, so a model calling it skipped
      // the undo ring (R8).
      'fit.reading.set',
      'pipeline.proposal.approve',
      'pipeline.proposal.clear',
      'pipeline.proposal.discard',
      'pipeline.proposal.fail',
      'pipeline.proposal.raise',
      'pipeline.proposal.reading.set',
      'pipeline.proposal.sweep',
      'pipeline.run.record',
      'profile.background.import',
    ])
    for (const name of ['assistant.thread.set', 'pipeline.proposal.approve']) {
      expect(entryForWire(toWireName(name))).toBeUndefined()
    }
  })

  it('puts the reads first, where a model’s attention is', () => {
    // Nearly every correct plan starts with a read: you cannot advance a stage
    // without an id.
    expect(CATALOG.slice(0, 5).every((e) => e.effect === 'read')).toBe(true)
  })
})

describe('the name problem', () => {
  it('transliterates dots, because OpenAI function names forbid them', () => {
    expect(toWireName('application.stage.advance')).toBe('application_stage_advance')
  })

  it('round-trips every name in the registry with no collisions', () => {
    // A tool named `foo_bar.baz` would collide with `foo.bar.baz`, and the two
    // would be indistinguishable on the wire — a silent misroute, not an error.
    const wire = new Set(CATALOG.map((e) => e.wireName))
    expect(wire.size).toBe(CATALOG.length)
    for (const entry of CATALOG) {
      expect(entryForWire(entry.wireName)?.name).toBe(entry.name)
    }
  })

  it('resolves either spelling of every tool to the same entry', () => {
    // One resolver for every door that accepts both — the executor, the offered
    // list, the carried set and MCP — in place of a `CATALOG.find` at each.
    for (const entry of CATALOG) {
      expect(resolveEntry(entry.name)).toBe(entry)
      expect(resolveEntry(entry.wireName)).toBe(entry)
    }
    expect(resolveEntry('no.such.tool')).toBeUndefined()
    expect(resolveEntry('no_such_tool')).toBeUndefined()
  })

  it('produces names every OpenAI-compatible server will accept', () => {
    for (const spec of functionSpecs()) {
      expect(spec.function.name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/)
    }
  })
})

describe('destructiveness', () => {
  it('marks delete and admin, plus the tools that ask to be', () => {
    /*
     * The rule used to be "delete or admin, and nothing else", and it was the
     * assertion as much as the derivation: two tools that had to be confirmed
     * could not say so. `application.offer.clear` drops a whole offer package
     * and had always returned `tone: 'danger'` from its own `describe`, and
     * `assistant.thread.auto.set` raises the agent's own permission. Both are
     * honestly an `update` to one record. See `Tool.destructive`.
     */
    const destructive = CATALOG.filter((e) => e.destructive)
    expect(
      destructive.every(
        (e) =>
          e.effect === 'delete' ||
          e.effect === 'admin' ||
          ['application.offer.clear', 'assistant.thread.auto.set'].includes(e.name),
      ),
    ).toBe(true)
    expect(destructive.some((e) => e.name === 'application.delete')).toBe(true)
    expect(CATALOG.find((e) => e.name === 'application.create')?.destructive).toBe(false)
  })

  it('counts nineteen, which is a number three comments quote', () => {
    /*
     * Pinned because nothing pinned it, and the neighbouring counts hid that:
     * flipping any tool's `effect` from 'delete' to 'update' left CATALOG at
     * 96, non-read at 86 and NODE_TYPES at 16, so every existing assertion
     * passed while a tool quietly stopped being confirmed.
     *
     * If this fails, update it here AND in:
     *   kg/agent/perform-call.ts — the three-settings comment in `isGated`
     *   kg/agent/types.ts        — the `AgentOptions.gate` paragraph
     *   core/model-thread.ts     — the `APPROVAL_LABEL` paragraph
     */
    expect(CATALOG.filter((e) => e.destructive)).toHaveLength(19)
  })

  it('singles out the operations that both destroy and cannot be undone', () => {
    /*
     * Destructive AND unjournalled, which is a narrower set than either alone.
     *
     * This asserted "everything unjournalled" and broke the day
     * `assistant.thread.set` arrived — a conversation autosaving as you talk,
     * which is unjournalled because it is not an act anybody undoes, not because
     * it is dangerous. Conflating the two would have meant either warning a model
     * off an autosave or, worse, quietly widening what counts as safe. The pair
     * that matters is the one that empties the store with no way back.
     */
    const noWayBack = CATALOG.filter((e) => e.destructive && !e.undoable)
    expect(noWayBack.map((e) => e.name).sort()).toEqual(['memory.clear', 'memory.reset'])
    for (const e of noWayBack) expect(describeEntry(e)).toContain('NOT undoable')
    // The same pair is the approval floor every mode keeps (`isGated`).
    expect(CATALOG.filter((e) => e.alwaysAsks)).toEqual(noWayBack)
  })

  it('keeps one list of them, which the retriever and the MCP door both read', () => {
    /*
     * Three doors withhold the tools nothing can take back: the approval floor
     * (`alwaysAsks`), the retriever's strip, and MCP's policy. The last two were
     * the same two names written out by hand, so a third such tool would have
     * been asked about and still offered unasked and still listed to an outside
     * client. Identity, not equality: a copy that happens to match today is the
     * thing this refuses.
     */
    expect(IRREVERSIBLE).toEqual(CATALOG.filter((e) => e.alwaysAsks).map((e) => e.name))
    expect(NEVER_IMPLICIT).toBe(IRREVERSIBLE)
    expect(MCP_WITHHELD).toBe(IRREVERSIBLE)
    expect(EVERYTHING_SAFE).toEqual(
      CATALOG.map((e) => e.name).filter((n) => !IRREVERSIBLE.includes(n)),
    )
  })

  /*
   * `scout.pipeline.update` and `.create` set the boards a pipeline opens and
   * whether it runs unattended. Asking about every rename would teach a model
   * to ask in prose about nothing, so the widening is per call.
   */
  it('asks about a pipeline’s boards and autonomy, not its name', () => {
    const update = CATALOG.find((e) => e.name === 'scout.pipeline.update')!
    expect(update.destructive).toBe(false)
    const m = new MutableSnapshot()
    expect(needsConfirming(update, { id: 'pipeline:1', name: 'Texas' }, m)).toBe(false)
    expect(needsConfirming(update, { id: 'pipeline:1', source: 'https://x.test' }, m)).toBe(true)
    expect(needsConfirming(update, { id: 'pipeline:1', auto: true }, m)).toBe(true)
    expect(describeEntry(update)).toContain('needs the person’s approval')
    expect(describeEntry(update)).not.toContain('Destructive')
    const hint = mcpSpecs().find((m) => m.name === 'scout_pipeline_update')?.annotations
    expect(hint?.destructiveHint).toBe(true)
  })

  /*
   * The two tools that declare themselves, named. The assertion above is an
   * upper bound — it passes when neither is destructive — and the count below
   * it says only "nineteen", with a comment telling the reader to update the
   * number. A flag lost from the tool that raises the assistant's own
   * permission would then read as a routine recount.
   */
  it('asks about raising its own permission to Auto, whatever the count says', () => {
    const raise = resolveEntry('assistant.thread.auto.set')
    // An `update` by effect, so the flag is the only thing that makes it ask.
    expect(raise?.effect).toBe('update')
    expect(raise?.destructive).toBe(true)
    expect(needsConfirming(raise!, { id: 'thread:1', mode: 'auto' }, new MutableSnapshot())).toBe(
      true,
    )
    expect(describeEntry(raise!)).toContain('Confirm with the user before calling it.')
    expect(
      mcpSpecs().find((m) => m.name === 'assistant_thread_auto_set')?.annotations.destructiveHint,
    ).toBe(true)
  })

  it('asks about clearing an offer package, whatever the count says', () => {
    const clear = resolveEntry('application.offer.clear')
    expect(clear?.effect).toBe('update')
    expect(clear?.destructive).toBe(true)
    expect(needsConfirming(clear!, { id: 'application:1' }, new MutableSnapshot())).toBe(true)
    expect(describeEntry(clear!)).toContain('Confirm with the user before calling it.')
  })

  /*
   * A rule for one call runs on the model's arguments BEFORE they are checked,
   * so it can be handed a shape it was never written for and throw. A throw
   * means "cannot tell", and cannot-tell asks: the other answer lets the call
   * past the question on the strength of an error.
   */
  it('asks when a call’s own rule throws on what it was sent', () => {
    const update = resolveEntry('vault.person.update')!
    const rule = (TOOLS['vault.person.update'] as AnyTool).confirms
    const m = new MutableSnapshot()
    expect(update.destructive).toBe(false)
    // Nothing in an empty store to drop, so only a throw can make this ask.
    expect(needsConfirming(update, { id: 'person:x', applicationIds: [] }, m)).toBe(false)
    for (const sent of [
      { applicationIds: 5 },
      { applicationIds: {} },
      { applicationIds: true },
      { briefs: 5 },
    ]) {
      const input = { id: 'person:x', ...sent }
      // The fixture's own claim: this shape really does throw in the rule.
      expect(() => rule?.when(input as never, m), JSON.stringify(sent)).toThrow()
      expect(needsConfirming(update, input, m), JSON.stringify(sent)).toBe(true)
    }
  })

  it('does not ask on a rule’s behalf about arguments that are not an object', () => {
    // No fields for the rule to be about; the call is refused a step later.
    const update = resolveEntry('vault.person.update')!
    const m = new MutableSnapshot()
    for (const sent of [null, undefined, 'person:x', 5, true]) {
      expect(needsConfirming(update, sent, m), String(sent)).toBe(false)
    }
  })

  it('warns a model in prose as well as in a flag it never sees', () => {
    const del = CATALOG.find((e) => e.name === 'vault.file.delete')
    expect(describeEntry(del!)).toContain('Confirm with the user')
  })

  it('never calls a read destructive', () => {
    expect(CATALOG.filter((e) => e.effect === 'read').every((e) => !e.destructive)).toBe(true)
  })
})

describe('the two envelopes', () => {
  it('describes the same operation under the same name in both', () => {
    // Two names for one operation is how a trace stops matching a manifest.
    const fns = new Map(functionSpecs().map((f) => [f.function.name, f]))
    for (const mcp of mcpSpecs()) {
      const fn = fns.get(mcp.name)
      expect(fn).toBeDefined()
      expect(mcp.inputSchema).toEqual(fn?.function.parameters)
      expect(mcp.description).toBe(fn?.function.description)
    }
  })

  it('fills MCP hints from the same facts rather than guessing per tool', () => {
    const byName = new Map(mcpSpecs().map((m) => [m.name, m]))
    expect(byName.get('memory_list')?.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    })
    expect(byName.get('application_delete')?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
    })
    // Claiming idempotence for a create would be a lie a client may act on.
    expect(byName.get('application_create')?.annotations.idempotentHint).toBe(false)
  })

  it('gives every tool a non-empty schema and description', () => {
    for (const spec of functionSpecs()) {
      expect(spec.function.description.length).toBeGreaterThan(10)
      expect(spec.function.parameters.type).toBe('object')
    }
  })
})

describe('what a model reads about a tool', () => {
  it('separates the title from the summary', () => {
    /*
     * There was no separator, so all 91 descriptions were run-ons: "Ask the
     * graph Find records by how they are connected". Not one title in the
     * catalog ends in punctuation, so this was universal — and it is the
     * cheapest accuracy available on the small-model path.
     */
    for (const entry of CATALOG.slice(0, 12)) {
      const said = describeEntry(entry)
      expect(said, entry.name).toMatch(/[.!?:—-]\s/u)
      expect(said.startsWith(entry.title)).toBe(true)
    }
  })
})

/**
 * The counts that prose in this package states out loud.
 *
 * Three comments argued about tool-list size using "sixty-four tools" and
 * "eleven node types" long after the catalog reached ninety-two and the model
 * sixteen. The ARGUMENT survived — fewer names is still easier for a small
 * model to choose between — but a comment whose numbers are visibly wrong is
 * one a reader stops trusting, and then stops reading.
 *
 * So the numbers are pinned. The point is not that these are the right sizes;
 * it is that adding a tool should make somebody update the sentences that count
 * them, in the same change, rather than three audits later.
 */
describe('the counts the comments quote', () => {
  it('matches what queries.ts, mcp.ts and execute.ts say out loud', () => {
    // If this fails, the number changed. Update it here AND in:
    //   kg/agent/queries.ts   — "ninety-five entries", "a hundred and seven names"
    //   kg/agent/mcp.ts       — "ninety-five tools is one page" (twice)
    //   kg/agent/perform-call.ts — "every non-read step (85 of 95 tools)"
    //   kg/agent/types.ts     — "19 of the 95 catalog entries", "85 of them"
    //   core/model-thread.ts  — the counts on `APPROVAL_LABEL`
    //   README.md             — "85 named write tools and 10 reads"
    //   web guide CodeStructure.tsx — "N named write operations"
    expect(CATALOG.length).toBe(95)
  })

  it('matches the write/read split queries.ts quotes', () => {
    // "eighty-five write tools already" — the number the generic-readers
    // argument is measured against.
    expect(CATALOG.filter((e) => e.effect !== 'read')).toHaveLength(85)
  })

  it('matches the seventeen node types that paragraph counts', () => {
    expect(NODE_TYPES).toHaveLength(17)
  })
})
