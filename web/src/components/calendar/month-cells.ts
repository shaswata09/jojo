/**
 * The cells of the Calendar's month grid: leading blanks, the day numbers,
 * trailing blanks.
 *
 * Leading blanks so the 1st lands on its weekday, the days, then enough
 * trailing blanks to finish the week. Both ends render as real (empty) cells:
 * October 2026 starts on a Thursday and ends on a Saturday, and with nothing
 * drawn in those slots the grid lost its top-left and bottom-right corners —
 * MON/TUE/WED headed thin air and the frame read as a rendering fault.
 *
 * This list was built inside `MonthGrid`, which a test cannot mount (D20).
 * With every day number shifted down by one the suite stayed green, and the
 * grid would have shown 0 to 29 for a 30-day month. `month-cells.test.ts` runs
 * it against `buildMonth` for whole years.
 */
import type { CalendarMonth } from '@jojo/service/core/calendar'

/** Null for a blank cell, otherwise the day of the month it shows. */
export function monthCells(month: Pick<CalendarMonth, 'startsOn' | 'days'>): (number | null)[] {
  const trailing = (7 - ((month.startsOn + month.days) % 7)) % 7
  return [
    ...Array.from({ length: month.startsOn }, () => null),
    ...Array.from({ length: month.days }, (_, i) => i + 1),
    ...Array.from({ length: trailing }, () => null),
  ]
}
