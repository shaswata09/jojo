import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'
import { Button } from '@/components/ui/Button'
import { Chip } from '@/components/ui/Chip'
import { FocusTarget } from '@/components/ui/FocusTarget'
import { Txt } from '@/components/ui/Text'
import { space } from '@/theme/tokens'

/**
 * The foot of a connection form: the Test button, a chip saying which of three
 * states the connection is in, and one line under them.
 *
 * WHY IT IS A COMPONENT. The model panel and the document reader panel each
 * wrote this block out — the same shape with different words (review mob-5).
 * What differs is passed in: when the button is off and why, the sentence shown
 * once connected, and whether the row is a place search can land.
 *
 * It does NOT decide what "connected" means. Each panel hands in its own `ok`:
 * the model panel's is "a test succeeded for what is in the boxes now"
 * (`useModelConnection`, the web's rule), the reader's is "the last test
 * answered, or an address was already stored", and neither rule lives here.
 *
 * The chip asks `ok` first and the line asks `failure` first, as both copies
 * did. Neither panel hands in both any more: the model panel used to, when its
 * `ok` was "the Model field is filled" — a model kept through a failed test
 * (Q172) then showed the green chip above the server's reason for the failure,
 * which is the contradiction that rule was retired for.
 */
export function ConnectionTestRow({
  focusId,
  testing,
  ok,
  failure,
  disabled,
  blocker,
  okNote,
  onTest,
}: {
  /** Where search lands on the row (`FocusTarget`). Omitted: a plain row. */
  focusId?: string
  testing: boolean
  ok: boolean
  /** The endpoint's own reason the last test failed, or null. */
  failure: string | null
  disabled: boolean
  blocker: string | undefined
  /** The line under the row once connected, when there is no failure to show. */
  okNote: string
  onTest: () => void
}) {
  const { t } = useTranslation('screens')
  const row = (
    <>
      <Button
        label={
          testing
            ? t('settings.test.testing')
            : ok
              ? t('settings.test.again')
              : t('settings.test.test')
        }
        variant="outline"
        disabled={disabled}
        blocker={blocker}
        onPress={onTest}
      />
      {ok ? (
        <Chip tone="green">{t('settings.test.connected')}</Chip>
      ) : failure ? (
        <Chip tone="red">{t('settings.test.noAnswer')}</Chip>
      ) : (
        <Chip tone="gray">{t('settings.test.notConnected')}</Chip>
      )}
    </>
  )
  return (
    <>
      {focusId ? (
        <FocusTarget id={focusId} style={styles.testRow}>
          {row}
        </FocusTarget>
      ) : (
        <View style={styles.testRow}>{row}</View>
      )}
      {/* The server's own words, not a paraphrase. A wrong port and a path
        missing its /v1 fail differently, and only the endpoint knows
        which happened. */}
      {failure ? (
        <Txt size="xs" tone="danger" style={{ marginTop: space[2] }}>
          {failure}
        </Txt>
      ) : ok ? (
        <Txt size="xs" tone="muted" style={{ marginTop: space[2] }}>
          {okNote}
        </Txt>
      ) : null}
    </>
  )
}

const styles = StyleSheet.create({
  testRow: { flexDirection: 'row', alignItems: 'center', gap: space[3], marginTop: space[3] },
})
