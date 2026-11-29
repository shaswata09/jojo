import { useTranslation } from 'react-i18next'
import { PROVIDERS } from '@jojo/service/core/provider'
import type { ProviderId } from '@jojo/service/core/provider'
import { MenuSheet } from '@/components/ui/Menu'
import { useDomain } from '@/i18n/domain'

/**
 * Who is going to answer, as a sheet of six.
 *
 * The list is `PROVIDERS` verbatim — order included, which puts the two that
 * cost nothing and send nothing at the top, where a local-first app should put
 * them. Nothing about a provider is restated here; the hint under each row is
 * read off the same table the request builder consults, so a seventh provider
 * added in `@jojo/service/core/provider` appears with the right caption and
 * nobody has to remember this file exists.
 */
export function ProviderPicker({
  open,
  current,
  onClose,
  onPick,
}: {
  open: boolean
  current: string
  onClose: () => void
  onPick: (next: ProviderId) => void
}) {
  const { t } = useTranslation('screens')
  const domain = useDomain()
  return (
    <MenuSheet
      open={open}
      onClose={onClose}
      title={t('settings.provider.title')}
      description={t('settings.provider.description')}
      actions={PROVIDERS.map((p) => ({
        id: p.id,
        label: domain.provider(p.id),
        hint: p.cloud
          ? t('settings.provider.cloud')
          : p.needsKey
            ? t('settings.provider.localKey')
            : t('settings.provider.local'),
        checked: p.id === current,
        onPress: () => {
          onPick(p.id)
        },
      }))}
    />
  )
}
