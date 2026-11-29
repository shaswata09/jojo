/**
 * L3 — every operation this app can perform, described for a model.
 *
 * One catalog, two envelopes. The tools are the same objects the UI has always
 * run; what changes is the wrapper — OpenAI's `{type:'function', function:{…}}`
 * for the chat endpoint, MCP's `{name, description, inputSchema}` for
 * `tools/list`. Writing them as one list and two thin adapters is the whole
 * point: a tool added to `TOOLS` is callable by a model, and listed over MCP, on
 * the same day, without anybody remembering to update a manifest.
 *
 * WHAT IS IN IT. Every write tool plus every read, less the app's own
 * bookkeeping. `Tool.internal` means "hidden from the palette and the
 * inspector", which is a claim about screen space, not about safety —
 * `org.ensure` is exactly the kind of thing a model composing a create ought to
 * be able to reach, so internal tools are in. `Tool.catalogued: false` is the
 * claim about safety: saving a transcript, storing a compaction summary,
 * raising or answering a pipeline's card, logging a round. Those are left out
 * HERE, and that is enough, because every door resolves names through this
 * list — the model's tool list, `callTool` (so the loop's executor), and MCP's
 * `tools/list` and `tools/call`. The app runs them through `runtime.run`, which
 * never looks at the catalog.
 *
 * THE NAME PROBLEM. Tool names here are `domain.noun.verb` and have been since
 * the registry was written. OpenAI-compatible servers constrain function names
 * to `^[a-zA-Z0-9_-]{1,64}$` — a dot is rejected outright, and vLLM's grammar
 * backend will refuse the whole request rather than the one tool. So names are
 * transliterated on the way out and mapped back on the way in, in one place,
 * with the round trip asserted for every tool in the registry. MCP has no such
 * restriction, but it gets the same spelling anyway: two names for one operation
 * is how a trace stops matching a manifest.
 */

import type { GraphSnapshot } from '../core/snapshot'
import { TOOLS } from '../tools/index'
import type { AnyTool } from '../tools/tool'
import { REPLACES_LIST, toJsonSchema } from './json-schema'
import type { JsonSchema } from './json-schema'
import { READS } from './queries'
import type { ReadTool } from './queries'

/** What a caller needs to decide whether to run something without asking. */
export type Effect = AnyTool['effect'] | 'read'

export type CatalogEntry = {
  /** The registry name: `application.create`. The id everything else keys off. */
  readonly name: string
  /** The wire name: `application_create`. See THE NAME PROBLEM above. */
  readonly wireName: string
  readonly title: string
  readonly summary: string
  readonly effect: Effect
  /**
   * True for `delete` and `admin`.
   *
   * `admin` is `memory.reset` and `memory.clear`, which replace or empty the
   * whole store. Those are excluded from the journal by `Tool.undoable: false`
   * — they go through a confirmation dialog instead — which means they are the
   * two operations in this app a model could perform that a user could NOT then
   * undo. That is the line this flag draws, and it is why it is computed from
   * the same facts rather than hand-listed.
   */
  /**
   * Whether this step has to be confirmed. Not a synonym for `delete`.
   *
   * Derived from the effect — `delete` and `admin` — and then WIDENED by any
   * tool that declares itself destructive (see `Tool.destructive`). Two do:
   * clearing an offer package, and raising the agent's own permission. Both are
   * honestly an `update` to one record and both have to be asked about, which
   * is why this is no longer computed from the effect alone.
   */
  readonly destructive: boolean
  /** False for the admin pair; every other write can be taken back. */
  readonly undoable: boolean
  /**
   * Asked about under EVERY approval mode, `auto` included.
   *
   * Destructive and not undoable: `memory.reset` and `memory.clear`, the two
   * steps that replace or empty the whole store. Every other step a mode lets
   * through can be taken back afterwards, which is what makes letting it
   * through a reasonable thing for a person to choose. These two cannot, so no
   * mode lifts the question — see `isGated` in `perform-call.ts`.
   *
   * Derived from the same two facts rather than listed, so a third tool with
   * both properties is asked about the day it is written.
   */
  readonly alwaysAsks: boolean
  readonly parameters: JsonSchema
  /**
   * True when THESE arguments need confirming although the tool is not
   * `destructive` as a whole. See `Tool.confirms`; absent for almost every tool.
   */
  readonly confirmsFor?: (input: unknown, memory: GraphSnapshot) => boolean
  /** The sentence the model reads about when that happens. */
  readonly confirmsBecause?: string
}

/**
 * `.` to `_`, which is safe because no tool name contains an underscore.
 *
 * Asserted below over the whole registry rather than assumed — a tool named
 * `foo_bar.baz` would collide with `foo.bar.baz` and the two would be
 * indistinguishable on the wire, which is a silent misroute rather than an
 * error.
 */
export const toWireName = (name: string) => name.replaceAll('.', '_')

/**
 * `ReadTool<any>`, because `ReadTool<I>` is invariant in its `read` parameter.
 *
 * `ReadTool` alone means `ReadTool<unknown>`, and a reader declared over `{}` is
 * not assignable to one declared over `unknown` — the input position makes the
 * generic contravariant, so the whole `READS` union is rejected at the door.
 * The `any` is confined to this one signature; every caller past it goes through
 * the tool's own schema, which is what actually decides the type.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function buildEntry(tool: AnyTool | ReadTool<any>, effect: Effect): CatalogEntry {
  /*
   * Derived, and then widened by the tool if it asks.
   *
   * The derivation is right for almost everything and cannot state the case
   * where an `update` destroys something or hands out a permission; see
   * `Tool.destructive`. A tool may only ever ADD itself here.
   */
  const destructive =
    effect === 'delete' || effect === 'admin' || (tool as AnyTool).destructive === true
  const undoable = effect !== 'read' && (tool as AnyTool).undoable !== false
  return {
    name: tool.name,
    wireName: toWireName(tool.name),
    title: tool.title,
    summary: tool.summary,
    effect,
    destructive,
    undoable,
    alwaysAsks: destructive && !undoable,
    parameters: modelParameters(
      toJsonSchema(tool.input.meta),
      effect,
      (tool as AnyTool).appOnlyFields ?? [],
    ),
    ...confirmsOf(tool),
  }
}

/**
 * The schema a model or MCP client is shown: the tool's own, less its
 * app-only fields (see `Tool.appOnlyFields`), with each list on an update
 * saying that it replaces the set.
 */
function modelParameters(
  schema: JsonSchema,
  effect: Effect,
  appOnly: readonly string[],
): JsonSchema {
  const props = schema.properties
  if (props === undefined) return schema
  const properties: Record<string, JsonSchema> = {}
  for (const [key, field] of Object.entries(props)) {
    if (appOnly.includes(key)) continue
    properties[key] =
      effect === 'update' && field.type === 'array'
        ? {
            ...field,
            description: field.description
              ? `${field.description} ${REPLACES_LIST}`
              : REPLACES_LIST,
          }
        : field
  }
  const out: JsonSchema = { ...schema, properties }
  const required = (schema.required ?? []).filter((k) => !appOnly.includes(k))
  if (required.length > 0) out.required = required
  else delete out.required
  return out
}

/** `Tool.confirms`, lifted onto the entry. A read never has it. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function confirmsOf(
  tool: AnyTool | ReadTool<any>,
): Pick<CatalogEntry, 'confirmsFor' | 'confirmsBecause'> {
  const confirms = (tool as AnyTool).confirms
  if (confirms === undefined) return {}
  return {
    // Arguments arrive from a model as `unknown`; a non-object cannot name the
    // fields the predicate is about, and `runtime.check` refuses it later anyway.
    confirmsFor: (input, memory) => {
      if (typeof input !== 'object' || input === null) return false
      /*
       * The predicate is typed against the tool's CHECKED input and runs on the
       * unchecked one — `performCall` asks it while building the step, before
       * any refusal. `vault.person.update` with one brief sent as an object
       * instead of a list threw 'briefs is not iterable' out of `runAgent`, the
       * whole turn ended in "Something went wrong", and the model never saw
       * the refusal written for exactly that mistake (review 2026-11-17). A
       * throw means "cannot tell", which asks — and the refusal that follows
       * settles the call before anyone is asked anything.
       */
      try {
        return confirms.when(input as never, memory)
      } catch {
        return true
      }
    },
    confirmsBecause: confirms.because,
  }
}

/**
 * Whether this call has to be confirmed: the tool's own flag, or the per-call
 * widening for the fields that need it. The one predicate the loop's approval
 * gate asks.
 */
export const needsConfirming = (
  entry: CatalogEntry,
  input: unknown,
  memory: GraphSnapshot,
): boolean => entry.destructive || (entry.confirmsFor?.(input, memory) ?? false)

/**
 * Reads first, deliberately.
 *
 * A model reads the tool list top to bottom and its attention is not uniform
 * across it. Nearly every correct plan in this app starts with a read — you
 * cannot advance a stage without an id — so the five that come first are the
 * five that should.
 */
export const CATALOG: readonly CatalogEntry[] = [
  ...Object.values(READS).map((r) => buildEntry(r, 'read')),
  ...(Object.values(TOOLS) as AnyTool[])
    .filter((t) => t.catalogued !== false)
    .map((t) => buildEntry(t, t.effect)),
]

const BY_WIRE = new Map(CATALOG.map((e) => [e.wireName, e]))
const BY_NAME = new Map(CATALOG.map((e) => [e.name, e]))

/** Module-load assertion, matching the one `tools/index.ts` makes on its keys. */
if (BY_WIRE.size !== CATALOG.length) {
  throw new Error('agent catalog: two tools transliterate to the same wire name')
}

export const entryForWire = (wireName: string) => BY_WIRE.get(wireName)
export const entryFor = (name: string) => BY_NAME.get(name)

/**
 * Either spelling, resolved once: `application_create` or `application.create`.
 *
 * Callers write the registry name and the wire carries the other, and every
 * door has to accept both — the loop's executor, the offered-list resolver, the
 * retriever's carried set and MCP's `tools/call`. Each of them used to spell
 * this as its own `CATALOG.find((e) => e.name === x || e.wireName === x)`, five
 * ways in five files. The two Maps answer the same question: a name that is
 * both one tool's wire name and another's registry name cannot exist, because
 * the assertion above throws on it at module load.
 */
export const resolveEntry = (name: string) => BY_WIRE.get(name) ?? BY_NAME.get(name)

/**
 * The registry names of the tools that destroy and cannot be undone.
 *
 * `alwaysAsks`, as a list. The retriever strips these unless the person's own
 * words asked (`NEVER_IMPLICIT`), the executor refuses one that was never
 * offered, and the MCP door withholds them (`MCP_WITHHELD`) — three doors
 * applying one judgement, which used to be the same two names written out at
 * two of them. Derived here so a third tool with both properties is behind all
 * three the day it is written, exactly as it is behind the approval floor.
 *
 * In catalog order: `memory.reset`, then `memory.clear`.
 */
export const IRREVERSIBLE: readonly string[] = CATALOG.filter((e) => e.alwaysAsks).map(
  (e) => e.name,
)

/* ------------------------------- envelopes -------------------------------- */

/** OpenAI's `tools` array, which vLLM, Ollama and LM Studio all accept. */
export type FunctionSpec = {
  type: 'function'
  function: { name: string; description: string; parameters: JsonSchema }
}

/**
 * The description a model actually reads.
 *
 * Title and summary joined, because they were written for different readers and
 * both are useful: the title is the imperative a menu shows ("Add application")
 * and the summary is the sentence under it. A destructive tool says so in the
 * text as well as in the flag — the flag is for our code, and a model that never
 * sees the flag still needs to know that delete means delete.
 */
export function describeEntry(entry: CatalogEntry): string {
  /*
   * A separator, because there was none and every one of the descriptions a
   * model reads was a run-on: "Ask the graph Find records by how they are
   * connected", "Edit application Saves the form". Not one title in the catalog
   * ends in punctuation, so this was universal — and it is the cheapest
   * accuracy the small-model path has available, at one character per tool.
   *
   * Guarded anyway, so a title that ever does end in punctuation is not given
   * a second full stop.
   */
  const title = /[.!?:—-]$/u.test(entry.title.trim())
    ? entry.title.trim()
    : `${entry.title.trim()}.`
  const parts = [title, entry.summary]
  if (entry.destructive) {
    /*
     * Three sentences, not two, because `destructive` stopped being a synonym
     * for `delete`.
     *
     * It used to be derived from the effect alone, so "this removes a record"
     * was always true of anything carrying the flag. Two tools now DECLARE
     * themselves destructive while honestly being an `update` — clearing an
     * offer package, and raising the agent's own permission — and telling the
     * model those remove a record is a false description of the one step it is
     * most important to be exact about. The middle sentence says what is
     * actually true of them: it cannot be taken back casually, so ask first.
     */
    parts.push(
      !entry.undoable
        ? 'Destructive and NOT undoable: this replaces or empties the whole store. Never call it unless the user has asked for exactly this in the current turn.'
        : entry.effect === 'delete' || entry.effect === 'admin'
          ? 'Destructive: this removes a record. Confirm with the user before calling it.'
          : 'Destructive: this discards something the user cannot easily get back. Confirm with the user before calling it.',
    )
  } else if (entry.confirmsBecause !== undefined) {
    parts.push(entry.confirmsBecause)
  }
  return parts.join(' ')
}

export const toFunctionSpec = (entry: CatalogEntry): FunctionSpec => ({
  type: 'function',
  function: {
    name: entry.wireName,
    description: describeEntry(entry),
    parameters: entry.parameters,
  },
})

/** MCP's `tools/list` entry. Same names, same schema, different envelope. */
export type McpToolSpec = {
  name: string
  title: string
  description: string
  inputSchema: JsonSchema
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean }
}

export const toMcpSpec = (entry: CatalogEntry): McpToolSpec => ({
  name: entry.wireName,
  title: entry.title,
  description: describeEntry(entry),
  inputSchema: entry.parameters,
  // MCP's own hint vocabulary, filled from the same two facts rather than
  // guessed per tool. `idempotentHint` is true for a read and for a `set`-shaped
  // update, and claiming it for a create would be a lie a client may act on.
  annotations: {
    readOnlyHint: entry.effect === 'read',
    // A tool that is destructive only for some arguments is hinted as
    // destructive: a client deciding whether to ask cannot see which call it is.
    destructiveHint: entry.destructive || entry.confirmsFor !== undefined,
    idempotentHint: entry.effect === 'read' || entry.effect === 'update',
  },
})

export const functionSpecs = (): FunctionSpec[] => CATALOG.map(toFunctionSpec)
export const mcpSpecs = (): McpToolSpec[] => CATALOG.map(toMcpSpec)
