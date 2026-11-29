/**
 * L3 — the input vocabulary the application tools share, and the two writes the
 * form owns beyond the record itself.
 *
 * Split out of `application.ts` because four modules now spell these: create and
 * update share `fields` verbatim, `application.stage.advance` shares
 * `offerShape`, and every tool that takes an id takes `appId`. A second copy of
 * any of them is a schema that accepts a value the other one rejects, which
 * shows up as a form that saves in one dialog and refuses in the next.
 *
 * The closed unions are NOT among them. They come from `core/model.ts` at
 * every call site — `OUTCOMES` used to be a fifth spelling of `OUTCOME_VALUES`
 * here, and it also collided by name with a differently-shaped `OUTCOMES` in
 * `components/applications/dialog/transition-options.ts`.
 */

import { SOURCES, STAGE_VALUES } from '../core/model'
import type { ApplicationProps, ISODate, NodeId, Offer, Stage } from '../core/model'
import { formatWire, formatWrite } from '../core/note-format'
import { s } from '../core/schema'
import {
  DEADLINE_DETAIL,
  applicationDeadlineOf,
  dayOf,
  deadlineUrgency,
  displayOf,
} from './support'
import type { ToolContext } from './tool'

export const appId = s.id('application', { label: 'Application' })

/** Every field the form can write, all optional, shared by create and update. */
export const fields = {
  org: s.optional(s.string({ min: 1, label: 'Employer' })),
  role: s.optional(s.string({ label: 'Role' })),
  roleTag: s.optional(s.string({ min: 1, label: 'Role type' })),
  stage: s.optional(s.enum(STAGE_VALUES, { label: 'Stage' })),
  note: s.optional(
    s.string({ label: 'Note', multiline: true, description: 'The whole note. An empty string deletes it.' }),
  ),
  /*
   * The note editor's formatting, sent with the text it belongs to — so the
   * edit dialog can save a bold word in the same call, and the same Undo, as
   * the rest of the form. Absent keeps what is there, moved onto the new text.
   */
  noteFormat: formatWire('Note formatting'),
  source: s.optional(s.enum(SOURCES, { label: 'Where it came from' })),
  location: s.optional(s.string({ label: 'Location' })),
  comp: s.optional(s.string({ label: 'Compensation' })),
  url: s.optional(s.string({ label: 'Posting link' })),
  /**
   * The posting's own reference — a job or requisition number the page states.
   * The surest identity a vacancy has: `core/duplicates.ts` checks it before
   * the address or the name, and `read-posting.ts` copies it off the page.
   */
  postingId: s.optional(s.string({ label: 'Posting ID' })),
  /** What the portal gave back on submission. See `ApplicationProps.confirmationRef`. */
  confirmationRef: s.optional(s.string({ label: 'Confirmation reference' })),
}

export const offerShape = s.object({
  respondBy: s.isoDate({ label: 'Respond by' }),
  comp: s.optional(s.string({ label: 'Package' })),
  note: s.string({ label: 'Note', multiline: true }),
})

/** The formatting over the offer's note, beside `offer` in every tool that takes one. */
export const offerNoteFormat = formatWire('Offer note formatting')

/**
 * The offer and its note's formatting, written together.
 *
 * The formatting lives beside the offer (`ApplicationProps.offerNoteFormat`
 * says why), so every write that replaces or drops the offer has to say what
 * happens to it — and does it here, once, rather than in each of the three
 * tools that can. Dropping the offer drops it; replacing the offer moves it
 * onto the new note unless the editor sent its own; leaving the offer alone
 * leaves it alone, unless only the formatting was sent.
 *
 * `offer: undefined` is "not mentioned", `null` is "clear it".
 */
export function offerWrite(
  current: ApplicationProps,
  offer: Offer | null | undefined,
  wire: string | undefined,
): { offer?: Offer | undefined; offerNoteFormat?: ApplicationProps['offerNoteFormat'] | undefined } {
  if (offer === null) return { offer: undefined, offerNoteFormat: undefined }
  if (offer === undefined) {
    if (wire === undefined || current.offer === undefined) return {}
    const only = formatWrite(current.offer.note, undefined, current.offerNoteFormat, wire)
    return only === undefined ? {} : { offerNoteFormat: only.value }
  }
  const moved = formatWrite(current.offer?.note ?? '', offer.note, current.offerNoteFormat, wire)
  return { offer, offerNoteFormat: moved?.value }
}

/**
 * A blank string clears the field rather than storing one.
 *
 * The form hands back `form.location.trim() || undefined`, and under
 * `exactOptionalPropertyTypes` an explicit `undefined` cannot cross a parsed
 * schema at all — `s.optional` drops the key. So emptiness arrives as `''`, and
 * the difference between "left blank" and "cleared" is settled here, once,
 * rather than in each of the nine fields.
 */
export const cleared = (value: string | undefined) =>
  value === undefined ? undefined : value.trim() || undefined

/* --------------------------------- helpers -------------------------------- */

/**
 * Syncs the one deadline the application form owns.
 *
 * `undefined` means the field was never touched and the date is left alone — a
 * save that always wrote minted a second deadline every time someone edited a
 * location. `null` means the user emptied it, which is the one destructive half
 * of an otherwise harmless save.
 *
 * `before` is the application's display name as it stood when the calling tool
 * began, read before that tool re-linked the employer or rewrote the role.
 * When given, a rename carries to the calendar — but only while the item still
 * holds the name it was given (`before`). Once someone has retitled it by hand
 * that title is theirs, not a derived string to overwrite. This rule used to
 * live only in the web form's own copy of this function, so a rename through
 * the assistant, MCP or the phone left the calendar saying the old employer.
 * It is applied even when `deadline` is `undefined`: renaming the employer
 * without touching the date is the common case, not the edge.
 */
export function syncDeadline(
  ctx: ToolContext,
  id: NodeId,
  deadline: ISODate | null | undefined,
  before?: string,
) {
  const existing = applicationDeadlineOf(ctx.memory, id)
  const title = displayOf(ctx.memory, id)
  const retitle =
    existing !== undefined &&
    before !== undefined &&
    before !== title &&
    existing.props.title === before

  if (deadline === undefined) {
    if (retitle) ctx.call('timeline.item.update', { id: existing.id, title })
    return
  }

  if (deadline === null) {
    if (existing) ctx.call('timeline.item.delete', { id: existing.id })
    return
  }

  if (!existing) {
    // Without this the first application anyone adds is invisible everywhere
    // that reads dates — the calendar, This week, the priority deck — and the
    // app looks like it lost the record.
    ctx.call('timeline.item.create', {
      title,
      detail: DEADLINE_DETAIL,
      date: deadline,
      kind: 'deadline',
      urgency: deadlineUrgency(dayOf(ctx.now), deadline),
      applicationIds: [id],
      // Off, like every seeded application deadline: the reminders list captions
      // a reminder with its related application, and this item's title IS that
      // application, so with `remind` on the row rendered its own name twice.
      remind: false,
    })
    return
  }

  ctx.call('timeline.item.update', {
    id: existing.id,
    date: deadline,
    ...(retitle ? { title } : {}),
    ...(existing.props.date === deadline
      ? {}
      : { urgency: deadlineUrgency(dayOf(ctx.now), deadline) }),
  })
}

/**
 * Ticks the application's own deadline off when it leaves Draft, and reopens
 * it when it comes back.
 *
 * Asked for by the owner on 2026-11-29 (Q349): an application moved to
 * Submitted still had its deadline open, so Today, This week and the calendar
 * kept asking for a submission that had happened, and every one had to be
 * ticked off by hand. The deadline `syncDeadline` keeps is the date to get the
 * application IN, so any move past Draft meets it — Submitted, or straight to
 * an interview, or closed because it was withdrawn before it went in. Other
 * deadlines filed under the application (a respond-by, a reference letter)
 * are not this one and are left alone.
 *
 * Back to Draft reopens it, so a card dragged out by mistake and dragged back
 * by hand — not through the toast's Undo, which reverts this along with the
 * move — is waiting on its deadline again rather than showing it done.
 *
 * Called by every tool that writes a stage, inside its own call, so the tick
 * and the move are one journal entry and one Undo takes back both.
 */
export function settleDeadline(ctx: ToolContext, id: NodeId, from: Stage, to: Stage) {
  if (from === to) return
  const deadline = applicationDeadlineOf(ctx.memory, id)
  if (deadline === undefined) return
  const done = deadline.props.completedOn !== undefined && deadline.props.completedOn !== null
  if (from === 'draft' && !done) ctx.call('timeline.item.complete', { id: deadline.id })
  else if (to === 'draft' && done) ctx.call('timeline.item.reopen', { id: deadline.id })
}

/** Replaces the keyword set on a record, or leaves it alone when absent. */
export function syncKeywords(
  ctx: ToolContext,
  id: NodeId,
  keywords: readonly NodeId[] | undefined,
) {
  if (keywords === undefined) return
  ctx.call('keyword.record.set', { record: id, keywords: [...keywords] })
}

/**
 * A note as written, with the one word a model writes when it means "none".
 *
 * Measured 2026-11-11: asked to delete a note, Gemma 4 called
 * `application.update` with `note: "null"` — the field cannot be null, so the
 * null arrived as text — and the application's note read "null". Nobody
 * writes a note that is only that word, so it is read as the empty note it was
 * meant to be. Shared by both tools that may write a note.
 */
export function noteText(value: string): string {
  const note = value.trim()
  return /^(null|none|undefined)$/i.test(note) ? '' : note
}
