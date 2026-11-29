import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ConfirmSheet } from '@/components/ui/ConfirmSheet'
import { displayName } from '@jojo/service/core/model'
import { ACTION_PHRASES } from '@jojo/service/core/domain-text'
import type { Application, Stage } from '@jojo/service/core/model'
import { useSheets } from '@/lib/sheets-context'
import { useApplications } from '@/lib/store-context'
import { useToast } from '@/lib/toast-context'
import { useUndoable } from '@jojo/service/react/undo'
import { announceRefusal } from '@/lib/write-result'
import { report } from '@/lib/analytics'
import { useDomain } from '@/i18n/domain'

/**
 * Everything a row or card can do to its record, in one place.
 *
 * The list row and the board card offer the same four things, and when each
 * owned its own copy of the delete confirmation the two said different things
 * about what survives.
 */
export function useRowActions() {
  const { t } = useTranslation('screens')
  const domain = useDomain()
  const { open } = useSheets()
  const { update, remove, duplicate, setStage } = useApplications()
  const { toast } = useToast()
  const undoable = useUndoable()
  const [pendingDelete, setPendingDelete] = useState<Application | null>(null)

  const onEdit = useCallback(
    (a: Application) => open('application', { mode: 'edit', id: a.id }),
    [open],
  )

  const onDuplicate = useCallback(
    (a: Application) => {
      const copy = duplicate(a.id)
      if (!copy) return
      toast({
        title: t('rowActions.duplicatedTitle', { name: displayName(copy) }),
        description: t('rowActions.duplicatedDescription'),
        action: { label: t('shared.undo'), onPress: () => remove(copy.id) },
      })
    },
    [duplicate, remove, toast, t],
  )

  // No toast: the filled icon says it on the row itself, and the same tap undoes
  // it. A toast per flag would fire twice a minute.
  const onFlag = useCallback(
    (a: Application) =>
      update(a.id, {
        flagged: !a.flagged,
        lastAction: a.flagged ? ACTION_PHRASES.flagCleared : ACTION_PHRASES.flagged,
      }),
    [update],
  )

  /** The single path a stage change takes — board pill and list chip alike. */
  const onMoveStage = useCallback(
    (a: Application, stage: Stage) => {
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
        title: t('rowActions.movedTitle', { name: displayName(a), stage: domain.stage(stage) }),
        description: t('rowActions.movedDescription', {
          from: domain.stage(from),
          stage: domain.stage(stage),
        }),
        // Hand-wired: this app's toast action says `onPress`, the service
        // port's `onClick`. No button when nothing was committed, and `restore`
        // raises the superseded toast itself.
        ...(restore ? { action: { label: t('shared.undo'), onPress: () => void restore() } } : {}),
      })
    },
    [setStage, undoable, toast, t, domain],
  )

  const onDelete = () => {
    const a = pendingDelete
    if (!a) return
    const { restore } = remove(a.id)
    // The confirmation and the undo do different jobs: the sheet guards against
    // the mis-tap, the toast against the change of mind. `restore` puts back the
    // row at its old index *and* re-applies every edge the delete unlinked.
    toast({
      title: t('rowActions.deletedTitle', { name: displayName(a) }),
      description: t('rowActions.deletedDescription'),
      tone: 'danger',
      action: { label: t('shared.undo'), onPress: restore },
    })
  }

  /** Rendered once per screen — a sheet per row would mount twelve copies. */
  const confirmSheet = (
    <ConfirmSheet
      open={pendingDelete !== null}
      onClose={() => setPendingDelete(null)}
      title={
        pendingDelete
          ? t('rowActions.confirmTitle', { name: displayName(pendingDelete) })
          : t('rowActions.confirmTitleGeneric')
      }
      description={t('rowActions.confirmDescription')}
      confirmLabel={t('shared.delete')}
      tone="danger"
      onConfirm={onDelete}
    />
  )

  /*
   * The handlers, in an object whose identity survives a re-render.
   *
   * This is passed to every row, and it used to be a fresh literal built on
   * each pass — so `memo` on `ApplicationRow` bought nothing and every row
   * re-rendered whenever anything on the screen changed, opening a filter sheet
   * included. With a few hundred applications that is a few hundred row renders
   * per tap.
   *
   * `confirmSheet` is deliberately NOT in here. It is a React element, so it is
   * a new value on every render by construction, and one JSX child would have
   * made the whole object unstable again for the rows that never look at it.
   * The screen renders it directly instead.
   */
  const actions = useMemo(
    () => ({ onEdit, onDuplicate, onFlag, onMoveStage, requestDelete: setPendingDelete }),
    [onEdit, onDuplicate, onFlag, onMoveStage],
  )

  return { actions, confirmSheet }
}

export type RowActions = ReturnType<typeof useRowActions>['actions']
