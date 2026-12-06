/**
 * The reminder port on Android (Q364): the `JojoReminders` native module
 * (`android/app/src/main/java/dev/jojo/tracker/reminders/`) and Android 13's
 * notification permission.
 *
 * Only the Android app's bundle contains this file (Metro's platform
 * extensions; `scripts/platform-bundles.mjs` checks the bundles). It is where
 * Android's one extra capability lives — exact times — so the iOS app has no
 * code for it at all.
 */
import { NativeModules, PermissionsAndroid, Platform } from 'react-native'
import type { DeviceNotice, Permission, ReminderPort } from '@/lib/reminder-notifications'

/** `RemindersModule.kt`'s `@ReactMethod`s, as the module names them. */
type Native = {
  replace: (notices: readonly DeviceNotice[], channelName: string) => Promise<number>
  canNotify: () => Promise<boolean>
  openSettings: () => void
  exact: () => Promise<boolean>
  openExactSettings: () => void
}

const native = (NativeModules as { JojoReminders?: Native }).JojoReminders

/** Android 13 (API 33) is where showing a notification became a runtime permission. */
const NEEDS_RUNTIME_PERMISSION = Number(Platform.Version) >= 33

async function request(): Promise<Permission> {
  if (!native) return 'unavailable'
  if (!NEEDS_RUNTIME_PERMISSION) return (await native.canNotify()) ? 'granted' : 'blocked'
  const answer = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS)
  if (answer === PermissionsAndroid.RESULTS.GRANTED) return 'granted'
  if (answer === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) return 'blocked'
  return 'denied'
}

export const reminderPort: ReminderPort = {
  available: native !== undefined,
  replace: (notices, channelName) => native?.replace(notices, channelName) ?? Promise.resolve(0),
  canNotify: () => native?.canNotify() ?? Promise.resolve(false),
  request,
  openSettings: () => native?.openSettings(),
  exactTimes: {
    allowed: () => native?.exact() ?? Promise.resolve(false),
    openSettings: () => native?.openExactSettings(),
  },
}
