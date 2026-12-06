import { useEffect, useState } from 'react'
import { View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { intlLocale } from '@jojo/service/core/intl-locale'
import { Button } from '@/components/ui/Button'
import { SettingRow, Toggle } from '@/components/ui/Field'
import { Panel, PanelTitle } from '@/components/ui/Surface'
import { Txt } from '@/components/ui/Text'
import { reminderPort, reminderStore } from '@/lib/reminder-device'
import { remindersEnabled, setRemindersEnabled } from '@/lib/reminder-notifications'
import { replanReminders, useReminderStatus } from '@/lib/reminder-status'
import { now } from '@/lib/today'
import { space } from '@/theme/tokens'

/**
 * Settings › Reminders (Q364): the switch, what is scheduled, and the way back
 * when Android has notifications turned off for jojo.
 */
export function RemindersPanel() {
  const { t, i18n } = useTranslation('components')
  const status = useReminderStatus()
  const [on, setOn] = useState(true)

  useEffect(() => {
    void remindersEnabled(reminderStore).then(setOn)
  }, [])

  const when = (at: number) =>
    new Intl.DateTimeFormat(intlLocale(i18n.language), {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(at))

  const line = (() => {
    if (!reminderPort.available) return t('reminders.status.unavailable')
    if (status === null) return null
    switch (status.state) {
      case 'unavailable':
        return t('reminders.status.unavailable')
      case 'off':
        return t('reminders.status.off')
      case 'blocked':
        return t('reminders.status.blocked', { count: status.planned })
      case 'scheduled':
        return status.next === null
          ? t('reminders.status.none')
          : `${t('reminders.status.scheduled', { count: status.planned })} ${t(
              'reminders.status.next',
              {
                title: status.next.title,
                when: when(status.next.at),
              },
            )}`
    }
  })()

  return (
    <Panel focusId="settings.reminders">
      <PanelTitle hint={t('reminders.hint')}>{t('reminders.title')}</PanelTitle>
      {reminderPort.available ? (
        <SettingRow
          focusId="settings.reminders.notify"
          label={t('reminders.toggle')}
          description={t('reminders.toggleHint')}
          control={
            <Toggle
              value={on}
              label={t('reminders.toggle')}
              onValueChange={(next) => {
                setOn(next)
                void setRemindersEnabled(next, reminderPort, reminderStore, Date.parse(now())).then(
                  replanReminders,
                )
              }}
            />
          }
        />
      ) : null}
      {line === null ? null : (
        <Txt size="sm" tone="secondary" style={{ marginTop: space[2] }}>
          {line}
        </Txt>
      )}
      {status?.state === 'scheduled' && status.next !== null && !status.exact ? (
        <>
          <Txt size="sm" tone="secondary" style={{ marginTop: space[2] }}>
            {t('reminders.status.inexact')}
          </Txt>
          <View style={{ marginTop: space[3], alignItems: 'flex-start' }}>
            <Button
              label={t('reminders.allowExact')}
              variant="outline"
              size="sm"
              onPress={reminderPort.openExactSettings}
            />
          </View>
        </>
      ) : null}
      {status?.state === 'blocked' ? (
        <View style={{ marginTop: space[3], alignItems: 'flex-start' }}>
          <Button
            label={t('reminders.openSettings')}
            variant="outline"
            size="sm"
            onPress={reminderPort.openSettings}
          />
        </View>
      ) : null}
    </Panel>
  )
}
