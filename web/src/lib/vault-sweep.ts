/**
 * What the trash sweep decides, with nothing that does it.
 *
 * Cut out of `vault-blobs.ts`, which had grown four jobs in one file: the
 * cross-tab bus, the sweep runner, the IndexedDB-backed store with its
 * module-level index and held bytes, the React hook — and these decisions,
 * which read none of that state. They were already tested as a unit
 * (`vault-blobs-sweep.test.ts`), but reaching them meant importing the store's
 * singletons along with them, so a test of a pure function had to stand a
 * fake document store up first.
 *
 * Everything here is a function of its arguments: which trashed copy goes back,
 * which goes for good, which document no record names is reclaimed. No module
 * state, no clock (`now` is passed in), no store. `vault-blobs.ts` re-exports
 * every name, so its importers and the tests keep their paths; why the sweep
 * exists at all, and what went wrong before it asked the records, is told there
 * beside the runner (`sweepNow`).
 */

import { BLOB_DIR as DIR, idOfPath } from '@jojo/service/core/blob-path'
import type { GraphSnapshot } from '@jojo/service/core/snapshot'
import { TRASH_RETENTION_MS } from '@jojo/service/core/trash-retention'
// The one thing taken from the adapter's module, and it is a pure function the
// adapter re-exports from the `FileStore` port. Through the adapter rather than
// the port itself because `check-layers` keeps `lib/` out of the package's
// storage layer except at the boot and restore seams, and this is neither.
// Importing it opens nothing: a database exists only once `createIdbFileStore`
// is called and used, which this file never does.
import { trashPath } from '@/kg/storage/idb-file-store'

/** Everything `trash` moved out of `Documents/` sits under here, keyed by its old path. */
const TRASH_PREFIX = 'jojo/Trash/'
export const TRASH_DOCS = `${TRASH_PREFIX}${DIR}`

/**
 * How old a document with no record has to be before the sweep reclaims it.
 *
 * Not zero, because "no record" can be momentary. A document is written by one
 * tab while its record is still in that tab's write queue, and another tab
 * loading in that window reads the graph without it and the documents with it.
 * Ten minutes is far past any flush and still reclaims a forgotten upload on
 * the next ordinary load.
 */
export const ORPHAN_GRACE_MS = 10 * 60_000

/**
 * How long a trashed document whose record is gone is kept before the sweep
 * deletes it for good — 30 days, counted from when it was trashed.
 *
 * Long enough for the Undo that is not on screen: an audit-log Undo of a delete
 * from an earlier session reverts a journal entry that is kept far longer than
 * a page lives, and the document has to be there when the record returns. Short
 * enough that a deleted document stops costing quota within the month.
 *
 * The number itself lives in `core/trash-retention.ts`, because the phone keeps
 * the same window (`mobile/src/lib/documents.ts`) and two declarations each
 * saying "the other app keeps the same" were held equal by nothing. Re-exported
 * so the sweep and its tests keep reading it from here.
 *
 * Copies trashed before this existed have no timestamp; `listTrash` stamps them
 * "trashed now" the first time it sees them, so an upgrade purges nothing.
 */
export { TRASH_RETENTION_MS }

/**
 * `jojo/Trash/Documents/<id>__CV (2).pdf` -> the path it was trashed from.
 *
 * The inverse of `trashPath`, which numbers a second copy of the same path
 * `CV (2).pdf`. A name that already ended ` (2)` before it was ever trashed
 * cannot be told apart from that by the key alone, which is why the store now
 * records the exact path at `trash` (`TrashEntry.from`) and the sweep prefers it
 * — see `restoreTarget`. This parse is the fallback for a copy trashed before
 * that was recorded, and it is still what yields the id: the id half is never
 * touched, so the record a copy belongs to is never in doubt. Null for anything
 * not under the trash.
 */
export function untrashed(key: string): { path: string; n: number } | null {
  if (!key.startsWith(TRASH_PREFIX)) return null
  const rest = key.slice(TRASH_PREFIX.length)
  const slash = rest.lastIndexOf('/')
  const dir = rest.slice(0, slash + 1)
  const base = rest.slice(slash + 1)
  const numbered = /^(.*) \((\d+)\)(\.[^.]*)?$/.exec(base)
  if (numbered !== null) {
    const n = Number(numbered[2])
    const original = `${dir}${numbered[1] ?? ''}${numbered[3] ?? ''}`
    if (n >= 2 && trashPath(original, n) === key) return { path: original, n }
  }
  return { path: rest, n: 1 }
}

/** The record a trashed document belonged to, or null if it was not one of jojo's. */
export const idOfTrashed = (key: string): string | null => {
  const from = untrashed(key)
  return from === null ? null : idOfPath(from.path)
}

/**
 * Where a trashed copy goes back to: the path the store recorded at `trash`,
 * when it recorded one for this same record, else the path parsed off the key.
 */
export function restoreTarget(entry: {
  readonly path: string
  readonly from?: string
}): { path: string; n: number } | null {
  const parsed = untrashed(entry.path)
  if (parsed === null) return null
  const id = idOfPath(parsed.path)
  if (entry.from !== undefined && id !== null && idOfPath(entry.from) === id) {
    return { path: entry.from, n: parsed.n }
  }
  return parsed
}

/** A trashed copy as the sweep reads it. `trashedAt`/`from`: see `TrashEntry`. */
export type TrashedCopy = {
  readonly path: string
  readonly mtime: number
  readonly trashedAt?: number
  readonly from?: string
}

/** What the sweep needs to know about the records, asked at the moment it acts. */
export type SweepFacts = {
  /** False until the record store has hydrated from disk. Nothing is touched while it is. */
  readonly hydrated: boolean
  /** Whether a `file` record with this id exists. */
  readonly isLive: (id: string) => boolean
  /** Whether `Documents/` holds bytes for this id. */
  readonly hasDocument: (id: string) => boolean
  /**
   * Whether this page trashed the id itself and may still be asked for it back
   * — its Undo reads the trash copy once the held bytes are let go.
   */
  readonly heldBySession: (id: string) => boolean
}

/**
 * Whether one trashed copy goes for good.
 *
 * Pure, and the single rule both the plan and the purge itself apply, so the
 * purge re-asks at the last moment rather than trusting a list taken before
 * several awaits. Purged: a copy no record names that has been in the trash for
 * the retention window (`TRASH_RETENTION_MS`), a copy whose record already has
 * its document (a leftover from an Undo that wrote the bytes back — the record
 * is there with bytes, and a later delete trashes those, not this), and anything
 * under the trash that is not a document at all. Kept: a copy whose record
 * exists with no document — `planSweep` puts it back — a copy this page's own
 * Undo may still read, and a copy whose record is gone but whose window has not
 * passed, or whose age is not known (`age` absent, or no `trashedAt`).
 */
export function purgesTrashed(
  key: string,
  facts: SweepFacts,
  age?: { readonly trashedAt?: number; readonly now: number; readonly retentionMs?: number },
): boolean {
  if (!facts.hydrated) return false
  const id = idOfTrashed(key)
  if (id === null) return true
  if (facts.heldBySession(id)) return false
  if (facts.isLive(id)) return facts.hasDocument(id)
  if (age?.trashedAt === undefined) return false
  return age.now - age.trashedAt >= (age.retentionMs ?? TRASH_RETENTION_MS)
}

export type SweepPlan = {
  /** Trashed copies whose record exists again and has no document: written back to `to`. */
  readonly restore: readonly { readonly id: string; readonly from: string; readonly to: string }[]
  /** Trashed copies deleted for good — see `purgesTrashed` for which. */
  readonly purge: readonly string[]
  /**
   * Documents no record names, past `ORPHAN_GRACE_MS`: moved to the trash, and
   * from there kept for `TRASH_RETENTION_MS` like any other trashed copy.
   */
  readonly reclaim: readonly string[]
}

/**
 * What one page-load sweep does, decided from a listing of each folder.
 *
 * Pure so the decisions that lose data, or keep it, are tested without a
 * browser. Nothing at all before the records have hydrated. Of several trashed
 * copies for one record, the newest is put back — newest by when it was
 * trashed, then by when its bytes were written, then by its copy number — to
 * the path it was trashed from (`restoreTarget`).
 */
export function planSweep(input: {
  readonly facts: SweepFacts
  readonly documents: readonly { readonly path: string; readonly mtime: number }[]
  readonly trash: readonly TrashedCopy[]
  readonly now: number
  readonly graceMs?: number
  readonly retentionMs?: number
}): SweepPlan {
  const { facts } = input
  if (!facts.hydrated) return { restore: [], purge: [], reclaim: [] }
  const grace = input.graceMs ?? ORPHAN_GRACE_MS
  const retentionMs = input.retentionMs ?? TRASH_RETENTION_MS

  const reclaim: string[] = []
  for (const entry of input.documents) {
    const id = idOfPath(entry.path)
    // Not one of jojo's paths, so not one this can judge.
    if (id === null || facts.isLive(id)) continue
    if (input.now - entry.mtime < grace) continue
    reclaim.push(entry.path)
  }

  const purge: string[] = []
  type Best = { key: string; to: string; n: number; mtime: number; trashedAt: number }
  const newest = new Map<string, Best>()
  for (const entry of input.trash) {
    const age = { trashedAt: entry.trashedAt, now: input.now, retentionMs }
    if (purgesTrashed(entry.path, facts, age)) {
      purge.push(entry.path)
      continue
    }
    const from = restoreTarget(entry)
    const id = from === null ? null : idOfPath(from.path)
    if (from === null || id === null) continue
    if (!facts.isLive(id) || facts.hasDocument(id) || facts.heldBySession(id)) continue
    const best = newest.get(id)
    const trashedAt = entry.trashedAt ?? 0
    const newer =
      best === undefined ||
      trashedAt > best.trashedAt ||
      (trashedAt === best.trashedAt &&
        (entry.mtime > best.mtime || (entry.mtime === best.mtime && from.n > best.n)))
    if (newer) {
      newest.set(id, { key: entry.path, to: from.path, n: from.n, mtime: entry.mtime, trashedAt })
    }
  }
  const restore = [...newest].map(([id, copy]) => ({ id, from: copy.key, to: copy.to }))
  return { restore, purge, reclaim }
}

/**
 * The ids of the `file` records in a snapshot.
 *
 * Every document jojo stores is keyed by a `file` record's id — the uploads,
 * the captured pages, the PDF editor's saves — so that is the one type asked.
 */
export function liveFileIdsOf(snapshot: Pick<GraphSnapshot, 'ofType'>): Set<string> {
  return new Set(snapshot.ofType('file').map((node) => node.id as string))
}

/** Ids live in `next` that were not in `previous` — a revert, a redo, or a new record. */
export function appearedIds(previous: ReadonlySet<string>, next: ReadonlySet<string>): string[] {
  const out: string[] = []
  for (const id of next) if (!previous.has(id)) out.push(id)
  return out
}
