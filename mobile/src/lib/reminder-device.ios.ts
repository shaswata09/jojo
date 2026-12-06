/**
 * The reminder port on iOS (Q365): the `JojoReminders` native module
 * (`ios/jojo/Reminders/`), which asks for permission through
 * UNUserNotificationCenter and hands each notice to iOS to show.
 *
 * Only the iOS app's bundle contains this file. There is no `exactTimes` here:
 * iOS shows every scheduled notification at its minute and has no setting to
 * offer, so the iOS app carries no code for one.
 */
import { NativeModules } from 'react-native'
import type { DeviceNotice, Permission, ReminderPort } from '@/lib/reminder-notifications'

/** The methods `JojoReminders.m` declares. */
type Native = {
  replace: (notices: readonly DeviceNotice[], channelName: string) => Promise<number>
  canNotify: () => Promise<boolean>
  request: () => Promise<Permission>
  openSettings: () => void
}

const native = (NativeModules as { JojoReminders?: Native }).JojoReminders

export const reminderPort: ReminderPort = {
  available: native !== undefined,
  replace: (notices, channelName) => native?.replace(notices, channelName) ?? Promise.resolve(0),
  canNotify: () => native?.canNotify() ?? Promise.resolve(false),
  request: () => native?.request() ?? Promise.resolve('unavailable'),
  openSettings: () => native?.openSettings(),
}
