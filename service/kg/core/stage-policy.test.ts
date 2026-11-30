import { describe, expect, it } from 'vitest'
import type { Application, Stage } from './model'
import {
  RESPOND_BY_FLOOR_DAYS,
  buildStageItem,
  buildStagePatch,
  initialStageDraft,
  plainStageMove,
  stageBlocker,
  stageConsequences,
  stageNeedsDetails,
} from './stage-policy'

/**
 * These rules spent their whole life as closures inside `TransitionForm`, so
 * none of them could be asserted without mounting a dialog — and D20 rules out
 * component tests. Extracting them to `stage-policy.ts` is what made this file
 * possible; the assertions below are the reason the extraction was worth doing,
 * not decoration on top of it.
 */

const TODAY = '2026-08-15'

const app = (over: Partial<Application> = {}): Application =>
  ({
    id: 'app:1',
    org: 'Rice',
    role: 'Statistics',
    roleTag: 'Assistant Professor',
    stage: 'draft',
    note: '',
    daysAgo: 0,
    ...over,
  }) as Application

const draftFor = (a: Application, over: Partial<ReturnType<typeof initialStageDraft>> = {}) => ({
  ...initialStageDraft(a, TODAY),
  ...over,
})

describe('stageNeedsDetails', () => {
  it('asks nothing for a move that collects nothing', () => {
    expect(stageNeedsDetails(app(), 'screen')).toBe(false)
    expect(stageNeedsDetails(app({ stage: 'screen' }), 'draft')).toBe(false)
  })

  it('asks for the four stages that carry a field block', () => {
    for (const target of ['submitted', 'interview', 'offer', 'closed'] as Stage[]) {
      expect(stageNeedsDetails(app(), target)).toBe(true)
    }
  })

  it('never asks about a move to the stage the record is already in', () => {
    expect(stageNeedsDetails(app({ stage: 'offer' }), 'offer')).toBe(false)
  })

  it('asks whenever an offer is being left behind, whatever the destination', () => {
    const withOffer = app({ stage: 'offer', offer: { respondBy: '2026-09-01', note: '' } })
    // 'screen' collects nothing, so this is true only because of the offer.
    expect(stageNeedsDetails(withOffer, 'screen')).toBe(true)
  })
})

describe('buildStagePatch', () => {
  it('fills appliedOn only where it was empty', () => {
    // The same rule `application.stage.advance` states in `kg/tools`. Two
    // statements of one rule, and until this test nothing checked they agreed.
    const fresh = buildStagePatch(app(), 'submitted', draftFor(app(), { date: '2026-08-10' }))
    expect(fresh.appliedOn).toBe('2026-08-10')

    const already = app({ appliedOn: '2026-07-01' })
    const patch = buildStagePatch(already, 'submitted', draftFor(already, { date: '2026-08-10' }))
    expect(patch.appliedOn).toBe('2026-07-01')
    expect(patch.submittedOn).toBe('2026-08-10')
  })

  it('rides the confirmation reference in lastAction, and says so plainly without one', () => {
    const a = app()
    expect(buildStagePatch(a, 'submitted', draftFor(a, { reference: ' AB-9 ' })).lastAction).toBe(
      'Submitted · ref AB-9',
    )
    expect(buildStagePatch(a, 'submitted', draftFor(a)).lastAction).toBe('Application submitted')
  })

  it('keeps the confirmation reference on the record, where the next stage move cannot overwrite it', () => {
    const a = app()
    expect(
      buildStagePatch(a, 'submitted', draftFor(a, { reference: ' AB-9 ' })).confirmationRef,
    ).toBe('AB-9')
    // A blank reference writes nothing, so it cannot clear one recorded earlier.
    expect(buildStagePatch(a, 'submitted', draftFor(a))).not.toHaveProperty('confirmationRef')
  })

  it('writes a portal URL only when one was typed', () => {
    const a = app()
    expect('url' in buildStagePatch(a, 'submitted', draftFor(a, { portalUrl: '   ' }))).toBe(false)
    expect(buildStagePatch(a, 'submitted', draftFor(a, { portalUrl: ' x.test ' })).url).toBe(
      'x.test',
    )
  })

  it('clears the offer only when the user said not to keep it', () => {
    const withOffer = app({ stage: 'offer', offer: { respondBy: '2026-09-01', note: '' } })
    const kept = buildStagePatch(withOffer, 'closed', draftFor(withOffer, { keepOffer: true }))
    expect('offer' in kept).toBe(false)

    const dropped = buildStagePatch(withOffer, 'closed', draftFor(withOffer, { keepOffer: false }))
    expect('offer' in dropped).toBe(true)
    expect(dropped.offer).toBeUndefined()
  })

  it('never clears an offer on the way INTO offer', () => {
    const withOffer = app({ stage: 'offer', offer: { respondBy: '2026-09-01', note: '' } })
    const patch = buildStagePatch(withOffer, 'offer', draftFor(withOffer, { keepOffer: false }))
    expect(patch.offer).toEqual({ respondBy: '2026-09-01', comp: undefined, note: '' })
  })

  it('writes the interview format into the activity line', () => {
    const a = app({ stage: 'screen' })
    expect(buildStagePatch(a, 'interview', draftFor(a))).toEqual({
      stage: 'interview',
      lastAction: 'Video interview scheduled',
    })
    expect(buildStagePatch(a, 'interview', draftFor(a, { format: 'phone' })).lastAction).toBe(
      'Phone interview scheduled',
    )
    expect(buildStagePatch(a, 'interview', draftFor(a, { format: 'onsite' })).lastAction).toBe(
      'Onsite interview scheduled',
    )
  })

  it('names the destination in the activity line for a move that collects nothing', () => {
    const a = app({ stage: 'submitted' })
    expect(buildStagePatch(a, 'screen', draftFor(a))).toEqual({
      stage: 'screen',
      lastAction: 'Moved to Screening call',
    })
    expect(buildStagePatch(a, 'draft', draftFor(a))).toEqual({
      stage: 'draft',
      lastAction: 'Moved to Draft',
    })
  })

  it('records an offer with its respond-by date, and pay only when some was typed', () => {
    const a = app({ stage: 'interview' })
    const bare = buildStagePatch(a, 'offer', draftFor(a, { respondBy: '2026-09-10' }))
    expect(bare).toEqual({
      stage: 'offer',
      offer: { respondBy: '2026-09-10', note: '' },
      lastAction: 'Offer received',
    })
    const paid = buildStagePatch(
      a,
      'offer',
      draftFor(a, {
        respondBy: '2026-09-10',
        offerComp: ' $120k ',
        offerNote: ' Start in January ',
      }),
    )
    expect(paid.offer).toEqual({ respondBy: '2026-09-10', comp: '$120k', note: 'Start in January' })
  })

  it('records the outcome of a close, and words the activity line by it', () => {
    const a = app({ stage: 'interview' })
    expect(buildStagePatch(a, 'closed', draftFor(a))).toEqual({
      stage: 'closed',
      outcome: 'rejected',
      lastAction: 'Rejected',
    })
    const ghosted = buildStagePatch(a, 'closed', draftFor(a, { outcome: 'ghosted' }))
    expect(ghosted.outcome).toBe('ghosted')
    expect(ghosted.lastAction).toBe('Closed with no reply')
    expect(buildStagePatch(a, 'closed', draftFor(a, { outcome: 'accepted' })).lastAction).toBe(
      'Offer accepted',
    )
  })
})

describe('buildStageItem', () => {
  it('mints nothing for a stage that has nothing to put on a calendar', () => {
    const a = app()
    expect(buildStageItem(a, 'submitted', draftFor(a))).toBeUndefined()
    expect(buildStageItem(a, 'closed', draftFor(a))).toBeUndefined()
  })

  it('honours the opt-out switches', () => {
    const a = app()
    expect(buildStageItem(a, 'interview', draftFor(a, { mintInterview: false }))).toBeUndefined()
    expect(buildStageItem(a, 'offer', draftFor(a, { mintRespondBy: false }))).toBeUndefined()
  })

  it('carries the location onto an onsite interview and only an onsite one', () => {
    const a = app({ location: 'Houston' })
    expect(buildStageItem(a, 'interview', draftFor(a, { format: 'onsite' }))?.location).toBe(
      'Houston',
    )
    expect(
      buildStageItem(a, 'interview', draftFor(a, { format: 'video' }))?.location,
    ).toBeUndefined()
  })

  it('stamps no urgency on either draft', () => {
    const a = app()
    expect(buildStageItem(a, 'interview', draftFor(a))).not.toHaveProperty('urgency')
    expect(buildStageItem(a, 'offer', draftFor(a))).not.toHaveProperty('urgency')
  })

  it('puts an interview on the day it was scheduled for, against this application', () => {
    const a = app()
    expect(buildStageItem(a, 'interview', draftFor(a, { date: '2026-09-03' }))).toEqual({
      title: 'Rice — Statistics — video interview',
      detail: 'Assistant Professor',
      date: '2026-09-03',
      kind: 'interview',
      applicationIds: ['app:1'],
      remind: true,
    })
  })

  it('puts an offer’s decision deadline on its respond-by date, not the form’s other date', () => {
    const a = app()
    const draft = draftFor(a, { date: '2026-09-03', respondBy: '2026-09-20' })
    expect(buildStageItem(a, 'offer', draft)).toEqual({
      title: 'Rice — Statistics — respond to offer',
      detail: 'Decision deadline',
      date: '2026-09-20',
      kind: 'deadline',
      applicationIds: ['app:1'],
      remind: true,
    })
  })
})

describe('stageBlocker', () => {
  it('names the field that is missing, and nothing else', () => {
    const a = app()
    expect(stageBlocker('submitted', draftFor(a, { date: '' }))).toBe('Add the date first')
    expect(stageBlocker('interview', draftFor(a, { date: '' }))).toBe('Add the date first')
    expect(stageBlocker('offer', draftFor(a, { respondBy: '' }))).toBe(
      'Add a respond-by date first',
    )
    expect(stageBlocker('closed', draftFor(a, { date: '' }))).toBeUndefined()
  })
})

describe('stageConsequences', () => {
  it('never repeats the stage change itself — that is the toast title', () => {
    const a = app()
    expect(stageConsequences(a, 'screen', draftFor(a), undefined)).toEqual([])
  })

  it('reports the offer clear as an absence the patch cannot show', () => {
    const withOffer = app({ stage: 'offer', offer: { respondBy: '2026-09-01', note: '' } })
    const lines = stageConsequences(
      withOffer,
      'closed',
      draftFor(withOffer, { keepOffer: false }),
      undefined,
    )
    expect(lines).toContain('Offer details cleared.')
  })

  /**
   * The sentences themselves. Each is the only record the user gets of
   * something the dialog did on its way out, so the wrong one — an interview
   * announced as a respond-by date — is a wrong statement about their calendar.
   */
  it('says an interview went on the calendar, by its format and its date', () => {
    const a = app({ stage: 'screen' })
    const draft = draftFor(a, { date: '2026-09-03' })
    expect(stageConsequences(a, 'interview', draft, buildStageItem(a, 'interview', draft))).toEqual(
      ['Video interview on Sep 3 added to your calendar.'],
    )
    const onsite = draftFor(a, { date: '2026-10-12', format: 'onsite' })
    expect(
      stageConsequences(a, 'interview', onsite, buildStageItem(a, 'interview', onsite)),
    ).toEqual(['Onsite interview on Oct 12 added to your calendar.'])
  })

  it('says the respond-by date was recorded, then that it went on the calendar', () => {
    const a = app({ stage: 'interview' })
    const draft = draftFor(a, { respondBy: '2026-09-20' })
    expect(stageConsequences(a, 'offer', draft, buildStageItem(a, 'offer', draft))).toEqual([
      'Respond by Sep 20 recorded.',
      'Respond by Sep 20 added to your calendar.',
    ])
  })

  it('claims nothing about the calendar when the user opted out of the date', () => {
    const a = app({ stage: 'screen' })
    const quiet = draftFor(a, { mintInterview: false })
    expect(stageConsequences(a, 'interview', quiet, buildStageItem(a, 'interview', quiet))).toEqual(
      [],
    )
    const offer = draftFor(a, { respondBy: '2026-09-20', mintRespondBy: false })
    expect(stageConsequences(a, 'offer', offer, buildStageItem(a, 'offer', offer))).toEqual([
      'Respond by Sep 20 recorded.',
    ])
  })

  it('says a confirmation reference was saved, and nothing when none was typed', () => {
    const a = app()
    expect(
      stageConsequences(a, 'submitted', draftFor(a, { reference: ' R-1 ' }), undefined),
    ).toEqual(['Reference R-1 saved to the record.'])
    expect(stageConsequences(a, 'submitted', draftFor(a), undefined)).toEqual([])
    expect(stageConsequences(a, 'submitted', draftFor(a, { reference: '   ' }), undefined)).toEqual(
      [],
    )
  })

  it('does not mention a reference on a move that never saves one', () => {
    const a = app()
    expect(stageConsequences(a, 'screen', draftFor(a, { reference: 'R-1' }), undefined)).toEqual([])
  })

  it('says how a closed application was recorded', () => {
    const a = app({ stage: 'interview' })
    expect(stageConsequences(a, 'closed', draftFor(a), undefined)).toEqual([
      'Recorded as rejected.',
    ])
    expect(
      stageConsequences(a, 'closed', draftFor(a, { outcome: 'withdrawn' }), undefined),
    ).toEqual(['Recorded as withdrawn.'])
    expect(stageConsequences(a, 'closed', draftFor(a, { outcome: 'ghosted' }), undefined)).toEqual([
      'Recorded as ghosted — no reply.',
    ])
  })

  it('reports the outcome before the offer clear, and no clear when the offer was kept', () => {
    const withOffer = app({ stage: 'offer', offer: { respondBy: '2026-09-01', note: '' } })
    expect(
      stageConsequences(withOffer, 'closed', draftFor(withOffer, { keepOffer: false }), undefined),
    ).toEqual(['Recorded as declined.', 'Offer details cleared.'])
    expect(
      stageConsequences(withOffer, 'closed', draftFor(withOffer, { keepOffer: true }), undefined),
    ).toEqual(['Recorded as declined.'])
  })

  it('does not report an offer clear on a record that had no offer to clear', () => {
    const a = app({ stage: 'interview' })
    expect(
      stageConsequences(a, 'closed', draftFor(a, { keepOffer: false }), undefined),
    ).not.toContain('Offer details cleared.')
  })
})

describe('the respond-by floor', () => {
  it('starts two weeks out when the record has no offer date yet', () => {
    expect(RESPOND_BY_FLOOR_DAYS).toBe(14)
    expect(initialStageDraft(app(), TODAY).respondBy).toBe('2026-08-29')
  })

  it('defers to a respond-by the record already carries', () => {
    const a = app({ offer: { respondBy: '2026-08-20', note: '' } })
    expect(initialStageDraft(a, TODAY).respondBy).toBe('2026-08-20')
  })
})

describe('plainStageMove', () => {
  it('is the same object all three of its callers used to write by hand', () => {
    expect(plainStageMove('screen')).toEqual({
      stage: 'screen',
      lastAction: 'Moved to Screening call',
    })
  })
})
