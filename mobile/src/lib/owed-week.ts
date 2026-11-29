/**
 * What "Owed this week" is a list OF, lifted out of the panel that draws it.
 *
 * It lived inside `screens/TodayScreen.tsx` as a `useMemo` body, and D20 means
 * no test in this repo may mount a component — so the split that decides
 * whether a reminder reads as overdue or as due tomorrow was, by construction,
 * unassertable. Two defects shipped inside it and the audit found both:
 *
 *  - `dueCount` read `tomorrow.length`, where `tomorrow` was a module-level
 *    FUNCTION `() => addDays(TODAY, 1)` sitting one keystroke from the list of
 *    items. A function's `length` is its arity, 0, so the hint under the title
 *    counted today and the rest of the week and silently skipped tomorrow —
 *    "2 due" over four rows the user could count for themselves. Both sides are
 *    numbers, so `tsc` had nothing to say.
 *  - the week strip was `useMemo(..., [])` and the groups `useMemo(..., [all])`,
 *    while the day they measure against is a live binding that advances inside
 *    `now()` (`lib/today.ts`). A React Native process keeps one JS context for
 *    days, so past midnight the strip still drew yesterday as today while the
 *    rows beside it had moved.
 *
 * Both are now expressible as an assertion, which is the whole reason this file
 * exists: `owed-week.test.ts` fails on either mutation. The day is a PARAMETER
 * here and is never read from a clock, so a test can turn midnight by hand.
 *
 * THE RULE ITSELF IS NOT HERE ANY MORE. The split and the seven dates are
 * `owedWeek` and `weekDays` in `@jojo/service/core/timeline-view`, which the
 * web's panel reads too — it had the same rule in a `useMemo`, in exactly the
 * position this file was written to get out of. What stays is what is the
 * phone's own: the words. Group labels and weekday names come from this app's
 * catalog (the browser asks `Intl` for its weekdays), so this module puts them
 * on what core returns and decides nothing about which item goes where.
 */

import { partsOf } from '@jojo/service/core/dates'
import { owedWeek as owedWeekOf, weekDays } from '@jojo/service/core/timeline-view'
import { i18next } from '@/i18n/i18n'
import type { ISODate, TimelineItem } from '@jojo/service/core/model'
import type { OwedGroupId } from '@jojo/service/core/timeline-view'

const WEEKDAY_SHORT = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

/**
 * The catalog key for each group's heading.
 *
 * A full `Record` over core's ids, so a fifth group is a compile error here
 * rather than a heading that prints its own key.
 */
const GROUP_LABEL: Record<OwedGroupId, string> = {
  overdue: 'messages:owed.overdue',
  today: 'messages:owed.today',
  tomorrow: 'messages:owed.tomorrow',
  rest: 'messages:owed.rest',
}

/** One cell of the seven-day strip. */
export type WeekCell = { iso: ISODate; day: number; label: string }

export type OwedGroup = { id: string; label: string; items: TimelineItem[] }

export type OwedWeek = {
  /** Overdue, today, tomorrow, rest — always four, empty ones included. */
  groups: OwedGroup[]
  /** Open items past the end of the week, which the panel shows folded away. */
  later: TimelineItem[]
  doneToday: number
  overdueCount: number
  /**
   * Today plus tomorrow plus the rest of the week — NOT the overdue ones, which
   * the hint counts separately ("3 overdue · 4 due"). Adding them here would
   * report each overdue item twice on the one line that exists to save the user
   * counting the rows themselves.
   */
  dueCount: number
}

/**
 * Seven days starting at `day` — the strip, with `day` itself first.
 *
 * The panel draws cell 0 as today (`isToday = i === 0`), so this function's
 * first element and the caller's idea of the day have to be the same value.
 * Passing it in rather than reading `TODAY` here is what makes that true even
 * when the clock turns between two lines of one render.
 */
export function weekStrip(day: ISODate): WeekCell[] {
  return weekDays(day).map((iso) => {
    const { y, m, d } = partsOf(iso)
    // `new Date(y, m - 1, d)` is arithmetic over parts already in hand, not a
    // clock read: local midnight of a date this function was given.
    return {
      iso,
      day: d,
      label: i18next.t(
        `messages:weekday.${WEEKDAY_SHORT[new Date(y, m - 1, d).getDay()] ?? 'sun'}`,
      ),
    }
  })
}

/**
 * The four groups, what falls past the week, and the three counts in the hint.
 *
 * `all` is every timeline item including completed ones — `doneToday` needs
 * them, and core's rule filters them out of everything else. This adds each
 * group's heading and changes nothing about what is in it.
 */
export function owedWeek(all: readonly TimelineItem[], day: ISODate): OwedWeek {
  const owed = owedWeekOf(all, day)
  return {
    ...owed,
    groups: owed.groups.map((group) => ({ ...group, label: i18next.t(GROUP_LABEL[group.id]) })),
  }
}
