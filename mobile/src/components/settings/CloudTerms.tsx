import { useTranslation } from 'react-i18next'
import { Linking, View } from 'react-native'
import { cloudTerms } from '@jojo/service/core/cloud-terms'
import type { ProviderMeta } from '@jojo/service/core/provider'
import { Txt } from '@/components/ui/Text'
import { s } from '@/theme/styles'
import { useTheme } from '@/theme/theme-context'
import { space } from '@/theme/tokens'

/**
 * What choosing this provider actually commits you to. The phone's rendering
 * of the web panel's `CloudTerms`: the words are core's
 * (`core/cloud-terms.ts`), so the two cannot say different things.
 *
 * In the reader's language: core's English is read through this screen's `t`
 * under `settings.cloudNotice.*`. It used to be rendered with no `t()` on the
 * path, which left the consent notice English in all twenty languages.
 *
 * It does not say whether a provider's terms allow a personal job search —
 * that is a reading of another company's contract and not this app's to give;
 * the notice says the terms are written for businesses and developers and
 * links them. (NVIDIA's evaluation-only API was removed rather than explained,
 * Q345.)
 */
export function CloudTerms({ provider }: { provider: ProviderMeta }) {
  const { t } = useTranslation('screens')
  const { colors: c } = useTheme()
  const terms = cloudTerms(provider, (key, options) => t(`settings.cloudNotice.${key}`, options))
  const name = provider.label.split(' \u2014')[0]
  // Without the parenthetical, for the possessive and the links.
  const short = name.replace(/\s*\([^)]*\)\s*$/, '')

  const open = (url: string) => {
    void Linking.openURL(url).catch(() => {
      /* No browser, or the user cancelled. Nothing here is recoverable and
         nothing is lost — the text above says the same thing. */
    })
  }

  return (
    <View
      style={{
        marginBottom: space[3],
        padding: space[3],
        borderRadius: 10,
        borderWidth: 1,
        borderColor: c.warningBorder,
        backgroundColor: c.warningSoft,
        gap: space[2],
      }}
    >
      <Txt size="xs" weight="semibold" tone="warning">
        {terms.headline}
      </Txt>

      {/* Rendered from `@jojo/service/core/cloud-terms`, not written here. This
          component used to hold the prose and a comment saying it was deliberately
          the same words as web's; it was three sentences short. */}
      {terms.paragraphs.map((paragraph, i) => (
        <Txt key={i} size="xs" tone="secondary">
          {paragraph.map((segment, j) => (
            <Txt key={j} size="xs" tone={segment.emphasis === true ? 'primary' : 'secondary'}>
              {segment.text}
            </Txt>
          ))}
        </Txt>
      ))}

      <Txt size="xs" tone="muted">
        {terms.liability.map((segment, j) => (
          <Txt key={j} size="xs" tone={segment.emphasis === true ? 'secondary' : 'muted'}>
            {segment.text}
          </Txt>
        ))}
      </Txt>

      <View style={[s.row, { gap: space[4] }]}>
        <Txt size="xs" tone="info" onPress={() => open(provider.termsUrl)}>
          {t('settings.cloud.terms', { name: short })}
        </Txt>
        <Txt size="xs" tone="info" onPress={() => open(provider.privacyUrl)}>
          {t('settings.cloud.privacy')}
        </Txt>
      </View>
    </View>
  )
}
