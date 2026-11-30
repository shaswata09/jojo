/**
 * Two things a screen does to an application, out where they can be run.
 *
 * Both were handler bodies — `onMoveStage` and `onDelete` in
 * `screens/applications/use-row-actions.tsx`, and `onDelete` again in
 * `screens/ApplicationDetailScreen.tsx` — and nothing in this suite mounts a
 * screen (D20), so neither was ever executed by a test. Two changes survived
 * on a green suite: the same-stage guard removed from the move, so dropping a
 * board card back on its own column wrote a move, toasted "Moved to …" and
 * reported an advance that never happened; and the Undo dropped from the delete
 * toast, so an application deleted with its reminders and filed links could not
 * be brought back.
 *
 * So the decisions are here and take what they write through as arguments —
 * the hooks' `setStage` and `remove`, the journal's `undoable`, the toast, the
 * analytics call — and `application-actions.test.ts` runs them against a real
 * repository and tool runtime. The sentences stay with the screens, which hold
 * the translator: they are handed in already said.
 *
 * No React and no React Native in this file, on purpose.
 */

import type { Application, Stage } from '@jojo/service/core/model'
import type { Undoable } from '@jojo/service/react/undo'
import type { ToastOptions } from '@/lib/toast-context'
import { announceRefusal } from '@/lib/write-result'
import type { WriteResult } from '@/lib/write-result'

type Toast = (options: ToastOptions) => unknown

export type MoveStageDeps = {
  /** `useApplications().setStage`. */
  setStage: (id: string, stage: Stage) => WriteResult
  /** `useUndoable()`: runs the write and hands back the journal's way to revert it. */
  undoable: <T>(write: () => T) => Undoable<T>
  toast: Toast
  /** `report` from `lib/analytics`. */
  report: (event: 'application_advanced', params: { to: Exclude<Stage, 'draft'> }) => unknown
  /** The success toast's two sentences, given the stage the record came from. */
  moved: (from: Stage) => { title: string; description: string }
  /** The Undo button's label. */
  undo: string
}

/**
 * The single path a stage change takes — board pill, board drop and list chip.
 *
 * A move to the stage the record is already in is NOT a move: nothing is
 * written, nothing is said and nothing is reported. `Board.tsx` relies on this
 * rather than checking for itself.
 */
export function moveStage(
  a: Application,
  stage: Stage,
  { setStage, undoable, toast, report, moved: say, undo }: MoveStageDeps,
): void {
  if (a.stage === stage) return
  // The journal's Undo, not a hand-built patch — as on the web. This used to
  // snapshot `{ stage, lastAction, daysAgo }` and write it back, but
  // `application.update` also stamps `stageDates` and `submittedOn` on a
  // stage change and ticks the application's deadline off, none of which
  // the row holds: a Draft→Submitted→Undo record came back as a draft that
  // still carried a submitted date (measured in the service's
  // `react/stage-move-undo.test.ts`).
  const from = a.stage
  const { value: moved, restore } = undoable(() => setStage(a.id, stage))
  if (announceRefusal(moved, toast)) return
  // A move back to draft is a correction, not progress — as on the web.
  if (stage !== 'draft') void report('application_advanced', { to: stage })
  toast({
    ...say(from),
    // Hand-wired: this app's toast action says `onPress`, the service
    // port's `onClick`. No button when nothing was committed, and `restore`
    // raises the superseded toast itself.
    ...(restore ? { action: { label: undo, onPress: () => void restore() } } : {}),
  })
}

export type DeleteDeps = {
  /** `useApplications().remove`: deletes, and returns a true undo. */
  remove: (id: string) => { restore: () => void }
  toast: Toast
}

/**
 * Deletes an application and raises the toast that can bring it back.
 *
 * The confirmation and the undo do different jobs: the sheet guards against
 * the mis-tap, the toast against the change of mind. `restore` puts back the
 * row at its old index *and* re-applies every edge the delete unlinked, which
 * the user could not rebuild by adding the application again — so a delete
 * toast without it is a delete with no way back.
 */
export function deleteWithUndo(
  a: Application,
  { remove, toast }: DeleteDeps,
  words: { title: string; description: string | undefined; undo: string },
): void {
  const { restore } = remove(a.id)
  toast({
    title: words.title,
    description: words.description,
    tone: 'danger',
    action: { label: words.undo, onPress: restore },
  })
}
