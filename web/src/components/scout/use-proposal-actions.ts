import { useNavigate } from 'react-router'
import { useTranslation } from 'react-i18next'
import type { useScout } from '@jojo/service/react/use-scout'
import type { PipelinesState } from '@jojo/service/react/use-pipelines'
import { appPath } from '@/lib/links'
import { useToast } from '@/lib/toast-context'
import { useModelSettings } from '@/lib/model-settings-context'
import { isConfigured } from '@/lib/llm'
import { useVaultBlobs } from '@/lib/vault-blobs'
import { report } from '@/lib/analytics'
import { postingPreview, scoutReading } from '@jojo/service/core/proposal'
import type { ApprovedJob } from '@jojo/service/core/proposal'
import { announceRefusal } from '@/components/common/write-result'
import { approveAllToast, approvedDescription, identityOf, pendingIdsFor } from './scout-approval'
import { useAlreadyHave } from './use-already-have'
import type { FillDraft } from './use-fill-draft'
import type { PostingPages } from './use-posting-pages'
import { useMascot } from '@/lib/mascot-context'
import { CUES } from '@/lib/mascot-cues'

/**
 * Answering the scout's suggestions: approve, approve all, discard, clear all,
 * with the scout-reading hand-off each one makes.
 */
export function useProposalActions(
  scout: ReturnType<typeof useScout>,
  engine: PipelinesState,
  pages: PostingPages,
  fillDraft: FillDraft,
) {
  const { updatePosting, promoteToApplication, promotePosting } = scout
  const { settings } = useModelSettings()
  const { t } = useTranslation('scout')
  const { toast } = useToast()
  const mascot = useMascot()
  const navigate = useNavigate()
  const blobs = useVaultBlobs()
  const { alreadyHave, sayAlreadyHave } = useAlreadyHave()

  /** The draft an approved job becomes — see `useFillDraft` for the page read into it. */
  const draftFrom = (kind: ApprovedJob['kind'], id: string) =>
    kind === 'match' ? promoteToApplication(id) : promotePosting(id)

  /** One approval: the job filed, its draft made, and the page read into it. Returns the draft. */
  const approveOne = (id: string) => {
    const proposal = engine.proposals.find((p) => p.id === id)
    const made = engine.approve(id)
    if (
      !made ||
      !proposal ||
      (proposal.tool !== 'scout.match.save' && proposal.tool !== 'scout.posting.save')
    ) {
      return null
    }
    const kind = proposal.tool === 'scout.match.save' ? 'match' : 'posting'
    const seen = kind === 'posting' ? postingPreview(proposal.tool, proposal.input) : null
    const page = seen?.href ? { url: seen.href, title: seen.title ?? seen.label } : null
    // Already an application under another board's address: the posting is
    // filed against that one instead of becoming a second.
    const existing =
      kind === 'posting' ? alreadyHave(identityOf(proposal.input, proposal.reading)) : null
    if (existing) {
      // Refused, the posting is still saved — only the link to the existing
      // application is missing — so the reader is told and the flow goes on.
      announceRefusal(updatePosting(made, { applicationId: existing.id }), toast)
      return { repeat: true as const, existing, page }
    }
    const application = draftFrom(kind, made)
    if (!application) return null
    return { repeat: false as const, application, page, proposal }
  }

  const onApprove = (id: string) => {
    const done = approveOne(id)
    report('scout_proposal_decided', { decision: 'approved' })
    if (!done) return
    if (done.repeat) {
      if (done.page) pages.keepAndReport(done.page.url, done.page.title)
      sayAlreadyHave(done.existing, done.existing)
      return
    }
    const { application, page, proposal } = done
    // Already read while it waited: the fill's own toast follows at once and
    // says everything, so a "reading…" one in front of it would only flicker.
    const readAlready = page !== null && scoutReading(proposal.reading)?.ok === true
    mascot.play(CUES.applicationAdded)
    if (!readAlready)
      toast({
        title: t('toasts.addedOne', { org: application.org }),
        description: approvedDescription(page !== null, isConfigured(settings)),
        action: { label: t('common.open'), onClick: () => navigate(appPath(application)) },
      })
    if (page) void fillDraft(application, page.url, page.title, proposal)
  }

  /**
   * Approve all: each job its own approval and its own draft, then the pages
   * read one at a time — each opens a tab and asks the model, and a dozen at
   * once would be a dozen tabs.
   */
  const onApproveAll = (pipelineId: string) => {
    const ids = pendingIdsFor(engine.proposals, pipelineId)
    const results = ids.flatMap((id) => {
      const one = approveOne(id)
      return one ? [one] : []
    })
    const done = results.flatMap((r) => (r.repeat ? [] : [r]))
    const repeats = results.flatMap((r) => (r.repeat ? [r] : []))
    for (const r of repeats) if (r.page) pages.keepAndReport(r.page.url, r.page.title)
    report('scout_proposal_decided', { decision: 'approved' })
    const said = approveAllToast(done.length, repeats.length, isConfigured(settings))
    if (said) toast(said)
    if (done.length > 0) mascot.play(CUES.applicationAdded)
    else if (repeats.length > 0) mascot.play(CUES.alreadyHave)
    if (done.length === 0) return
    void (async () => {
      for (const { application, page, proposal } of done) {
        if (page) await fillDraft(application, page.url, page.title, proposal)
      }
    })()
  }

  /**
   * The stored copies of the pages a decline took with it. The records went in
   * the decline itself; the bytes are not in the graph. They go to the trash,
   * and an Undo that brings the records back brings them back.
   */
  const trashPages = (result: ReturnType<PipelinesState['discard' | 'clearAll']>) => {
    if (result.ok) for (const id of result.changed.deleted) void blobs.remove(id)
  }

  const onDiscard = (id: string) => {
    trashPages(engine.discard(id))
    report('scout_proposal_decided', { decision: 'declined' })
  }

  const onClearAll = () => {
    const cleared = engine.clearAll()
    if (announceRefusal(cleared, toast)) return
    trashPages(cleared)
  }

  return { onApprove, onApproveAll, onDiscard, onClearAll }
}
