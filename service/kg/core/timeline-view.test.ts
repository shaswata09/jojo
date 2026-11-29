/**
 * The date→colour rule, against a day that is written down.
 *
 * `lib/timeline-visuals.test.ts` tests the same two thresholds through the web
 * binding, which reads the wall clock and therefore has to build its dates from
 * it. This one pins the day instead — which is the point of `today` being an
 * argument, and it is the version a phone or an Electron shell can run without
 * a `src/lib` in the tree at all.
 */

import { describe, expect, it } from 'vitest'
import { KIND_LABEL, TIMELINE_KINDS, dateMarkOn, markOn, owedWeek, weekDays } from './timeline-view'

const TODAY = '2026-08-15'

describe('dateMarkOn', () => {
  it('calls anything before the given day overdue', () => {
    expect(dateMarkOn(TODAY, '2026-08-14')).toBe('overdue')
    expect(dateMarkOn(TODAY, '2025-12-31')).toBe('overdue')
  })

  /** "Inside 48 hours" is today and tomorrow, and nothing else may be amber. */
  it('gives amber to today and tomorrow only', () => {
    expect(dateMarkOn(TODAY, '2026-08-15')).toBe('soon')
    expect(dateMarkOn(TODAY, '2026-08-16')).toBe('soon')
    expect(dateMarkOn(TODAY, '2026-08-17')).toBe('none')
  })

  // Across a month and a year end, because the gap is whole days rather than a
  // string comparison and the two boundaries are where that stops being obvious.
  it('counts across a month and a year boundary', () => {
    expect(dateMarkOn('2026-08-31', '2026-09-01')).toBe('soon')
    expect(dateMarkOn('2026-12-31', '2027-01-01')).toBe('soon')
    expect(dateMarkOn('2027-01-01', '2026-12-31')).toBe('overdue')
  })
})

describe('markOn', () => {
  /**
   * `done` outranks the date and is checked first. Without that the calendar
   * kept a ticked-off reminder's red dot on screen under a toast saying the
   * thing was done.
   */
  it('reads done before it reads the date', () => {
    expect(markOn(TODAY, { date: '2026-08-10' })).toBe('overdue')
    expect(markOn(TODAY, { date: '2026-08-10', completedOn: '2026-08-10' })).toBe('done')
    expect(markOn(TODAY, { date: '2026-08-24', completedOn: TODAY })).toBe('done')
  })

  /** `completedOn: null` is how an item is reopened — not a completion. */
  it('treats a null completion as not done', () => {
    expect(markOn(TODAY, { date: '2026-08-14', completedOn: null })).toBe('overdue')
  })
})

describe('the kind vocabulary', () => {
  /**
   * Legend order, which several surfaces read positionally. Pinned because it
   * used to be `Object.keys(KIND_ICON)` and moving the derivation to
   * `KIND_LABEL` had to not reorder it.
   */
  it('lists every kind in legend order', () => {
    expect(TIMELINE_KINDS).toEqual([
      'deadline',
      'interview',
      'visit',
      'call',
      'prep',
      'admin',
      'follow-up',
    ])
  })

  it('names every kind it lists', () => {
    for (const kind of TIMELINE_KINDS) expect(KIND_LABEL[kind]).toBeTruthy()
  })
})

/**
 * "Owed this week", which both apps now read from here.
 *
 * The phone's `lib/owed-week.test.ts` still runs against its wrapper and holds
 * the two defects that shipped there. These are the same rule stated at the
 * edges — the first and last day of each group — because the web's copy sat in
 * a `useMemo` with no test at all, and an off-by-one at an edge is the mutation
 * a fixture with one item per group cannot see.
 */
describe('the week "Owed this week" covers', () => {
  const DAY = '2026-10-12'

  it('starts on the day it was given and runs seven days', () => {
    expect(weekDays(DAY)).toEqual([
      '2026-10-12',
      '2026-10-13',
      '2026-10-14',
      '2026-10-15',
      '2026-10-16',
      '2026-10-17',
      '2026-10-18',
    ])
  })

  it('crosses a month and a year end by the calendar', () => {
    expect(weekDays('2026-12-29').slice(2, 5)).toEqual(['2026-12-31', '2027-01-01', '2027-01-02'])
  })
})

describe('the groups of "Owed this week"', () => {
  const DAY = '2026-10-12'
  const item = (id: string, date: string, completedOn?: string | null) => ({
    id,
    date,
    ...(completedOn === undefined ? {} : { completedOn }),
  })
  const idsOf = (items: { id: string }[]) => items.map((i) => i.id)

  // One item on each side of every boundary the rule draws.
  const WORLD = [
    item('long-ago', '2025-12-31'),
    item('yesterday', '2026-10-11'),
    item('today', '2026-10-12'),
    item('tomorrow', '2026-10-13'),
    item('day-after', '2026-10-14'),
    item('last-day', '2026-10-18'),
    item('first-later', '2026-10-19'),
    item('far', '2027-01-05'),
  ]

  it('lists overdue, today, tomorrow and the rest, in that order, empty ones included', () => {
    expect(owedWeek([], DAY).groups).toEqual([
      { id: 'overdue', items: [] },
      { id: 'today', items: [] },
      { id: 'tomorrow', items: [] },
      { id: 'rest', items: [] },
    ])
  })

  it('files each item on the right side of every boundary', () => {
    const owed = owedWeek(WORLD, DAY)
    expect(owed.groups.map((g) => [g.id, idsOf(g.items)])).toEqual([
      ['overdue', ['long-ago', 'yesterday']],
      ['today', ['today']],
      ['tomorrow', ['tomorrow']],
      ['rest', ['day-after', 'last-day']],
    ])
    expect(idsOf(owed.later)).toEqual(['first-later', 'far'])
  })

  it('counts what is due without the overdue, which the hint reports separately', () => {
    const owed = owedWeek(WORLD, DAY)
    expect(owed.overdueCount).toBe(2)
    expect(owed.dueCount).toBe(4)
  })

  it('keeps the order the items arrived in', () => {
    const jumbled = [item('b', '2026-10-15'), item('a', '2026-10-14'), item('c', '2026-10-11')]
    const owed = owedWeek([...jumbled, item('d', '2026-10-10')], DAY)
    expect(idsOf(owed.groups[3]?.items ?? [])).toEqual(['b', 'a'])
    expect(idsOf(owed.groups[0]?.items ?? [])).toEqual(['c', 'd'])
  })

  it('leaves a completed item out of every group and counts it only on its day', () => {
    const done = [
      item('done-today', '2026-10-11', DAY),
      item('done-earlier', '2026-10-13', '2026-10-10'),
      item('done-late', '2026-10-25', DAY),
    ]
    const owed = owedWeek([...WORLD, ...done], DAY)
    const shown = idsOf([...owed.groups.flatMap((g) => g.items), ...owed.later])
    expect(shown).toEqual(idsOf(WORLD))
    expect(owed.doneToday).toBe(2)
    expect(owedWeek([...WORLD, ...done], '2026-10-10').doneToday).toBe(1)
  })

  /** `completedOn: null` is how an item is reopened — it is owed again. */
  it('treats a null completion as open', () => {
    const owed = owedWeek([item('reopened', DAY, null)], DAY)
    expect(idsOf(owed.groups[1]?.items ?? [])).toEqual(['reopened'])
    expect(owed.doneToday).toBe(0)
  })

  it('re-files everything when only the day moves', () => {
    const owed = owedWeek(WORLD, '2026-10-13')
    expect(owed.groups.map((g) => [g.id, idsOf(g.items)])).toEqual([
      ['overdue', ['long-ago', 'yesterday', 'today']],
      ['today', ['tomorrow']],
      ['tomorrow', ['day-after']],
      ['rest', ['last-day', 'first-later']],
    ])
    expect(idsOf(owed.later)).toEqual(['far'])
  })
})
