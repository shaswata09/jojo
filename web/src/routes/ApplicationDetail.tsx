import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router'
import { FileQuestion } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { DatesPanel } from '@/components/applications/detail/DatesPanel'
import { FiledPanel } from '@/components/applications/detail/FiledPanel'
import { DetailFacts } from '@/components/applications/detail/DetailFacts'
import { DetailHeader } from '@/components/applications/detail/DetailHeader'
import { StageDatesPanel } from '@/components/applications/detail/StageDatesPanel'
import { FitPanel } from '@/components/applications/detail/FitPanel'
import { ChecklistPanel } from '@/components/applications/detail/ChecklistPanel'
import { PeoplePanel } from '@/components/applications/detail/PeoplePanel'
import { TailoredPanel } from '@/components/applications/detail/TailoredPanel'
import { NotePanel } from '@/components/applications/detail/NotePanel'
import { plainStageMove, stageNeedsDetails } from '@jojo/service/core/stage-policy'
import { OfferBlock } from '@/components/applications/OfferBlock'
import type { OfferDecision } from '@/components/applications/OfferBlock'
import { StageTransitionDialog } from '@/components/applications/StageTransitionDialog'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { listJoin } from '@/components/common/text'
import { EmptyState } from '@/components/common/EmptyState'
import { Panel } from '@/components/common/Panel'
import { Button } from '@/components/ui/button'
import { displayName } from '@jojo/service/core/model'
import type { Application, OfferApplication, Stage } from '@jojo/service/core/model'
import { compareItems } from '@jojo/service/core/dates'
import { applicationDeadlineOf } from '@/components/applications/deadline'
import { useApplications } from '@jojo/service/react/use-applications'
import { useScout } from '@jojo/service/react/use-scout'
import type { TimelineDraft } from '@jojo/service/react/use-timeline'
import { useTimeline } from '@jojo/service/react/use-timeline'
import { useVault } from '@jojo/service/react/use-vault'
import { useDialogs } from '@/lib/dialogs-context'
import { appPath, applicationsPath, listStateOf, useTitle } from '@/lib/links'
import { useToast } from '@/lib/toast-context'
import { useMascot } from '@/lib/mascot-context'
import { stageGesture } from '@/lib/mascot-cues'
import { useUndoable } from '@/lib/undo'
import { announceRefusal } from '@/components/common/write-result'
import { useDomain } from '@/i18n/domain'

export type ApplicationDetailProps = {
  /**
   * Opens the timeline-item dialog, which another surface owns. Passed in
   * rather than imported so this page does not depend on a component it does
   * not control — and so the Add button can honestly disable itself when
   * nothing has been wired up yet.
   */
  onAddItem?: (applicationId: string) => void
  /** Opens the application dialog in edit mode. Same reasoning as `onAddItem`. */
  onEdit?: (applicationId: string) => void
  /**
   * Dismisses the record.
   *
   * The container owns this because the record is now an overlay sheet over the
   * list: the sheet has an animation to run out and a scroll position to hand
   * back, and neither is this component's to know. Left off, closing falls back
   * to navigating to the list, which is what the route did before there was a
   * sheet at all.
   */
  onClose?: () => void
}

/**
 * One application, at its own address.
 *
 * Nine surfaces link to an application — the board card, the table row, the
 * dashboard's recent list, a reminder's "related to", the spotlight results —
 * and until this existed every one of them pointed at nothing.
 */
export function ApplicationDetail({ onAddItem, onEdit, onClose }: ApplicationDetailProps) {
  // The path segment, which is a slug ('/applications/rice') or — for a link
  // built before the builder emitted slugs — a NodeId. `get` is the one place
  // that knows the difference; nothing here may compare it to `a.id`.
  const { key = '' } = useParams()
  const { get } = useApplications()
  const { t } = useTranslation('pages')
  const application = get(key)

  // The missing case first, because it is a real destination rather than an
  // error: a bookmark, a shared link, or the back button after a delete all
  // arrive here, and the alternative to this panel is a crash on `a.org`.
  if (!application) {
    return (
      <Panel className="min-w-0">
        <EmptyState
          icon={FileQuestion}
          title={t('applicationDetail.missingTitle')}
          description={t('applicationDetail.missingDescription')}
          action={
            <Button asChild variant="outline" size="sm">
              <Link to={applicationsPath()}>{t('applicationDetail.back')}</Link>
            </Button>
          }
        />
      </Panel>
    )
  }

  // Keyed so the note draft below belongs to one record. Without it, navigating
  // between two applications would carry the first one's unsaved note across.
  return (
    <Detail
      key={application.id}
      application={application}
      onAddItem={onAddItem}
      onEdit={onEdit}
      onClose={onClose}
    />
  )
}

function Detail({
  application: a,
  onAddItem,
  onEdit,
  onClose,
}: { application: Application } & ApplicationDetailProps) {
  const { t } = useTranslation('pages')
  const domain = useDomain()
  const navigate = useNavigate()
  const { toast } = useToast()
  const { play } = useMascot()
  const undoable = useUndoable()
  const { open: openDialog } = useDialogs()
  const { update, remove, duplicate } = useApplications()
  const { forApplication, add: addItem } = useTimeline()
  const { links, files, snippets } = useVault()
  const { postings, matches } = useScout()
  // The record's own name, so a tab left open on one application is
  // distinguishable from the list it came from.
  useTitle(displayName(a))

  /**
   * The list's own state — view, stage, search, sort — carried on every
   * navigation that leaves this record for another place in the list, the way
   * opening and closing a record already carry it (`listStateOf`). Duplicate
   * and Delete dropped it, and the table behind the sheet reset to the
   * unfiltered board.
   */
  const keep = listStateOf(useLocation().search)

  const [target, setTarget] = useState<Stage | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const close = useCallback(() => {
    if (onClose) onClose()
    else navigate(applicationsPath())
  }, [onClose, navigate])

  /**
   * Escape closes the record.
   *
   * The record renders as a sheet over the list, so escape has to mean what it
   * means over any other overlay. Two guards, because escape is a shared key:
   * a dialog or a popover on top of this — the stage form, the delete
   * confirmation, the ⋯ menu — owns the press first, and dismissing the whole
   * record out from under the dialog the user was cancelling would be the
   * rudest thing on the page. `defaultPrevented` catches the layers that mark
   * the event; the DOM query catches Radix, which does not.
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (document.querySelector('[role=dialog], [data-radix-popper-content-wrapper]')) return
      close()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [close])

  const items = useMemo(() => [...forApplication(a.id)].sort(compareItems), [forApplication, a.id])

  const reminderCount = items.filter((i) => i.remind).length
  /*
   * Two shapes in one count, because two relations became many and two did not.
   *
   * Links, files and snippets carry `applicationIds` — `FILED_UNDER` is
   * many-to-many, so a CV counts for every job it was sent to. Postings and
   * matches carry a scalar `applicationId` from `BECAME`, which is genuinely
   * one: a posting becomes at most one application.
   */
  const savedCount =
    [links, files, snippets].reduce(
      (n, list) => n + list.filter((r) => r.applicationIds.includes(a.id)).length,
      0,
    ) +
    [postings, matches].reduce(
      (n, list) => n + list.filter((r) => r.applicationId === a.id).length,
      0,
    )

  /**
   * What survives the delete, counted rather than guessed.
   *
   * `remove()` unlinks and never cascades, so the confirmation has to say so —
   * "delete Rice" cannot fairly be read as consent to delete the four files
   * someone spent an evening on, and a dialog that stayed vague about it would
   * be asking for consent to something the user has not been told.
   */
  const kept = listJoin(
    [
      reminderCount > 0 ? t('applicationDetail.keptReminders', { count: reminderCount }) : '',
      items.length - reminderCount > 0
        ? t('applicationDetail.keptEvents', { count: items.length - reminderCount })
        : '',
      savedCount > 0 ? t('applicationDetail.keptSaved', { count: savedCount }) : '',
    ].filter(Boolean),
  )

  /**
   * Every write that changes the stage, and the only one that can undo itself.
   *
   * A stage move rewrites up to five fields in one go and can drop the offer
   * the user typed — while merely *deleting* the record gets both a confirm
   * dialog and an undo. The Undo is the journal's, not a patch built here: the
   * tool also stamps `stageDates` and `submittedOn` on a stage change, which no
   * patch the page could see would put back, so a hand-built revert left a
   * Draft→Submitted→Undo record counted as sent. The minted timeline row is
   * inside the same capture, so it goes back out with it.
   */
  const applyStageMove = (
    patch: Partial<Application>,
    extraItem?: TimelineDraft,
    consequences: string[] = [],
  ) => {
    const to = patch.stage ?? a.stage

    const { value: moved, restore } = undoable(() => {
      const written = update(a.id, patch)
      // No timeline row for a move that did not happen.
      if (written.ok && extraItem) addItem(extraItem)
      return written
    })
    if (announceRefusal(moved, toast)) return
    // The same gesture the board plays for this move (lib/mascot-cues.ts) —
    // the stage picker here and the board's drag are one action.
    const gesture = stageGesture(a.stage, to, patch.outcome ?? a.outcome)
    if (gesture) play(gesture)

    toast({
      title: t('applicationDetail.moved', { name: displayName(a), stage: domain.stage(to) }),
      description: consequences.length > 0 ? consequences.join(' ') : undefined,
      ...(restore ? { action: { label: t('applicationDetail.undo'), onClick: restore } } : {}),
    })
  }

  const onPickStage = (stage: Stage) => {
    if (stageNeedsDetails(a, stage)) {
      setTarget(stage)
      return
    }
    applyStageMove(plainStageMove(stage))
  }

  const onDecide = (decision: OfferDecision) => {
    // Through the journal for the reason `applyStageMove` gives: closing stamps
    // a Closed date the page never sees.
    const { value: closed, restore } = undoable(() =>
      update(a.id, {
        stage: 'closed',
        outcome: decision,
        lastAction: decision === 'accepted' ? 'Offer accepted' : 'Offer declined',
      }),
    )
    if (announceRefusal(closed, toast)) return
    const gesture = stageGesture(a.stage, 'closed', decision)
    if (gesture) play(gesture)
    toast({
      title: t('applicationDetail.closed', { name: displayName(a) }),
      description:
        decision === 'accepted'
          ? t('applicationDetail.closedAccepted')
          : t('applicationDetail.closedDeclined'),
      ...(restore ? { action: { label: t('applicationDetail.undo'), onClick: restore } } : {}),
    })
  }

  const onDuplicate = () => {
    const copy = duplicate(a.id)
    if (!copy) return
    toast({
      title: t('applicationDetail.duplicated', { name: displayName(copy) }),
      description: t('applicationDetail.duplicatedDescription'),
      action: {
        label: t('applicationDetail.undo'),
        onClick: () => {
          remove(copy.id)
          navigate(appPath(a) + keep)
        },
      },
    })
    navigate(appPath(copy) + keep)
  }

  const onDraft = () => openDialog('draft', { applicationId: a.id })

  const onDelete = () => {
    const { restore } = remove(a.id)
    // Both guards, because they catch different mistakes: the dialog catches
    // the mis-click, the undo catches the change of mind. `restore` also puts
    // back every edge the delete unlinked, which the user could not rebuild by
    // simply adding the application again.
    toast({
      title: t('applicationDetail.deleted', { name: displayName(a) }),
      description: kept ? t('applicationDetail.deletedKept', { kept }) : undefined,
      tone: 'danger',
      action: {
        label: t('applicationDetail.undo'),
        onClick: () => {
          restore()
          navigate(appPath(a) + keep)
        },
      },
    })
    navigate(applicationsPath() + keep)
  }

  return (
    // A container query, not a viewport one: this renders at ~460px inside the
    // sheet and at ~900px when the sheet is the whole screen, and `sm:` cannot
    // tell those apart — it would put the fact list in two columns inside a
    // 420px sheet.
    <div className="@container flex min-w-0 flex-col gap-4">
      <DetailHeader
        application={a}
        deadline={applicationDeadlineOf(items)}
        onPickStage={onPickStage}
        onEdit={onEdit}
        onDraft={onDraft}
        onDuplicate={onDuplicate}
        onRequestDelete={() => setConfirmDelete(true)}
        onClose={close}
      />

      {/* Above the facts on purpose: a respond-by countdown is the most
          perishable thing on this page, and the one you came to check.
          Rendered from the offer rather than from the stage, so the details the
          confirmation promised to keep survive the move to closed instead of
          vanishing with the block that displayed them. */}
      {a.offer ? (
        <OfferBlock
          application={a as OfferApplication}
          onDecide={onDecide}
          settled={a.stage === 'closed' ? (a.outcome ?? 'withdrawn') : undefined}
        />
      ) : null}

      <DetailFacts application={a} />

      {/* Directly under the facts, because it is one: where the application
          got to and when. Above the fit card for the same reason the offer is
          above the facts — the stage a record is in is the first thing anybody
          opening it is checking, and the dates are the half of that the board
          cannot show. */}
      <StageDatesPanel application={a} />

      {/* Above the dates and below the facts: it is the question somebody
          opens a draft to answer — should I spend an evening on this — and it
          stops being the question the moment the application has been sent, so
          it sits under the record rather than over it. */}
      <FitPanel applicationId={a.id} />

      {/* Directly under the verdict, because it is the verdict's next step: a
          person who has just read what to lead with asks to have it led with. */}
      <TailoredPanel applicationId={a.id} />

      {/* Under the two cards it reads from, and above the dates it feeds.
          The page becomes decide → write → DO → when → note → filed: the fit
          verdict says whether to bother, the tailored materials are what you
          send, and this is what you have to go and get before you can send
          them. A step that turns out to need a date is one panel away. */}
      <ChecklistPanel applicationId={a.id} />

      {/* Who, beside what has to be done: the referee whose letter is a
          checklist step is named here, as recommender or point of contact. */}
      <PeoplePanel applicationId={a.id} />

      <DatesPanel applicationId={a.id} items={items} onAddItem={onAddItem} />

      <NotePanel application={a} />

      <FiledPanel applicationId={a.id} />

      {target ? (
        <StageTransitionDialog
          open
          onOpenChange={(open) => {
            if (!open) setTarget(null)
          }}
          application={a}
          target={target}
          onApply={applyStageMove}
        />
      ) : null}

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t('applicationDetail.confirmTitle', { name: displayName(a) })}
        description={
          kept ? t('applicationDetail.confirmKept', { kept }) : t('applicationDetail.confirmAlone')
        }
        confirmLabel={t('applicationDetail.confirmLabel')}
        tone="danger"
        onConfirm={onDelete}
      />
    </div>
  )
}
