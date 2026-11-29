import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { View } from 'react-native'
import { reportableProvider } from '@jojo/service/core/analytics'
import { intlLocale } from '@jojo/service/core/intl-locale'
import {
  DEFAULT_THINKING,
  normaliseEndpoint,
  sendsThinking,
  serversFor,
} from '@jojo/service/core/model-server'
import type { Thinking } from '@jojo/service/core/model-server'
import {
  isLoopbackEndpoint,
  isRemoteEndpoint,
  parseContextWindow,
  providerMeta,
} from '@jojo/service/core/provider'
import { useModelConnection } from '@jojo/service/react/use-model-connection'
import { CloudTerms } from '@/components/settings/CloudTerms'
import { ConnectionTestRow } from '@/components/settings/ConnectionTestRow'
import { ProviderPicker } from '@/components/settings/ProviderPicker'
import { SavedServers } from '@/components/settings/SavedServers'
import { settingsStyles } from '@/components/settings/settings-styles'
import { IconButton } from '@/components/ui/Button'
import { SettingRow, TextField } from '@/components/ui/Field'
import { Segment } from '@/components/ui/Segment'
import { Panel, PanelTitle } from '@/components/ui/Surface'
import { Txt } from '@/components/ui/Text'
import { useDomain } from '@/i18n/domain'
import { report } from '@/lib/analytics'
import { listModels } from '@/lib/llm'
import { useModelSettings } from '@/lib/model-settings-context'
import { useColors } from '@/theme/theme-context'
import { space } from '@/theme/tokens'

/**
 * The reasoning choices offered, the web form's three. `server-default` is the
 * benchmark's escape hatch and not a choice a person can make here.
 *
 * Values only; their labels are catalog keys under `settings.*`, translated
 * where the segment is drawn.
 */
const REASONING = ['on', 'low', 'off'] as const satisfies readonly Thinking[]

/**
 * The model panel on Settings: who answers, at which address, as which model —
 * the connection form's fields and the two sheets only it opens (the provider
 * picker and the saved servers). The form's own state and handlers are
 * `useModelConnection`, the one copy this panel shares with the web's.
 *
 * Lifted out of `SettingsScreen` with its state (review mob-5). The screen was
 * one component owning this form, the document reader's and the data actions',
 * so a keystroke in the address field re-ran all three and nothing said which
 * `useState` belonged to which panel.
 *
 * The sheets are drawn inside the panel, as `KeywordManager` draws its own: a
 * sheet is a `Modal` and takes no room, and inside the panel it is not a child
 * of the screen's `Columns`, which deals its children into two columns by
 * position on a tablet.
 */
export function ModelPanel() {
  const { t, i18n } = useTranslation('screens')
  const domain = useDomain()
  const reasoning = REASONING.map((value) => ({ value, label: t(`settings.reasoning.${value}`) }))
  const c = useColors()

  /*
   * The model connection.
   *
   * The address and the model in the boxes, whether a test is running, what
   * the last one said, and every handler that changes any of it are
   * `useModelConnection` — the same hook the web panel calls. The rules are
   * `@jojo/service/core/model-connection`, where they are tested and where
   * their reasons are written down. The ones this panel used to get wrong, by
   * being the copy that was not edited when the web's changed:
   *
   *   - `connected` is A SUCCESSFUL TEST of what is in the boxes now. It was
   *     `model.trim().length > 0`, which lit the chip green for a model id that
   *     had only been typed, kept it green above a failed test's red reason,
   *     and showed a returning user "Connected" for a server nothing had asked
   *     since an earlier session (`ModelConnection.tested`, `connectionAt`);
   *   - typing a key, editing the model, loading a saved row or switching
   *     provider each forget the last verdict (`connectionStep`);
   *   - switching provider drops the stored key rather than sending it to the
   *     next company (`settingsForProvider`).
   *
   * What this app lends it is its storage (`useModelSettings`, which is
   * AsyncStorage) and its `fetch` (`listModels`).
   */
  const { settings, servers, save, remember, rename, forget } = useModelSettings()
  const {
    endpoint,
    model,
    name,
    testing,
    failure,
    connected,
    onEndpointChange,
    onModelChange,
    onModelBlur,
    onKeyChange,
    onProvider,
    onLoad,
    onTest,
    onNameChange,
    onRename,
  } = useModelConnection({
    settings,
    servers,
    save,
    remember,
    rename,
    listModels,
    onConnected: (reached) => {
      void report('model_connected', { provider: reportableProvider(reached) })
    },
  })
  /*
   * An edit buffer: the stored value is a number and the field is text, so a
   * half-typed "3" would otherwise have the app plan against 3 tokens for as
   * long as it takes to type the rest. Committed on blur.
   */
  const [windowEdit, setWindowEdit] = useState(
    settings.contextWindow === undefined ? '' : String(settings.contextWindow),
  )
  const [picking, setPicking] = useState(false)
  const [choosing, setChoosing] = useState(false)
  /** Everything that differs between providers, looked up once per render. */
  const provider = providerMeta(settings.provider)

  /*
   * The saved rows for THIS provider only — same rule as the web panel.
   *
   * The stored list spans every provider this device has reached, and offering
   * all of it here would put a local vLLM box in the OpenRouter picker, where
   * choosing it swaps the endpoint, the dialect and the key underneath a form
   * that still says OpenRouter.
   */
  const shown = serversFor(servers, provider.id)

  return (
    <Panel focusId="settings.model">
      {/* Was "Local model", and that stopped being true the moment this
        panel could reach Claude. A heading that names one of the two
        answers is a heading that is wrong half the time. */}
      <PanelTitle
        right={
          <IconButton
            icon="link"
            label={t('settings.servers.title')}
            onPress={() => setPicking(true)}
            disabled={shown.length === 0}
          />
        }
      >
        {t('settings.model.title')}
      </PanelTitle>
      <Txt size="sm" tone="secondary" style={{ marginBottom: space[3] }}>
        {t('settings.model.intro')}
      </Txt>

      {/* The provider first, because every field under it depends on the
        answer: a local server needs an address, a cloud one needs a key
        and has its address already.

        A sheet rather than the segmented control the rest of this screen
        uses. Six options, one of them labelled "A local server (vLLM, LM
        Studio, llama.cpp)", do not fit a 390pt track — scrolled sideways
        they become a row you have to swipe to discover, which is the one
        thing a picker must not be. */}
      <SettingRow
        focusId="settings.model.provider"
        label={t('settings.provider.title')}
        description={domain.provider(provider.id)}
        onPress={() => setChoosing(true)}
      />
      {provider.cloud ? <CloudTerms provider={provider} /> : null}
      <View style={{ gap: space[3] }}>
        {/* Not offered at all when the provider's address is fixed. An
          editable field over a value the request builder is going to
          ignore is a field that can only mislead. */}
        {provider.fixedEndpoint ? null : (
          <TextField
            focusId="settings.model.endpoint"
            label={t('settings.model.endpoint')}
            mono
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            value={endpoint}
            // A LAN address, not `localhost`. A placeholder is a
            // suggestion, and this one is on a phone: `localhost` here is
            // the phone, which is not running the model.
            placeholder="http://192.168.1.20:8000/v1"
            hint={
              /*
               * The loopback warning outranks the dialect note, because one
               * is a detail about a URL that will work and the other is the
               * reason a URL cannot.
               *
               * Ollama's default endpoint is `http://localhost:11434`, and
               * it is right on a desktop browser and wrong here — the
               * request goes to the phone, fails to connect, and reads
               * exactly like a server that is switched off. Somebody who
               * followed the setup copy has then done everything correctly
               * and been told it does not work.
               */
              isLoopbackEndpoint(endpoint || provider.endpoint)
                ? t('settings.model.loopback')
                : provider.dialect === 'ollama'
                  ? t('settings.model.endpointOllama')
                  : t('settings.model.endpointHint')
            }
            onChangeText={onEndpointChange}
          />
        )}
        {/*
         * A server that is not on this phone or its network. "Ollama" and
         * "a local server" name a kind of server, not a place, and neither
         * is `cloud`, so the consent notice above never appears for them —
         * while the picker still calls them "on a machine you control".
         * Somebody who types a rented server's public address sends their
         * records to it, and this says so. Same rule as the web panel,
         * from core (`isRemoteEndpoint`).
         */}
        {!provider.fixedEndpoint && isRemoteEndpoint(endpoint) ? (
          <View
            accessibilityRole="text"
            style={[
              settingsStyles.warning,
              { backgroundColor: c.warningSoft, borderColor: c.warningBorder },
            ]}
          >
            <Txt size="xs" tone="warning">
              {t('settings.model.remote')}
            </Txt>
          </View>
        ) : null}

        {/* Written straight to the settings document, which lives in
          AsyncStorage BESIDE the graph rather than inside it — so a
          backup, which is nodes, edges and documents, cannot carry a key
          even by accident. `textContentType="none"` is the other half of
          keeping it there: iOS offers to save anything in a secure field
          to the keychain, and a provider key is not the user's password. */}
        {provider.needsKey ? (
          <TextField
            focusId="settings.model.apiKey"
            label={t('settings.model.apiKey')}
            mono
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            textContentType="none"
            value={settings.apiKey ?? ''}
            placeholder="sk-…"
            hint={t('settings.model.apiKeyHint')}
            // A new key is a new question. Leaving the previous verdict up
            // would show "Connected" for credentials nothing has tried.
            onChangeText={onKeyChange}
          />
        ) : null}
        {/*
         * TYPEABLE, always — as on the web, whose argument this is. It used to
         * be `editable={connected}`, on the reasoning that "the model id is the
         * server's to state, not the user's to guess". That holds for a local
         * server, which lists what it is serving and will 404 a guess — and it
         * fails completely for a hosted catalogue.
         *
         * A provider whose `/v1/models` cannot be read is the case that broke
         * it: `connected` never becomes true, so the field never unlocks, so
         * there is no way to enter a model id — a name the person got from the
         * provider's own website and is not guessing at. A control that cannot
         * be filled in is worse than one that accepts a wrong answer: the wrong
         * answer produces a 404 that names itself. Here it also meant a field
         * that locked itself the moment its last character was deleted.
         */}
        <TextField
          focusId="settings.model.id"
          label={t('settings.model.title')}
          mono
          autoCapitalize="none"
          autoCorrect={false}
          value={model}
          placeholder={
            connected ? '' : provider.modelLooksLike || t('settings.model.modelPlaceholder')
          }
          hint={connected ? t('settings.model.modelHint') : t('settings.model.modelHintUntested')}
          // Typing a model id is not evidence that anything answered.
          onChangeText={onModelChange}
          onBlur={onModelBlur}
        />
        {/* Only once there is something to name. Before that it would be a
          label for a connection that does not exist. */}
        {connected ? (
          <TextField
            focusId="settings.model.savedAs"
            label={t('settings.model.savedAs')}
            autoCapitalize="none"
            autoCorrect={false}
            value={name}
            placeholder={model}
            hint={t('settings.model.savedAsHint')}
            onChangeText={onNameChange}
            onBlur={onRename}
          />
        ) : null}
        {/*
         * The window, which had no control at all until now.
         *
         * `contextOf` has always read `settings.contextWindow` and fallen
         * back to the provider's default, and nothing in either app could
         * write it — so every Ollama user planned against 4,096 tokens
         * whatever their `num_ctx` actually was, and the agent compacted
         * history it had room for. The default is a floor Ollama ships,
         * not a measurement of anybody's deployment.
         *
         * Empty means "use the default", which is a real choice: for Ollama
         * it also stops jojo sending `num_ctx` at all, letting the server
         * size itself against its own VRAM rather than failing to load at a
         * number the user guessed.
         */}
        <TextField
          focusId="settings.model.context"
          label={t('settings.model.context')}
          mono
          keyboardType="number-pad"
          autoCorrect={false}
          value={windowEdit}
          placeholder={String(provider.defaultContext)}
          hint={
            provider.dialect === 'ollama'
              ? t('settings.model.contextOllama', {
                  tokens: provider.defaultContext.toLocaleString(intlLocale(i18n.language)),
                })
              : t('settings.model.contextHint', {
                  tokens: provider.defaultContext.toLocaleString(intlLocale(i18n.language)),
                })
          }
          onChangeText={(next) => {
            setWindowEdit(next.replace(/[^0-9]/g, ''))
          }}
          onBlur={() => {
            const keep = parseContextWindow(windowEdit)
            setWindowEdit(keep === undefined ? '' : String(keep))
            const { contextWindow: _dropped, ...rest } = settings
            save({ ...rest, ...(keep === undefined ? {} : { contextWindow: keep }) })
          }}
        />
        {/* Reasoning, as on the web form — and only where a mode puts
          something on the wire. See `REASONING`. */}
        {sendsThinking(provider.id, 'on') ? (
          <>
            <SettingRow
              focusId="settings.model.reasoning"
              label={t('settings.model.reasoning')}
              description={t('settings.model.reasoningDescription')}
              control={null}
            />
            <Segment
              label={t('settings.model.reasoning')}
              options={reasoning}
              value={
                settings.thinking === undefined || settings.thinking === 'server-default'
                  ? DEFAULT_THINKING
                  : settings.thinking
              }
              onChange={(next) => {
                save({ ...settings, thinking: next })
              }}
            />
          </>
        ) : null}
        {/*
        The three address chips that used to sit here are gone. They
        existed to save somebody remembering whether Ollama is 11434 or
        11343 — and the provider row above now sets the address as a
        consequence of choosing the provider, which is the same help
        arriving earlier. Two controls writing one field is how they end
        up disagreeing.
      */}
      </View>
      <ConnectionTestRow
        focusId="settings.model.test"
        testing={testing}
        ok={connected}
        failure={failure?.reason ?? null}
        disabled={testing || endpoint.trim().length === 0}
        blocker={endpoint.trim().length === 0 ? t('settings.model.endpointFirst') : undefined}
        okNote={t('settings.model.kept')}
        onTest={onTest}
      />

      <ProviderPicker
        open={choosing}
        current={settings.provider}
        onClose={() => setChoosing(false)}
        onPick={onProvider}
      />

      <SavedServers
        open={picking}
        servers={shown}
        current={{ endpoint: normaliseEndpoint(endpoint), model }}
        onClose={() => setPicking(false)}
        onLoad={(server) => {
          setPicking(false)
          onLoad(server)
        }}
        onForget={forget}
      />
    </Panel>
  )
}
