import type { ReactElement } from 'react'
import { View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/Button'
import { Txt } from '@/components/ui/Text'
import { reminderPort } from '@/lib/reminder-device'
import type { SyncResult } from '@/lib/reminder-notifications'
import { space } from '@/theme/tokens'

/**
 * Android only (Q364): when "Alarms & reminders" is off, Android may hold a
 * reminder up to an hour. Says so, and opens the page that allows exact times.
 * Only the Android app is built with this file — see `ExactTimesRow.tsx`.
 */
export function ExactTimesRow({ status }: { status: SyncResult | null }): ReactElement | null {
  const { t } = useTranslation('components')
  const exactTimes = reminderPort.exactTimes
  if (exactTimes === undefined) return null
  if (status?.state !== 'scheduled' || status.next === null || status.exact) return null
  return (
    <>
      <Txt size="sm" tone="secondary" style={{ marginTop: space[2] }}>
        {t('reminders.status.inexact')}
      </Txt>
      <View style={{ marginTop: space[3], alignItems: 'flex-start' }}>
        <Button
          label={t('reminders.allowExact')}
          variant="outline"
          size="sm"
          onPress={exactTimes.openSettings}
        />
      </View>
    </>
  )
}
