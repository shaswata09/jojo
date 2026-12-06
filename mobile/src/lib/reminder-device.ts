/**
 * The reminder port where the phone has none of its own (Q365).
 *
 * Metro picks a platform's own file over this one — `reminder-device.android.ts`
 * in the Android app, `reminder-device.ios.ts` in the iOS app — so a phone
 * bundle never contains this file, and neither phone's bundle contains the
 * other's. It is what TypeScript and the tests resolve `@/lib/reminder-device`
 * to, and what a platform with no notification module yet would get: nothing
 * available, every call a no-op, and Settings saying so.
 *
 * All three files export the same names with the same type; the platform-file
 * test (`platform-files.test.ts`) holds them to it.
 */
import type { ReminderPort } from '@/lib/reminder-notifications'

export const reminderPort: ReminderPort = {
  available: false,
  replace: () => Promise.resolve(0),
  canNotify: () => Promise.resolve(false),
  request: () => Promise.resolve('unavailable'),
  openSettings: () => {},
}
