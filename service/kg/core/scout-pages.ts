/**
 * L1 — the pages the scout kept to read a suggestion by, and which of them go
 * when the suggestion is turned down.
 *
 * The page was kept so the card could be read and approval could be instant; a
 * job the person turned down is not one they want a 7 MB copy of. This was the
 * web app's, applied after the tool that turned the card down, one delete per
 * page: each was a change of its own in the log, and undoing "Queue cleared"
 * brought back cards whose pages were still gone (Q367). The tools ask it now,
 * inside the same change.
 */

import type { NodeId, Proposal } from './model'
import { postingIdentity } from './posting-url'
import { postingPreview, scoutReading } from './proposal'
import type { ScoutReading } from './proposal'
import type { GraphSnapshot } from './snapshot'

/*
 * WHICH SUGGESTION KEPT A PAGE, written on the page itself.
 *
 * A read keeps the page before it asks the model, and says it did on the
 * card's reading — which lands only once the model has answered. A reload in
 * between lost that: the next pass found the page already kept, reused it, and
 * its reading said "not created", so Discard left a page nobody wanted in the
 * Vault for good (round 3). So the page carries the claim, in its note, from
 * the moment it is kept.
 *
 * The note, because it is the one free-text field a file record has, and it is
 * honest there: the person reading their Vault sees why the page is in it. A
 * person who edits the note has made the page theirs, and the marker goes with
 * the edit — which is the right way for that to fail. A page kept before this
 * marker existed has none and is never taken out on inference.
 */
const KEPT_FOR = /(?:^| · )Kept while reading a scout suggestion \(([^()\s]+)\)$/

/** A kept page's note, with the line that says which suggestion's read kept it. */
export function scoutKeptNote(note: string | undefined, proposalId: string): string {
  const line = `Kept while reading a scout suggestion (${proposalId})`
  const base = (note ?? '').replace(KEPT_FOR, '').trim()
  return base === '' ? line : `${base} · ${line}`
}

/** The suggestion a page's note says its read kept it for, or undefined. */
export function scoutKeptFor(note: string | undefined): string | undefined {
  return note === undefined ? undefined : KEPT_FOR.exec(note.trim())?.[1]
}

/**
 * The pages a discarded card may take back out of the Vault.
 *
 * Only a page the card's own read KEPT: the one its reading says it created,
 * and any whose note says it was kept for this card (`scoutKeptNote`). A read
 * reuses a page already kept for the address — often the person's own clip of
 * it — and Discard used to delete that too (R9). `page` is a page a finished
 * read created but could not store on the card, because the card was answered
 * while it ran.
 *
 * Whether something ELSE claims a page — an application, a saved posting,
 * another card's reading — is `isPageClaimed`.
 */
export function discardablePages(
  proposalId: string,
  reading: ScoutReading | null,
  files: readonly { id: string; note?: string | undefined }[],
  page?: string,
): string[] {
  const out = new Set<string>()
  if (page !== undefined) out.add(page)
  if (reading?.created === true && reading.fileId !== undefined) out.add(reading.fileId)
  for (const file of files) if (scoutKeptFor(file.note) === proposalId) out.add(file.id)
  return [...out]
}

/**
 * Whether a card other than this one still points at the page — a reading on a
 * card nobody has discarded. Two pipelines can suggest the same posting, and
 * the second's read reuses the first's page; discarding the first must not take
 * the second's page with it.
 */
export function otherClaimant(
  proposals: readonly Pick<Proposal, 'id' | 'status' | 'reading'>[],
  proposalId: string,
  fileId: string,
): boolean {
  return proposals.some(
    (p) =>
      p.id !== proposalId && p.status !== 'discarded' && scoutReading(p.reading)?.fileId === fileId,
  )
}

/**
 * Whether anything but this card has a use for the page: it is filed under an
 * application, its address was saved as a posting some other way, or another
 * card's reading points at it.
 */
export function isPageClaimed(
  m: GraphSnapshot,
  fileId: NodeId,
  url: string | undefined,
  proposalId: string,
): boolean {
  if (m.many(fileId, 'FILED_UNDER', 'out', 'application').length > 0) return true
  const cards = m.ofType('proposal').map((p) => ({ id: p.id, ...p.props }))
  if (otherClaimant(cards, proposalId, fileId)) return true
  if (url === undefined) return false
  const key = postingIdentity(url) ?? url
  return m.ofType('posting').some((p) => (postingIdentity(p.props.url) ?? p.props.url) === key)
}

/**
 * The pages to delete with these suggestions, as `m` stands once they have been
 * turned down. A suggestion that was not turned down keeps its page.
 */
export function pagesOfDeclined(m: GraphSnapshot, proposalIds: readonly NodeId[]): NodeId[] {
  const files = m.ofType('file').map((f) => ({ id: f.id, note: f.props.note }))
  const out = new Set<NodeId>()
  for (const id of proposalIds) {
    const card = m.node(id, 'proposal')
    if (card?.props.status !== 'discarded') continue
    const url = postingPreview(card.props.tool, card.props.input)?.href ?? undefined
    for (const page of discardablePages(id, scoutReading(card.props.reading), files)) {
      const fileId = page as NodeId
      if (m.node(fileId, 'file') && !isPageClaimed(m, fileId, url, id)) out.add(fileId)
    }
  }
  return [...out]
}
