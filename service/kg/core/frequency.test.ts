/**
 * The year rollover in `bucketKeys`, which had no test and could not have had
 * one.
 *
 * The arithmetic here — month 13 of 2026 leaning on `isoOf` to normalise, and
 * the quarter index computed as `y * 4 + ceil(m / 3) - 1` — spent two waves as a
 * closure inside a 200-line SVG component that this codebase does not mount in
 * tests (D20). Its own header named writing this file as the task the extraction
 * would unblock. The extraction happened for an unrelated reason (the phone's
 * statistics screen lost the frozen table it used to read), so it is written now.
 *
 * Clock-free throughout: every date below is an argument.
 */

import { describe, expect, it } from 'vitest'
import { addDays } from './dates'
import { MAX_BUCKETS, bucketKey, bucketKeys, bucketLabel, weekStart } from './frequency'

describe('bucketKeys across a year boundary', () => {
  /** The case the arithmetic is written for: `isoOf(2026, 13, 1)` is Jan 2027. */
  it('rolls months over into the next year', () => {
    expect(bucketKeys('2026-11-03', '2027-02-09', 'month')).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ])
  })

  /** `y * 4 + ceil(m / 3) - 1` has to come back out as the right year AND quarter. */
  it('rolls quarters over into the next year', () => {
    expect(bucketKeys('2026-08-01', '2027-05-01', 'quarter')).toEqual([
      '2026-Q3',
      '2026-Q4',
      '2027-Q1',
      '2027-Q2',
    ])
  })

  it('rolls weeks over into the next year', () => {
    // 2026-12-28 is a Monday, so the sequence steps into January by sevens.
    expect(bucketKeys('2026-12-28', '2027-01-11', 'week')).toEqual([
      '2026-12-28',
      '2027-01-04',
      '2027-01-11',
    ])
  })

  /**
   * A gap is a gap. The axis comes from the calendar, not from the records —
   * deriving it from the data is what turns a quiet fortnight into a straight
   * line with nothing to show it was quiet.
   */
  it('emits every bucket between the ends, including empty ones', () => {
    expect(bucketKeys('2026-01-15', '2026-06-15', 'month')).toHaveLength(6)
  })

  it('keeps the RECENT end when there are more buckets than fit', () => {
    const keys = bucketKeys('2020-01-01', '2026-12-01', 'month')
    expect(keys).toHaveLength(MAX_BUCKETS.month)
    expect(keys.at(-1)).toBe('2026-12')
  })

  /** One bucket, not zero: a single-day range still has to draw a frame. */
  it('gives a single day one bucket', () => {
    expect(bucketKeys('2026-10-12', '2026-10-12', 'month')).toEqual(['2026-10'])
  })
})

describe('weekStart', () => {
  /**
   * Sunday reaches back six days rather than none. `getDay()` is Sunday-first
   * and every week in this app starts on Monday, so the off-by-one here would
   * put a Sunday application in the week that had just ended.
   */
  it('takes Sunday back to the Monday before it', () => {
    expect(weekStart('2026-10-18')).toBe('2026-10-12')
  })

  it('leaves a Monday alone', () => {
    expect(weekStart('2026-10-12')).toBe('2026-10-12')
  })

  it('crosses a month boundary backwards', () => {
    expect(weekStart('2026-11-01')).toBe('2026-10-26')
  })
})

describe('bucketKey and bucketLabel agree on what they are keyed by', () => {
  it('pads a single-digit month so the keys sort as strings', () => {
    expect(bucketKey('2026-03-04', 'month')).toBe('2026-03')
  })

  /**
   * The weekly key is the Monday the date falls in — the same string
   * `bucketKeys` puts on the axis. If the two disagreed, every application
   * would be counted under a key no bar has, and the weekly chart would draw
   * a row of zeros.
   */
  it('keys a date by the Monday of its week', () => {
    // 2026-10-15 is a Thursday; its week began on Monday the 12th.
    expect(bucketKey('2026-10-15', 'week')).toBe('2026-10-12')
    expect(bucketKey('2026-10-12', 'week')).toBe('2026-10-12')
    // Sunday the 18th is the last day of that week, not the first of the next.
    expect(bucketKey('2026-10-18', 'week')).toBe('2026-10-12')
    expect(bucketKey('2026-10-19', 'week')).toBe('2026-10-19')
  })

  it('keys a week by the month and year its Monday is in', () => {
    // Friday 1 January 2027 belongs to the week that began on Monday 28 December 2026.
    expect(bucketKey('2027-01-01', 'week')).toBe('2026-12-28')
  })

  it('keys a quarter by its year and number', () => {
    expect(bucketKey('2026-03-31', 'quarter')).toBe('2026-Q1')
    expect(bucketKey('2026-04-01', 'quarter')).toBe('2026-Q2')
    expect(bucketKey('2026-12-31', 'quarter')).toBe('2026-Q4')
  })

  it('files every date in a range under a key the axis has, whatever the period', () => {
    const from = '2026-09-07'
    const to = '2026-11-29'
    for (const period of ['week', 'month', 'quarter'] as const) {
      const axis = bucketKeys(from, to, period)
      for (let day = from; day <= to; day = addDays(day, 1)) {
        expect(axis, `${day} by ${period}`).toContain(bucketKey(day, period))
      }
    }
  })

  it('counts a week of applications into exactly one weekly bar', () => {
    const axis = bucketKeys('2026-10-05', '2026-10-25', 'week')
    expect(axis).toEqual(['2026-10-05', '2026-10-12', '2026-10-19'])
    // Monday to Sunday of the middle week.
    const sent = ['2026-10-12', '2026-10-13', '2026-10-15', '2026-10-17', '2026-10-18']
    const counts = axis.map((key) => sent.filter((day) => bucketKey(day, 'week') === key).length)
    expect(counts).toEqual([0, 5, 0])
  })

  it('labels a week by the day it starts', () => {
    expect(bucketLabel(bucketKey('2026-10-15', 'week'), 'week')).toBe('Oct 12')
  })

  it('labels a month with its name alone', () => {
    expect(bucketLabel('2026-03', 'month')).toBe('Mar')
  })

  it('labels a quarter with its year', () => {
    expect(bucketLabel(bucketKey('2026-08-01', 'quarter'), 'quarter')).toBe('Q3 2026')
  })

  it('gives every quarter on the widest axis its own label', () => {
    // Eight quarters is two years. Without the year, 'Q3' came round twice on one
    // axis and the chart's bars, keyed by label, collided.
    const keys = bucketKeys('2024-01-01', '2026-11-14', 'quarter')
    expect(keys).toHaveLength(MAX_BUCKETS.quarter)
    const labels = keys.map((k) => bucketLabel(k, 'quarter'))
    expect(new Set(labels).size).toBe(labels.length)
  })

  it('gives every month and week on the widest axis its own label', () => {
    for (const period of ['month', 'week'] as const) {
      const labels = bucketKeys('2024-01-01', '2026-11-14', period).map((k) =>
        bucketLabel(k, period),
      )
      expect(new Set(labels).size).toBe(labels.length)
    }
  })
})
