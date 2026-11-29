/**
 * How long a deleted document is kept before it goes for good. L1 core.
 *
 * ## Why this is in core rather than next to either app's file store
 *
 * It was declared twice, as `TRASH_RETENTION_MS` in `web/src/lib/vault-blobs.ts`
 * and again in `mobile/src/lib/documents.ts`, each comment saying the other app
 * "keeps the same window under the same name". Two numbers held equal by two
 * sentences is a promise nothing checks: change one and the other still reads
 * as correct.
 *
 * The window is not a storage detail of either app. It exists because of the
 * JOURNAL, which is this package's and is the same on both: an audit-log Undo
 * can revert a delete made in an earlier session, the record comes back, and
 * its document has to still be there. How long that Undo is honoured is one
 * decision, so it is one constant, read by both.
 *
 * Only the number is shared. What each app does with it is not the same shape —
 * the web sweeps a `jojo/Trash` folder in IndexedDB (`planSweep`), the phone
 * walks a list of set-aside paths (`planTrashedDocuments`) — and those stay
 * where their stores are.
 */

/**
 * 30 days, counted from when the document was trashed or set aside.
 *
 * Long enough for the Undo that is not on screen; short enough that a deleted
 * document stops costing storage within the month.
 */
export const TRASH_RETENTION_MS = 30 * 24 * 60 * 60_000
