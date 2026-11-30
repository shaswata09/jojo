/**
 * Which destructive action a confirmed Settings dialog runs — decided once,
 * where it can be run.
 *
 * One `ConfirmDialog` stands in front of three writes: load the demo data over
 * the store, clear the records and documents, and wipe everything this site
 * keeps in the browser. Which of the three its Confirm button runs was an
 * `if` chain inside `DataPanel`, and a test cannot mount the panel (D20). With
 * the two middle calls swapped the whole suite stayed green: confirming "Load
 * demo data" cleared the person's records, and confirming "Clear my records"
 * loaded the demo over them.
 *
 * The three writes arrive as functions, so the choice between them runs here
 * against whatever the panel hands over. What stays in the panel is one object
 * naming its three handlers, pinned as text in `data-confirm-action.test.ts`.
 */
import type { PendingData } from '@/components/settings/data-confirm-copy'

/** The three writes a confirmation can stand in front of, by what is pending. */
export type PendingActions = Record<PendingData, () => void>

/**
 * Runs the write that matches the dialog on screen, and says which it ran.
 *
 * `pending` is null only while no dialog is open, when there is no Confirm
 * button to press; that case falls through to the demo load, as the chain it
 * replaces did.
 */
export function runPending(pending: PendingData | null, actions: PendingActions): PendingData {
  if (pending === 'storage') {
    actions.storage()
    return 'storage'
  }
  if (pending === 'empty') {
    actions.empty()
    return 'empty'
  }
  actions.demo()
  return 'demo'
}
