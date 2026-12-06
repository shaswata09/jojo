/**
 * Reminder and deadline notifications on the phone (Q364).
 *
 * `service/kg/core/reminder-plan.ts` says which notices the timeline calls for.
 * This turns them into what the device is handed — words in the person's
 * language and a link back to the record — decides when to ask for permission,
 * and hands the device the whole list, replacing what it had. Everything that
 * touches React Native or the native module comes in through `ReminderPort`, so
 * every decision here runs in a test.
 *
 * ## One logic, two phones
 *
 * This file and the plan are the WHOLE of what reminders decide, and both
 * phones run them unchanged. What differs is only the port: Metro bundles
 * `reminder-device.android.ts` into the Android app and `reminder-device.ios.ts`
 * into the iOS app, and neither bundle contains the other's file
 * (`scripts/platform-bundles.mjs` proves it in CI). A capability one phone has
 * and the other does not — Android's "exact times" — is an optional member of
 * the port, present only in that phone's file, so the other phone has nothing
 * to switch off at run time.
 *
 * ## When the app asks
 *
 * Once, the first time there is something to remind about — a deadline typed
 * in, a reminder switched on, or a transfer that brought a computer's deadlines
 * across — and only after first-run has finished, so the system's question does
 * not land on top of jojo's own. Never at launch with nothing to say. A person
 * who says no is not asked again; Settings shows that notifications are off and
 * opens the system page where it can be changed.
 *
 * ## Off means off
 *
 * The Settings switch turned off cancels everything scheduled. The decision
 * lives on the phone, not in the backup: a computer has no notifications to
 * turn on, and a transfer must not switch them back on behind someone's back.
 */

import type { Application } from '@jojo/service/core/model'
import type { TimelineItem } from '@jojo/service/core/model-timeline'
import { noticesFor, type PlannedNotice } from '@jojo/service/core/reminder-plan'

/** What the device gets for one notice. */
export type DeviceNotice = {
  key: string
  at: number
  title: string
  body: string
  url: string
  /** The local day and minute `at` came from, for a change of time zone. */
  day: string
  mins: number
}

/** What a permission request answered. */
export type Permission = 'granted' | 'denied' | 'blocked' | 'unavailable'

/** The native side, injected. */
export type ReminderPort = {
  /** False where the module is not built (iOS today, tests, a web view). */
  available: boolean
  replace: (notices: readonly DeviceNotice[], channelName: string) => Promise<number>
  canNotify: () => Promise<boolean>
  /** Asks the system. Resolves without asking where nothing needs asking (Android 12). */
  request: () => Promise<Permission>
  openSettings: () => void
  /**
   * ANDROID ONLY: whether alarms go off at the minute, or may be held up to an
   * hour ("Alarms & reminders"). Absent where every notification is on time —
   * iOS — and then there is nothing to report and nothing to offer.
   */
  exactTimes?: {
    allowed: () => Promise<boolean>
    /** The system page that allows exact times. */
    openSettings: () => void
  }
}

/** The two answers kept on this phone. */
export type ReminderStore = {
  read: (key: string) => Promise<string | null>
  write: (key: string, value: string) => Promise<void>
}

export const REMINDER_KEYS = {
  /** 'on' | 'off'; absent means on — the person asked for reminders by making them. */
  enabled: 'jojo/reminders/enabled',
  /** Set once the system has answered the question, whatever it answered. */
  asked: 'jojo/reminders/asked',
} as const

type Translate = (key: string, options?: Record<string, unknown>) => string

/** The record a notice opens: the application it is about, or the calendar. */
export function linkFor(notice: PlannedNotice): string {
  const [first] = notice.applicationIds
  return first ? `jojo://application/${encodeURIComponent(first)}` : 'jojo://calendar'
}

/**
 * The words on a notice. The title is the item's own; the line under it says
 * what kind of nudge it is, the time when it has one, and the application it is
 * about — unless the title already is that application, which an application's
 * deadline's title is.
 */
export function noticeText(
  notice: PlannedNotice,
  applications: ReadonlyMap<string, Pick<Application, 'org' | 'role'>>,
  t: Translate,
): DeviceNotice {
  const parts = [
    notice.kind === 'reminder'
      ? t('reminders.notice.reminder')
      : notice.kind === 'deadline-tomorrow'
        ? t('reminders.notice.deadlineTomorrow')
        : t('reminders.notice.deadlineToday'),
  ]
  if (notice.time !== null) parts.push(notice.time)
  const [first] = notice.applicationIds
  const app = first === undefined ? undefined : applications.get(first)
  if (app) {
    // Employer and role, whichever are there: an application with no employer
    // is "Postdoc", not " — Postdoc".
    const name = [app.org, app.role]
      .map((part) => part.trim())
      .filter(Boolean)
      .join(' — ')
    if (name !== '' && name !== notice.title.trim()) parts.push(name)
  }
  return {
    key: notice.key,
    at: notice.at,
    title: notice.title,
    body: parts.join(' · '),
    url: linkFor(notice),
    day: notice.day,
    mins: notice.mins,
  }
}

/** Whether the system should be asked now. */
export function shouldAsk(state: {
  notices: number
  enabled: boolean
  asked: boolean
  firstRunDone: boolean
}): boolean {
  return state.notices > 0 && state.enabled && !state.asked && state.firstRunDone
}

export async function remindersEnabled(store: ReminderStore): Promise<boolean> {
  return (await store.read(REMINDER_KEYS.enabled)) !== 'off'
}

export type SyncResult =
  | { state: 'unavailable' }
  | { state: 'off' }
  | { state: 'blocked'; planned: number }
  | { state: 'scheduled'; planned: number; next: DeviceNotice | null; exact: boolean }

/**
 * Plans, asks when it is time to, and replaces the device's schedule.
 *
 * Handed over even when the system says notifications are off, on purpose. On
 * Android the alarms cost nothing and the receiver checks again when one goes
 * off, so a person who turns notifications back on in system settings gets the
 * reminders still ahead without opening jojo. iOS refuses to hold them while
 * notifications are off; there the re-plan when jojo comes back to the front —
 * from the settings page, say — hands them over again.
 */
export async function syncReminders(input: {
  port: ReminderPort
  store: ReminderStore
  items: readonly TimelineItem[]
  applications: readonly Application[]
  now: number
  t: Translate
  firstRunDone: boolean
}): Promise<SyncResult> {
  const { port, store, t } = input
  if (!port.available) return { state: 'unavailable' }
  const channel = t('reminders.channel')
  if (!(await remindersEnabled(store))) {
    await port.replace([], channel)
    return { state: 'off' }
  }
  const names = new Map(input.applications.map((a) => [a.id, a]))
  const notices = noticesFor(input.items, { now: input.now }).map((n) => noticeText(n, names, t))

  const asked = (await store.read(REMINDER_KEYS.asked)) !== null
  if (
    shouldAsk({ notices: notices.length, enabled: true, asked, firstRunDone: input.firstRunDone })
  ) {
    await askOnce(port, store, input.now)
  }

  await port.replace(notices, channel)
  // What is still to come, for Settings: the list also carries notices that
  // fell due in the last hours, which the device posts at once (see the plan).
  const ahead = notices.filter((n) => n.at > input.now)
  // Blocked once the system has been asked and said no, whether or not
  // anything is planned: Settings is where the way back is. Before it has been
  // asked there is nothing to report — Android 13 reads "not allowed" then too.
  const askedNow = (await store.read(REMINDER_KEYS.asked)) !== null
  if (askedNow && !(await port.canNotify())) return { state: 'blocked', planned: ahead.length }
  return {
    state: 'scheduled',
    planned: ahead.length,
    next: ahead[0] ?? null,
    // On time unless the phone has a way to be late and is using it.
    exact: port.exactTimes ? await port.exactTimes.allowed() : true,
  }
}

/** The Settings switch. Turning it on asks the system if it never has been. */
export async function setRemindersEnabled(
  on: boolean,
  port: ReminderPort,
  store: ReminderStore,
  now: number,
): Promise<void> {
  await store.write(REMINDER_KEYS.enabled, on ? 'on' : 'off')
  if (!on) return
  if ((await store.read(REMINDER_KEYS.asked)) === null) await askOnce(port, store, now)
}

/**
 * Asks the system, and remembers that it was asked only once it ANSWERED. A
 * question nobody answered — jojo swiped away, or killed, with it on screen —
 * leaves the system still undecided; remembering it anyway made every later
 * launch report "turned off" and never ask again, and on iOS the settings page
 * has no notifications switch until the app has had its answer.
 */
async function askOnce(port: ReminderPort, store: ReminderStore, now: number): Promise<void> {
  await port.request()
  await store.write(REMINDER_KEYS.asked, new Date(now).toISOString())
}
