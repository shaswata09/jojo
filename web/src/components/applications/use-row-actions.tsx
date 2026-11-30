import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { displayName, type Application, type Stage } from '@jojo/service/core/model'
import { useApplications } from '@jojo/service/react/use-applications'
import {
  deleteRow,
  duplicateRow,
  flagPatch,
  moveRowStage,
} from '@/components/applications/row-actions'
import { useDialogs } from '@/lib/dialogs-context'
import { useToast } from '@/lib/toast-context'
import { useUndoable } from '@/lib/undo'
import { report } from '@/lib/analytics'
import { stageGesture } from '@/lib/mascot-cues'
import { useMascot } from '@/lib/mascot-context'
import { useDomain } from '@/i18n/domain'

/**
 * Everything a row or card can do to its record, in one place.
 *
 * The table row and the board card offer the same four things, and when each
 * owned its own copy of the delete confirmation the two dialogs said different
 * things about what survives. The board's drag now lands here too — it used to
 * write the stage straight into the store with no toast and no way back, which
 * made the page's one direct-manipulation gesture also its one unrecoverable
 * one.
 */
export function useRowActions() {
  const { t } = useTranslation('applications')
  const domain = useDomain()
  const { open } = useDialogs()
  const { update, remove, duplicate, setStage } = useApplications()
  const { toast } = useToast()
  const undoable = useUndoable()
  const { play } = useMascot()
  const [pendingDelete, setPendingDelete] = useState<Application | null>(null)

  const onEdit = (a: Application) => open('application', { mode: 'edit', id: a.id })

  const onDuplicate = (a: Application) => duplicateRow(a, { duplicate, remove, toast, t })

  // No toast: `aria-pressed` and the filled icon say it on the row itself, and
  // the same click undoes it. A toast per flag would fire twice a minute.
  const onFlag = (a: Application) => update(a.id, flagPatch(a))

  /**
   * The single path a stage change takes — drag, board pill and table chip.
   * What it decides (no write for the same stage, the journal's Undo, nothing
   * said over a refusal) is `moveRowStage` in `row-actions.ts`.
   */
  const onMoveStage = useCallback(
    (a: Application, stage: Stage) =>
      moveRowStage(a, stage, {
        setStage,
        undoable,
        toast,
        report,
        t,
        stageName: (s) => domain.stage(s),
        landed: (from) => {
          /*
           * The mascot reacts to the move with the gesture that stage earns — a
           * draft sent off dances, an interview powers up (lib/mascot-cues.ts).
           * Here rather than in the board's drop handler because the board pill
           * and the table's stage menu do the same thing by a different gesture,
           * and a robot that only answered the drag would read as the other two
           * not having landed.
           *
           * Nothing to guard. A page with no `MascotProvider` gets a no-op `play`
           * by design, and both renderers drop the animation themselves under
           * `prefers-reduced-motion`.
           */
          const gesture = stageGesture(from, stage, a.outcome)
          if (gesture) play(gesture)
        },
      }),
    [setStage, undoable, toast, play, t, domain],
  )

  /** Only ever reached from the confirmation below — see `deleteRow`. */
  const onDelete = () => deleteRow(pendingDelete, { remove, toast, t })

  /** Render once per page — a dialog per row would mount six copies of it. */
  const confirmDialog = (
    <ConfirmDialog
      open={pendingDelete !== null}
      onOpenChange={(open) => {
        if (!open) setPendingDelete(null)
      }}
      title={
        pendingDelete
          ? t('rowActions.confirmTitle', { name: displayName(pendingDelete) })
          : t('rowActions.confirmTitleFallback')
      }
      description={t('rowActions.confirmBody')}
      confirmLabel={t('rowActions.confirmLabel')}
      tone="danger"
      onConfirm={onDelete}
    />
  )

  return {
    onEdit,
    onDuplicate,
    onFlag,
    onMoveStage,
    requestDelete: setPendingDelete,
    confirmDialog,
  }
}

export type RowActions = ReturnType<typeof useRowActions>
