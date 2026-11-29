/**
 * The model connection form: what "Connected" means, and what every edit does
 * to it.
 *
 * WHY IT IS HERE. Web's `LocalModelPanel` and the phone's `ModelPanel` each
 * held this as a handful of `useState`s and five handlers, written out twice,
 * and the two drifted: the web moved to "a test succeeded" while the phone went
 * on lighting the chip green for a non-empty Model box, kept the key across a
 * change of provider, and left the Model field locked until a test had passed.
 * None of that was a decision on the phone — it was the copy nobody edited. The
 * rule is the part that can be wrong, so it is one copy now, with no React in
 * it, and it can be run: `model-connection.test.ts` walks every transition.
 *
 * THREE PIECES, smallest first.
 *
 *   - `connectionStep` is the state machine: a form and something that
 *     happened in, the next form out. Nothing else writes the form.
 *   - The `settings…`/`serverToRemember` functions are what gets STORED as a
 *     consequence — the settings document and the saved row.
 *   - `connectionActions` joins them to an app: it is handed the app's storage
 *     and its `fetch` as functions (`ConnectionPorts`) and returns the handlers
 *     a panel binds. `kg/react/use-model-connection.ts` is the three lines that
 *     keep the form in a component; everything it does is in here, which is
 *     what lets a test drive a whole Test-connection press without a renderer.
 *
 * Nothing here reaches the network or a store. The request is `listModels`,
 * which each app passes in, and the writes are `save`/`remember`/`rename`,
 * which each app's settings provider owns.
 */

import { normaliseEndpoint, serverAt } from './model-server'
import type { ModelFailure, ModelServer, ModelsResult } from './model-server'
import { cleanKey, providerMeta } from './provider'
import type { ModelSettings, ProviderId } from './provider'

/** The form, as both apps draw it. */
export type ModelConnection = {
  readonly endpoint: string
  readonly model: string
  /*
   * `null` means "not edited in this session", which is different from "" —
   * a distinction a live reload forced. Holding the name as a plain string
   * seeded from '' meant that reopening Settings showed an empty Saved-as field
   * for a server the user had named, and blurring that empty field renamed it
   * back to the model id. The stored name is the truth; this is an edit buffer
   * over it, and dropping back to `null` after a write is what re-reads it.
   *
   * It matters more on the phone, where the saved list arrives from
   * AsyncStorage a tick after the first render: a string seeded at mount would
   * be seeded from an empty list, and a buffer over the stored name simply
   * fills in when the list lands.
   */
  readonly nameEdit: string | null
  readonly testing: boolean
  /** The last test's failure, whole — the screen prints its `reason` verbatim. */
  readonly failure: ModelFailure | null
  /*
   * A SUCCESSFUL TEST, not a non-empty box.
   *
   * "Connected" was `model.trim().length > 0`, which was true enough while the
   * model could only be filled in BY a successful test — the field was disabled
   * until then. It stopped being true the moment the field became typeable for
   * hosted catalogues: typing a model id, or pasting a key and typing the id the
   * provider's own site gave you, flipped the chip to "Connected" without a
   * single request having been made. A green light that means "you have typed
   * something" is worse than no light.
   *
   * `null` is the third state and it matters: nothing has been tried yet, which
   * is neither connected nor failed. Cleared back to null whenever an input
   * changes, because an answer about the old address says nothing about the new
   * one.
   */
  readonly tested: boolean | null
  /*
   * How many times something the test depends on has changed: the address, the
   * model, the key, the provider, a saved server loaded over the boxes.
   *
   * A test is asked about the boxes as they were when it was pressed, and its
   * answer arrives later. The answer used to be applied whatever had been typed
   * in between, because the fields are not disabled while a test is out: edit
   * the address mid-flight and the chip turned green for an address nothing
   * had reached, and — worse — the settings for the OLD address were saved
   * over what had just been typed, a provider switch included. An answer now
   * carries the count it was asked at, and one that no longer matches is
   * dropped: no verdict, nothing saved. The boxes say what they say, and one
   * more press of Test asks about them.
   */
  readonly edits: number
}

/**
 * Where the form starts: the stored address and model, and NO verdict.
 *
 * A returning user's fields are filled in and the chip reads "Not connected"
 * until Test is pressed. The stored model got there by a successful test — in
 * an earlier session, possibly months and one laptop reboot ago — and that is
 * the argument `server-loaded` makes below about a saved row: it was true when
 * it was written, which is not the same as true now.
 */
export const connectionAt = (settings: ModelSettings): ModelConnection => ({
  endpoint: settings.endpoint,
  model: settings.model,
  nameEdit: null,
  testing: false,
  failure: null,
  tested: null,
  edits: 0,
})

/** The whole of what the green chip means. See `ModelConnection.tested`. */
export const isConnected = (form: ModelConnection): boolean => form.tested === true

/** Everything that can happen to the form. */
export type ConnectionEvent =
  | { readonly type: 'endpoint-typed'; readonly endpoint: string }
  | { readonly type: 'model-typed'; readonly model: string }
  | { readonly type: 'key-typed' }
  /** `endpoint` is the chosen provider's own address, '' when it has none. */
  | { readonly type: 'provider-chosen'; readonly endpoint: string }
  | { readonly type: 'server-loaded'; readonly server: ModelServer }
  | { readonly type: 'name-typed'; readonly name: string }
  | { readonly type: 'name-kept' }
  | { readonly type: 'test-started' }
  /** `edits` on both answers is the form's count when the test was pressed. */
  | { readonly type: 'test-failed'; readonly failure: ModelFailure; readonly edits: number }
  /** `model` is the one `modelToKeep` chose from the server's list. */
  | { readonly type: 'test-passed'; readonly model: string; readonly edits: number }

/** The form after something happened to it. Pure; the only writer of a form. */
export function connectionStep(form: ModelConnection, event: ConnectionEvent): ModelConnection {
  switch (event.type) {
    case 'endpoint-typed':
      /*
       * A new address invalidates the model, so typing one clears it.
       *
       * Without this, editing the endpoint after a successful test leaves the
       * old server's model id sitting in an enabled field — and the next
       * request goes to the new address asking for a model it has never heard
       * of, which fails with a message about the model rather than about the
       * change just made.
       *
       * Compared normalised, so a trailing slash typed onto an address that
       * answered is not a different address and forgets nothing.
       */
      return normaliseEndpoint(event.endpoint) === normaliseEndpoint(form.endpoint)
        ? { ...form, endpoint: event.endpoint }
        : {
            ...form,
            endpoint: event.endpoint,
            model: '',
            nameEdit: null,
            failure: null,
            // A different address has not been reached, whatever the last one did.
            tested: null,
            edits: form.edits + 1,
          }
    case 'model-typed':
      // Typing a model id is not evidence that anything answered — which is
      // exactly the bug `tested` replaced. A failure stays up: the test asks
      // the address for its list, and the model box is no part of that
      // question, so what it said about the address is still what it said.
      return { ...form, model: event.model, tested: null, edits: form.edits + 1 }
    case 'key-typed':
      // A new key is a new question. Leaving the previous verdict up would
      // show "Connected" for credentials nothing has tried.
      return { ...form, tested: null, failure: null, edits: form.edits + 1 }
    case 'provider-chosen':
      /*
       * The endpoint is replaced rather than kept. A fixed-endpoint provider
       * ignores what is stored anyway, and carrying `http://localhost:11434`
       * across into a Claude request would fail for a reason nobody could
       * guess from the screen. The model goes with it for the reason
       * `endpoint-typed` clears it: an id one server named means nothing to
       * the next one.
       */
      return {
        ...form,
        endpoint: event.endpoint,
        model: '',
        // Switching provider switches everything the test was about.
        tested: null,
        failure: null,
        edits: form.edits + 1,
      }
    case 'server-loaded':
      return {
        ...form,
        endpoint: event.server.endpoint,
        model: event.server.model,
        nameEdit: null,
        failure: null,
        /*
         * Unknown, not connected. The row was verified when it was SAVED, which
         * was possibly months and one laptop reboot ago. The fields are filled
         * in and one press of Test says whether it still answers.
         */
        tested: null,
        edits: form.edits + 1,
      }
    case 'name-typed':
      return { ...form, nameEdit: event.name }
    case 'name-kept':
      // Back to reading the stored value, which `renameServer` may have
      // replaced with the model id if the user blanked the field.
      return { ...form, nameEdit: null }
    case 'test-started':
      // The last failure comes down; the last PASS stays up until this test
      // answers, so pressing "Test again" does not blink the chip to grey.
      return { ...form, testing: true, failure: null }
    case 'test-failed':
      // An answer about boxes that have since changed says nothing about what
      // is in them now: the wait ends and nothing else moves. See `edits`.
      if (event.edits !== form.edits) return { ...form, testing: false }
      /*
       * The model is NOT cleared any more.
       *
       * It used to be, on the reasoning that a model id belongs to a server
       * that answered. That reads as "reset the form" the moment the id is
       * something the user typed rather than something the server reported —
       * press Test against a hosted provider, get a transport error, and the
       * id you pasted from their site is gone and has to be found again. A
       * local server never showed this because its test rarely fails and its
       * id was never hand-typed.
       *
       * The failure is already reported in words underneath. Deleting the
       * user's input as well is punishing them for a request that did not
       * arrive.
       */
      return { ...form, testing: false, failure: event.failure, tested: false }
    case 'test-passed':
      if (event.edits !== form.edits) return { ...form, testing: false }
      return { ...form, testing: false, tested: true, model: event.model, nameEdit: null }
  }
}

/**
 * Which model the form holds after a test that answered.
 *
 * The user's choice wins when the server confirms it exists.
 *
 * This took the first model listed unconditionally, on the reasoning that vLLM
 * serves exactly one model and lists it, and Ollama lists most-recent first.
 * Both true, and both about servers with a handful of models.
 *
 * A hosted catalogue breaks it. NVIDIA's (removed in Q345) listed over a
 * hundred, alphabetically, so the first is `01-ai/yi-large` — and pressing Test
 * connection silently replaced a deliberately typed
 * `nvidia/nemotron-3.5-lightning-30b-a3b` with a model the account cannot call.
 * Measured against the live API: three `200`s with the typed model, then
 * `404 Function not found for account` after the test overwrote it.
 *
 * So: keep what is there when the server lists it, and only fall back to the
 * first when the box is empty or names something the server does not have.
 */
export const modelToKeep = (typed: string, listed: readonly string[]): string => {
  const current = typed.trim()
  return current && listed.includes(current) ? current : (listed[0] ?? '')
}

/**
 * The saved row the form is editing, if this model at this address is one.
 *
 * The model too: a saved row is one MODEL at one address now, so a hosted
 * provider has several rows sharing an endpoint and the name belongs to the one
 * being edited rather than to whichever of them was stored first.
 */
export const savedRowOf = (
  servers: readonly ModelServer[],
  form: ModelConnection,
): ModelServer | undefined => serverAt(servers, form.endpoint, form.model)

/** What the Saved-as field shows: the edit, else the stored name, else the model. */
export const nameShown = (form: ModelConnection, saved: ModelServer | undefined): string =>
  form.nameEdit ?? saved?.name ?? form.model

/** The settings a test is sent with: the stored ones, at the address in the box. */
export const settingsToTest = (settings: ModelSettings, endpoint: string): ModelSettings => ({
  ...settings,
  endpoint: endpoint.trim(),
})

/** The settings kept for an address and a model. The model is the caller's to trim. */
export const settingsWith = (
  settings: ModelSettings,
  endpoint: string,
  model: string,
): ModelSettings => ({ ...settings, endpoint: endpoint.trim(), model })

/** The settings kept when a key is typed, tidied the way every reader expects. */
export const settingsForKey = (settings: ModelSettings, typed: string): ModelSettings => ({
  ...settings,
  apiKey: cleanKey(typed),
})

/**
 * The settings kept when a provider is chosen: its address, no model, NO KEY.
 *
 * The key is DROPPED, not carried.
 *
 * Keeping it looked harmless and was not: switching Anthropic to OpenAI without
 * pasting a new one would have sent the Anthropic key to OpenAI in an
 * `Authorization` header. A credential going to the wrong company is not a
 * style question, and the cost of clearing it is one paste. The phone carried
 * it until this was one copy.
 */
export const settingsForProvider = (settings: ModelSettings, next: ProviderId): ModelSettings => ({
  ...settings,
  provider: next,
  endpoint: providerMeta(next).endpoint,
  model: '',
  apiKey: '',
})

/**
 * The settings kept when a saved row is loaded: the WHOLE connection, not just
 * its address.
 *
 * It used to put back the endpoint and the model, which is everything a local
 * server is. A cloud one is also a provider and a key, and without those a
 * saved Claude row loaded as an `openai-compatible` server with no credentials
 * — the list's whole purpose is "do not set this up again", and it was useless
 * for exactly the providers that take the most setting up. The list is also
 * filtered by provider, so a row loaded under another one would talk to its
 * address with the wrong protocol.
 */
export const settingsForServer = (settings: ModelSettings, server: ModelServer): ModelSettings => {
  const next = {
    ...settings,
    // Through `providerMeta`, which never returns undefined: a row written by
    // a newer build naming a provider this one has not heard of reads as the
    // open-ended OpenAI-compatible entry, which is what it most likely is.
    provider: providerMeta(server.provider ?? settings.provider).id,
    endpoint: server.endpoint,
    model: server.model,
  }
  // An entry saved before keys were kept has none; leaving what is already
  // typed is better than clearing a key the user just pasted.
  const apiKey = server.apiKey ?? settings.apiKey
  // Left off rather than written as undefined (`exactOptionalPropertyTypes`).
  // The stored document is the same either way: JSON drops an undefined key.
  return apiKey === undefined ? next : { ...next, apiKey }
}

/** What `remember` is handed: a row for the saved list. See `saveServer`. */
export type ServerEntry = {
  readonly name: string
  readonly endpoint: string
  readonly model: string
  /** Carried so a saved row loads back as the same provider, not a guess. */
  readonly provider?: string
  /** Carried so a saved row loads back usable. Never enters the graph. */
  readonly apiKey?: string
}

/**
 * The row kept for a server that just answered.
 *
 * Saved under the model's own name unless this address already had one the user
 * chose. That is the "auto-saved" half: connecting is the act, and keeping the
 * address is a consequence of it rather than a second button.
 *
 * With its provider and key, so the row can be loaded back whole: the Saved
 * servers list is filtered by provider, and a row without one was filed under
 * OpenAI-compatible, out of sight of an Ollama or Groq user. The key never
 * reaches the graph, so a backup file cannot carry it — see
 * `ModelServer.apiKey`.
 */
export const serverToRemember = (
  settings: ModelSettings,
  endpoint: string,
  model: string,
  saved: ModelServer | undefined,
): ServerEntry => ({
  name: saved?.name ?? model,
  endpoint,
  model,
  provider: settings.provider,
  ...(settings.apiKey ? { apiKey: settings.apiKey } : {}),
})

/**
 * What an app lends the form: its stored settings, and how to write and ask.
 *
 * The first five are each app's settings provider as it already is
 * (`useModelSettings()`): `localStorage` behind it on web, AsyncStorage on the
 * phone, and the form cannot tell which. `listModels` is the app's own `fetch`
 * wiring from its `lib/llm`.
 */
export type ConnectionPorts = {
  readonly settings: ModelSettings
  readonly servers: readonly ModelServer[]
  readonly save: (next: ModelSettings) => void
  /** Records a server that answered. Called on a successful test, not on typing. */
  readonly remember: (entry: ServerEntry) => void
  readonly rename: (id: string, name: string) => void
  /** What the server at these settings says it serves. Never throws. */
  readonly listModels: (settings: ModelSettings) => Promise<ModelsResult>
  /**
   * A test answered, for the app's analytics.
   *
   * Which KIND of provider people actually get working — not the address, which
   * is frequently a hostname on the user's own network and therefore a fact
   * about them rather than about jojo. Called on success only: a list of failed
   * attempts would say more about someone's network than about whether this
   * feature works.
   */
  readonly onConnected: (provider: ProviderId) => void
}

/** The handlers a panel binds, and the two values derived from the saved list. */
export type ConnectionActions = {
  /** The saved row being edited, if there is one. */
  readonly saved: ModelServer | undefined
  /** What the Saved-as field shows. */
  readonly name: string
  readonly onEndpointChange: (next: string) => void
  readonly onModelChange: (next: string) => void
  /** Leaving the Model field keeps what is in it. */
  readonly onModelBlur: () => void
  readonly onKeyChange: (next: string) => void
  readonly onProvider: (next: ProviderId) => void
  /** Puts a saved server back in the fields. Filled in, not yet tested. */
  readonly onLoad: (server: ModelServer) => void
  /** Asks the server what it serves, and fills the Model field with the answer. */
  readonly onTest: () => Promise<void>
  readonly onNameChange: (next: string) => void
  /** Renaming the entry on the card renames the row in the list. */
  readonly onRename: () => void
}

/**
 * The form's handlers, for one render of it.
 *
 * Built from the form and the ports AS THEY ARE NOW, the way handlers written
 * inside a component close over that render's state — so a test that is still
 * in flight asks about the address and the model it was started with.
 *
 * `current` reads the form as it is at the moment it is called, which a
 * closure over one render cannot: the test's answer arrives renders later, and
 * what it may store depends on whether the boxes still say what was asked
 * about. See `ModelConnection.edits`.
 */
export function connectionActions(
  form: ModelConnection,
  ports: ConnectionPorts,
  send: (event: ConnectionEvent) => void,
  current: () => ModelConnection,
): ConnectionActions {
  const { settings, save } = ports
  const saved = savedRowOf(ports.servers, form)
  const name = nameShown(form, saved)

  return {
    saved,
    name,
    onEndpointChange: (next) => {
      send({ type: 'endpoint-typed', endpoint: next })
    },
    onModelChange: (next) => {
      send({ type: 'model-typed', model: next })
    },
    onModelBlur: () => {
      save(settingsWith(settings, form.endpoint, form.model.trim()))
    },
    onKeyChange: (next) => {
      send({ type: 'key-typed' })
      save(settingsForKey(settings, next))
    },
    onProvider: (next) => {
      send({ type: 'provider-chosen', endpoint: providerMeta(next).endpoint })
      save(settingsForProvider(settings, next))
    },
    onLoad: (server) => {
      send({ type: 'server-loaded', server })
      save(settingsForServer(settings, server))
    },
    onTest: async () => {
      const asked = form.edits
      send({ type: 'test-started' })
      const result = await ports.listModels(settingsToTest(settings, form.endpoint))
      if (!result.ok) {
        send({ type: 'test-failed', failure: result, edits: asked })
        return
      }
      const found = modelToKeep(form.model, result.models)
      send({ type: 'test-passed', model: found, edits: asked })
      // The boxes changed while the test was out: the reducer has dropped the
      // verdict, and storing these settings would write the address that was
      // asked about over the one that has been typed since.
      if (current().edits !== asked) return
      ports.onConnected(settings.provider)
      save(settingsWith(settings, form.endpoint, found))
      ports.remember(serverToRemember(settings, form.endpoint, found, saved))
    },
    onNameChange: (next) => {
      send({ type: 'name-typed', name: next })
    },
    onRename: () => {
      if (!saved) return
      ports.rename(saved.id, name)
      send({ type: 'name-kept' })
    },
  }
}
