import { useCallback, useSyncExternalStore } from 'react'
import type { NodeId } from '@jojo/service/core/model'
import { postingPreview, scoutReading } from '@jojo/service/core/proposal'
import type { ScoutReading } from '@jojo/service/core/proposal'
import { discardablePages, isPageClaimed } from '@jojo/service/core/scout-pages'
import { useKg } from '@jojo/service/react/kg-context'
import { useVault } from '@jojo/service/react/use-vault'
import { useVaultBlobs } from '@/lib/vault-blobs'
import { readingQueue } from '@/lib/scout-reading-queue'

/**
 * What the scout cards and the approval ask of the background reader in
 * `scout-reading.tsx`: its reading, whether it is reading now, and how a page it
 * kept is let go. Apart from that file so it exports its component only, which is
 * what lets a fast refresh keep its state.
 */

/** The read of this suggestion, running or finished, for an approval to use instead of reading again. */
export function takeReading(proposalId: string): Promise<ScoutReading | null> | undefined {
  return readingQueue.take(proposalId)
}

/** Whether this suggestion's page is being read right now — for the card's "Reading…". */
export function useReadingNow(proposalId: string): boolean {
  return useSyncExternalStore(
    readingQueue.subscribe,
    () => readingQueue.reading(proposalId),
    () => false,
  )
}

/**
 * Takes a page out of the Vault unless something else claims it
 * (`isPageClaimed`), because then it is not only this card's.
 */
export function useDropUnclaimedPage(): (
  fileId: string,
  url: string | undefined,
  proposalId: string,
) => void {
  const { repo } = useKg()
  const { removeFile } = useVault()
  const blobs = useVaultBlobs()
  return useCallback(
    (fileId: string, url: string | undefined, proposalId: string) => {
      const graph = repo.getSnapshot()
      if (graph.node(fileId as NodeId, 'file') === undefined) return
      if (isPageClaimed(graph, fileId as NodeId, url, proposalId)) return
      if (removeFile(fileId).ok) void blobs.remove(fileId)
    },
    [repo, removeFile, blobs],
  )
}

/**
 * Takes the page of a suggestion that was turned down WHILE it was being read.
 *
 * Turning down a card already read takes its page in the same change
 * (`pagesOfDeclined`, in the tool). Here the read finished afterwards, so the
 * page did not exist then. Only a page this card's read kept
 * (`discardablePages`): one it reused may be the person's own clip.
 */
export function useDropDiscardedPage(): (proposalId: string, page?: string) => void {
  const { repo, projections } = useKg()
  const dropUnclaimed = useDropUnclaimedPage()
  return useCallback(
    (proposalId: string, page?: string) => {
      const graph = repo.getSnapshot()
      const proposal = projections.proposals(graph).find((p) => p.id === proposalId)
      if (proposal?.status !== 'discarded') return
      const url = postingPreview(proposal.tool, proposal.input)?.href ?? undefined
      // `page` is passed in when the read finished after the discard, and so
      // could not be stored on the card.
      const pages = discardablePages(
        proposalId,
        scoutReading(proposal.reading),
        projections.files(graph),
        page,
      )
      for (const fileId of pages) dropUnclaimed(fileId, url, proposalId)
    },
    [repo, projections, dropUnclaimed],
  )
}
