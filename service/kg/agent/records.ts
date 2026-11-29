/**
 * L3 — a record as a model reads it: its label, and its props flattened.
 *
 * A leaf on purpose. `queries.ts` and `graph-query.ts` both render records, and
 * when this lived in `queries.ts` the two files imported each other — see the
 * note where `queries.ts` re-exports it.
 */

import type { ISODate, NodeId, NodeType, StoredNode } from '../core/model'
import type { GraphSnapshot } from '../core/snapshot'
import { recordLabel } from '../tools/support'
import { derivedFields } from './record-query'

/**
 * What a model is told a record is called: its `name`, `title` or `role`, then
 * its slug, then its id — and an application's role joined to its employer,
 * 'Assistant professor — Rice'.
 *
 * The rule itself is `recordLabel` in `tools/support.ts`, beside the spelling a
 * person is shown. It was a second copy of that file's `nameOf` — kept apart
 * because tools may not import from the agent layer, which never stopped THIS
 * layer importing that one. Only the name stays here, because every read and
 * `queries.ts`'s re-export already know it by it.
 */
export const labelOf = (node: StoredNode, memory: GraphSnapshot): string =>
  recordLabel(node, memory)

/**
 * A record, flattened for a model to read.
 *
 * `props` is spread rather than nested. A model asked to read
 * `result.props.stage` and then to pass `stage` to a write tool has to perform
 * one act of translation, and translation is where small models drop fields.
 * The three keys that are not props are prefixed so nothing can collide with a
 * prop of the same name.
 */
export type AgentRecord = { id: NodeId; type: NodeType; label: string } & Record<string, unknown>

/**
 * Props a model is not shown, by the type that carries them.
 *
 * The agent-side twin of `applicationFrom` dropping the same key. An
 * application's `noteFormat` is a list of offsets over its note: it costs
 * tokens on every read, it is meaningless to a model, and a model that tried to
 * reason about it would be reasoning about character positions in a string it
 * cannot see the formatting of. The note's TEXT is right there beside it.
 */
const HIDDEN_PROPS: Partial<Record<NodeType, readonly string[]>> = {
  application: ['noteFormat', 'offerNoteFormat'],
  timelineItem: ['noteFormat'],
  person: ['noteFormat'],
}

/**
 * With `today`, the record also carries its derived fields — its deadline, its
 * employer, how many of its dates are overdue — the facts a person asks about
 * that live on OTHER records. See `record-query.ts`. Without it, props only:
 * `graph.query` renders rows for the canvas, which has no use for them.
 */
export const render = (node: StoredNode, memory: GraphSnapshot, today?: ISODate): AgentRecord => {
  const props = { ...(node.props as Record<string, unknown>) }
  for (const key of HIDDEN_PROPS[node.type] ?? []) delete props[key]
  return {
    id: node.id,
    type: node.type,
    label: labelOf(node, memory),
    ...props,
    ...(today === undefined ? {} : derivedFields(node, memory, today)),
  }
}
