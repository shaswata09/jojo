/**
 * Which dated item the application form owns.
 *
 * The phone's copy of the rule the web holds in
 * `web/src/components/applications/deadline.requests.test.ts`, with the same
 * cases. Two files read it here — the sheet that writes the deadline and the
 * host that prefills the form from it — and an application's offer-response
 * date is a `kind: 'deadline'` too. Matching on kind alone would prefill the
 * form from that item, and saving would then move or clear a decision deadline
 * nobody touched.
 */

import { describe, expect, it } from 'vitest'
import type { TimelineItem } from '@jojo/service/core/model'
import { DEADLINE_DETAIL, applicationDeadlineOf, isApplicationDeadline } from './deadline'

const item = (id: string, over: Partial<TimelineItem>): TimelineItem => ({
  id,
  title: id,
  date: '2026-11-20',
  allDay: true,
  kind: 'deadline',
  urgency: 'gray',
  applicationIds: ['app1'],
  remind: true,
  ...over,
})

describe('the deadline the application form owns', () => {
  it('is the deadline the application form set', () => {
    const items = [
      item('respond', { detail: 'Offer response due' }),
      item('form', { detail: DEADLINE_DETAIL, date: '2026-12-01' }),
    ]
    expect(applicationDeadlineOf(items)?.id).toBe('form')
  })

  it('is not an offer’s respond-by date, nor an interview', () => {
    const items = [
      item('respond', { detail: 'Offer response due' }),
      item('call', { kind: 'interview', detail: DEADLINE_DETAIL }),
    ]
    expect(applicationDeadlineOf(items)).toBeUndefined()
  })

  it('is not a deadline that carries no detail line at all', () => {
    expect(applicationDeadlineOf([item('bare', {})])).toBeUndefined()
    expect(isApplicationDeadline(item('bare', {}))).toBe(false)
  })

  it('is still the form’s when the detail line says more after the sentinel', () => {
    // The seed and a person's own edit write the prefixed form; the rule is a
    // prefix on both sides of the tool boundary (`tools/support.ts`).
    const seeded = item('seeded', { detail: `${DEADLINE_DETAIL} · rolling review` })
    expect(isApplicationDeadline(seeded)).toBe(true)
    expect(applicationDeadlineOf([item('respond', { detail: 'Offer response due' }), seeded])).toBe(
      seeded,
    )
  })
})
