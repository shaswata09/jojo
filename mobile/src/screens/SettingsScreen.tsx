import { useTranslation } from 'react-i18next'
import { AuditLog } from '@/components/common/AuditLog'
import { CrashPanel } from '@/components/common/CrashPanel'
import { useNavigation, useRoute } from '@react-navigation/native'
import type { RouteProp } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { SettingRow } from '@/components/ui/Field'
import { DataPanel } from '@/components/settings/DataPanel'
import { KeywordManager } from '@/components/settings/KeywordManager'
import { LanguageRow } from '@/components/settings/LanguageRow'
import { ModelPanel } from '@/components/settings/ModelPanel'
import { ReaderPanel } from '@/components/settings/ReaderPanel'
import { RemindersPanel } from '@/components/settings/RemindersPanel'
import { Columns, Screen } from '@/components/ui/Screen'
import { Segment } from '@/components/ui/Segment'
import { Panel, PanelTitle } from '@/components/ui/Surface'
import { Txt } from '@/components/ui/Text'
import type { RootStackParamList } from '@/navigation/types'
import { useTheme } from '@/theme/theme-context'
import type { ThemePref } from '@/theme/theme-context'
import { space } from '@/theme/tokens'
import { TourTarget } from '@/components/tour/TourTarget'

// The option table below is values only; its labels are catalog keys
// under `settings.*`, translated where the segment is drawn.
const THEMES = ['light', 'dark', 'system'] as const satisfies readonly ThemePref[]

/**
 * Settings, as layout: which panels there are and the order they are read in.
 *
 * A panel with state of its own — the model connection, the document reader,
 * the data actions, the keyword list — is a file under `components/settings`
 * holding that state, its handlers and the sheets only it opens. This was one
 * 1,000-line component owning all of them (review mob-5). What stays here is
 * what belongs to the screen as a whole: the search arrival (`focus`), the
 * tour marks, and the two panels that keep nothing but a context read.
 */
export function SettingsScreen() {
  const { t } = useTranslation('screens')
  const themes = THEMES.map((value) => ({ value, label: t(`settings.themes.${value}`) }))
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()
  // A search result arriving: which row to scroll to and light (`FocusTarget`).
  const route = useRoute<RouteProp<RootStackParamList, 'Settings'>>()
  const { pref, setPref } = useTheme()

  return (
    <Screen
      title={t('settings.title')}
      subtitle={t('settings.subtitle')}
      wide
      focus={route.params?.focus}
      onArrived={() => navigation.setParams({ focus: undefined })}
    >
      {/* Setting groups, side by side on a tablet. No sheet is a child here —
          each panel draws its own inside itself — because an overlay is not a
          panel, and `Columns` would deal it into a column as if it were one. */}
      <Columns>
        <TourTarget id="device">
          <Panel focusId="settings.device">
            {/*
             * WHERE THE BYTES ARE, rather than three switches that did nothing.
             *
             * This panel held `autoSync`, `snapshots` and `watchFolder` — bare
             * `useState` with no reader anywhere. They flipped, looked live,
             * were never persisted and were wired to nothing, under a heading
             * promising records that "survive closing the app". Web deleted the
             * same three and names them in `DocumentsPanel` as the defect it was
             * written to remove; the phone kept them.
             *
             * A switch that does nothing is worse than an absent feature: it is
             * a promise the app has already broken by the time anybody notices.
             */}
            <PanelTitle hint={t('settings.device.hint')}>{t('settings.device.title')}</PanelTitle>
            <Txt size="sm" tone="secondary" style={{ marginBottom: space[3] }}>
              {t('settings.device.body')}
            </Txt>
            {/* Both ways out. The phone is still always the side that listens —
              a browser cannot accept an inbound connection — but since
              2026-11-15 the computer can connect and PULL the phone's backup,
              so Transfer sends from here as well as receiving. */}
            <Txt size="sm" tone="secondary">
              {t('settings.device.copyOut')}
            </Txt>
          </Panel>
        </TourTarget>

        <TourTarget id="model">
          <ModelPanel />
        </TourTarget>

        <TourTarget id="reader">
          <ReaderPanel />
        </TourTarget>

        <Panel focusId="settings.appearance">
          <PanelTitle>{t('settings.appearance.title')}</PanelTitle>
          <SettingRow
            focusId="settings.appearance.theme"
            label={t('settings.appearance.theme')}
            description={t('settings.appearance.themeDescription')}
            control={null}
          />
          <Segment
            label={t('settings.appearance.theme')}
            options={themes}
            value={pref}
            onChange={setPref}
          />
          <LanguageRow />
        </Panel>

        {/* Beside the data: what jojo does with your dates when the app is shut. */}
        <RemindersPanel />

        <DataPanel />

        <KeywordManager />

        {/* Below the data panel on purpose: it is the same subject — what jojo
            keeps and what leaves the phone — and the panel above now has to be
            read alongside it rather than instead of it. */}
        <CrashPanel />

        <AuditLog />
      </Columns>
    </Screen>
  )
}
