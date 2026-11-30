/**
 * `buildMonth`, which every month grid in both apps is laid out from.
 *
 * The dashboard's glance card, the Calendar page, the phone's calendar and its
 * date picker all take `days` and `startsOn` from here and draw `startsOn`
 * blank cells before the 1st. No test in any workspace called it: dropping the
 * Monday-first shift, which moves every date one weekday column, passed all
 * three suites, and so did matching the "today" marker by month without the
 * year — the regression the comment above `buildMonth` says already happened
 * once.
 *
 * Clock-free throughout: every year, month and "today" below is an argument.
 * The weekdays are checked against dates anyone can look up, and against a
 * second weekday formula that never touches `Date`, so the test cannot agree
 * with the code by sharing its mistake.
 */

import { describe, expect, it } from 'vitest'
import { MONTH_LABELS, WEEKDAYS, buildMonth } from './calendar'
import type { CalendarMonth } from './calendar'

/**
 * The cells a grid draws for a month, the way both apps build them: `startsOn`
 * blanks, the days, then blanks out to a whole week (`MonthGrid.tsx`,
 * `CalendarScreen.tsx`).
 */
function cellsOf(month: CalendarMonth): (number | null)[] {
  const trailing = (7 - ((month.startsOn + month.days) % 7)) % 7
  return [
    ...Array.from({ length: month.startsOn }, () => null),
    ...Array.from({ length: month.days }, (_, i) => i + 1),
    ...Array.from({ length: trailing }, () => null),
  ]
}

/** The header a day number sits under in that grid. */
const columnOf = (month: CalendarMonth, day: number) => WEEKDAYS[cellsOf(month).indexOf(day) % 7]

const leading = (month: CalendarMonth) => cellsOf(month).findIndex((cell) => cell !== null)
const trailing = (month: CalendarMonth) => {
  const cells = cellsOf(month)
  return cells.length - 1 - cells.lastIndexOf(month.days)
}

const isLeap = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
const DAYS_IN = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

/**
 * Sakamoto's weekday formula, re-based to Monday = 0. Integer arithmetic on the
 * year, month and day alone — no `Date`, so no shared week-start convention.
 */
function mondayFirstWeekday(year: number, month: number, day: number): number {
  const offsets = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4]
  const y = month < 3 ? year - 1 : year
  const sundayFirst =
    (y +
      Math.floor(y / 4) -
      Math.floor(y / 100) +
      Math.floor(y / 400) +
      (offsets[month - 1] ?? 0) +
      day) %
    7
  return (sundayFirst + 6) % 7
}

describe('the weekday column the 1st lands in', () => {
  it('is column 0 for a month that starts on a Monday', () => {
    // 1 June 2026 and 1 February 2027 are both Mondays.
    expect(buildMonth(2026, 6).startsOn).toBe(0)
    expect(buildMonth(2027, 2).startsOn).toBe(0)
  })

  it('is the last column for a month that starts on a Sunday', () => {
    // 1 November 2026 is a Sunday: six blanks, then the 1st at the end of the row.
    expect(buildMonth(2026, 11).startsOn).toBe(6)
    expect(buildMonth(2026, 3).startsOn).toBe(6)
  })

  it('counts from Monday for a month that starts midweek', () => {
    // 1 October 2026 is a Thursday, 1 July 2026 a Wednesday.
    expect(buildMonth(2026, 10).startsOn).toBe(3)
    expect(buildMonth(2026, 7).startsOn).toBe(2)
  })

  it('reaches every one of the seven columns across 2026', () => {
    // June Mon · September Tue · April Wed · January Thu · May Fri · August Sat · February Sun.
    const months = [6, 9, 4, 1, 5, 8, 2]
    expect(months.map((month) => buildMonth(2026, month).startsOn)).toEqual([0, 1, 2, 3, 4, 5, 6])
  })

  it('always names a column the grid has', () => {
    for (let month = 1; month <= 12; month += 1) {
      const { startsOn } = buildMonth(2026, month)
      expect(Number.isInteger(startsOn)).toBe(true)
      expect(startsOn).toBeGreaterThanOrEqual(0)
      expect(startsOn).toBeLessThan(WEEKDAYS.length)
    }
  })

  it('agrees with a weekday worked out without Date, for every month from 1990 to 2060', () => {
    for (let year = 1990; year <= 2060; year += 1) {
      for (let month = 1; month <= 12; month += 1) {
        expect(buildMonth(year, month).startsOn, `${year}-${month}`).toBe(
          mondayFirstWeekday(year, month, 1),
        )
      }
    }
  })
})

describe('where a known date is drawn', () => {
  it('puts a date under the weekday it really falls on', () => {
    expect(WEEKDAYS).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
    // 29 November 2026 is a Sunday; 12 October 2026 a Monday.
    expect(columnOf(buildMonth(2026, 11), 29)).toBe('Sun')
    expect(columnOf(buildMonth(2026, 10), 12)).toBe('Mon')
    // 25 December 2026 is a Friday; 4 July 2026 a Saturday; 1 January 2000 a Saturday.
    expect(columnOf(buildMonth(2026, 12), 25)).toBe('Fri')
    expect(columnOf(buildMonth(2026, 7), 4)).toBe('Sat')
    expect(columnOf(buildMonth(2000, 1), 1)).toBe('Sat')
    // 29 February 2028, the leap day, is a Tuesday.
    expect(columnOf(buildMonth(2028, 2), 29)).toBe('Tue')
  })

  it('puts the 8th, 15th, 22nd and 29th in the same column as the 1st', () => {
    const month = buildMonth(2026, 10)
    for (const day of [1, 8, 15, 22, 29]) expect(columnOf(month, day)).toBe('Thu')
  })
})

describe('the cells a month fills', () => {
  it('fits a 28-day February that starts on a Monday into exactly four weeks', () => {
    const month = buildMonth(2027, 2)
    expect(month.days).toBe(28)
    expect(cellsOf(month)).toHaveLength(28)
    expect(leading(month)).toBe(0)
    expect(trailing(month)).toBe(0)
  })

  it('needs five weeks for a month that starts midweek', () => {
    // October 2026: three blanks, 31 days, one blank.
    const month = buildMonth(2026, 10)
    expect(cellsOf(month)).toHaveLength(35)
    expect(leading(month)).toBe(3)
    expect(trailing(month)).toBe(1)
  })

  it('needs six weeks for a 30- or 31-day month that starts on a Sunday', () => {
    // November 2026: six blanks, 30 days, six blanks.
    const november = buildMonth(2026, 11)
    expect(cellsOf(november)).toHaveLength(42)
    expect(leading(november)).toBe(6)
    expect(trailing(november)).toBe(6)
    // March 2026: six blanks, 31 days, five blanks.
    const march = buildMonth(2026, 3)
    expect(cellsOf(march)).toHaveLength(42)
    expect(leading(march)).toBe(6)
    expect(trailing(march)).toBe(5)
  })

  it('keeps a 28-day February that starts on a Sunday to five weeks', () => {
    // February 2026: six blanks, 28 days, one blank.
    const month = buildMonth(2026, 2)
    expect(cellsOf(month)).toHaveLength(35)
    expect(leading(month)).toBe(6)
    expect(trailing(month)).toBe(1)
  })

  it('always fills whole weeks, with every day once and in order', () => {
    for (let year = 2024; year <= 2030; year += 1) {
      for (let month = 1; month <= 12; month += 1) {
        const built = buildMonth(year, month)
        const cells = cellsOf(built)
        expect(cells.length % 7, `${year}-${month}`).toBe(0)
        expect(leading(built), `${year}-${month}`).toBeLessThan(7)
        expect(trailing(built), `${year}-${month}`).toBeLessThan(7)
        expect(cells.filter((cell) => cell !== null)).toEqual(
          Array.from({ length: built.days }, (_, i) => i + 1),
        )
      }
    }
  })
})

describe('how many days a month has', () => {
  it('counts each month of an ordinary year', () => {
    const counts = Array.from({ length: 12 }, (_, i) => buildMonth(2026, i + 1).days)
    expect(counts).toEqual([31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31])
  })

  it('gives February 29 days in a leap year and 28 otherwise', () => {
    expect(buildMonth(2028, 2).days).toBe(29)
    expect(buildMonth(2024, 2).days).toBe(29)
    expect(buildMonth(2026, 2).days).toBe(28)
    expect(buildMonth(2027, 2).days).toBe(28)
  })

  it('follows the century rule: 2000 was a leap year, 2100 will not be', () => {
    expect(buildMonth(2000, 2).days).toBe(29)
    expect(buildMonth(2100, 2).days).toBe(28)
    expect(buildMonth(1900, 2).days).toBe(28)
  })

  it('starts the month after a leap February one column later than after an ordinary one', () => {
    // 1 February 2028 is a Tuesday and the month has 29 days, so March starts on a Wednesday.
    expect(buildMonth(2028, 2).startsOn).toBe(1)
    expect(buildMonth(2028, 3).startsOn).toBe(2)
    // 1 February 2027 is a Monday and the month has 28 days, so March starts on a Monday too.
    expect(buildMonth(2027, 3).startsOn).toBe(0)
  })

  it('agrees with the calendar rule for every month from 1990 to 2060', () => {
    for (let year = 1990; year <= 2060; year += 1) {
      for (let month = 1; month <= 12; month += 1) {
        const expected = month === 2 && isLeap(year) ? 29 : DAYS_IN[month - 1]
        expect(buildMonth(year, month).days, `${year}-${month}`).toBe(expected)
      }
    }
  })

  it('makes each month start where the one before it ended', () => {
    for (let month = 1; month < 12; month += 1) {
      const here = buildMonth(2026, month)
      expect(buildMonth(2026, month + 1).startsOn, `after month ${month}`).toBe(
        (here.startsOn + here.days) % 7,
      )
    }
    // And across the year boundary: December 2026 into January 2027.
    const december = buildMonth(2026, 12)
    expect(buildMonth(2027, 1).startsOn).toBe((december.startsOn + december.days) % 7)
  })
})

describe('the heading and the month it was asked for', () => {
  it('names each of the twelve months', () => {
    expect(MONTH_LABELS).toHaveLength(12)
    for (let month = 1; month <= 12; month += 1) {
      expect(buildMonth(2026, month).label).toBe(MONTH_LABELS[month - 1])
    }
    expect(buildMonth(2026, 1).label).toBe('January')
    expect(buildMonth(2026, 10).label).toBe('October')
    expect(buildMonth(2026, 12).label).toBe('December')
  })

  it('hands back the year and month it was given', () => {
    expect(buildMonth(2026, 10)).toEqual({
      label: 'October',
      year: 2026,
      month: 10,
      days: 31,
      startsOn: 3,
    })
  })

  it('reads month 0 as the December before, heading and grid together', () => {
    const rolled = buildMonth(2027, 0)
    const december = buildMonth(2026, 12)
    expect(rolled.label).toBe('December')
    expect(rolled.days).toBe(31)
    // 1 December 2026 is a Tuesday.
    expect(rolled.startsOn).toBe(1)
    expect(rolled.startsOn).toBe(december.startsOn)
  })

  it('reads month 13 as the January after, heading and grid together', () => {
    const rolled = buildMonth(2026, 13)
    expect(rolled.label).toBe('January')
    expect(rolled.days).toBe(31)
    // 1 January 2027 is a Friday.
    expect(rolled.startsOn).toBe(4)
  })
})

describe('the today marker', () => {
  const today = { year: 2026, month: 11, day: 29 }

  it('marks today’s day number on the month that holds today', () => {
    expect(buildMonth(2026, 11, today).today).toBe(29)
  })

  it('leaves the same month of another year unmarked', () => {
    // The regression the header describes: the marker sat on the same day in
    // every year the user paged to.
    expect(buildMonth(2027, 11, today)).not.toHaveProperty('today')
    expect(buildMonth(2025, 11, today)).not.toHaveProperty('today')
  })

  it('leaves another month of the same year unmarked', () => {
    expect(buildMonth(2026, 10, today)).not.toHaveProperty('today')
    expect(buildMonth(2026, 12, today)).not.toHaveProperty('today')
  })

  it('marks exactly one month across the years either side', () => {
    const marked: string[] = []
    for (let year = 2025; year <= 2027; year += 1) {
      for (let month = 1; month <= 12; month += 1) {
        if ('today' in buildMonth(year, month, today)) marked.push(`${year}-${month}`)
      }
    }
    expect(marked).toEqual(['2026-11'])
  })

  it('marks nothing when no today is given', () => {
    // What a caller who only wants `days` for a clamp passes.
    expect(buildMonth(2026, 11)).not.toHaveProperty('today')
    expect(buildMonth(2026, 11).today).toBeUndefined()
  })

  it('marks the day it was told, not one it worked out', () => {
    expect(buildMonth(2026, 11, { year: 2026, month: 11, day: 1 }).today).toBe(1)
    expect(buildMonth(2028, 2, { year: 2028, month: 2, day: 29 }).today).toBe(29)
  })

  it('changes nothing else about the month', () => {
    const { today: marker, ...rest } = buildMonth(2026, 11, today)
    expect(marker).toBe(29)
    expect(rest).toEqual(buildMonth(2026, 11))
  })
})
