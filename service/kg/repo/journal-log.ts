/**
 * L2 — the journal as the change log shows it: one row per change, and which
 * row Undo and Redo reach.
 *
 * The journal is append-only: a revert is itself an entry (`revertDraft`), and
 * the undo/redo chain, the step Undo and the cross-tab check all read those
 * entries. The log showed them raw, with Undo on the newest row — so pressing
 * Undo added "Undo Rice added" on top, the next press undid THAT, and the two
 * alternated for ever. The list filled up and no change but the last could be
 * reached (Q366).
 *
 * So the entries stay and the log is read out of them. A revert is not a row:
 * it is the state, undone or standing, of the change at the bottom of its
 * chain. Undo reaches the newest change that stands, Redo the last one taken
 * back, and pressing either any number of times adds nothing.
 *
 * Read from the entries alone rather than from the undo and redo rings, which
 * do not survive a reload or another tab's write. The entries do.
 */

import { byIdOf, changesNothing, rootOf } from './journal'
import type { JournalEntry } from './journal'

/**
 * The two writes with no inverse: they replaced the whole store.
 *
 * Undo stops here as well as skipping them. A change under one of these was
 * made to records that no longer exist, and putting it back would add a record
 * from the old store to the new one.
 */
const WHOLE_STORE: ReadonlySet<string> = new Set(['memory.reset', 'memory.clear'])

export type LogRow = {
  /** The change itself — never a revert. */
  entry: JournalEntry
  /** Whether it stands taken back. */
  undone: boolean
}

/** What a press acts on: the change its row shows, and the entry `revert` is given. */
export type LogStep = { change: JournalEntry; revertId: string }

export type JournalLog = {
  /** Newest first. */
  rows: readonly LogRow[]
  undo: LogStep | null
  redo: LogStep | null
  /**
   * Why `undo` is null, or null while it is not.
   *
   * - `nothing`: nothing here stands — no changes, or all of them taken back.
   * - `whole-store`: the next one down replaced the whole store.
   * - `out-of-reach`: what is left cannot be put back: background writes,
   *   changes too old to have kept their images, or ones written over since.
   */
  blocked: 'nothing' | 'whole-store' | 'out-of-reach' | null
}

/**
 * `audit` newest first, as `Repository.audit` gives it. `canRevert` is
 * `Repository.canRevert`: it judges against the records as they are now, which
 * is what lets Undo step past a change that has been written over instead of
 * stopping at it on every press.
 */
export function journalLog(
  audit: readonly JournalEntry[],
  canRevert: (entryId: string) => boolean,
): JournalLog {
  const find = byIdOf(audit)
  /** The newest revert of each change: what says whether it stands. */
  const latest = new Map<string, JournalEntry>()
  for (const entry of audit) {
    if (entry.reverts === undefined) continue
    const root = rootOf(entry, find)
    if (!latest.has(root)) latest.set(root, entry)
  }

  const rows = audit
    .filter((entry) => entry.reverts === undefined)
    .map((entry) => ({ entry, undone: latest.get(entry.id)?.reverts?.undone === true }))

  return { rows, ...undoStep(rows, latest, canRevert), redo: redoStep(audit, latest, canRevert) }
}

function undoStep(
  rows: readonly LogRow[],
  latest: ReadonlyMap<string, JournalEntry>,
  canRevert: (entryId: string) => boolean,
): Pick<JournalLog, 'undo' | 'blocked'> {
  let standing = false
  for (const { entry, undone } of rows) {
    if (WHOLE_STORE.has(entry.tool)) return { undo: null, blocked: 'whole-store' }
    if (undone) continue
    standing = true
    // After an undo and a redo the change stands under the redo's id.
    const revertId = latest.get(entry.id)?.id ?? entry.id
    if (canRevert(revertId)) return { undo: { change: entry, revertId }, blocked: null }
  }
  return { undo: null, blocked: standing ? 'out-of-reach' : 'nothing' }
}

/**
 * The change taken back last, unless something new was done since — the rule
 * the redo ring keeps by clearing itself on a commit.
 *
 * A background write is not something the user did, and neither is a save that
 * changed nothing; the ring is not cleared by those, so nor is this.
 */
function redoStep(
  audit: readonly JournalEntry[],
  latest: ReadonlyMap<string, JournalEntry>,
  canRevert: (entryId: string) => boolean,
): LogStep | null {
  const taken = new Map<string, string>()
  for (const [root, entry] of latest) {
    if (entry.reverts?.undone === true) taken.set(entry.id, root)
  }
  for (const entry of audit) {
    if (WHOLE_STORE.has(entry.tool)) return null
    if (entry.reverts === undefined) {
      if (entry.trimmed === true || changesNothing(entry)) continue
      return null
    }
    const root = taken.get(entry.id)
    if (root === undefined || !canRevert(entry.id)) continue
    const change = audit.find((e) => e.id === root)
    if (change !== undefined) return { change, revertId: entry.id }
  }
  return null
}

/**
 * The entries without the reverts a later revert of the same change replaced.
 *
 * Undo, redo, undo leaves three reverts and only the last says anything: the
 * others are rows out of `AUDIT_CAP` that push real changes off the end of the
 * log. Dropped on open, before the cap is applied. One holding claims stays
 * (`JournalEntry.held` is read off it by a later revert), and so does a chain
 * from before `root` was stamped, which can only be followed link by link.
 */
export function withoutSupersededReverts(oldestFirst: readonly JournalEntry[]): JournalEntry[] {
  const settled = new Set<string>()
  const kept: JournalEntry[] = []
  for (const entry of [...oldestFirst].reverse()) {
    const root = entry.reverts?.root
    if (root !== undefined) {
      if (settled.has(root) && entry.held === undefined) continue
      settled.add(root)
    }
    kept.push(entry)
  }
  return kept.reverse()
}
