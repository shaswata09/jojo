/**
 * What a row or card's actions decide, apart from the hook that offers them.
 *
 * `use-row-actions.tsx` is the one place every stage move, delete and duplicate
 * goes through, and it is a `.tsx` hook: nothing renders a component here
 * (D20), so no test could run it. The Undo on "duplicated" could be pointed at
 * the ORIGINAL record instead of the copy and the whole gate stayed green. The
 * decisions live here as plain functions over the hook's collaborators — the
 * writes, the journal's `undoable`, the toast — so `row-actions.test.ts` runs
 * them against a real repository. The hook is the thin call around them.
 */

import { displayName, type Application, type Stage } from '@jojo/service/core/model'
import { ACTION_PHRASES } from '@jojo/service/core/domain-text'
import type { ToastOptions } from '@jojo/service/react/toast'
import type { Undoable } from '@jojo/service/react/undo'
import type { WriteResult } from '@jojo/service/react/write-result'
import { announceRefusal } from '@/components/common/write-result'

/** `t` of the `applications` catalogue, as far as these sentences need it. */
type Say = (key: string, values?: Record<string, string>) => string

type Toast = (options: ToastOptions) => void

/** `useApplications().remove` — the delete, and the true undo it hands back. */
type Remove = (id: string) => { restore: () => void }

export type DuplicateDeps = {
  /** `useApplications().duplicate` — the copy, or nothing when it was refused. */
  duplicate: (id: string) => Application | undefined
  remove: Remove
  toast: Toast
  t: Say
}

/**
 * Duplicate, and offer to take the copy back.
 *
 * The Undo removes the COPY. It is the only id in scope that was not there a
 * moment ago, and `a.id` sits right beside it.
 */
export function duplicateRow(a: Application, deps: DuplicateDeps): void {
  const copy = deps.duplicate(a.id)
  if (!copy) return
  deps.toast({
    title: deps.t('rowActions.duplicated', { name: displayName(copy) }),
    description: deps.t('rowActions.duplicatedBody'),
    action: { label: deps.t('common.undo'), onClick: () => deps.remove(copy.id) },
  })
}

/** The patch a click on the flag writes: the other state, and the line that says so. */
export function flagPatch(a: Pick<Application, 'flagged'>) {
  return {
    flagged: !a.flagged,
    lastAction: a.flagged ? ACTION_PHRASES.flagCleared : ACTION_PHRASES.flagged,
  }
}

export type MoveStageDeps = {
  /** `useApplications().setStage`. */
  setStage: (id: string, stage: Stage) => WriteResult
  /** `useUndoable()` — the journal's Undo for whatever the write committed. */
  undoable: <T>(write: () => T) => Undoable<T>
  toast: Toast
  report: (event: 'application_advanced', params: { to: Exclude<Stage, 'draft'> }) => void
  /** Called once the move has landed, with the stage the record left. */
  landed: (from: Stage) => void
  t: Say
  /** The stage's name in the language on screen (`domain.stage`). */
  stageName: (stage: Stage) => string
}

/** The single path a stage change takes — drag, board pill and table chip. */
export function moveRowStage(a: Application, stage: Stage, deps: MoveStageDeps): void {
  if (a.stage === stage) return
  // The journal's Undo, not a hand-built patch: `application.update` also
  // stamps `stageDates` and `submittedOn` on a stage change, so putting back
  // only stage/lastAction/daysAgo left a Draft→Submitted→Undo record
  // counted as sent, dated for a stage it never reached.
  const from = a.stage
  const { value: moved, restore } = deps.undoable(() => deps.setStage(a.id, stage))
  if (announceRefusal(moved, deps.toast)) return
  /*
   * Moving BACK to draft is not an advance and the vocabulary has no value
   * for it, so it is not reported. That is the vocabulary being right rather
   * than incomplete: the question this event answers is how far people get,
   * and a correction back to draft is not an answer to it.
   */
  if (stage !== 'draft') deps.report('application_advanced', { to: stage })
  deps.landed(from)
  deps.toast({
    title: deps.t('rowActions.moved', { name: displayName(a), stage: deps.stageName(stage) }),
    description: deps.t('rowActions.movedBody', {
      from: deps.stageName(from),
      stage: deps.stageName(stage),
    }),
    ...(restore ? { action: { label: deps.t('common.undo'), onClick: restore } } : {}),
  })
}

export type DeleteDeps = {
  remove: Remove
  toast: Toast
  t: Say
}

/**
 * Delete the record the confirmation was asked about — and nothing when no
 * confirmation is open.
 */
export function deleteRow(a: Application | null, deps: DeleteDeps): void {
  if (!a) return
  const { restore } = deps.remove(a.id)
  // The confirmation and the undo do different jobs, so this record gets
  // both: the dialog guards against the mis-click, the toast against the
  // change of mind. `restore` puts back the row at its old index *and*
  // re-applies every edge the delete unlinked, which is not something the
  // user could reconstruct by adding the application again.
  deps.toast({
    title: deps.t('rowActions.deleted', { name: displayName(a) }),
    description: deps.t('rowActions.deletedBody'),
    tone: 'danger',
    action: { label: deps.t('common.undo'), onClick: restore },
  })
}
