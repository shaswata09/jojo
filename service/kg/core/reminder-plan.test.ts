/**
 * The notices the timeline calls for (Q364). Every suite runs in
 * America/Chicago (Q361), so "09:00" below is Chicago's 09:00 and the daylight-
 * saving cases are real.
 */
import { describe, expect, it } from 'vitest'
import type { TimelineItem } from './model-timeline'
import { NOTICE_DEFAULTS, localInstant, noticesFor } from './reminder-plan'

const item = (over: Partial<TimelineItem> & Pick<TimelineItem, 'id' | 'date'>): TimelineItem => ({
  title: `Item ${over.id}`,
  allDay: over.startMins === undefined,
  kind: 'follow-up',
  urgency: 'gray',
  applicationIds: [],
  remind: false,
  ...over,
})

/** 08:00 on 10 December 2026, Chicago. */
const NOW = localInstant('2026-12-10', 8 * 60)
const at = (day: string, hh: number, mm = 0) => localInstant(day, hh * 60 + mm)

describe('a reminder', () => {
  it('goes off at its own time on its day', () => {
    const [notice] = noticesFor(
      [item({ id: 'r', date: '2026-12-12', startMins: 14 * 60 + 30, remind: true })],
      { now: NOW },
    )
    expect(notice).toMatchObject({
      kind: 'reminder',
      itemId: 'r',
      time: '14:30',
      at: at('2026-12-12', 14, 30),
    })
  })

  it('goes off at nine on its day when it is all-day', () => {
    const [notice] = noticesFor([item({ id: 'r', date: '2026-12-12', remind: true })], { now: NOW })
    expect(notice).toMatchObject({ kind: 'reminder', time: null, at: at('2026-12-12', 9) })
  })

  it('is not a notice when its reminder is switched off', () => {
    expect(
      noticesFor([item({ id: 'e', date: '2026-12-12', kind: 'interview' })], { now: NOW }),
    ).toEqual([])
  })

  it('is not a notice once it is done', () => {
    const done = item({ id: 'r', date: '2026-12-12', remind: true, completedOn: '2026-12-09' })
    expect(noticesFor([done], { now: NOW })).toEqual([])
  })

  it('is still handed over for a while after its moment, so a late or missed one gets posted', () => {
    // The device posts a due notice once and remembers it; this is how a 9:00
    // notice Android is still holding back at 9:20 reaches the person.
    const earlier = item({ id: 'r', date: '2026-12-10', startMins: 7 * 60, remind: true })
    expect(noticesFor([earlier], { now: NOW }).map((n) => n.itemId)).toEqual(['r'])
  })

  it('is not handed over once its moment is more than twelve hours past', () => {
    const stale = item({ id: 'r', date: '2026-12-09', startMins: 19 * 60, remind: true })
    expect(noticesFor([stale], { now: NOW })).toEqual([])
  })

  it('carries the local day and minute it was worked out from, for a change of time zone', () => {
    const [notice] = noticesFor(
      [item({ id: 'r', date: '2026-12-12', startMins: 14 * 60 + 30, remind: true })],
      {
        now: NOW,
      },
    )
    expect(notice).toMatchObject({ day: '2026-12-12', mins: 14 * 60 + 30 })
  })

  it('skips a date that does not parse, rather than handing over a time that is not one', () => {
    expect(noticesFor([item({ id: 'x', date: 'not-a-day', remind: true })], { now: NOW })).toEqual(
      [],
    )
  })
})

describe("an application's deadline", () => {
  const deadline = item({
    id: 'd',
    date: '2026-12-15',
    kind: 'deadline',
    applicationIds: ['app:1'],
  })

  it('is a notice the morning before and another on the day, though it does not carry `remind`', () => {
    expect(noticesFor([deadline], { now: NOW })).toEqual([
      expect.objectContaining({
        kind: 'deadline-tomorrow',
        at: at('2026-12-14', 9),
        applicationIds: ['app:1'],
      }),
      expect.objectContaining({ kind: 'deadline-today', at: at('2026-12-15', 9) }),
    ])
  })

  it('is two notices, not three, when its reminder is also on', () => {
    expect(noticesFor([{ ...deadline, remind: true }], { now: NOW })).toHaveLength(2)
  })

  it('warns an hour before a timed deadline when that is before nine, not at the deadline itself', () => {
    const early = item({ id: 'd', date: '2026-12-15', kind: 'deadline', startMins: 7 * 60 })
    const today = noticesFor([early], { now: NOW }).find((n) => n.kind === 'deadline-today')
    expect(today?.at).toBe(at('2026-12-15', 6))
    expect(today?.time).toBe('07:00')
  })

  it('leaves a deadline in the small hours to the morning-before notice, rather than waking anybody', () => {
    const midnight = item({ id: 'd', date: '2026-12-15', kind: 'deadline', startMins: 30 })
    expect(noticesFor([midnight], { now: NOW }).map((n) => n.kind)).toEqual(['deadline-tomorrow'])
  })

  it('warns a deadline before seven at six, so its day still gets a warning', () => {
    const dawn = item({ id: 'd', date: '2026-12-15', kind: 'deadline', startMins: 6 * 60 + 45 })
    const today = noticesFor([dawn], { now: NOW }).find((n) => n.kind === 'deadline-today')
    expect(today?.at).toBe(at('2026-12-15', 6))
  })

  it('is nothing once a timed deadline has passed, though its warnings are inside the grace', () => {
    // Closed at eight; at three in the afternoon "Deadline today · 08:00" is
    // news of a door already shut — the phone was off, or it came by transfer.
    const closed = item({ id: 'd', date: '2026-12-10', kind: 'deadline', startMins: 8 * 60 })
    expect(noticesFor([closed], { now: at('2026-12-10', 15) })).toEqual([])
    expect(noticesFor([closed], { now: at('2026-12-10', 7) }).map((n) => n.kind)).toEqual([
      'deadline-today',
    ])
  })

  it('still hands over the morning-before notice that fell due an hour ago', () => {
    const tomorrow = item({ id: 'd', date: '2026-12-11', kind: 'deadline' })
    expect(noticesFor([tomorrow], { now: at('2026-12-10', 10) }).map((n) => n.kind)).toEqual([
      'deadline-tomorrow',
      'deadline-today',
    ])
  })

  it('is notified the day it arrives when that is after nine, as by a transfer at ten', () => {
    // Due at five today, arriving at ten: the 9:00 day-of notice is an hour
    // past and still handed over, so the device posts it at once.
    const dueToday = item({ id: 'd', date: '2026-12-10', kind: 'deadline', startMins: 17 * 60 })
    const notices = noticesFor([dueToday], { now: at('2026-12-10', 10) })
    expect(notices.map((n) => n.kind)).toEqual(['deadline-today'])
    expect(notices[0]?.at).toBe(at('2026-12-10', 9))
  })

  it('is not a notice once the application is past Draft and its deadline is ticked done', () => {
    expect(noticesFor([{ ...deadline, completedOn: '2026-12-09' }], { now: NOW })).toEqual([])
  })

  it('says "the day before" across a month and a year boundary', () => {
    const newYear = item({ id: 'd', date: '2027-01-01', kind: 'deadline' })
    expect(noticesFor([newYear], { now: NOW })[0]?.at).toBe(at('2026-12-31', 9))
  })
})

describe('the list handed to the device', () => {
  it('is in the order the notices go off', () => {
    const items = [
      item({ id: 'late', date: '2026-12-20', remind: true }),
      item({ id: 'soon', date: '2026-12-11', remind: true }),
      item({ id: 'd', date: '2026-12-15', kind: 'deadline' }),
    ]
    expect(noticesFor(items, { now: NOW }).map((n) => n.key)).toEqual([
      'soon#reminder',
      'd#deadline-tomorrow',
      'd#deadline-today',
      'late#reminder',
    ])
  })

  it('keys each notice by its item and kind, so a re-plan replaces rather than repeats', () => {
    const first = noticesFor([item({ id: 'r', date: '2026-12-12', remind: true })], { now: NOW })
    const moved = noticesFor([item({ id: 'r', date: '2026-12-13', remind: true })], { now: NOW })
    expect(moved[0]?.key).toBe(first[0]?.key)
    expect(moved[0]?.at).not.toBe(first[0]?.at)
  })

  it('stops at the horizon', () => {
    const far = item({ id: 'far', date: '2027-03-01', remind: true })
    expect(noticesFor([far], { now: NOW })).toEqual([])
    expect(noticesFor([far], { now: NOW, horizonDays: 120 })).toHaveLength(1)
  })

  it('keeps the earliest when there are more than the limit', () => {
    const many = Array.from({ length: 70 }, (_, i) =>
      item({
        id: `r${String(i).padStart(2, '0')}`,
        date: '2026-12-11',
        startMins: 9 * 60 + i,
        remind: true,
      }),
    )
    const kept = noticesFor(many, { now: NOW })
    expect(kept).toHaveLength(NOTICE_DEFAULTS.limit)
    expect(kept.at(-1)?.itemId).toBe('r49')
  })
})

describe('local time', () => {
  it('is nine on the clock on both sides of a daylight-saving change', () => {
    // Chicago leaves daylight time on 1 November 2026: the hour after the
    // change is 25 hours from the hour before it, and nine is still nine.
    const before = localInstant('2026-10-31', 9 * 60)
    const after = localInstant('2026-11-01', 9 * 60)
    expect((after - before) / 3_600_000).toBe(25)
    expect(new Date(after).getHours()).toBe(9)
  })
})
