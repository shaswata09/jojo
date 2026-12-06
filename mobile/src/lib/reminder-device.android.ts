/**
 * The real `ReminderPort` and `ReminderStore` (Q364): the `JojoReminders`
 * native module, Android's notification permission, and AsyncStorage.
 *
 * Android only for now. The module is `android/app/src/main/java/dev/jojo/
 * tracker/reminders/`; iOS has no counterpart yet, so there `available` is
 * false and every reminder function returns without doing anything. Nothing
 * on screen promises an iOS notification: the Settings panel says so.
 */
import AsyncStorage from '@react-native-async-storage/async-storage'
import { NativeModules, PermissionsAndroid, Platform } from 'react-native'
import type {
  DeviceNotice,
  Permission,
  ReminderPort,
  ReminderStore,
} from '@/lib/reminder-notifications'

type Native = {
  replace: (notices: readonly DeviceNotice[], channelName: string) => Promise<number>
  pending: () => Promise<{ key: string; at: number }[]>
  canNotify: () => Promise<boolean>
  openSettings: () => void
  exact: () => Promise<boolean>
  openExactSettings: () => void
}

const native = (NativeModules as { JojoReminders?: Native }).JojoReminders

/** Android 13 (API 33) is where showing a notification became a runtime permission. */
const NEEDS_RUNTIME_PERMISSION = Platform.OS === 'android' && Number(Platform.Version) >= 33

async function request(): Promise<Permission> {
  if (!native) return 'unavailable'
  if (!NEEDS_RUNTIME_PERMISSION) return (await native.canNotify()) ? 'granted' : 'blocked'
  const answer = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS)
  if (answer === PermissionsAndroid.RESULTS.GRANTED) return 'granted'
  if (answer === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) return 'blocked'
  return 'denied'
}

export const reminderPort: ReminderPort = {
  available: Platform.OS === 'android' && native !== undefined,
  replace: (notices, channelName) => native?.replace(notices, channelName) ?? Promise.resolve(0),
  canNotify: () => native?.canNotify() ?? Promise.resolve(false),
  request,
  openSettings: () => native?.openSettings(),
  exact: () => native?.exact() ?? Promise.resolve(false),
  openExactSettings: () => native?.openExactSettings(),
}

export const reminderStore: ReminderStore = {
  read: (key) => AsyncStorage.getItem(key),
  write: (key, value) => AsyncStorage.setItem(key, value),
}
