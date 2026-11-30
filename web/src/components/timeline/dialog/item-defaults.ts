import type { Stage, TimelineKind } from '@jojo/service/core/model'

/**
 * What a reminder about an application at this stage almost always is.
 *
 * The old default was `admin` for every mode and every context, and `admin` is
 * the one kind no panel in the app looks for. So the canonical journey — "remind
 * me to chase them" — filed a record that never reached *Follow-ups due*, the
 * panel written for exactly that sentence. Waiting on someone else is a
 * follow-up; work that is yours to do is prep; a decision you owe is admin.
 */
export const REMINDER_KIND_FOR_STAGE: Record<Stage, TimelineKind> = {
  draft: 'prep',
  submitted: 'follow-up',
  screen: 'follow-up',
  interview: 'prep',
  offer: 'admin',
  closed: 'admin',
}

/** The same question for a dated event: what actually happens on the day. */
export const EVENT_KIND_FOR_STAGE: Record<Stage, TimelineKind> = {
  draft: 'deadline',
  submitted: 'deadline',
  screen: 'call',
  interview: 'interview',
  offer: 'deadline',
  closed: 'admin',
}

export const DEFAULT_START_MINS = 9 * 60
export const DEFAULT_DURATION_MINS = 30

const pad = (n: number) => String(n).padStart(2, '0')

/** 'HH:MM', the only value an `<input type="time">` accepts. */
export const clockValue = (mins: number) => `${pad(Math.floor(mins / 60) % 24)}:${pad(mins % 60)}`

/** Back to minutes from midnight. Undefined for a cleared input, never NaN. */
export function minutesOf(value: string): number | undefined {
  const [h, m] = value.split(':')
  const mins = Number(h) * 60 + Number(m)
  return Number.isFinite(mins) ? mins : undefined
}

/** What the dialog holds when Save is pressed, past its two required fields. */
export type ItemFields = {
  /** Trimmed, and known not to be empty. */
  title: string
  detail: string
  note: string
  date: string
  /** The all-day switch. */
  allDay: boolean
  /** The time input's own value: 'HH:MM', or '' once cleared. */
  time: string
  duration: number
  kind: TimelineKind
  applicationIds: string[]
  remind: boolean
}

/**
 * The record a saved dialog writes, built from what its fields hold.
 *
 * It was built inside `ItemForm`'s submit handler, where no test could run it:
 * with `allDay` inverted the suite stayed green, and a timed item was handed on
 * as all-day while an all-day one was handed on as timed. A function of the
 * fields, so `item-defaults.test.ts` runs it both ways.
 */
export function itemPatch(fields: ItemFields) {
  // An empty time with the switch off is still an all-day item: the model says
  // `startMins` is undefined whenever `allDay`, and half a timed item would
  // render as a blank slot on the hour grid.
  const startMins = fields.allDay ? undefined : minutesOf(fields.time)
  const timed = startMins !== undefined

  return {
    title: fields.title,
    detail: fields.detail.trim() || undefined,
    note: fields.note.trim() || undefined,
    date: fields.date,
    allDay: !timed,
    startMins: timed ? startMins : undefined,
    // Cleared with the time it belonged to, or an all-day item keeps a stale
    // 45-minute span that `timeLabel` prints the moment the switch goes back.
    durationMins: timed ? fields.duration : undefined,
    kind: fields.kind,
    applicationIds: fields.applicationIds,
    remind: fields.remind,
    // `status`, `when`, `daysLeft` and `urgency` are deliberately absent:
    // `bucketOf` and `whenLabel` derive the first three from the date, and
    // every surface that paints a colour now derives that from the date too.
    // Storing them is how one deadline ended up with five copies that
    // disagreed. New items take the store's `gray`; an edit leaves whatever
    // the seed set, since nothing reads it.
  }
}
