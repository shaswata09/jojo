/**
 * `bucketOf`, and the ordering inside it.
 *
 * It had eleven production call sites across both apps — web's sidebar badge
 * and mobile's tab badge, both Reminders tools, the snooze menu, the dates
 * panel, the item form, the palette and the More screen — and no test at all.
 * Every one of the four mutations below passed the whole 697-test suite, so
 * the branch order that decides whether a finished task reads as overdue was
 * held up by nothing.
 */

import { describe, expect, it } from 'vitest'
import type { TimelineItem } from './model'
import {
  addDays,
  agoLabel,
  bucketOf,
  compareItems,
  daysBetween,
  partsOf,
  remindersOf,
  shortDate,
  urgencyOf,
} from './dates'

const TODAY = '2026-08-18'

/*
 * The cast is load-bearing under `exactOptionalPropertyTypes`. Spreading a
 * `Partial<TimelineItem>` can produce `allDay: undefined`, which that flag
 * treats as a different type from the key being absent, so the spread does not
 * typecheck against `TimelineItem` however complete the base is.
 */
const item = (over: Partial<TimelineItem> = {}): TimelineItem =>
  ({
    id: 'item:t1',
    title: 'Submit to Stripe',
    date: TODAY,
    kind: 'deadline',
    urgency: 'amber',
    remind: true,
    ...over,
  }) as TimelineItem

describe('bucketOf', () => {
  it('reads a date before today as overdue', () => {
    expect(bucketOf(item({ date: '2026-08-17' }), TODAY)).toBe('overdue')
  })

  it('reads today as today, not as upcoming', () => {
    expect(bucketOf(item({ date: TODAY }), TODAY)).toBe('today')
  })

  it('reads a date after today as upcoming', () => {
    expect(bucketOf(item({ date: '2026-08-19' }), TODAY)).toBe('upcoming')
  })

  /**
   * The branch order, and the reason it is first.
   *
   * A completed item is `done` whatever its date says. Checking `overdue`
   * ahead of `completedOn` would mark every task finished after its due date
   * as overdue forever — and the seeded demo has exactly that shape, so the
   * badge would count work the user had already cleared. That is the failure
   * the ordering exists to prevent, and it is why this is asserted with a past
   * date rather than a future one.
   */
  it('calls a completed item done even when its date has passed', () => {
    expect(bucketOf(item({ date: '2026-01-01', completedOn: '2026-01-05' }), TODAY)).toBe('done')
  })

  it('calls a completed item done even when it is due today', () => {
    expect(bucketOf(item({ date: TODAY, completedOn: TODAY }), TODAY)).toBe('done')
  })

  it('calls a completed item done even when it is not due yet', () => {
    expect(bucketOf(item({ date: '2026-12-31', completedOn: TODAY }), TODAY)).toBe('done')
  })

  /**
   * Comparison is lexicographic on 'YYYY-MM-DD', never a Date.
   *
   * `new Date('2026-08-18')` parses as UTC midnight, so west of Greenwich
   * `getDate()` answers the 17th — a date that shifts by one silently. ISO
   * strings sort correctly as text, which is why the boundary below holds in
   * every zone rather than only in the one the test happens to run in.
   */
  it('puts the boundaries on the right side', () => {
    expect(bucketOf(item({ date: '2026-08-17' }), TODAY)).toBe('overdue')
    expect(bucketOf(item({ date: '2026-08-18' }), TODAY)).toBe('today')
    expect(bucketOf(item({ date: '2026-08-19' }), TODAY)).toBe('upcoming')
  })

  it('compares across a month and a year end', () => {
    expect(bucketOf(item({ date: '2026-07-31' }), '2026-08-01')).toBe('overdue')
    expect(bucketOf(item({ date: '2027-01-01' }), '2026-12-31')).toBe('upcoming')
  })
})

describe('remindersOf', () => {
  /*
   * The Vault's reminders list, and the decision it records.
   *
   * The Vault's other three lists — links, files, snippets — are newest-added
   * first. Reminders are deliberately NOT, and these tests exist so that
   * "finish the job" does not quietly become a regression later.
   *
   * The reasoning is in `remindersOf`. The measurement behind it: sorting these
   * by id descending — which is genuinely "last added", and is exactly what
   * snippets correctly do — renders on the seeded data as exact
   * reverse-chronological inside every bucket, because the timeline fixtures
   * are authored in ascending due-date order and the seed mints ids in fixture
   * order. It put the reminder due in two days at the bottom of Upcoming, under
   * one due in a month, and the least-overdue row at the top of Overdue.
   */
  const remind = (id: string, date: string) => item({ id, date, remind: true })

  it('keeps only reminders', () => {
    const out = remindersOf([
      remind('b', '2026-09-01'),
      item({ id: 'a', date: '2026-09-02', remind: false }),
    ])
    expect(out.map((i) => i.id)).toEqual(['b'])
  })

  it('hands back what it was given, in the order it was given', () => {
    /*
     * The source is the `timeline` projection, already sorted by `compareItems`
     * — date, then all-day, then start time. Re-sorting here would be a second
     * copy of that rule and a second chance to disagree with the calendar about
     * what "next" means.
     */
    const source = [
      remind('id-1', '2026-09-01'),
      remind('id-2', '2026-09-05'),
      remind('id-3', '2026-09-10'),
    ]
    expect(remindersOf(source).map((i) => i.id)).toEqual(['id-1', 'id-2', 'id-3'])
  })

  it('does not put the newest-added on top, which is the deliberate part', () => {
    /*
     * The ids here say the opposite of the dates: `id-3` was written last and is
     * due FIRST. Newest-added-first would lead with it. Due-date order does not,
     * and that is the choice — a reminder's meaning is its date, the rows are
     * grouped by that date, and every row prints it.
     *
     * Written as an explicit refusal rather than left implicit, because
     * "Reminders are the odd one out in the Vault" reads like an oversight and
     * is not one.
     */
    const source = [
      remind('id-3', '2026-09-01'),
      remind('id-1', '2026-09-05'),
      remind('id-2', '2026-09-10'),
    ]
    const out = remindersOf(source).map((i) => i.id)
    expect(out).toEqual(['id-3', 'id-1', 'id-2'])
    const newestAddedFirst = [...source].sort((a, b) => b.id.localeCompare(a.id)).map((i) => i.id)
    expect(out).not.toEqual(newestAddedFirst)
  })

  it('does not reorder what it was given', () => {
    // `.sort` mutates, and the timeline array is shared with the calendar, the
    // week strip and every dated rail. Sorting it in place would reorder all of
    // them from under a list that only meant to reorder itself.
    const source = [remind('b', '2026-09-05'), remind('a', '2026-09-01')]
    remindersOf(source)
    expect(source.map((i) => i.id)).toEqual(['b', 'a'])
  })

  it('is empty for a timeline with no reminders in it', () => {
    expect(remindersOf([item({ remind: false })])).toEqual([])
  })
})

/**
 * The order every dated list is in: the calendar's day list, "next up" and the
 * reminders panel all read a timeline sorted by this. Nothing called it — the
 * all-day rule could be turned upside down with every suite green.
 */
describe('compareItems', () => {
  const sorted = (items: readonly TimelineItem[]) =>
    [...items].sort(compareItems).map((i) => i.title)

  it('puts an all-day item above the timed ones on the same date, then by start time', () => {
    const deadline = item({ title: 'Deadline', allDay: true })
    const morning = item({ title: 'Call at 9', allDay: false, startMins: 9 * 60 })
    const afternoon = item({ title: 'Panel at 2', allDay: false, startMins: 14 * 60 })
    const expected = ['Deadline', 'Call at 9', 'Panel at 2']
    // Every starting order, so the answer cannot be the order they arrived in.
    expect(sorted([deadline, morning, afternoon])).toEqual(expected)
    expect(sorted([deadline, afternoon, morning])).toEqual(expected)
    expect(sorted([morning, deadline, afternoon])).toEqual(expected)
    expect(sorted([morning, afternoon, deadline])).toEqual(expected)
    expect(sorted([afternoon, deadline, morning])).toEqual(expected)
    expect(sorted([afternoon, morning, deadline])).toEqual(expected)
  })

  it('says so in both directions, whichever side the all-day item is on', () => {
    const deadline = item({ allDay: true })
    const call = item({ allDay: false, startMins: 9 * 60 })
    expect(compareItems(deadline, call)).toBeLessThan(0)
    expect(compareItems(call, deadline)).toBeGreaterThan(0)
  })

  it('puts an all-day item first even above one that starts at midnight', () => {
    const deadline = item({ title: 'Deadline', allDay: true })
    const midnight = item({ title: 'Midnight', allDay: false, startMins: 0 })
    expect(sorted([midnight, deadline])).toEqual(['Deadline', 'Midnight'])
  })

  it('puts an all-day item first even when it still carries a start time', () => {
    // A timed item switched to all-day can keep the hour it had. The hour is
    // not what places it: without the all-day rule it would sort by 15:00.
    const deadline = item({ title: 'Deadline', allDay: true, startMins: 15 * 60 })
    const morning = item({ title: 'Call at 9', allDay: false, startMins: 9 * 60 })
    expect(sorted([morning, deadline])).toEqual(['Deadline', 'Call at 9'])
    expect(sorted([deadline, morning])).toEqual(['Deadline', 'Call at 9'])
  })

  it('orders by date before anything else', () => {
    // A late call today still comes before tomorrow's all-day deadline, and
    // before a call tomorrow that starts earlier in the day.
    const lateToday = item({
      title: 'Today 17:00',
      date: '2026-08-18',
      allDay: false,
      startMins: 17 * 60,
    })
    const allDayTomorrow = item({ title: 'Tomorrow, all day', date: '2026-08-19', allDay: true })
    const earlyTomorrow = item({
      title: 'Tomorrow 08:00',
      date: '2026-08-19',
      allDay: false,
      startMins: 8 * 60,
    })
    const expected = ['Today 17:00', 'Tomorrow, all day', 'Tomorrow 08:00']
    expect(sorted([earlyTomorrow, allDayTomorrow, lateToday])).toEqual(expected)
    expect(sorted([allDayTomorrow, lateToday, earlyTomorrow])).toEqual(expected)
    expect(compareItems(lateToday, allDayTomorrow)).toBeLessThan(0)
    expect(compareItems(allDayTomorrow, lateToday)).toBeGreaterThan(0)
  })

  it('orders dates across a month and a year, not by day number', () => {
    const titles = sorted([
      item({ title: 'January 2027', date: '2027-01-02', allDay: true }),
      item({ title: 'September 30', date: '2026-09-30', allDay: true }),
      item({ title: 'October 1', date: '2026-10-01', allDay: true }),
    ])
    expect(titles).toEqual(['September 30', 'October 1', 'January 2027'])
  })

  it('reads a timed item with no start time as the first of the timed ones', () => {
    const unset = item({ title: 'No time yet', allDay: false })
    const morning = item({ title: 'Call at 9', allDay: false, startMins: 9 * 60 })
    expect(sorted([morning, unset])).toEqual(['No time yet', 'Call at 9'])
  })

  it('calls two all-day items on one date level, so a stable sort keeps their order', () => {
    const first = item({ title: 'First', allDay: true })
    const second = item({ title: 'Second', allDay: true })
    expect(compareItems(first, second)).toBe(0)
    expect(sorted([first, second])).toEqual(['First', 'Second'])
    expect(sorted([second, first])).toEqual(['Second', 'First'])
  })
})

describe('urgencyOf', () => {
  const today = '2026-10-22'

  it('is overdue from the day after, and only then', () => {
    expect(urgencyOf({ date: '2026-10-21' }, today)).toBe('overdue')
    expect(urgencyOf({ date: '2026-09-01' }, today)).toBe('overdue')
  })

  it('is soon for today and tomorrow — the next 48 hours', () => {
    expect(urgencyOf({ date: '2026-10-22' }, today)).toBe('soon')
    expect(urgencyOf({ date: '2026-10-23' }, today)).toBe('soon')
    expect(urgencyOf({ date: '2026-10-24' }, today)).toBe('later')
  })

  it('is done once ticked off, even when the date has passed', () => {
    // A deadline met last week is not a missed one.
    expect(urgencyOf({ date: '2026-10-01', completedOn: '2026-09-30' }, today)).toBe('done')
  })
})

/**
 * An Instant where a date was expected.
 *
 * `ISODate` and `Instant` are both plain strings, so nothing stops a timestamp
 * reaching these helpers — the phone's "last used" line passes one. Splitting
 * on '-' read the day as `Number('11T09:30:00.000Z')` and printed "Nov NaN".
 */
describe('date helpers given an Instant', () => {
  const instant = '2026-11-11T09:30:00.000Z'

  it('reads the date part', () => {
    expect(partsOf(instant)).toEqual({ y: 2026, m: 11, d: 11 })
    expect(shortDate(instant)).toBe('Nov 11')
    expect(daysBetween('2026-11-10', instant)).toBe(1)
    expect(daysBetween(instant, '2026-11-14')).toBe(3)
    expect(addDays(instant, 1)).toBe('2026-11-12')
    expect(agoLabel(instant, '2026-11-13')).toBe('2 days ago')
  })

  it('still reads a plain date, padded or not', () => {
    expect(shortDate('2026-11-05')).toBe('Nov 5')
    expect(partsOf('2026-1-5')).toEqual({ y: 2026, m: 1, d: 5 })
  })

  it('fails visibly, not plausibly, on something that is not a date', () => {
    expect(Number.isNaN(daysBetween('yesterday', '2026-11-11'))).toBe(true)
  })
})
