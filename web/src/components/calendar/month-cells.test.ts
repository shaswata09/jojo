/**
 * The month grid numbers its days from 1 to the month's length, each under
 * its own weekday.
 *
 * The cell list was built inside `MonthGrid`, which cannot be mounted here
 * (D20); a review shifted every day number down by one and nothing failed. It
 * is `monthCells` now, run below on the months `buildMonth` makes, with each
 * day's weekday checked against the platform's own calendar.
 */

import { describe, expect, it } from 'vitest'
import { buildMonth } from '@jojo/service/core/calendar'
import { monthCells } from './month-cells'

/** Two whole years, a leap February among them, and the months the app opens on. */
const MONTHS = [
  ...Array.from({ length: 24 }, (_, i) => ({
    year: 2026 + Math.floor(i / 12),
    month: (i % 12) + 1,
  })),
  { year: 2024, month: 2 },
  { year: 2028, month: 2 },
]

describe('monthCells', () => {
  it('numbers the days 1 to the month’s length, once each, in order', () => {
    for (const { year, month } of MONTHS) {
      const built = buildMonth(year, month)
      const days = monthCells(built).filter((cell) => cell !== null)
      expect(days, `${year}-${month}`).toEqual(Array.from({ length: built.days }, (_, i) => i + 1))
    }
  })

  it('puts every day under its own weekday, weeks starting on Monday', () => {
    for (const { year, month } of MONTHS) {
      const cells = monthCells(buildMonth(year, month))
      cells.forEach((day, i) => {
        if (day === null) return
        const monday0 = (new Date(year, month - 1, day).getDay() + 6) % 7
        expect(i % 7, `${year}-${month}-${day}`).toBe(monday0)
      })
    }
  })

  it('fills whole weeks only, with blanks at the two ends and none between', () => {
    for (const { year, month } of MONTHS) {
      const built = buildMonth(year, month)
      const cells = monthCells(built)
      expect(cells.length % 7, `${year}-${month}`).toBe(0)
      // Never a whole blank week at either end.
      expect(cells.slice(0, 7).some((cell) => cell !== null)).toBe(true)
      expect(cells.slice(-7).some((cell) => cell !== null)).toBe(true)
      const first = cells.indexOf(1)
      const last = cells.indexOf(built.days)
      expect(first).toBe(built.startsOn)
      expect(cells.slice(first, last + 1)).not.toContain(null)
    }
  })

  it('lays October 2026 out from a Thursday to a Saturday, with the corners drawn', () => {
    const cells = monthCells(buildMonth(2026, 10))
    expect(cells.slice(0, 4)).toEqual([null, null, null, 1])
    expect(cells.slice(-2)).toEqual([31, null])
    expect(cells).toHaveLength(35)
  })
})
