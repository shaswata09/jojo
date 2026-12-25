/**
 * L2 — the journal as the change log shows it: one row per change, each with
 * its own Undo, or its own Redo once it has been taken back.
 *
 * The journal is append-only: a revert is itself an entry (`revertDraft`), and
 * the undo/redo chain, the step Undo and the cross-tab check all read those
 * entries. The log showed them raw, with Undo on the newest row — so pressing
 * Undo added "Undo Rice added" on top, the next press undid THAT, and the two
 * alternated for ever (Q366).
 *
 * So the entries stay and the log is read out of them. A revert is not a row:
 * it is the state, undone or standing, of the change at the bottom of its
 * chain. Pressing either button any number of times adds nothing.
 *
 * Every row has one (Q367), not just the newest: "Queue cleared" three rows
 * down has to be reachable without taking back what was done since. That was
 * once refused here because a revert replayed whole before-images over every
 * later edit. It no longer does — `revertDraft` puts back only the fields nobody
 * has written since — so reverting an old row leaves the newer ones standing.
 *
 * Read from the entries alone rather than from the undo and redo rings, which
 * do not survive a reload or another tab's write. The entries do.
 */

import { byIdOf, changesNothing, rootOf } from './journal'
import type { JournalEntry } from './journal'

/**
 * The two writes with no inverse: they replaced the whole store.
 *
 * Nothing under one of these can be taken back either. It was done to records
 * that no longer exist, and putting it back would add a record from the old
 * store to the new one.
 */
const WHOLE_STORE: ReadonlySet<string> = new Set(['memory.reset', 'memory.clear'])

/**
 * Why a row has nothing to press.
 *
 * - `whole-store`: it replaced the whole store.
 * - `old-store`: something above it did.
 * - `trimmed`: a background write, or too old to have kept its images.
 * - `nothing`: it changed nothing.
 * - `changed`: every field it touched has been written since.
 */
export type LogBlock = 'whole-store' | 'old-store' | 'trimmed' | 'nothing' | 'changed'

export type LogRow = {
  /** The change itself — never a revert. */
  entry: JournalEntry
  /** Whether it stands taken back, so the row offers Redo rather than Undo. */
  undone: boolean
} & (
  | {
      /** What `Repository.revert` is given: the change, or the newest revert of it. */
      revertId: string
      blocked: null
    }
  | { revertId: null; blocked: LogBlock }
)

/**
 * `audit` newest first, as `Repository.audit` gives it, and so are the rows.
 * `canRevert` is `Repository.canRevert`: it judges against the records as they
 * are now, so a button is offered only where pressing it does something.
 */
export function journalLog(
  audit: readonly JournalEntry[],
  canRevert: (entryId: string) => boolean,
): readonly LogRow[] {
  const find = byIdOf(audit)
  /** The newest revert of each change: what says whether it stands. */
  const latest = new Map<string, JournalEntry>()
  for (const entry of audit) {
    if (entry.reverts === undefined) continue
    const root = rootOf(entry, find)
    if (!latest.has(root)) latest.set(root, entry)
  }

  const rows: LogRow[] = []
  let replaced = false
  for (const entry of audit) {
    if (entry.reverts !== undefined) continue
    // After an undo and a redo the change stands under the redo's id.
    const last = latest.get(entry.id) ?? entry
    const undone = last.reverts?.undone === true
    const blocked = blockOf(entry, last, replaced, canRevert)
    rows.push(
      blocked === null
        ? { entry, undone, revertId: last.id, blocked }
        : { entry, undone, revertId: null, blocked },
    )
    replaced ||= WHOLE_STORE.has(entry.tool)
  }
  return rows
}

function blockOf(
  entry: JournalEntry,
  last: JournalEntry,
  replaced: boolean,
  canRevert: (entryId: string) => boolean,
): LogBlock | null {
  if (WHOLE_STORE.has(entry.tool)) return 'whole-store'
  if (replaced) return 'old-store'
  if (last.trimmed === true) return 'trimmed'
  if (changesNothing(last)) return 'nothing'
  return canRevert(last.id) ? null : 'changed'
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
