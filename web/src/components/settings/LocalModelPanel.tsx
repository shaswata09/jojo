import { intlLocale } from '@jojo/service/core/intl-locale'
import { useId, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { Link2 } from 'lucide-react'
import {
  DEFAULT_THINKING,
  normaliseEndpoint,
  sendsThinking,
  serversFor,
} from '@jojo/service/core/model-server'
import type { Thinking } from '@jojo/service/core/model-server'
import { useModelConnection } from '@jojo/service/react/use-model-connection'
import { Chip } from '@/components/common/Chip'
import { Field, SettingRow } from '@/components/common/Field'
import { Segment } from '@/components/common/Segment'
import { PanelTitle } from '@/components/common/Panel'
import { Button } from '@/components/ui/button'
import { listModels } from '@/lib/llm'
import { report } from '@/lib/analytics'
import { reportableProvider } from '@jojo/service/core/analytics'
import { useModelSettings } from '@/lib/model-settings-context'
import {
  PROVIDERS,
  isRemoteEndpoint,
  parseContextWindow,
  providerMeta,
} from '@jojo/service/core/provider'
import type { ProviderId } from '@jojo/service/core/provider'
import { Shell } from '@/components/settings/PanelShell'
import { SavedServers } from '@/components/settings/SavedServers'
import { CloudTerms } from '@/components/settings/CloudTerms'
import { useDomain } from '@/i18n/domain'

/**
 * The reasoning choices a person is offered. `server-default` is left out on
 * purpose: it is the benchmark's escape hatch, and "whatever the server was
 * started with" is not a choice anyone can make from this form.
 */
const REASONING = [
  { value: 'on', key: 'model.reasoningOptions.on' },
  { value: 'low', key: 'model.reasoningOptions.light' },
  { value: 'off', key: 'model.reasoningOptions.off' },
] as const satisfies readonly { value: Thinking; key: string }[]

/**
 * Point the app at a model that is already running on this machine.
 *
 * THE SHAPE OF THE CARD IS THE ARGUMENT. Endpoint is something a person can
 * type; a model id is harder — for vLLM it is the full HuggingFace path, and
 * getting it wrong fails at the first real request with a 404 rather than here.
 * So "Test connection" is the act that fills Model in, from the server's own
 * list. The field can be typed into as well (a hosted catalogue gives its ids on
 * a web page, not from a list call), which is why a filled Model field is NOT
 * the record that the address answered: that record is the form's `tested`
 * verdict, in `@jojo/service/core/model-connection`, and it is what the
 * Connected chip reads. The card once disabled Model until a test passed and
 * read "Connected" off the box being non-empty; both went when typing an id
 * turned the chip green with no request made.
 *
 * Connecting also keeps the address, which is why there is no Save button. The
 * thing worth saving is a URL with a port in it, and the port is the part nobody
 * remembers — 8000, 11434, 1234, or whatever was passed to `--port` that day.
 * Retyping it is the friction that stops people connecting a model they already
 * have running, and a list of addresses that have worked before removes it.
 */
/**
 * Exported because the first run asks the same question the Settings page does.
 *
 * `bare` is the whole of the difference: inside a dialog the surrounding chrome
 * is already a card, and nesting one inside another is the giveaway that a
 * settings panel has been dropped somewhere it was not designed for. The
 * FIELDS are identical either way — a first run that asked for the endpoint
 * differently from Settings would be two things to keep in step.
 */
export function LocalModelPanel({ bare = false }: { bare?: boolean } = {}) {
  const { t, i18n } = useTranslation('settings')
  const domain = useDomain()
  const { settings, servers, save, remember, rename, forget } = useModelSettings()
  /** Everything that differs between providers, looked up once per render. */
  const provider = providerMeta(settings.provider)

  /*
   * The saved rows for THIS provider only.
   *
   * The stored list spans every provider this browser has reached, and offering
   * all of it here would put a vLLM box on someone's desk in the OpenRouter panel —
   * where picking it swaps the endpoint, the dialect and the key underneath a
   * form that still says OpenRouter. `serversFor` also folds in rows saved before
   * this record carried a provider; see its note.
   */
  const shown = serversFor(servers, provider.id)
  // The first-run dialog can mount this panel over the Settings page that also
  // shows it, and two `id="provider"`s would point both labels at one select.
  const providerId = useId()
  /*
   * The connection itself — the address and the model in the boxes, whether a
   * test is running, what the last one said, and every handler that changes
   * any of it — is `useModelConnection`, shared with the phone's panel. The
   * rules are `@jojo/service/core/model-connection`, where they are tested and
   * where their reasons are written down:
   *
   *   - `connected` is A SUCCESSFUL TEST of what is in the boxes now, not a
   *     non-empty Model box (`ModelConnection.tested`);
   *   - the boxes start from what was stored and the chip starts at "Not
   *     connected" (`connectionAt`) — a returning user's model was verified in
   *     an earlier session, not in this one;
   *   - a new address clears the model, a failed test does not, a loaded row is
   *     filled in but untested, and a typed model the server lists is kept
   *     (`connectionStep`, `modelToKeep`);
   *   - connecting also saves the row (`serverToRemember`).
   *
   * What this app lends it is its storage (`useModelSettings`, which is
   * `localStorage`) and its `fetch` (`listModels`).
   */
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
      report('model_connected', { provider: reportableProvider(reached) })
    },
  })
  /*
   * An edit buffer, because the stored value is a number and the field is text
   * — a half-typed "3" is not 3 tokens, and writing it through on every
   * keystroke would have the app plan against a window the user is midway
   * through changing. Committed on blur.
   */
  const [windowEdit, setWindowEdit] = useState(
    settings.contextWindow === undefined ? '' : String(settings.contextWindow),
  )
  const [listOpen, setListOpen] = useState(false)

  return (
    <Shell bare={bare} tour="model" focusId="model">
      <PanelTitle
        hint={t('model.hint')}
        right={
          <button
            type="button"
            className="rounded-md p-1.5 text-text-3 transition-colors hover:bg-well hover:text-text-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-40"
            onClick={() => {
              setListOpen((v) => !v)
            }}
            disabled={shown.length === 0}
            aria-expanded={listOpen}
            data-focus-id="model-saved-servers"
            title={shown.length === 0 ? t('model.savedNone') : t('model.savedServers')}
          >
            <Link2 className="size-4" aria-hidden />
            <span className="sr-only">{t('model.savedServers')}</span>
          </button>
        }
      >
        {t('model.title')}
      </PanelTitle>
      <p className="mb-3 text-sm text-text-2">{t('model.intro')}</p>

      {/* The provider first, because every field under it depends on the answer:
          a local server needs an address, a cloud one needs a key and has its
          address already. */}
      <div className="mb-3" data-focus-id="model-provider">
        <label className="mb-1.5 block text-sm font-medium" htmlFor={providerId}>
          {t('model.provider')}
        </label>
        <select
          id={providerId}
          className="h-9 w-full rounded-md border border-hairline bg-panel px-2.5 text-sm"
          value={settings.provider}
          onChange={(e) => {
            // Replaces the address, and drops the model and the KEY with it —
            // see `settingsForProvider` for why the key is not carried across.
            onProvider(e.target.value as ProviderId)
          }}
        >
          {PROVIDERS.map((p) => (
            <option key={p.id} value={p.id}>
              {domain.provider(p.id)}
            </option>
          ))}
        </select>
        {provider.cloud ? <CloudTerms provider={provider} /> : null}
      </div>

      {listOpen ? (
        <SavedServers
          servers={shown}
          current={{ endpoint: normaliseEndpoint(endpoint), model }}
          onLoad={(server) => {
            setListOpen(false)
            onLoad(server)
          }}
          onForget={forget}
        />
      ) : null}

      <div className="space-y-3">
        {provider.fixedEndpoint ? null : (
          <Field
            focusId="model-endpoint"
            label={t('model.endpoint.label')}
            mono
            type="url"
            spellCheck={false}
            value={endpoint}
            placeholder={provider.endpoint || 'http://localhost:8000/v1'}
            hint={
              provider.dialect === 'ollama'
                ? t('model.endpoint.hintOllama')
                : t('model.endpoint.hint')
            }
            onChange={(e) => {
              onEndpointChange(e.target.value)
            }}
          />
        )}
        {/*
         * A server that is not on this machine or this network.
         *
         * "Ollama" and "a local server" name a kind of server, not a place, and
         * neither is `cloud`, so the consent notice above never appears for
         * them. Somebody who types a rented GPU box's public address into
         * either sends their records to it — and to whoever runs it — with
         * the provider list still describing it as "on a machine you control".
         * Short, because unlike the hosted providers there is no company and
         * no terms to name: only the fact that the records leave.
         */}
        {!provider.fixedEndpoint && isRemoteEndpoint(endpoint) ? (
          <p
            role="note"
            className="-mt-1 rounded-md border border-warning-border bg-warning-soft p-2.5 text-xs text-warning"
          >
            {t('model.endpoint.remote')}
          </p>
        ) : null}

        {provider.needsKey ? (
          <Field
            label={t('model.apiKey.label')}
            focusId="model-api-key"
            mono
            type="password"
            spellCheck={false}
            autoComplete="off"
            value={settings.apiKey ?? ''}
            // Per provider. It read `sk-…` for everybody, which is OpenAI's
            // shape and nobody else's — a wrong prefix in the one field where a
            // person is checking whether they pasted the right thing.
            placeholder={provider.keyLooksLike}
            /*
             * Said plainly, because a person pasting a key deserves to know
             * where it goes. It is stored beside the app's other settings, not
             * inside the records — which is why a backup export cannot contain
             * it even by accident.
             */
            hint={t('model.apiKey.hint')}
            onChange={(e) => {
              // A new key is a new question. Leaving the previous verdict up
              // would show "Connected" for credentials nothing has tried.
              onKeyChange(e.target.value)
            }}
          />
        ) : null}
        {/* Where to get one. For a hosted provider "sign in and it hands you a
            key" is the entire setup and somebody who
            cannot find the page does not get an agent at all. */}
        {provider.needsKey && provider.keyUrl ? (
          <p className="-mt-1 text-xs text-text-3">
            {/* One sentence with the link inside it, so "free, no card" can sit
                wherever the language puts it rather than glued on after. */}
            <Trans
              t={t}
              i18nKey={provider.billed ? 'model.getKeyLink' : 'model.getKeyFree'}
              values={{ provider: provider.label.split(' —')[0].split(' (')[0] }}
              components={{
                anchor: (
                  <a
                    href={provider.keyUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="underline underline-offset-2 hover:text-text-1"
                  />
                ),
              }}
            />
          </p>
        ) : null}
        {/*
         * TYPEABLE, always. It used to be disabled until a connection had been
         * tested, on the argument that "the model id is the server's to state,
         * not the user's to guess". That argument holds for a local server,
         * which lists what it is serving and will 404 a guess — and it fails
         * completely for a hosted catalogue.
         *
         * A provider whose `/v1/models` cannot be read from a page is the case
         * that broke it (NVIDIA's, before Q345 removed it): `connected` never
         * becomes true, so the field never unlocks, so there is no way to enter
         * a model id — a name the user got from the provider's own website and is not
         * guessing at. A control that cannot be filled in is worse than one that
         * accepts a wrong answer: the wrong answer produces a 404 that names
         * itself.
         */}
        <Field
          focusId="model-name"
          label={t('model.modelField.label')}
          mono
          spellCheck={false}
          value={model}
          placeholder={
            connected ? '' : provider.modelLooksLike || t('model.modelField.placeholder')
          }
          hint={connected ? t('model.modelField.hintConnected') : t('model.modelField.hint')}
          onChange={(e) => {
            // Typing a model id is not evidence that anything answered — which
            // is exactly the bug this replaced.
            onModelChange(e.target.value)
          }}
          onBlur={onModelBlur}
        />
        {/* Only once there is something to name. Before that it would be a
            label for a connection that does not exist. */}
        {connected ? (
          <Field
            focusId="model-saved-as"
            label={t('model.savedAs.label')}
            spellCheck={false}
            value={name}
            placeholder={model}
            hint={t('model.savedAs.hint')}
            onChange={(e) => {
              onNameChange(e.target.value)
            }}
            onBlur={onRename}
          />
        ) : null}
        {/*
         * The window, which had no control at all until now.
         *
         * `contextOf` has always read `settings.contextWindow` and fallen back
         * to the provider's default, and nothing in either app could write it —
         * so every Ollama user planned against 4,096 tokens whatever their
         * `num_ctx` actually was, and the agent compacted history it had room
         * for. The default is a floor Ollama itself ships, not a measurement of
         * anybody's deployment.
         *
         * Empty means "use the default", and that is a real choice rather than
         * a missing one: for Ollama it also stops jojo sending `num_ctx` at
         * all, which is what lets the server fall back to its own VRAM
         * headroom instead of failing to load a model at a size the user
         * guessed. Typing a number opts into both halves at once.
         */}
        <Field
          focusId="model-context-window"
          label={t('model.contextWindow.label')}
          mono
          inputMode="numeric"
          spellCheck={false}
          value={windowEdit}
          placeholder={String(provider.defaultContext)}
          hint={
            provider.dialect === 'ollama'
              ? t('model.contextWindow.hintOllama', {
                  tokens: provider.defaultContext.toLocaleString(intlLocale(i18n.language)),
                })
              : t('model.contextWindow.hint', {
                  tokens: provider.defaultContext.toLocaleString(intlLocale(i18n.language)),
                })
          }
          onChange={(e) => {
            setWindowEdit(e.target.value.replace(/[^0-9]/g, ''))
          }}
          onBlur={() => {
            const keep = parseContextWindow(windowEdit)
            setWindowEdit(keep === undefined ? '' : String(keep))
            const { contextWindow: _dropped, ...rest } = settings
            save({ ...rest, ...(keep === undefined ? {} : { contextWindow: keep }) })
          }}
        />
        {/*
         * Reasoning, which had no control at all: `thinkingFields` has always
         * taken a mode and nothing in either app passed one, so every request
         * went out with the default. Only shown where a mode puts something on
         * the wire — a hosted provider gets no thinking field whatever is
         * chosen (see `thinkingFields`), and a switch that does nothing there
         * would be a lie.
         */}
        {sendsThinking(provider.id, 'on') ? (
          <SettingRow
            focusId="model-reasoning"
            label={t('model.reasoning.label')}
            description={t('model.reasoning.description')}
            control={
              <Segment
                label={t('model.reasoning.label')}
                options={REASONING.map(({ value, key }) => ({ value, label: t(key) }))}
                value={
                  settings.thinking === undefined || settings.thinking === 'server-default'
                    ? DEFAULT_THINKING
                    : settings.thinking
                }
                onChange={(next) => {
                  save({ ...settings, thinking: next })
                }}
              />
            }
          />
        ) : null}
        {/*
          The three address chips that used to sit here are gone. They existed
          to save somebody remembering whether Ollama is 11434 or 11343 — and
          the provider picker above now sets the address as a consequence of
          choosing the provider, which is the same help arriving earlier. Two
          controls writing one field is how they end up disagreeing.
        */}
      </div>

      <div className="mt-4 flex items-center gap-3" data-focus-id="model-test">
        <Button
          variant="outline"
          size="sm"
          disabled={testing || endpoint.trim().length === 0}
          title={endpoint.trim().length === 0 ? t('model.fillEndpoint') : undefined}
          onClick={() => {
            void onTest()
          }}
        >
          {testing
            ? t('shared.testing')
            : connected
              ? t('shared.testAgain')
              : t('shared.testConnection')}
        </Button>
        {connected ? (
          <Chip tone="green">{t('shared.connected')}</Chip>
        ) : failure ? (
          <Chip tone="red">{t('shared.noAnswer')}</Chip>
        ) : (
          <Chip tone="gray">{t('shared.notConnected')}</Chip>
        )}
      </div>

      {/* The server's own words, not a paraphrase. A wrong port and a path
          missing its /v1 fail differently, and only the endpoint knows which
          happened.

          The browser-specific half of this used to live here and now lives in
          `lib/llm`, which is where it belongs: the ambiguity it explains is a
          property of `fetch` in a browser, not of this card, and the Assistant
          page hits exactly the same wall. Printing `reason` verbatim is all
          that is left to do. */}
      {failure ? (
        <p className="mt-2 text-xs text-danger">{failure.reason}</p>
      ) : connected ? (
        <p className="mt-2 text-xs text-text-3">{t('model.connectedNote')}</p>
      ) : null}
    </Shell>
  )
}
