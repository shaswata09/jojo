/**
 * Which device notifications the timeline calls for, and when (Q364).
 *
 * Pure: it is handed the items and the current instant, and answers the full
 * list of notices that should be waiting on the device. The phone hands the
 * list to the operating system, replacing whatever was scheduled before, every
 * time the records change — an edit, a completion, a transfer that brought a
 * whole computer's deadlines in — so there is no bookkeeping of "already
 * scheduled" to drift out of step with the records.
 *
 * ## What gets a notice
 *
 * - A **reminder** — any item with `remind` on, whatever its kind — at its
 *   start time, or at `morningMins` on its day when it is all-day. One notice.
 * - A **deadline** — kind `deadline`, which is what an application's own
 *   deadline is, and those carry `remind: false` — twice: the morning before
 *   ("due tomorrow") and on the day ("due today"), at `morningMins` or at its
 *   own time if that is earlier. A deadline with `remind` on is still a
 *   deadline: two notices, not three.
 * - Nothing that is done (`completedOn`) and nothing past `horizonDays` from now.
 * - A notice whose moment passed less than `graceMs` ago IS in the list. The
 *   device posts a due notice once and remembers it, so this is how a 9:00
 *   notice Android is still holding back at 9:20 gets shown when the app is
 *   opened, and how a deadline due today that arrives by transfer at ten is
 *   notified at all. Done or deleted, it leaves the list and is never posted.
 *
 * A timed deadline's day-of warning is an hour before it, or at `morningMins`
 * if that is earlier — never at the deadline itself, when it is too late to act —
 * and never before six in the morning: a 06:45 deadline is warned at six, and
 * one at six or earlier is left to the notice the morning before rather than
 * waking anybody. Once a timed deadline has passed it has no notices at all.
 *
 * ## The cap
 *
 * `limit` keeps the earliest notices and drops the rest. iOS refuses to hold
 * more than 64 pending notifications per app, and nobody needs to be told about
 * the 65th thing; the list is re-planned on every change and every launch, so a
 * notice that was dropped today is scheduled once the earlier ones have fired.
 *
 * Local time: the day and minutes are read in the device's own zone, the way
 * every date on screen is.
 */

import type { TimelineItem } from './model-timeline'

export type NoticeKind = 'reminder' | 'deadline-tomorrow' | 'deadline-today'

export type PlannedNotice = {
  /** Stable for one item and one kind of notice, so a re-plan replaces in place. */
  key: string
  /** Epoch milliseconds. */
  at: number
  kind: NoticeKind
  itemId: string
  title: string
  /** `HH:MM` when the item has a time, so the text can say it; otherwise null. */
  time: string | null
  applicationIds: readonly string[]
  /**
   * The local day and minute `at` was worked out from, so the device can work
   * it out again if the phone changes time zone before the app is next opened.
   */
  day: string
  mins: number
}

export type PlanOptions = {
  /** The current instant, epoch milliseconds. */
  now: number
  /** How far ahead to schedule. */
  horizonDays?: number
  /** The most notices to hand the device. */
  limit?: number
  /** When an all-day notice goes off, in minutes after local midnight. */
  morningMins?: number
  /** How long after its moment a notice not yet done is still handed over. */
  graceMs?: number
}

export const NOTICE_DEFAULTS = {
  horizonDays: 60,
  limit: 50,
  morningMins: 9 * 60,
  graceMs: 12 * 60 * 60 * 1000,
} as const

/** The earliest a day-of deadline warning goes off: six in the morning. */
const EARLIEST_MINS = 6 * 60

/** Epoch milliseconds for a local day (`YYYY-MM-DD`) and minutes after its midnight. */
export function localInstant(day: string, mins: number): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  // Hours past 23 would roll into the next day, so they never reach here: every
  // caller passes minutes within one day.
  return new Date(y, m - 1, d, Math.floor(mins / 60), mins % 60).getTime()
}

/** The local day before `day`, through the calendar rather than by subtracting 24 hours. */
function dayBefore(day: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  const prior = new Date(y, m - 1, d - 1)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${String(prior.getFullYear())}-${pad(prior.getMonth() + 1)}-${pad(prior.getDate())}`
}

/**
 * When the day-of warning for a deadline goes off: `morning`, or an hour before
 * a timed deadline if that is earlier — but not before six. A deadline before
 * seven is warned at six, or at its own time if it is earlier still; one at or
 * before six gets none on the day, and the morning-before notice stands alone.
 */
function onTheDay(startMins: number | undefined, morning: number): number | null {
  if (startMins === undefined) return morning
  if (startMins <= EARLIEST_MINS) return null
  return Math.min(morning, Math.max(EARLIEST_MINS, startMins - 60))
}

const clock = (mins: number) =>
  `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`

export function noticesFor(items: readonly TimelineItem[], options: PlanOptions): PlannedNotice[] {
  const horizonDays = options.horizonDays ?? NOTICE_DEFAULTS.horizonDays
  const limit = options.limit ?? NOTICE_DEFAULTS.limit
  const morning = options.morningMins ?? NOTICE_DEFAULTS.morningMins
  const grace = options.graceMs ?? NOTICE_DEFAULTS.graceMs
  const { now } = options
  const until = now + horizonDays * 24 * 60 * 60 * 1000

  const notices: PlannedNotice[] = []
  const add = (item: TimelineItem, kind: NoticeKind, day: string, mins: number | null) => {
    if (mins === null) return
    const at = localInstant(day, mins)
    // A date that does not parse is NaN, which every comparison below lets
    // through; it is a row no tool would have written, and it is skipped.
    if (!Number.isFinite(at) || at <= now - grace || at > until) return
    notices.push({
      key: `${item.id}#${kind}`,
      at,
      kind,
      itemId: item.id,
      title: item.title,
      time: item.startMins === undefined ? null : clock(item.startMins),
      applicationIds: item.applicationIds,
      day,
      mins,
    })
  }

  for (const item of items) {
    if (item.completedOn) continue
    if (item.kind === 'deadline') {
      // A timed deadline that has passed is nothing to warn about, though its
      // warnings are still inside the grace: "Deadline today · 08:00" at three
      // in the afternoon is news of a door already shut.
      if (item.startMins !== undefined && localInstant(item.date, item.startMins) <= now) continue
      add(item, 'deadline-tomorrow', dayBefore(item.date), morning)
      add(item, 'deadline-today', item.date, onTheDay(item.startMins, morning))
    } else if (item.remind) {
      add(item, 'reminder', item.date, item.startMins ?? morning)
    }
  }

  // Code-unit order for the tie, not `localeCompare`: the order must not depend
  // on the device's language.
  const byKey = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
  return notices.sort((a, b) => a.at - b.at || byKey(a.key, b.key)).slice(0, limit)
}
