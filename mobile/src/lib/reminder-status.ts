import { useSyncExternalStore } from 'react'
import type { SyncResult } from '@/lib/reminder-notifications'

/**
 * What the last reminder re-plan found, for the Settings panel, and the way to
 * ask for a re-plan now (Q364). Kept apart from `ReminderScheduler`, which
 * publishes into it, so that component file exports a component and nothing else.
 */

let status: SyncResult | null = null
const listeners = new Set<() => void>()

export function publishReminderStatus(next: SyncResult): void {
  status = next
  for (const listener of listeners) listener()
}

/** What the last re-plan found. Null until one has run. */
export function useReminderStatus(): SyncResult | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => status,
  )
}

let replanNow: (() => void) | null = null

/** Set by the mounted scheduler. */
export function setReplan(run: (() => void) | null): void {
  replanNow = run
}

/** Asks the mounted scheduler to re-plan now (the Settings switch, the end of first run). */
export function replanReminders(): void {
  replanNow?.()
}
