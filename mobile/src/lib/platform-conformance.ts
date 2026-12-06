/**
 * Each platform file holds to the types of the base it replaces (Q365).
 *
 * TypeScript resolves `@/lib/reminder-device` to the base file only, so on its
 * own it never compares `reminder-device.ios.ts` with it: a platform file could
 * export the right names with the wrong shapes — a component wanting a prop the
 * shared screen never passes — and every check would stay green until a phone
 * ran it. Each line below fails to COMPILE unless the platform module can stand
 * wherever its base is used.
 *
 * Type-only: nothing here reaches a bundle (`import type` is erased), which is
 * why this is the one file allowed to name platform files by their platform —
 * `platform-files.test.ts` exempts it, and requires every platform file to be
 * listed here.
 */
import type * as ExactTimesRow from '@/components/settings/ExactTimesRow'
import type * as ExactTimesRowAndroid from '@/components/settings/ExactTimesRow.android'
import type * as NotificationLaunch from '@/lib/notification-launch'
import type * as NotificationLaunchIos from '@/lib/notification-launch.ios'
import type * as ReminderDevice from '@/lib/reminder-device'
import type * as ReminderDeviceAndroid from '@/lib/reminder-device.android'
import type * as ReminderDeviceIos from '@/lib/reminder-device.ios'

/** Compiles only when `Platform` can be used wherever `Base` is. */
type Stands<Platform extends Base, Base> = [Platform, Base]

export type PlatformConformance = [
  Stands<typeof ReminderDeviceAndroid, typeof ReminderDevice>,
  Stands<typeof ReminderDeviceIos, typeof ReminderDevice>,
  Stands<typeof NotificationLaunchIos, typeof NotificationLaunch>,
  Stands<typeof ExactTimesRowAndroid, typeof ExactTimesRow>,
]
