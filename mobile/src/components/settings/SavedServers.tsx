import { useTranslation } from 'react-i18next'
import { Pressable, View } from 'react-native'
import type { ModelServer } from '@jojo/service/core/model-server'
import { Button, IconButton } from '@/components/ui/Button'
import { Chip } from '@/components/ui/Chip'
import { Sheet } from '@/components/ui/Sheet'
import { Divider } from '@/components/ui/Surface'
import { Txt } from '@/components/ui/Text'
import { s } from '@/theme/styles'
import { space } from '@/theme/tokens'

/**
 * The addresses this device has connected to before.
 *
 * The point of the list is the port. Everyone who runs a local model knows what
 * they are running and nobody remembers whether it came up on 8000 or 11434, so
 * the cost of using a model you already have running is retyping a URL — which
 * is exactly the friction that stops people connecting one at all.
 *
 * Only servers that answered get in here. Nothing is written on typing, so a
 * row in this list is a claim that the address worked at least once — when it
 * was saved, which may be months ago. So Load fills the form in and leaves it
 * "Not connected": one press of Test says whether the server still answers
 * (`server-loaded` in `@jojo/service/core/model-connection`).
 *
 * Delete is immediate and unconfirmed, which is deliberate: it forgets an
 * address, and the recovery is typing it again. A confirmation sheet on top of
 * the sheet already open would cost more than the mistake does.
 */
export function SavedServers({
  open,
  servers,
  current,
  onClose,
  onLoad,
  onForget,
}: {
  open: boolean
  servers: readonly ModelServer[]
  /*
   * The address AND the model: a hosted provider has several saved rows sharing
   * one endpoint, so comparing addresses alone marked every OpenRouter model
   * "In use" at once. Same fix as the web panel.
   */
  current: { endpoint: string; model: string }
  onClose: () => void
  onLoad: (server: ModelServer) => void
  onForget: (id: string) => void
}) {
  const { t } = useTranslation('screens')
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('settings.servers.title')}
      description={t('settings.servers.description')}
      footer={<Button label={t('settings.servers.done')} onPress={onClose} />}
    >
      <View>
        {servers.length === 0 ? (
          <Txt size="sm" tone="muted">
            {t('settings.servers.empty')}
          </Txt>
        ) : (
          servers.map((server, i) => (
            <View key={server.id}>
              {i > 0 ? <Divider /> : null}
              <View style={[s.row, { paddingVertical: space[2] }]}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('settings.servers.load', { name: server.name })}
                  style={s.fill}
                  onPress={() => {
                    onLoad(server)
                  }}
                >
                  <View style={s.row}>
                    <Txt size="sm" weight="medium" numberOfLines={1} style={s.fill}>
                      {server.name}
                    </Txt>
                    {/* Which one is in the fields right now. Two saved servers
                        on the same machine differ by a port, and a list of
                        near-identical URLs with nothing marked is a list you
                        have to read character by character. */}
                    {server.endpoint === current.endpoint && server.model === current.model ? (
                      <Chip tone="green">{t('settings.servers.inUse')}</Chip>
                    ) : null}
                  </View>
                  <Txt size="xs" tone="muted" mono numberOfLines={1}>
                    {server.endpoint}
                  </Txt>
                  <Txt size="xs" tone="muted" numberOfLines={1}>
                    {server.model}
                  </Txt>
                </Pressable>
                <IconButton
                  icon="trash-2"
                  label={t('settings.servers.forget', { name: server.name })}
                  tone="danger"
                  onPress={() => {
                    onForget(server.id)
                  }}
                />
              </View>
            </View>
          ))
        )}
      </View>
    </Sheet>
  )
}
