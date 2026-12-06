import type { ReactElement } from 'react'
import type { SyncResult } from '@/lib/reminder-notifications'

/**
 * Exact times, where the phone has no such thing (Q365): nothing.
 *
 * iOS shows every scheduled notification at its minute, so there is nothing to
 * report and nothing to allow. The Android app gets `ExactTimesRow.android.tsx`
 * instead; this file is what the iOS app is built with.
 */
export function ExactTimesRow(_: { status: SyncResult | null }): ReactElement | null {
  return null
}
