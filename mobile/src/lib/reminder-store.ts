/**
 * Where the reminder switch and "already asked" are kept (Q364): AsyncStorage,
 * on this phone only — the same on Android and iOS. Not in the backup, on
 * purpose: see `reminder-notifications.ts`.
 */
import AsyncStorage from '@react-native-async-storage/async-storage'
import type { ReminderStore } from '@/lib/reminder-notifications'

export const reminderStore: ReminderStore = {
  read: (key) => AsyncStorage.getItem(key),
  write: (key, value) => AsyncStorage.setItem(key, value),
}
