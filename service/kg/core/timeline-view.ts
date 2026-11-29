/**
 * L1 — how a dated item READS, with nothing in it that is a colour or an icon.
 *
 * What kind of thing it is called, and how close its date is. Four surfaces ask
 * — the dashboard's week, the glance calendar, the Calendar page and the Vault's
 * reminders — and a fifth on the phone asks the same two questions of the same
 * records.
 *
 * It came out of `src/lib/timeline-visuals.ts`, which is the web app, and which
 * the phone was told to keep in step by copying the file across. What stayed up
 * there is the half that names a renderer — a lucide icon per kind, a Tailwind
 * class per mark — and this is the half that does not. That is the same cut
 * `kg/react/toast.ts` and `src/lib/toast-context.ts` already make.
 *
 * `today` is a parameter, never a module constant. No module under `kg` may
 * import `TODAY` (D26) — the day arrives through `KgProvider`'s `now`, and a
 * mark measured against the fixtures' October in 2027 is a red dot the user
 * cannot explain. Taking it as an argument is also what makes this `core` rather
 * than `react`: nothing here needs a provider, or a hook, or `@/data`.
 */

import { addDays, daysBetween } from './dates'
import type { ISODate, TimelineItem, TimelineKind } from './model'

/**
 * How each kind reads in a legend, a chip or a filter.
 *
 * Held as a full `Record<TimelineKind, string>` rather than derived, so adding a
 * kind to the union is a compile error here rather than an `undefined` printed
 * where a word should be. Insertion order is legend order and is read as such by
 * `TIMELINE_KINDS`.
 */
export const KIND_LABEL: Record<TimelineKind, string> = {
  deadline: 'Deadline',
  interview: 'Interview',
  visit: 'Visit',
  call: 'Call',
  prep: 'Prep',
  admin: 'Admin',
  'follow-up': 'Follow-up',
}

/**
 * Every kind, in the order a legend lists them.
 *
 * Derived from `KIND_LABEL` because that map is the one a platform cannot opt
 * out of: the web's icon map and a phone's would each be a second list to keep
 * in step, and this used to be keyed off the web's icons for exactly that reason
 * — which meant a shared legend order depended on a lucide import.
 */
export const TIMELINE_KINDS = Object.keys(KIND_LABEL) as TimelineKind[]

/**
 * How close a date is, and the only thing on any surface allowed to carry
 * colour: red is past due and nothing else, amber is inside 48 hours and
 * nothing else.
 *
 * This rule had four copies — `Calendar.tsx`, `GlancePanel.tsx`,
 * `OwedThisWeek.tsx` and `lib/priority.ts` — each spelling the same two
 * thresholds against its own union: `'overdue' | 'soon' | 'none'` twice,
 * `'red' | 'amber' | 'gray'` once, and a fourth that also had to say what a
 * completed item looks like. Four copies of a threshold is how the dashboard and
 * the calendar came to disagree about what "overdue" meant, so there is one copy
 * now and the surfaces differ only in the classes they hang off it.
 */
export type DateMark = 'overdue' | 'soon' | 'none'

/** A `DateMark` plus the one state a date cannot tell you about. */
export type Mark = DateMark | 'done'

export function dateMarkOn(today: string, iso: string): DateMark {
  const gap = daysBetween(today, iso)
  if (gap < 0) return 'overdue'
  // Today and tomorrow are the only two days amber may claim.
  return gap <= 1 ? 'soon' : 'none'
}

/**
 * `done` is checked first and outranked by nothing: a finished item is not past
 * due, whatever its date says. Without that the calendar kept a ticked-off
 * reminder's red dot on screen under a toast saying the thing was done.
 *
 * Takes the two fields it reads rather than the whole item, so a caller holding
 * a projection or a draft can ask without constructing one.
 */
export function markOn(today: string, item: Pick<TimelineItem, 'date' | 'completedOn'>): Mark {
  if (item.completedOn) return 'done'
  return dateMarkOn(today, item.date)
}

/**
 * The seven days "Owed this week" covers: `day` first, then the six after it.
 *
 * The week starts on the day asked about, not on a Monday or a Sunday — the
 * panel is "the next seven days", and both apps draw cell 0 as today. Dates
 * only: a weekday's NAME is a locale's business, and the two apps answer it
 * differently (the browser asks `Intl`, the phone reads its own catalog), so
 * each puts its label on these and this module carries no words.
 */
export function weekDays(day: ISODate): ISODate[] {
  return Array.from({ length: 7 }, (_, i) => addDays(day, i))
}

/** The four groups of "Owed this week", in the order both panels list them. */
export type OwedGroupId = 'overdue' | 'today' | 'tomorrow' | 'rest'

export type OwedWeek<T> = {
  /** Overdue, today, tomorrow, rest — always four, empty ones included. */
  groups: { id: OwedGroupId; items: T[] }[]
  /** Open items past the end of the week, which the panels show folded away. */
  later: T[]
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
 * What "Owed this week" is a list OF: the four groups, what falls past the
 * week, and the three counts in the hint.
 *
 * The rule had two copies — a pure function on the phone
 * (`mobile/src/lib/owed-week.ts`) and a `useMemo` body inside the web's
 * `OwedThisWeek.tsx`, where no test could reach it. The phone's copy was lifted
 * out of a screen for exactly that reason, after two defects shipped inside it
 * (its header has both); the web's stayed in the unassertable position. They
 * were compared line by line before this was written and agreed on every case,
 * so this is one rule moved, not two reconciled:
 *
 *  - open means no `completedOn`; a completed item is in no group and not in
 *    `later`, whatever its date;
 *  - overdue is strictly before `day`; `day` itself is today's, never overdue;
 *  - the week ends six days after `day`, inclusive; the seventh day on is `later`;
 *  - within a group the items keep the order they arrived in — nothing is
 *    sorted here, so a caller's order is the order on screen.
 *
 * Group IDS, no labels: the two apps keep their words in different catalogs,
 * and each maps an id to its own key. `all` is every timeline item including
 * completed ones — `doneToday` needs them, and every other line filters them
 * out first. Generic over the item so a caller holding a projection can ask
 * without constructing a whole `TimelineItem`, as `markOn` does.
 *
 * The day is a parameter and never read from a clock, for the reason at the
 * head of this file — which is also what lets a test turn midnight by hand.
 */
export function owedWeek<T extends Pick<TimelineItem, 'date' | 'completedOn'>>(
  all: readonly T[],
  day: ISODate,
): OwedWeek<T> {
  const nextDay = addDays(day, 1)
  const endOfWeek = addDays(day, 6)

  const openItems = all.filter((i) => !i.completedOn)
  const overdue = openItems.filter((i) => i.date < day)
  const today = openItems.filter((i) => i.date === day)
  const tomorrow = openItems.filter((i) => i.date === nextDay)
  const rest = openItems.filter((i) => i.date > nextDay && i.date <= endOfWeek)

  return {
    groups: [
      { id: 'overdue', items: overdue },
      { id: 'today', items: today },
      { id: 'tomorrow', items: tomorrow },
      { id: 'rest', items: rest },
    ],
    later: openItems.filter((i) => i.date > endOfWeek),
    doneToday: all.filter((i) => i.completedOn === day).length,
    overdueCount: overdue.length,
    dueCount: today.length + tomorrow.length + rest.length,
  }
}
