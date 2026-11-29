/**
 * L3 — the application form's save path: find the employer, then create or update.
 *
 * The composites here are the reason the tool layer exists. `application.create`
 * used to be four writes in a component: the record, the keyword set, the
 * deadline item, and the toast that described all three (`create` in
 * `components/applications/dialog/use-application-writes.ts`).
 * Nothing made them atomic and nothing could undo them together, so a
 * failure between the second and the third left an application tagged with
 * keywords and missing the deadline the toast had just promised was on the
 * calendar. One transaction, one journal row, one Undo.
 *
 * `org` is no longer a string on the record. It is an `AT` edge to an
 * organisation node, because an employer is something the user can rename — and
 * renaming it used to mean editing every application that named it, or living
 * with two spellings that the sources breakdown counted separately.
 *
 * The rest of the application tools sit beside this file: the shared input
 * schema and the two writes the form owns in `application-fields.ts`, delete,
 * duplicate and the one-field edits in `application-record.ts`, and the stage
 * and offer tools in `application-stage.ts`.
 */

import { shortDate } from '../core/dates'
import { OUTCOME_VALUES, SOURCES, STAGE_VALUES } from '../core/model'
import { decodeFormat, formatWrite, normaliseFormat } from '../core/note-format'
import type { NodeId } from '../core/model'
import { foldName } from '../core/ref'
import { s } from '../core/schema'
import { enteredStage, stageDatesShape } from '../core/stage-dates'
import {
  appId,
  fields,
  noteText,
  offerNoteFormat,
  offerShape,
  offerWrite,
  settleDeadline,
  syncDeadline,
  syncKeywords,
} from './application-fields'
import { STAGE_LABEL, cleared, dayOf, displayOf, formStateOf, opt, touch } from './support'
import { defineTool } from './tool'

/* ------------------------------- org.ensure ------------------------------- */

export const orgEnsure = defineTool({
  name: 'org.ensure',
  title: 'Find or add an employer',
  summary: 'Returns the organisation with this name, creating it if it is new.',
  effect: 'create',
  touches: ['organisation'],
  internal: true,
  input: s.object({ name: s.string({ min: 1, label: 'Employer' }) }),

  run(ctx, input): NodeId {
    const name = input.name.trim()
    // Matched on the folded NAME, not on the slug of it — the rule `foldName`
    // states, arrived at for keywords, for the same reason. After a rename a slug
    // says nothing about what the record is called, so a slug match would miss
    // 'Rice' spelled 'rice-2' and stand a second Rice up beside it.
    const existing = ctx.memory
      .ofType('organisation')
      .find((o) => foldName(o.props.name) === foldName(name))
    if (existing) return existing.id

    const id = ctx.newId('organisation')
    ctx.tx.put({
      id,
      type: 'organisation',
      props: { slug: ctx.mintSlug('organisation', name), name },
      createdAt: ctx.now,
      updatedAt: ctx.now,
    })
    return id
  },

  // "added" only when it was: ensure returns an employer that already exists.
  describe: (input, output, _m, before) => ({
    title: before?.node(output) ? `${input.name} already there` : `${input.name} added`,
  }),
})

/* ------------------------------ create/update ----------------------------- */

export const applicationCreate = defineTool({
  name: 'application.create',
  title: 'Add application',
  summary: 'Files a new application, with its employer, keywords and deadline.',
  effect: 'create',
  touches: ['application'],
  input: s.object({
    ...fields,
    org: s.string({ min: 1, label: 'Employer' }),
    role: s.string({ label: 'Role' }),
    // Free text, not an enum. The vocabulary is the profile's `roles`
    // now, so a schema that pinned it to five would refuse the sixth the
    // moment a user added one. `roleVocabulary` is what offers the list.
    roleTag: s.string({ min: 1, label: 'Role type' }),
    stage: s.enum(STAGE_VALUES, { label: 'Stage' }),
    lastAction: s.optional(s.string()),
    deadline: s.optional(s.isoDate({ label: 'Deadline' })),
    keywords: s.optional(s.array(s.id('keyword'), { label: 'Keywords' })),
    /**
     * The fields a logged-late application arrives with.
     *
     * People add an interview they are already booked for, and the dialog offers
     * every stage on the create form. Without these the record would be filed at
     * Interview with no date it ever happened on, and the only way to add one
     * would be to edit the row you had just saved.
     */
    flagged: s.optional(s.boolean({ label: 'Needs attention' })),
    appliedOn: s.optional(s.isoDate({ label: 'Applied on' })),
    submittedOn: s.optional(s.isoDate({ label: 'Submitted on' })),
    firstReplyOn: s.optional(s.isoDate({ label: 'First reply' })),
    outcome: s.optional(s.enum(OUTCOME_VALUES, { label: 'Outcome' })),
    offer: s.optional(offerShape),
  }),

  run(ctx, input): NodeId {
    const id = ctx.newId('application')
    const org = ctx.call('org.ensure', { name: input.org })

    ctx.tx.put({
      id,
      type: 'application',
      props: {
        slug: ctx.mintSlug('application', input.org),
        role: input.role.trim(),
        note: input.note?.trim() ?? '',
        // Against the trimmed text, which is what the offsets have to fit.
        ...opt(
          'noteFormat',
          normaliseFormat(input.note?.trim() ?? '', decodeFormat(input.noteFormat)),
        ),
        roleTag: input.roleTag,
        stage: input.stage,
        // 'Draft created' is a lie for anything logged at a later stage, and
        // people do add an interview they are already booked for.
        lastAction:
          input.lastAction ??
          (input.stage === 'draft' ? 'Draft created' : `Added at ${STAGE_LABEL[input.stage]}`),
        lastActionAt: ctx.now,
        ...opt('source', input.source),
        ...opt('location', cleared(input.location)),
        ...opt('comp', cleared(input.comp)),
        ...opt('url', cleared(input.url)),
        ...opt('postingId', cleared(input.postingId)),
        ...opt('confirmationRef', cleared(input.confirmationRef)),
        ...opt('flagged', input.flagged || undefined),
        ...opt('appliedOn', input.appliedOn),
        ...opt('submittedOn', input.submittedOn),
        ...opt('firstReplyOn', input.firstReplyOn),
        ...opt('outcome', input.outcome),
        ...opt('offer', input.offer),
      },
      createdAt: ctx.now,
      updatedAt: ctx.now,
    })

    ctx.tx.link(id, 'AT', org)
    syncKeywords(ctx, id, input.keywords)
    syncDeadline(ctx, id, input.deadline)
    // Added past Draft — logged after it went in — its deadline is already met.
    settleDeadline(ctx, id, 'draft', input.stage)
    return id
  },

  describe: (input, id, m) => ({
    title: `${displayOf(m, id)} added`,
    description: input.deadline
      ? `Deadline ${shortDate(input.deadline)} is on the calendar.`
      : 'No deadline yet — add one and it shows up in This week.',
  }),
})

export const applicationUpdate = defineTool({
  name: 'application.update',
  title: 'Edit application',
  summary: 'Saves the form: fields, keywords, and the deadline it owns.',
  effect: 'update',
  touches: ['application'],
  input: s.object({
    id: appId,
    ...fields,
    source: s.optional(s.nullable(s.enum(SOURCES, { label: 'Where it came from' }))),
    keywords: s.optional(s.array(s.id('keyword'), { label: 'Keywords' })),
    /** `null` empties it; absent leaves it alone. The two are not the same. */
    deadline: s.optional(s.nullable(s.isoDate({ label: 'Deadline' }))),
    /**
     * The rest of the record, all `null`-to-clear.
     *
     * The catalogue writes this tool's second argument as `patch`, and it has to
     * be the whole record or it is not one: `revertOf` in
     * `routes/ApplicationDetail.tsx` restores
     * a before-image by handing back every field it changed, offer and outcome
     * included, and a schema that silently dropped five of them would have made
     * that undo look like it worked while leaving the offer on a closed
     * application.
     */
    lastAction: s.optional(s.string()),
    /**
     * The activity timestamp, restored rather than stamped.
     *
     * Every write counts as activity and `touch` stamps `now`, which is right
     * for an edit and wrong for the undo of one: `onSetStage` in
     * `components/applications/use-row-actions.tsx` snapshots the three fields
     * a stage move rewrites precisely because a row
     * put back at "touched today" sorts to the top of the list it was never at
     * the top of, and that list's default sort is this field.
     */
    lastActionAt: s.optional(s.instant()),
    flagged: s.optional(s.nullable(s.boolean({ label: 'Needs attention' }))),
    appliedOn: s.optional(s.nullable(s.isoDate({ label: 'Applied on' }))),
    submittedOn: s.optional(s.nullable(s.isoDate({ label: 'Submitted on' }))),
    firstReplyOn: s.optional(s.nullable(s.isoDate({ label: 'First reply' }))),
    /**
     * When each stage was entered, as a whole map.
     *
     * Whole rather than one stage at a time, because props are stored whole: a
     * patch naming `interview` alone would drop the other four dates. Callers
     * build it with `setStageDate` in `core/stage-dates.ts`, which is also what
     * knows that `submitted` is not in here — that date is `submittedOn`.
     *
     * Passing it is a CORRECTION and it overwrites. The dates a person never
     * types are stamped below, by the move itself.
     */
    stageDates: s.optional(s.nullable(stageDatesShape)),
    outcome: s.optional(s.nullable(s.enum(OUTCOME_VALUES, { label: 'Outcome' }))),
    offer: s.optional(s.nullable(offerShape)),
    offerNoteFormat,
  }),

  run(ctx, input) {
    const current = ctx.require('application', input.id)
    // Read before ANY write: the org link below changes the display name, and
    // `syncDeadline` needs the old one to tell whether the deadline's title was
    // the generated one it should follow.
    const before = displayOf(ctx.memory, input.id)
    const was = formStateOf(ctx.memory, input.id)
    const moved = input.stage !== undefined && input.stage !== current.props.stage
    /**
     * The record's dates AS THIS CALL LEAVES THEM — what the stamp below has to
     * read. Both fields, because `stage-dates.ts` keeps the submitted date in
     * one and the rest in the other.
     */
    const dated = {
      ...current.props,
      ...(input.submittedOn === undefined ? {} : { submittedOn: input.submittedOn ?? undefined }),
      ...(input.stageDates === undefined ? {} : { stageDates: input.stageDates ?? undefined }),
    }

    if (input.org !== undefined) {
      ctx.tx.link(input.id, 'AT', ctx.call('org.ensure', { name: input.org }))
    }

    const noteFormat = formatWrite(
      current.props.note,
      input.note === undefined ? undefined : noteText(input.note),
      current.props.noteFormat,
      input.noteFormat,
    )

    ctx.tx.patch<'application'>(input.id, {
      ...(input.role === undefined ? {} : { role: input.role.trim() }),
      ...(input.roleTag === undefined ? {} : { roleTag: input.roleTag }),
      ...(input.stage === undefined ? {} : { stage: input.stage }),
      /*
       * The spans move with the text, here rather than in the caller.
       *
       * One of the places that may write `note`, and the rule lives INSIDE
       * each so no caller can forget it: formatting sent with the text (the
       * edit dialog's editor) is canonicalised against it, and text sent
       * without any (the assistant, the phone) carries the existing spans
       * across with `retextFormat` — a provable no-op when the text did not
       * change. Against the TRIMMED value, because trimming shifts every
       * offset. See `formatWrite`.
       */
      ...(input.note === undefined ? {} : { note: noteText(input.note) }),
      ...(noteFormat === undefined ? {} : { noteFormat: noteFormat.value }),
      ...(input.source === undefined ? {} : { source: input.source ?? undefined }),
      ...(input.location === undefined ? {} : { location: cleared(input.location) }),
      ...(input.comp === undefined ? {} : { comp: cleared(input.comp) }),
      ...(input.url === undefined ? {} : { url: cleared(input.url) }),
      ...(input.postingId === undefined ? {} : { postingId: cleared(input.postingId) }),
      ...(input.confirmationRef === undefined
        ? {}
        : { confirmationRef: cleared(input.confirmationRef) }),
      // `?? undefined` on a nullable field DELETES the key rather than storing
      // the null — the round-trip bug D21 names, where a stored `{ offer: null }`
      // survives structured clone as a present key and every `in` check that
      // guards the offer block answers the wrong way.
      ...(input.flagged === undefined ? {} : { flagged: input.flagged || undefined }),
      ...(input.appliedOn === undefined ? {} : { appliedOn: input.appliedOn ?? undefined }),
      ...(input.submittedOn === undefined ? {} : { submittedOn: input.submittedOn ?? undefined }),
      ...(input.firstReplyOn === undefined
        ? {}
        : { firstReplyOn: input.firstReplyOn ?? undefined }),
      ...(input.stageDates === undefined ? {} : { stageDates: input.stageDates ?? undefined }),
      /*
       * The date the move happened, filled only where that stage has none.
       *
       * Here rather than in the caller because this is the tool every path goes
       * through — the board's drag, the stage pill on a card, the table's chip,
       * the transition dialog, an agent, the phone. A stamp in the UI would be
       * a stamp on the paths that UI owns, and the rest would move without a
       * date and nobody would notice until they went looking for one.
       *
       * Against `dated`, NOT against the stored props, and that distinction is
       * the whole of it: this spread lands last, so a stamp that read only what
       * was on disk would overwrite the date arriving in the same call. The
       * transition dialog collects the day you actually submitted and sends it
       * as `submittedOn` with the move — measured before the fix, the record
       * kept today instead, and the field the form exists to fill was the one
       * it could not set.
       */
      ...(moved && input.stage !== undefined
        ? enteredStage(dated, input.stage, dayOf(ctx.now))
        : {}),
      ...(input.outcome === undefined ? {} : { outcome: input.outcome ?? undefined }),
      // The offer and the formatting on its note, together: see `offerWrite`.
      ...offerWrite(current.props, input.offer, input.offerNoteFormat),
    })

    syncKeywords(ctx, input.id, input.keywords)
    syncDeadline(ctx, input.id, input.deadline, before)
    if (moved && input.stage !== undefined)
      settleDeadline(ctx, input.id, current.props.stage, input.stage)

    // Activity only when something moved — see `formStateOf`. An explicit
    // `lastAction` is a field the caller asked for and is written either way.
    if (formStateOf(ctx.memory, input.id) !== was) {
      touch(
        ctx,
        input.id,
        input.lastAction ??
          (moved && input.stage ? `Moved to ${STAGE_LABEL[input.stage]}` : 'Details edited'),
      )
    } else if (input.lastAction !== undefined) {
      ctx.tx.patch<'application'>(input.id, { lastAction: input.lastAction })
    }
    // After `touch`, which has just stamped `now` over it.
    if (input.lastActionAt !== undefined) {
      ctx.tx.patch<'application'>(input.id, { lastActionAt: input.lastActionAt })
    }
  },

  describe: (input, _output, m) => ({
    title: 'Changes saved',
    description:
      input.deadline === null
        ? `${displayOf(m, input.id)} — its deadline is off the calendar.`
        : displayOf(m, input.id),
  }),
})
