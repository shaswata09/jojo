import { useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { View } from 'react-native'
import { MARKITDOWN } from '@jojo/service/agent/markitdown'
import { ConnectionTestRow } from '@/components/settings/ConnectionTestRow'
import { TextField } from '@/components/ui/Field'
import { Divider, Panel, PanelTitle } from '@/components/ui/Surface'
import { Txt } from '@/components/ui/Text'
import { report } from '@/lib/analytics'
import { testReader } from '@/lib/markitdown'
import { useModelSettings } from '@/lib/model-settings-context'
import { space } from '@/theme/tokens'

/**
 * The document reader panel on Settings, with the state that is only its own:
 * the address being typed, whether a test is running, and what the last one
 * said.
 *
 * Lifted out of `SettingsScreen` with that state (review mob-5), where it sat
 * in the middle of the model connection's — two programs a person may run one
 * of without the other, as the comment below says, in one component that
 * re-rendered both forms on every keystroke in either.
 */
export function ReaderPanel() {
  const { t } = useTranslation('screens')

  /*
   * The document reader, beside the model but separate from it.
   *
   * Two programs, and a person may well run one without the other: the model
   * answers questions and MarkItDown opens documents.
   */
  const { reader, setReader } = useModelSettings()
  const [readerAt, setReaderAt] = useState(reader)
  const [readerTesting, setReaderTesting] = useState(false)
  const [readerFailure, setReaderFailure] = useState<string | null>(null)
  const [readerOk, setReaderOk] = useState(reader.length > 0)

  const onTestReader = async () => {
    setReaderTesting(true)
    setReaderFailure(null)
    const result = await testReader(readerAt)
    setReaderTesting(false)
    setReaderOk(result.ok)
    if (result.ok) {
      setReader(readerAt.trim())
      void report('reader_connected', { via: 'direct' })
    } else setReaderFailure(result.reason)
  }

  return (
    <Panel focusId="settings.reader">
      <PanelTitle hint={t('settings.reader.hint')}>{t('settings.reader.title')}</PanelTitle>
      {/* The honest split, because the old copy asked for a server before
        anything could be read and that is no longer true. Saying what
        already works is what stops somebody setting up a reader they do
        not need — and naming PDF plainly is what stops the opposite. */}
      <Txt size="sm" tone="secondary" style={{ marginBottom: space[3] }}>
        {t('settings.reader.already')}
      </Txt>
      <Txt size="sm" tone="secondary" style={{ marginBottom: space[3] }}>
        <Trans
          t={t}
          i18nKey="settings.reader.pdf"
          values={{ name: MARKITDOWN.name }}
          components={{ strong: <Txt size="sm" tone="primary" /> }}
        />
      </Txt>
      <TextField
        focusId="settings.reader.address"
        label={t('settings.reader.address')}
        mono
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        value={readerAt}
        placeholder={MARKITDOWN.defaultEndpoint}
        hint={t('settings.reader.addressHint')}
        onChangeText={(next) => {
          setReaderAt(next)
          setReaderOk(false)
          setReaderFailure(null)
        }}
      />
      <View style={{ marginTop: space[3], gap: space[1] }}>
        <Txt size="xs" tone="muted">
          {t('settings.reader.notRunning')}
        </Txt>
        <Txt size="xs" tone="secondary" mono>
          {MARKITDOWN.install}
        </Txt>
        <Txt size="xs" tone="secondary" mono>
          {MARKITDOWN.serve}
        </Txt>
      </View>
      <ConnectionTestRow
        testing={readerTesting}
        ok={readerOk}
        failure={readerFailure}
        disabled={readerTesting || readerAt.trim().length === 0}
        blocker={readerAt.trim().length === 0 ? t('settings.reader.addressFirst') : undefined}
        okNote={t('settings.reader.ok')}
        onTest={onTestReader}
      />
      {/* The notice the licence asks for, where the choice is made. */}
      <Divider style={{ marginVertical: space[3] }} />
      <Txt size="xs" tone="muted">
        {t('settings.reader.notice', {
          name: MARKITDOWN.name,
          copyright: MARKITDOWN.copyright,
          licence: MARKITDOWN.licence,
        })}
      </Txt>
    </Panel>
  )
}
