/**
 * Putting a backup back. L2 repo.
 *
 * Nothing here is new machinery. `Repository.replaceAll` already existed and is
 * documented on the Driver as "Wholesale replace in one transaction: demo /
 * empty / import" — the import case was written and never called.
 * `validateRows(..., { salvage: true })` says in its own comment that it is
 * "used ONLY on the restore path", and until now had no caller outside its test.
 * This is the caller both were waiting for.
 *
 * ## Why the rows are validated even though jojo wrote them
 *
 * A backup is a file on someone's disk. It can be edited, truncated by a failed
 * download, merged by a sync client, or written by a jojo three versions older
 * than this one. `readBackup` has already refused anything malformed at the
 * envelope level; this is the second gate, on the records themselves, and it
 * SALVAGES rather than refuses — a single unreadable row in a backup of four
 * hundred should cost the user that row, not the restore.
 *
 * ## The order, which is the only interesting decision
 *
 * Graph first, documents second. Both orders lose something if the second half
 * fails, and this is the one that fails better: records with some documents
 * missing is a state the app already renders correctly — the row says the
 * document is not on this device — and re-importing the same file fixes it.
 * The reverse leaves documents belonging to records that do not exist, which
 * nothing displays and nothing can clean up.
 *
 * ## What a restore costs, stated because it cannot be undone
 *
 * `replaceAll` passes `ops: []`, so the journal goes: there is no undo of a
 * restore, and no undo of anything that happened before it. That is not an
 * oversight to fix here — every before-image in the journal describes a record
 * that no longer exists.
 */

import { keptDocuments } from '../core/backup'
import { validateRows } from '../core/validate'
import type { RestorePlan } from '../core/backup'

export { keptDocuments }
import type { Repository } from './repository'
import type { StoreMeta } from './meta'

/**
 * Somewhere document bytes can be put, wholesale.
 *
 * The narrowest thing a restore needs, stated structurally rather than imported,
 * so this layer never learns what kind of file store sits underneath. Web
 * passes `VaultBlobs` (its `FileStore` over IndexedDB), which satisfies it
 * already; the phone passes a writer over its own document directory.
 *
 * Returns how many LANDED, not how many were offered — a store that cannot
 * place a document is expected to skip it, and the count is what the person is
 * told.
 */
export type DocumentStore = {
  /**
   * `keep` names records whose document this device already holds and the
   * backup does not carry — see `keptDocuments`. Their bytes stay; everything
   * else is replaced.
   */
  replaceAll: (
    documents: readonly { path: string; data: Uint8Array }[],
    keep: ReadonlySet<string>,
  ) => Promise<number>
}

export type RestoreOutcome =
  | {
      ok: true
      /** What went in, after salvage. */
      nodes: number
      edges: number
      documents: number
      /** Rows the backup held that could not be read. Zero in the normal case. */
      skipped: number
    }
  | { ok: false; message: string }

/**
 * The meta row a restored store should carry.
 *
 * `dataSet: 'user'` because restored records are the user's, whatever they were
 * in the store that produced the backup — a restore of a demo store is still a
 * deliberate act, and marking it 'demo' would make jojo offer to replace it.
 * `createdAt` and `schemaVersion` come from the store already on disk rather
 * than from the backup: this database was created when it was created, and the
 * schema it speaks is this build's, not the one that wrote the file.
 */
export function metaForRestore(current: StoreMeta, at: string): StoreMeta {
  return { ...current, dataSet: 'user', seededAt: null, lastOpenedAt: at }
}

export async function restoreBackup(
  repo: Repository,
  blobs: DocumentStore,
  plan: RestorePlan,
  at: string,
): Promise<RestoreOutcome> {
  // An empty backup is well-formed and must still be refused.
  //
  // `readBackup` checks that `nodes` IS an array and never that it holds
  // anything, so `{graph:{nodes:[],edges:[]}}` passes every validation above
  // this line. Without this guard the swap below runs with nothing in it, every
  // record is replaced by no records, and the caller is handed `ok: true` to
  // report as a success. `replaceAll` commits with `ops: []`, so there is no
  // undo to reach for afterwards.
  //
  // It is reachable without anybody doing anything strange: export from a
  // device that has just been set up, or receive a handoff from one, then
  // restore that file onto the machine that holds the real records.
  //
  // Deliberately BEFORE the salvage check below, so the message names what is
  // actually wrong with the file rather than blaming a validator that never
  // rejected anything.
  if (plan.nodes.length === 0) {
    return {
      ok: false,
      message:
        'That backup holds no records at all. Nothing has been changed — restoring it would have emptied this device.',
    }
  }

  // Salvage rather than refuse: `validateRows` drops a row it cannot read and
  // reports it, which is the right trade when the alternative is refusing a
  // whole backup over one damaged record.
  const checked = validateRows(plan.nodes, plan.edges, { salvage: true })
  if (checked.nodes.length === 0) {
    return {
      ok: false,
      message: 'Not one record in that file could be read. Nothing has been changed.',
    }
  }

  const swapped = await repo.replaceAll(
    { nodes: checked.nodes, edges: checked.edges },
    metaForRestore(repo.meta, at),
  )
  if (!swapped.ok) {
    // `userMessage`, not `message`: a `KgError`'s `.message` is the same
    // sentence prefixed with its code ("storage/unavailable: …"), which is for a
    // log. And no full stop after it — every user message already ends with one,
    // so adding another put ".." in the toast.
    return {
      ok: false,
      message: `The records could not be written. ${swapped.error.userMessage} Nothing has been changed.`,
    }
  }

  // Documents second, and as a replace rather than a merge: leaving the previous
  // store's documents behind would mean a restored jojo holding files belonging
  // to records that no longer exist, taking up a quota nothing can account for.
  // Except where a restored record came without its document — see
  // `keptDocuments`.
  const documents = await blobs.replaceAll(
    plan.documents,
    keptDocuments(checked.nodes, plan.documents),
  )

  return {
    ok: true,
    nodes: checked.nodes.length,
    edges: checked.edges.length,
    documents,
    skipped: checked.skipped.length,
  }
}
