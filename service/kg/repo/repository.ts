/**
 * L2 — the Repository: transactional state plus durability.
 *
 * `commit` is synchronous. It applies the entry's after-images to the snapshot,
 * appends the journal row and enqueues the durable ops; it never awaits the disk.
 * Awaiting would mean a route transition gated on a write (`onPromote` in
 * `routes/JobScout.tsx`, `onDecide` in `routes/ApplicationDetail.tsx`) — a
 * spinner between clicking a card and seeing it.
 *
 * Memory is authoritative and IndexedDB is a durability mechanism, not a query
 * mechanism.
 *
 * Undo, redo and Settings' audit-log undo are one operation. `revert` replays an
 * entry backwards and commits the result, so the revert of a revert is the
 * original and redo needs no second mechanism. Which stack an entry came from is
 * the only thing that differs, and it decides only which stack the inverse lands
 * on: an undo becomes a redo and a redo becomes an undo, whether the entry was
 * found on a ring or, after a reload emptied both, in the audit.
 */

import { DOMAIN_EN } from '../core/domain-text'
import type { EdgeId, Instant, NodeId, NodeType, Rel, StoredEdge, StoredNode } from '../core/model'
import { edgeId, foldName, uuidv7 } from '../core/ref'
import { fail, ok } from '../core/result'
import type { KgErrorCode, Result } from '../core/result'
import type { GraphSnapshot, MutableSnapshot } from '../core/snapshot'
import type { Driver, DurableOp, StoreEvent } from '../storage/driver'
import type { StoredRow } from '../storage/schema'
import {
  AUDIT_CAP,
  Ring,
  UNDO_DEPTH,
  applyJournal,
  changesNothing,
  revertDraft,
  trimJournal,
} from './journal'
import type { JournalDraft, JournalEntry, RecordDelta } from './journal'
import { metaRow, touched } from './meta'
import type { StoreMeta } from './meta'
import { createWriteQueue } from './queue'
import type { PersistenceHealth } from './queue'

export type { PersistenceHealth } from './queue'

/** Everything the graph is, as records. What `replaceAll` takes and seeding produces. */
export type GraphRows = {
  nodes: readonly StoredNode[]
  edges: readonly StoredEdge[]
}

/** Per-commit overrides. Absent means the ordinary user-performed write. */
export type CommitOptions = {
  /**
   * `false` keeps the entry out of the undo ring and leaves redo alone.
   * See `Repository.commit`.
   */
  stack?: boolean
}

export interface Repository {
  getSnapshot(): GraphSnapshot
  subscribe(onChange: () => void): () => void

  /**
   * Synchronous. Applies the entry's `after` images to the snapshot, appends the
   * journal row, and enqueues the durable ops. Returns the committed entry.
   * The delta log IS the durable op list — there is no separate effects mapper.
   *
   * `stack: false` journals and audits the entry without touching the undo ring
   * or clearing redo. It is for a write the SYSTEM finished, not one the user
   * performed — the only case today is attaching a file's bytes once they land
   * on disk, seconds after the drop that the user already undid or did not.
   * Without it, ⌘Z after dropping a CV reverts the attach and silently unlinks
   * bytes the user just watched arrive, and a background write arriving while
   * they are considering a redo destroys it.
   *
   * Deliberately not `undoable: false`, which clears the ENTIRE history and
   * exists for admin tools like a wholesale reset. This is the same distinction
   * `changesNothing` already draws — "audited, but not a step the user takes
   * back" — generalised from "changed nothing" to "was not the user's doing".
   */
  commit(entry: JournalDraft, options?: CommitOptions): JournalEntry
  /** Replays an entry backwards. Itself a commit, so redo is free. */
  revert(entryId: string): JournalEntry
  /**
   * Whether `revert` would take anything back, judged against the records as
   * they are now. False for an entry it would refuse: trimmed, unknown, or with
   * every field written over since. Changes nothing.
   */
  canRevert(entryId: string): boolean

  readonly undoable: readonly JournalEntry[]
  readonly redoable: readonly JournalEntry[]
  readonly audit: readonly JournalEntry[]
  /** Cleared on a remote commit — another tab's writes invalidate our stack. */
  clearHistory(): void

  readonly meta: StoreMeta
  readonly health: PersistenceHealth
  subscribeHealth(fn: (h: PersistenceHealth) => void): () => void
  /** Awaited by export, by Settings' three data ops, and by pagehide. */
  flush(): Promise<void>
  /**
   * Hold this tab's writes while the store is being re-read, and hand back
   * whatever landed. The returned release re-queues them; call it exactly once.
   *
   * `commit` is synchronous and a re-read is not, so a write of our own can
   * land between `readAll` being asked and answering. The rows that come back
   * do not contain it, and `rehydrate` resets the snapshot to those rows — so
   * the write stayed in the queue, reached the disk, and vanished from the
   * screen. Screen and disk then disagreed until the next reload.
   *
   * This is the same window `replaceAll` opens for itself and for the same
   * reason; what differs is what the held ops MEAN afterwards. A replace makes
   * their rows stop existing, so it discards them on success. A cross-tab
   * adopt does not: the other tab's write does not invalidate ours, and
   * last-write-wins is already the rule between them — so these are re-queued
   * either way, and the caller decides what to do about the screen.
   */
  holdWrites(): () => readonly DurableOp[]
  /**
   * Wholesale replace in one driver transaction: demo / empty / import.
   *
   * Refuses, without writing anything, when the write queue could not be
   * drained first. See the comment on the flush inside it.
   */
  replaceAll(graph: GraphRows, meta: StoreMeta): Promise<Result<void>>
  /**
   * Writes the meta row and nothing else.
   *
   * The light counterpart to `replaceAll`, which flushes the queue and rewrites
   * every row in the store — far too much for stamping a date. Both ends of a
   * Transfer need to record that one happened, and the sender has no other
   * reason to touch the graph at all.
   *
   * Queued rather than awaited, exactly like a commit's own meta write above:
   * the flag it carries is a status line, and a status line is not worth
   * blocking the interface on a disk that is being slow.
   */
  setMeta(next: StoreMeta): void
  /**
   * Adopts rows that were read back off disk. Writes NOTHING.
   *
   * The other half of `replaceAll`, and the distinction is the whole of D23's
   * remote-change path: another tab has already written these rows, so writing
   * them again would be our stale queue replaying over their fresh state, which
   * is R-7 with the last-write-wins pointing the wrong way. This adopts and
   * clears the undo stack, because every before-image in it was captured against
   * a record that tab may since have changed.
   */
  rehydrate(graph: GraphRows, meta: StoreMeta, audit?: readonly JournalEntry[]): void
  /** Stops the write queue and drops the driver's listeners. */
  close(): void
}

export type RepositoryOptions = {
  driver: Driver
  /** Mutated in place and never rebuilt. `boot` hands over the hydrated one. */
  snapshot: MutableSnapshot
  meta: StoreMeta
  /** Injected. No module in kg/ reads the clock; see D26 and `tools/tool.ts`. */
  now: () => Instant
  /** Rows already in the `ops` store, so the audit survives a rehydrate. */
  audit?: readonly JournalEntry[]
}

/**
 * A fresh, read-only handle onto the same indexes, minted once per commit.
 *
 * `useSyncExternalStore(repo.subscribe, repo.getSnapshot)` compares the two
 * readings by reference and bails out of rendering when they match. The snapshot
 * underneath is mutated in place and never rebuilt — that is D-R10, and it is
 * what keeps a commit O(1) instead of O(nodes) — so handing the mutable object
 * back as itself would return the same reference forever and not one card in the
 * app would ever re-render. Nothing is copied here: fifteen bound methods over
 * the same maps, once per user action.
 *
 * Delegating explicitly rather than through a Proxy or `Object.create` is
 * deliberate twice over. `MutableSnapshot`'s indexes are `#private`, so a
 * prototype-linked object throws on the first read; and if `GraphSnapshot` grows
 * a member, this list fails to compile, which is where you want to find out.
 */
function reading(s: MutableSnapshot): GraphSnapshot {
  return {
    // Copied, not proxied through a getter. A reading held across a commit — the
    // `before` half of any comparison — would otherwise report the version it is
    // being compared AGAINST, so `version` could never detect a change and every
    // projection keyed on it would serve its cache forever.
    version: s.version,
    node: <T extends NodeType>(id: NodeId, expect?: T) => s.node<T>(id, expect),
    ofType: <T extends NodeType>(type: T) => s.ofType(type),
    bySlug: <T extends NodeType>(type: T, slug: string) => s.bySlug(type, slug),
    keywordNamed: (name: string) => s.keywordNamed(name),
    out: (id: NodeId, rel?: Rel) => s.out(id, rel),
    in: (id: NodeId, rel?: Rel) => s.in(id, rel),
    incident: (id: NodeId, rel?: Rel) => s.incident(id, rel),
    edge: (id: EdgeId) => s.edge(id),
    one: <T extends NodeType>(id: NodeId, rel: Rel, expect: T) => s.one(id, rel, expect),
    many: <T extends NodeType>(id: NodeId, rel: Rel, dir: 'out' | 'in', expect: T) =>
      s.many(id, rel, dir, expect),
    degree: (id: NodeId) => s.degree(id),
    epoch: (id: NodeId) => s.epoch(id),
    nodes: () => s.nodes(),
    edges: () => s.edges(),
  }
}

/**
 * A checked record on its way back OUT to the store, as an opaque row.
 *
 * The mirror of `validateRows`, and exported for the same reason that file
 * keeps its two casts in one place: this is the only direction in which a
 * `StoredNode` becomes a `StoredRow`, and `boot.ts` had a byte-identical copy
 * for the first-run write. Two spellings of one cast is how a third arrives.
 *
 * Safe in a way the inbound cast is not — the value has already been through
 * the trust boundary, and `props` is binary-free by D27 — so it is a widening
 * to `{ [k: string]: unknown }` and nothing is being asserted about the shape.
 */
export const rowOf = (record: StoredNode | StoredEdge): StoredRow => record as unknown as StoredRow

/**
 * A journal entry on its way out to the `ops` store, as an opaque row.
 *
 * `rowOf`'s sibling, and here for the reason `rowOf` is: this cast was spelled
 * three times — once in `opsFor` below and twice in the prune in
 * `boot-ready.ts` — which is the third spelling that comment predicted.
 *
 * The same widening and the same safety: the entry was built by `commit` or
 * read back through `readJournalRows`, and nothing is asserted about its shape.
 */
export const journalRowOf = (entry: JournalEntry): StoredRow => entry as unknown as StoredRow

/**
 * One durable op per delta, in the same order.
 *
 * This is D19 made concrete: the delta log IS the op list. An `effectsOf(action,
 * before, after)` mapper only exists while a reducer does, and a mapper that has
 * to re-derive what a write touched forgets things in exactly the way the
 * hand-written undo closures did, one layer down.
 */
function opsFor(entry: JournalEntry, row: JournalEntry = entry): DurableOp[] {
  const ops: DurableOp[] = []

  const push = <T extends StoredNode | StoredEdge>(
    store: 'nodes' | 'edges',
    deltas: readonly RecordDelta<T>[],
  ) => {
    for (const delta of deltas) {
      if (delta.after === null) ops.push({ kind: 'delete', store, key: delta.id })
      else ops.push({ kind: 'put', store, key: delta.id, value: rowOf(delta.after) })
    }
  }

  push('nodes', entry.nodes)
  push('edges', entry.edges)
  // `key: null` — the STORE allocates. This used to be a counter this repository
  // kept, and the counter is per tab: two tabs open on the same database both
  // believed the next free key was the same integer, so `put` overwrote instead
  // of appending and a concurrent burst reached disk with about half its journal
  // rows destroyed. The records themselves survived that (they are keyed by id);
  // the log of what happened to them did not, which is the one thing an audit
  // exists to be. `schema.ts` has had `autoIncrement: true` on this store all
  // along, described there as the backstop for a caller that forgets its key.
  // The caller did not forget — it insisted — and the backstop is the fix.
  ops.push({ kind: 'put', store: 'ops', key: null, value: journalRowOf(row) })
  return ops
}

/**
 * The entry, plus a delta for every edge removing its node will take with it.
 *
 * `MutableSnapshot.removeNode` cascades over incident edges so the graph can
 * never hold an edge with a missing end. `opsFor` derives its ops only from the
 * entry, so an edge the cascade reached was removed from memory, never written
 * as a delete, and never captured as a before-image. The audit measured the
 * cost: create an application, tag it inside the eight-second Undo window,
 * press Undo — the tag left the screen with no undo that could bring it back,
 * and a TAGS row stayed on disk pointing at a node that no longer existed, so
 * every launch from then on said "1 record on this device could not be read".
 * D12 is the rule it broke: a delta captured by the write cannot be forgotten.
 *
 * The WRITE path never had this hole — `tx.del` stages `dropIncident(id)`, so
 * the displaced edges are journalled before the node goes. Replay had no such
 * staging, because an inverted entry carries only what the original entry
 * named. This is that same staging, applied to whatever is about to be removed,
 * which makes both paths obey one rule instead of two.
 *
 * Returns the entry unchanged when nothing is displaced, which is every commit
 * that deletes nothing and every delete a tool staged properly.
 */
function withDisplacedEdges(s: MutableSnapshot, entry: JournalEntry): JournalEntry {
  const named = new Set(entry.edges.map((delta) => delta.id))
  const displaced: RecordDelta<StoredEdge>[] = []

  for (const delta of entry.nodes) {
    // Only the removals cascade. `land` always replays forwards, so the image
    // that decides is `after`.
    if (delta.after !== null) continue
    for (const edge of s.incident(delta.id)) {
      if (named.has(edge.id)) continue
      named.add(edge.id)
      displaced.push({ id: edge.id, before: edge, after: null })
    }
  }

  if (displaced.length === 0) return entry
  return { ...entry, edges: [...entry.edges, ...displaced] }
}

/**
 * The entry, minus any edge it would put back with an end that is not there.
 *
 * `withDisplacedEdges` covers an edge whose node this entry REMOVES. This is
 * the other half: an edge this entry RESTORES whose node something else has
 * since removed. Reverting a person's delete after their application was
 * deleted put the FILED_UNDER edge back pointing at nothing, in memory and on
 * disk, and boot's integrity check then refuses the whole graph over it.
 * `putEdge` does not check, and the tools' `tx.link` does — but a replayed image
 * never went through `tx.link`. A live edge in that position becomes a removal;
 * one that was not live is simply not put back.
 *
 * Applied to reverts only. A commit's edges come from `tx.link`, which already
 * refuses a missing end loudly; dropping one here would hide that bug instead.
 */
function withoutDanglingEdges<E extends Pick<JournalEntry, 'nodes' | 'edges'>>(
  s: MutableSnapshot,
  entry: E,
): E {
  const after = new Map(entry.nodes.map((d) => [d.id, d.after !== null]))
  const present = (id: NodeId) => after.get(id) ?? s.node(id) !== undefined
  // Claims that cannot come back, because an END of theirs is not coming back.
  //
  // A claim IS its two ends — `tx.del` deletes one with either end, and
  // `storedClaims` skips one missing an end, so a half claim is a record
  // nothing can show or delete. Step Undo of a background delete restored the
  // claim with SUBJECT and dropped OBJECT, whose other record had been deleted
  // since. Such a claim stays deleted, which then drops its other end's edge
  // too — so this repeats until nothing new is held back.
  const halfClaims = new Set<NodeId>()

  for (;;) {
    let dropped = false
    const edges: RecordDelta<StoredEdge>[] = []
    let more = false
    for (const delta of entry.edges) {
      const image = delta.after
      if (image === null || (present(image.from) && present(image.to))) {
        edges.push(delta)
        continue
      }
      dropped = true
      if ((image.rel === 'SUBJECT' || image.rel === 'OBJECT') && !halfClaims.has(image.from)) {
        halfClaims.add(image.from)
        if (after.get(image.from) === true) {
          after.set(image.from, false)
          more = true
        }
      }
      const live = s.edge(delta.id as EdgeId)
      if (live) edges.push({ id: delta.id, before: live, after: null })
    }
    if (more) continue
    if (!dropped) return entry
    // A claim this revert would have put back, whole, is kept on the entry so
    // the revert that later restores its missing end can restore it too. See
    // `JournalEntry.held`.
    const heldNodes: StoredNode[] = []
    const nodes = entry.nodes.flatMap((d): RecordDelta<StoredNode>[] => {
      if (d.after === null || !halfClaims.has(d.id as NodeId)) return [d]
      if (d.before === null) heldNodes.push(d.after)
      const live = s.node(d.id as NodeId)
      return live ? [{ id: d.id, before: live, after: null }] : []
    })
    const heldIds = new Set<string>(heldNodes.map((n) => n.id))
    const heldEdges = entry.edges.flatMap((d) =>
      d.after !== null &&
      heldIds.has(d.after.from) &&
      (d.after.rel === 'SUBJECT' || d.after.rel === 'OBJECT')
        ? [d.after]
        : [],
    )
    return {
      ...entry,
      nodes,
      edges,
      ...(heldNodes.length > 0 ? { held: { nodes: heldNodes, edges: heldEdges } } : {}),
    }
  }
}

/**
 * The draft, plus every claim an earlier revert held back (`JournalEntry.held`)
 * whose missing end this draft brings back.
 *
 * Only claims with an end THIS draft restores, and only when every end will be
 * there and the claim itself is still gone. That keeps it to the case it is
 * for: the claim was deleted with an end, its revert could not bring it back,
 * and now the other end is coming back too. A claim someone deleted on purpose
 * is never in `held`, because only a revert that wanted to restore it writes
 * one there.
 */
function withHeldClaims(
  s: MutableSnapshot,
  draft: JournalDraft,
  audit: readonly JournalEntry[],
): JournalDraft {
  const restoring = new Set(
    draft.nodes.filter((d) => d.before === null && d.after !== null).map((d) => d.id),
  )
  if (restoring.size === 0) return draft
  const inDraft = new Map(draft.nodes.map((d) => [d.id, d.after !== null]))
  const present = (id: string) => inDraft.get(id) ?? s.node(id as NodeId) !== undefined
  const nodes: RecordDelta<StoredNode>[] = []
  const edges: RecordDelta<StoredEdge>[] = []
  const taken = new Set<string>()

  for (const entry of audit) {
    for (const claim of entry.held?.nodes ?? []) {
      if (taken.has(claim.id) || inDraft.has(claim.id) || s.node(claim.id) !== undefined) continue
      const ends = (entry.held?.edges ?? []).filter((e) => e.from === claim.id)
      if (!ends.some((e) => restoring.has(e.to)) || !ends.every((e) => present(e.to))) continue
      taken.add(claim.id)
      nodes.push({ id: claim.id, before: null, after: claim })
      for (const e of ends)
        if (s.edge(e.id) === undefined) edges.push({ id: e.id, before: null, after: e })
    }
  }
  if (nodes.length === 0) return draft
  return { ...draft, nodes: [...draft.nodes, ...nodes], edges: [...draft.edges, ...edges] }
}

/**
 * The draft with its employers sorted out: none missing, none doubled.
 *
 * `application.delete` takes an employer left with no jobs, so two things can
 * go wrong when a delete is reverted.
 *
 * - Out of order. Delete AP, then Lecturer (the org goes with the second),
 *   then Undo the first: the first delete never held the org, so its AT edge
 *   had nothing to point at and `withoutDanglingEdges` dropped it. AP came back
 *   with no employer, and a later ⌘Z of the second delete did not fix it. The
 *   org is brought back from the newest entry that deleted it.
 * - After a re-add. Delete the only Rice job (Rice goes), add a new Rice job
 *   (`org.ensure` mints a second Rice, because the first's slug stays
 *   reserved), then Undo the delete: two organisations named Rice. A restored
 *   organisation is dropped when a live one has the same folded name
 *   (`org.ensure`'s own rule), and its links are moved onto the live one.
 *
 * Organisations only. An employer exists for its jobs and is deleted only as a
 * side effect of deleting the last of them, so putting it back with a job is
 * what the user asked for. A person or a document someone deleted is not
 * brought back because a revert would like to link to it.
 */
function withLiveEmployers(
  s: MutableSnapshot,
  draft: JournalDraft,
  audit: readonly JournalEntry[],
): JournalDraft {
  const inDraft = new Map(draft.nodes.map((d) => [d.id, d.after !== null]))
  const present = (id: string) => inDraft.get(id) ?? s.node(id as NodeId) !== undefined
  let nodes = [...draft.nodes]

  for (const d of draft.edges) {
    const e = d.after
    if (e === null || e.rel !== 'AT' || present(e.to)) continue
    const image = deletedImage(e.to, audit)
    if (image?.type !== 'organisation') continue
    nodes.push({ id: image.id, before: null, after: image })
    inDraft.set(image.id, true)
  }

  // Restored organisations that a live one of the same name now stands for.
  const live = new Map(s.ofType('organisation').map((o) => [foldName(o.props.name), o.id]))
  const onto = new Map<string, NodeId>()
  for (const d of nodes) {
    if (d.before !== null || d.after?.type !== 'organisation') continue
    const name = (d.after.props as { name?: unknown }).name
    const same = typeof name === 'string' ? live.get(foldName(name)) : undefined
    if (same !== undefined && same !== d.id && inDraft.get(same) !== false) onto.set(d.id, same)
  }
  if (onto.size === 0 && nodes.length === draft.nodes.length) return draft
  nodes = nodes.filter((d) => !onto.has(d.id))

  const named = new Set<string>()
  const edges = draft.edges.flatMap((d): RecordDelta<StoredEdge>[] => {
    const e = d.after
    if (e === null || (!onto.has(e.from) && !onto.has(e.to))) {
      named.add(d.id)
      return [d]
    }
    const from = onto.get(e.from) ?? e.from
    const to = onto.get(e.to) ?? e.to
    const id = edgeId(from, e.rel, to)
    // Already there, or already being put there by this draft: nothing to add.
    if (named.has(id) || s.edge(id) !== undefined) return []
    named.add(id)
    return [{ id, before: null, after: { ...e, id, from, to } }]
  })
  return { ...draft, nodes, edges }
}

/** The record as the newest entry that deleted it last saw it, if that entry still has its images. */
function deletedImage(id: string, audit: readonly JournalEntry[]): StoredNode | undefined {
  for (const entry of audit) {
    if (entry.trimmed === true) continue
    const d = entry.nodes.find((n) => n.id === id)
    if (d?.before && d.after === null) return d.before
  }
  return undefined
}

/**
 * What `revert` throws when the entry has nothing left to take back.
 *
 * Every field it changed has been written since (a fit reading replaced the
 * one it cleared, a stage moved on), so the draft is empty. Committing it
 * anyway toasted "Undone" over a change that was not undone and pushed an
 * empty entry onto redo, whose ⇧⌘Z then did nothing either. Thrown, like the
 * other two refusals here, so every caller's existing catch reports it; `revert`
 * has already taken the entry off its ring, because it will never revert.
 *
 * Callers know it by its class, never by its message. The sentence is the
 * English catalog's own (`DOMAIN_EN.undo.changed`) rather than a second copy
 * written here: the assistant reads it off the tool result and the ⌘Z toast
 * says the same key in the language on screen, and two copies of it had no
 * test holding them equal.
 */
export class NothingToRevert extends Error {
  constructor(dir: 'undo' | 'redo') {
    super(DOMAIN_EN.undo.changed[dir])
    this.name = 'NothingToRevert'
  }
}

export function createRepository(options: RepositoryOptions): Repository {
  const { driver, now } = options

  const queue = createWriteQueue(driver)
  const listeners = new Set<() => void>()

  const undo = new Ring<JournalEntry>(UNDO_DEPTH)
  const redo = new Ring<JournalEntry>(UNDO_DEPTH)
  const audit = new Ring<JournalEntry>(AUDIT_CAP)
  if (options.audit) audit.load(options.audit)

  // Never reassigned. The snapshot handed over by `boot` is the one this
  // repository keeps for its whole life — `replaceAll` and `rehydrate` swap its
  // CONTENTS rather than the object, because the version and epoch counters on
  // it are what every projection cache is keyed against.
  const snapshot = options.snapshot
  let meta = options.meta
  let current = reading(snapshot)

  const notify = () => {
    // A snapshot, not a copy: the loop body mutates the collection it is
    // walking, so it has to walk a list taken before the first change.
    // oxlint-disable-next-line unicorn/no-useless-spread
    for (const fn of [...listeners]) fn()
  }

  /**
   * Stamped here rather than by the caller.
   *
   * A tool that minted its own entry id could mint one that already exists, and
   * a duplicate id is not a visible bug — it is `revert` finding the wrong entry
   * and undoing a write from ten minutes ago instead of the last one.
   */
  const stamp = (draft: JournalDraft): JournalEntry => {
    const at = now()
    return { ...draft, id: uuidv7(Date.parse(at)), at }
  }

  /**
   * Ops staged while a `replaceAll` is in flight, or `null` when none is.
   *
   * A list rather than a boolean, because whether they should be kept is not
   * known until the replace finishes. See `land` and `replaceAll`.
   */
  /**
   * The holds currently open, innermost last. `null` is the ordinary case.
   *
   * A LIST rather than one slot, because two holds really can overlap: a
   * cross-tab adopt is fired with `void onRemoteCommit(...)` and never awaited,
   * so a second remote commit starts a second adopt while the first is still
   * reading. With a single slot, each hold saved the value it displaced and
   * restored it on release — which is only correct if they release in the
   * reverse of the order they were taken. They do not: they release in the
   * order their READS finish. Out of order, the second release restored a
   * pointer to the first hold's array, which nobody would ever drain again, and
   * every write for the rest of the session went into it and nowhere else.
   *
   * A write goes to the innermost hold, and on release its ops move outward to
   * whichever hold is still open — so nothing is enqueued while anyone is still
   * holding, and nothing is lost when they finish in any order.
   */
  let holds: DurableOp[][] = []
  const innermost = (): DurableOp[] | null => holds[holds.length - 1] ?? null

  /**
   * `trim` journals the entry without its record images.
   *
   * For a write that is off the undo ring (`stack: false`). The images exist to
   * be replayed, and nothing replays these: ⌘Z never reaches them. What they DID
   * cost was measured — `assistant.thread.set` re-saves the whole transcript
   * after every exchange, and a 120-exchange conversation (a 185 KB record)
   * wrote 39.5 MB of before-and-after transcripts into the journal, in memory
   * and on disk. The records themselves are written from the full entry; only
   * the audit row loses its images, exactly as `trimJournal` does for age.
   */
  function land(stamped: JournalEntry, trim = false): JournalEntry {
    const entry = withDisplacedEdges(snapshot, stamped)
    applyJournal(snapshot, entry, 'redo')
    snapshot.commit()
    current = reading(snapshot)

    const row = trim ? (trimJournal([entry], 0)[0] ?? entry) : entry
    audit.push(row)

    const ops = opsFor(entry, row)

    // Demo data stops being demo data the moment the user writes to it. Left at
    // 'demo', Settings would go on offering to replace their records with the
    // fixtures, and a first-run check after a reload would agree.
    const next = touched(meta)
    if (next !== meta) {
      meta = next
      const row = metaRow(meta)
      ops.push({ kind: 'put', store: 'meta', key: row.key, value: row })
    }

    /*
     * HELD, not enqueued, while a wholesale replace is in flight.
     *
     * `commit` is synchronous and `replaceAll` is not, so a background write —
     * a pipeline attaching a proposal, most often — can land between the queue
     * being flushed and the driver transaction settling. Enqueued, its ops
     * drain once the driver is free again, which is AFTER the replace has
     * written the new row set: reproduced against the real repository, the
     * store the user had just emptied reported `ok`, held nothing in memory,
     * and had a resurrected record waiting on disk for the next reload.
     *
     * DROPPING them outright was the first fix and it was wrong in the other
     * direction. It reasoned that `snapshot.reset` discards this entry's memory
     * effect anyway, so the disk half preserves nothing — true only when the
     * replace SUCCEEDS. Both failure returns (a queue that will not drain, a
     * driver that refuses) leave the store exactly as it was, so this entry's
     * memory effect survives: reproduced, the record stayed on screen, never
     * reached the disk, and health read `idle`. Visible, unsaved, unreported.
     *
     * So the decision waits for the outcome. `replaceAll` discards these on
     * success and enqueues them on failure.
     */
    const hold = innermost()
    if (hold === null) queue.enqueue(ops)
    else hold.push(...ops)
    notify()
    return row
  }

  /**
   * Takes `target` back against the records as they are NOW, not as it left them.
   *
   * See `revertDraft`: a whole-image replay erased whatever a system write (the
   * fit reading, a file's bytes) or a later agent step had put on the same
   * record since.
   */
  const draftOf = (target: JournalEntry): JournalDraft => {
    const undone = target.reverts?.undone !== true
    const of = target.reverts?.of ?? target.label
    const draft = revertDraft(
      target,
      current,
      `${undone ? 'Undo' : 'Redo'} ${of}`,
      undone,
      audit.entries,
    )
    const employed = withLiveEmployers(snapshot, draft, audit.entries)
    return withoutDanglingEdges(snapshot, withHeldClaims(snapshot, employed, audit.entries))
  }

  /**
   * The draft, or the refusal when there is nothing in it.
   *
   * `changesNothing` rather than "no deltas": a draft that only restamps
   * `updatedAt` takes nothing back either.
   */
  const revertible = (target: JournalEntry): JournalDraft => {
    const draft = draftOf(target)
    if (changesNothing(draft))
      throw new NothingToRevert(target.reverts?.undone === true ? 'redo' : 'undo')
    return draft
  }

  return {
    getSnapshot: () => current,
    setMeta(next) {
      meta = next
      const row = metaRow(meta)
      /*
       * Through the innermost hold, exactly as `land` above goes through it.
       *
       * This called `queue.enqueue` unconditionally, and it is the one writer
       * that did — so a meta write landing inside the `replaceAll` window went
       * straight to the disk queue while every ordinary write was being held
       * for the outcome. Reproduced: with the driver's `replace` held open, a
       * `setMeta` during the window produced a `commit(1)` against a store that
       * was mid-wipe.
       *
       * That is the same shape as the bug the hold was built for, one field
       * narrower: `dataSet` and `seededAt` are D24's first-run signal, so a
       * flip persisted beside a replace that then FAILED leaves the app calling
       * a store 'user' that still holds the demo fixtures.
       */
      const ops: DurableOp[] = [{ kind: 'put', store: 'meta', key: row.key, value: row }]
      const hold = innermost()
      if (hold === null) queue.enqueue(ops)
      else hold.push(...ops)
      notify()
    },

    subscribe(onChange) {
      listeners.add(onChange)
      return () => listeners.delete(onChange)
    },

    commit(draft, options) {
      const entry = land(stamp(draft), options?.stack === false)
      // Journalled and audited either way — the audit log's job is to record
      // everything that touched the store, and a background attach is exactly
      // the kind of write a user later wants an account of. Only the undo ring
      // is withheld.
      if (options?.stack === false) return entry
      // An entry that changed nothing is still audited — "you pressed save and
      // nothing happened" is worth being able to see — but it must not take the
      // top of the undo stack, or one no-op save eats the undo the user wanted.
      //
      // This used to ask whether the entry had any deltas AT ALL, which no
      // patch-based tool can ever answer no to: `tx.patch` stamps `updatedAt` on
      // every call, so pressing Save on an unchanged form staged a delta, took
      // the top of the undo stack, and left Ctrl+Z rewriting a timestamp instead
      // of undoing the edit before it. `changesNothing` reads the images rather
      // than counting them, which is what makes the guard mean what it says.
      if (!changesNothing(entry)) {
        undo.push(entry)
        // Anything redoable described a future this write has just replaced.
        // Keeping it would let redo reapply a before-image captured against
        // records that no longer look like that.
        redo.clear()
      }
      return entry
    },

    revert(entryId) {
      // Off the ring BEFORE the draft is judged: an entry with nothing left to
      // take back never will have, so it goes even when `revertible` throws.
      const fromUndo = undo.entries.find((e) => e.id === entryId)
      if (fromUndo) {
        removeFromRing(undo, entryId)
        const entry = land(stamp(revertible(fromUndo)))
        redo.push(entry)
        return entry
      }

      const fromRedo = redo.entries.find((e) => e.id === entryId)
      if (fromRedo) {
        removeFromRing(redo, entryId)
        const entry = land(stamp(revertible(fromRedo)))
        undo.push(entry)
        return entry
      }

      const fromAudit = audit.entries.find((e) => e.id === entryId)
      if (!fromAudit) {
        throw new Error(`journal entry '${entryId}' is not in the undo, redo or audit ring`)
      }
      /*
       * A trimmed entry can be read and not reverted.
       *
       * `trimJournal` drops the before/after images from entries older than the
       * undo window, because keeping them made the persisted journal 95% of
       * every write. What is left is `{id, before: null, after: null}` — and
       * `invert` on that would swap two nulls and land a change that DELETES
       * every record the entry names. Refusing is the only safe reading, and it
       * has to be checked here rather than in the UI, which asks `canRevert`
       * and would never have reached one.
       */
      if (fromAudit.trimmed === true) {
        throw new Error(
          // Not "too far back" alone: a `stack: false` system write (a fit
          // reading, a file's bytes landing) is trimmed the moment it lands, so
          // the newest row can be one of these and was being called old.
          `'${fromAudit.label}' can't be undone from here — it was a background write or is too far back, and the journal keeps what changed but not enough to put it back`,
        )
      }
      // An undo is an undo wherever its entry was found, so it goes where one
      // off the undo ring goes: onto redo. It used to be pushed onto the UNDO
      // ring as a new change of its own, so after a reload ⌘Z put straight back
      // what the change log had just undone. Redoing it later is safe for the
      // reason undoing it was: `revertDraft` puts back only the fields nobody
      // has written since.
      const entry = land(stamp(revertible(fromAudit)))
      if (entry.reverts?.undone === true) redo.push(entry)
      else undo.push(entry)
      return entry
    },

    canRevert(entryId) {
      const entry = [...undo.entries, ...redo.entries, ...audit.entries].find(
        (e) => e.id === entryId,
      )
      return entry !== undefined && entry.trimmed !== true && !changesNothing(draftOf(entry))
    },

    get undoable() {
      return undo.entries
    },

    get redoable() {
      return redo.entries
    },

    get audit() {
      return audit.entries
    },

    clearHistory() {
      undo.clear()
      redo.clear()
    },

    get meta() {
      return meta
    },

    get health() {
      return queue.health
    },

    subscribeHealth: (fn) => queue.subscribe(fn),

    flush: () => queue.flush(),

    holdWrites() {
      const held: DurableOp[] = []
      holds.push(held)
      let released = false
      return () => {
        if (released) return held
        released = true
        holds = holds.filter((h) => h !== held)
        /*
         * Outward, not straight to the queue.
         *
         * If another hold is still open — a `replaceAll` window this adopt
         * opened inside — these writes are still held, and enqueuing them here
         * would put rows on the disk queue that the replace is about to make
         * stop existing. The outer hold owns them and decides; that is the same
         * rule `land` follows. Only when nothing is holding do they go to the
         * queue, because then there is nothing left to decide.
         */
        const outer = innermost()
        if (held.length === 0) return held
        if (outer === null) queue.enqueue(held)
        else outer.push(...held)
        return held
      }
    },

    async replaceAll(graph, nextMeta) {
      /*
       * The window opens HERE, not at the driver call.
       *
       * `commit` is synchronous and this is not, so a background write can land
       * during the very first `await` below — the flush — and be enqueued
       * against a store that is about to stop existing. Setting the flag after
       * the flush was the first attempt at this fix and did not work: measured,
       * the record still reached the disk.
       */
      const held: DurableOp[] = []
      holds.push(held)
      try {
        const outcome = await replaceNow()
        /*
         * On failure the replace did not happen, so anything committed inside
         * the window is still a real write against a store that still exists —
         * it goes to the queue as it always would have. On success the rows it
         * describes have just stopped existing, and `snapshot.reset` has
         * already discarded its memory effect, so enqueuing would only put a
         * deleted record back on disk under an empty graph.
         */
        if (!outcome.ok) queue.enqueue(held)
        return outcome
      } catch (cause) {
        /*
         * A driver that THROWS rather than returning a `DriverResult`.
         *
         * `finally` alone was not enough and the gap was silent. It cleared
         * the hold and let the exception through, so the ops held in the
         * window were dropped on the floor: present in memory, never on disk,
         * and no failure Result for the caller to report. Reproduced with a
         * `replace` that throws — `replaceAll` propagated the error and the
         * held commit vanished.
         *
         * The failure path is the SAME as `!outcome.ok` above, and for the same
         * reason: the replace did not happen, so those writes are still real
         * against a store that still exists. Returning a Result rather than
         * rethrowing also keeps the contract every caller reads — `restoreBackup`
         * and the Transfer panels branch on `ok`, and an exception escaping here
         * would reach them as an unhandled rejection instead.
         */
        queue.enqueue(held)
        return fail('storage/unavailable', undefined, {
          context: { at: 'replaceAll', threw: true },
          cause,
        })
      } finally {
        // Removed by identity, not by truncation: another hold may have opened
        // inside this window and may outlive it.
        holds = holds.filter((h) => h !== held)
      }

      async function replaceNow(): Promise<Result<void>> {
        // Flushed FIRST, and the ANSWER is read. The queued ops describe rows that
        // are about to stop existing, and draining them after the replace would
        // write a deleted record back into a store that had just been emptied.
        //
        // `flush()` alone was not enough, and the gap was silent: it settles on a
        // failed attempt by design so `pagehide` can never hang, so awaiting it
        // while the disk was failing resolved with the stale batch still pending.
        // The audit drove it — a write failing at the moment the user pressed
        // Settings -> Empty reported success, blanked the screen, and then the
        // next successful retry put the deleted record and its journal row back on
        // disk under an empty graph, with health reporting `idle`. On a store
        // still holding the demo fixtures the pending meta flip went back with it
        // and D24's first-run signal read 'user' over a store the user had emptied.
        //
        // So it fails closed rather than dropping `pending`: those ops are the
        // user's unsaved work, and discarding them to make a wipe succeed would
        // trade a visible refusal for a silent loss.
        if ((await queue.flushAndReport()) !== 'drained') {
          const health = queue.health
          return fail(stalledCode(health), stalledMessage(health), {
            context: { at: 'replaceAll', health },
          })
        }

        const written = await driver.replace({
          nodes: graph.nodes.map(rowOf),
          edges: graph.edges.map(rowOf),
          meta: [metaRow(nextMeta)],
          // The journal describes writes against records that no longer exist.
          // Keeping it would leave an audit log whose every row names a missing id.
          ops: [],
        })
        if (!written.ok) {
          return fail(written.error.code, undefined, {
            context: { ...written.error.context, driverMessage: written.error.message },
          })
        }

        // Swapped in place rather than rebuilt. Every other write is incremental
        // and a wholesale replace has no delta to apply, so a fresh snapshot read
        // as the obvious move — but it restarted `version` at 0 and published a
        // number the projections had already seen, and they served the records
        // that had just been deleted. `reset` is the same swap with the counters
        // carried over; see the comment on it in `snapshot.ts`.
        snapshot.reset(graph.nodes, graph.edges)
        snapshot.commit()
        current = reading(snapshot)
        meta = nextMeta
        // Every before-image in the rings was captured against records that are
        // gone. Undoing one would put a record back that this store has never
        // held, which is worse than having no undo at all.
        undo.clear()
        redo.clear()
        audit.clear()
        notify()
        return ok(undefined)
      }
    },

    rehydrate(graph, nextMeta, nextAudit) {
      // In place, for the reason `replaceAll` gives. This is the path D23 takes
      // on another tab's write, and a second tab that has not itself committed
      // anything is the NORMAL case — so rebuilding here meant cross-tab sync
      // arrived, rehydrated correctly, and rendered nothing.
      snapshot.reset(graph.nodes, graph.edges)
      snapshot.commit()
      current = reading(snapshot)
      meta = nextMeta
      undo.clear()
      redo.clear()
      audit.clear()
      if (nextAudit) audit.load([...nextAudit])
      notify()
    },

    close() {
      queue.stop()
      driver.close()
    },
  }
}

/**
 * The code a refused `replaceAll` reports, taken from why the queue is stuck.
 *
 * Widened from the queue's own reason rather than flattened to one code, so the
 * log line and Diagnostics say the same thing the banner does. A queue that is
 * merely `degraded` has no reason of its own — the disk is failing for some
 * reason it did not classify — and 'storage/unavailable' is the honest reading
 * of that.
 */
function stalledCode(health: PersistenceHealth): KgErrorCode {
  if (health.state !== 'off') return 'storage/unavailable'
  if (health.reason === 'quota') return 'storage/quota'
  if (health.reason === 'blocked') return 'storage/blocked'
  return 'storage/corrupt'
}

/**
 * Toast copy for the refusal. Two sentences, because there are two situations.
 *
 * `off` is not recoverable inside a session, so telling the user to wait would
 * be the same promise the banner used to make and could not keep; the only
 * thing left that helps them is an export. Everything else is a retry away, and
 * saying so is what makes the refusal read as caution rather than as a bug. The
 * default sentence for the code is not used: the codes describe why the DISK
 * said no, and this is a message about what jojo did instead.
 */
function stalledMessage(health: PersistenceHealth): string {
  return health.state === 'off'
    ? 'jojo has stopped saving to this device, and some of your changes are still only on screen. Export a copy from Settings before replacing your records.'
    : 'Some of your changes have not reached the disk yet. Try again once saving has caught up.'
}

/** Rings are FIFO by design; `revert` is the one caller that removes by id. */
function removeFromRing<T extends { id: string }>(ring: Ring<T>, id: string): void {
  const oldestFirst = [...ring.entries].reverse().filter((e) => e.id !== id)
  ring.load(oldestFirst)
}

/**
 * What a remote commit means for us, in one place.
 *
 * Another tab's write invalidates the undo stack, because every before-image in
 * it was captured against a record that tab may since have changed. Flushing
 * first is not tidiness — our own queued ops are last-write-wins against theirs,
 * and draining them after we rehydrate would replay our stale rows over their
 * fresh ones.
 */
export async function onRemoteCommit(
  repo: Repository,
  _event: StoreEvent,
  rehydrate: () => Promise<void>,
): Promise<void> {
  await repo.flush()

  /*
   * Not when our own writes never reached the disk.
   *
   * `flush()` settles on a FAILED attempt by design, so `pagehide` can never
   * hang — awaiting it says nothing about whether anything drained. That is the
   * same trap `replaceAll` sixty lines above documents at length, and the same
   * fix: read the state, and refuse rather than proceed.
   *
   * Proceeding is the worst thing available here. `rehydrate()` calls
   * `snapshot.reset` with what is on DISK, so every edit still only in memory
   * is gone; `clearHistory()` then destroys the undo ring and the audit log
   * that were the last record of it. And `off` never clears within a session,
   * so this is not a delay — it is permanent, silent, and triggered by another
   * tab the person is not looking at.
   *
   * Staying stale is the lesser harm: the work remains on screen, and the stall
   * banner is already telling them to export it.
   */
  if (repo.health.state === 'degraded' || repo.health.state === 'off') return

  await rehydrate()
  repo.clearHistory()
}
