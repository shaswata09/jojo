/**
 * The model connection form, one transition at a time.
 *
 * These are the states a person can put the form in on either app, and what
 * the chip says in each. The phone's copy of this logic answered five of them
 * differently from the web's — it read "Connected" off a non-empty Model box —
 * and nothing could say so, because both copies lived inside components that no
 * test in this repository mounts (D20). The rule is one function now, so each
 * row of that comparison is a test here.
 *
 * `chip` below is the three-way choice both apps' JSX writes out
 * (`connected ? green : failure ? red : grey`); it is spelled here only so the
 * assertions read as what is on screen.
 */

import { describe, expect, it } from 'vitest'
import {
  connectionActions,
  connectionAt,
  connectionStep,
  isConnected,
  modelToKeep,
  nameShown,
  savedRowOf,
  serverToRemember,
  settingsForKey,
  settingsForProvider,
  settingsForServer,
  settingsToTest,
  settingsWith,
} from './model-connection'
import type { ConnectionEvent, ModelConnection, ServerEntry } from './model-connection'
import { renameServer, saveServer, serverId } from './model-server'
import type { ModelFailure, ModelServer, ModelsResult } from './model-server'
import type { ModelSettings, ProviderId } from './provider'

const chip = (form: ModelConnection) =>
  isConnected(form) ? 'Connected' : form.failure ? 'No answer' : 'Not connected'

const AT = 'http://192.168.1.20:8000/v1'
const LOCAL: ModelSettings = { provider: 'openai-compatible', endpoint: AT, model: '' }
const UNREACHABLE: ModelFailure = { ok: false, kind: 'unreachable', reason: 'Nothing answered.' }

/** A test's answer written without the count it was asked at; `after` fills that in. */
type Answer =
  | { type: 'test-failed'; failure: ModelFailure; edits?: number }
  | { type: 'test-passed'; model: string; edits?: number }
type Step = Exclude<ConnectionEvent, { type: 'test-failed' | 'test-passed' }> | Answer

/**
 * Applies events in order, as a session would.
 *
 * An answer carries the form's `edits` as they stood when its test was pressed
 * — which is what `onTest` sends — unless the step names a count itself, as
 * the stale-answer tests do.
 */
const after = (start: ModelConnection, ...events: Step[]) => {
  let asked = start.edits
  return events.reduce((form, event) => {
    if (event.type === 'test-started') asked = form.edits
    if (event.type === 'test-failed' || event.type === 'test-passed') {
      return connectionStep(form, { ...event, edits: event.edits ?? asked })
    }
    return connectionStep(form, event)
  }, start)
}

/** A form whose test has just passed for `model`. */
const passed = (model = 'meta-llama/Llama-3.1-8B') =>
  after(connectionAt(LOCAL), { type: 'test-started' }, { type: 'test-passed', model })

describe('the Connected chip: a test succeeded for what is in the boxes now', () => {
  it('says Not connected before anything has been tried', () => {
    const form = connectionAt({ provider: 'openai-compatible', endpoint: '', model: '' })
    expect(form.tested).toBeNull()
    expect(chip(form)).toBe('Not connected')
  })

  it('says Not connected when the app reopens with a stored model, and keeps the boxes filled', () => {
    // The phone lit this green. The stored model was put there by a test in an
    // earlier session, which is not a test of the server as it is today.
    const form = connectionAt({ ...LOCAL, model: 'meta-llama/Llama-3.1-8B' })
    expect(form.endpoint).toBe(AT)
    expect(form.model).toBe('meta-llama/Llama-3.1-8B')
    expect(chip(form)).toBe('Not connected')
  })

  it('does not turn green because a model id was typed', () => {
    const form = after(connectionAt(LOCAL), { type: 'model-typed', model: 'gpt-4o' })
    expect(form.model).toBe('gpt-4o')
    expect(chip(form)).toBe('Not connected')
  })

  it('says Connected once a test passes, holding the model the test settled on', () => {
    const form = passed('m1')
    expect(form).toMatchObject({ tested: true, testing: false, model: 'm1', failure: null })
    expect(chip(form)).toBe('Connected')
  })

  it('goes back to the stored name once a test passes, dropping a half-typed one', () => {
    const form = after(
      connectionAt(LOCAL),
      { type: 'name-typed', name: 'half-typ' },
      { type: 'test-started' },
      { type: 'test-passed', model: 'm1' },
    )
    expect(form.nameEdit).toBeNull()
  })

  it('says No answer after a failed test, with the failure whole and the typed model kept', () => {
    const form = after(
      connectionAt(LOCAL),
      { type: 'model-typed', model: 'gpt-4o' },
      { type: 'test-started' },
      { type: 'test-failed', failure: UNREACHABLE },
    )
    // The phone showed the green chip here, above the red reason.
    expect(chip(form)).toBe('No answer')
    expect(form.tested).toBe(false)
    expect(form.failure).toBe(UNREACHABLE)
    expect(form.model).toBe('gpt-4o')
    expect(form.testing).toBe(false)
  })

  it('takes the last failure down while a test runs, and leaves a standing pass up', () => {
    const failed = after(connectionAt(LOCAL), { type: 'test-failed', failure: UNREACHABLE })
    const retry = connectionStep(failed, { type: 'test-started' })
    expect(retry.testing).toBe(true)
    expect(chip(retry)).toBe('Not connected')

    const again = connectionStep(passed(), { type: 'test-started' })
    expect(again.testing).toBe(true)
    expect(chip(again)).toBe('Connected')
  })

  it('turns a standing pass into No answer when the next test fails', () => {
    const form = after(
      passed('m1'),
      { type: 'test-started' },
      { type: 'test-failed', failure: UNREACHABLE },
    )
    expect(chip(form)).toBe('No answer')
    expect(form.model).toBe('m1')
  })
})

describe('when a pass is forgotten', () => {
  it('forgets it, and the model, when the address changes', () => {
    const typed = after(passed('m1'), { type: 'name-typed', name: 'Workstation' })
    const form = connectionStep(typed, {
      type: 'endpoint-typed',
      endpoint: 'http://192.168.1.21:8000/v1',
    })
    expect(form).toMatchObject({
      endpoint: 'http://192.168.1.21:8000/v1',
      model: '',
      nameEdit: null,
      failure: null,
      tested: null,
    })
    expect(chip(form)).toBe('Not connected')
  })

  it('keeps it when the address is the same one, spelled with a trailing slash', () => {
    const form = connectionStep(passed('m1'), { type: 'endpoint-typed', endpoint: `${AT}/` })
    expect(form.endpoint).toBe(`${AT}/`)
    expect(form.model).toBe('m1')
    expect(chip(form)).toBe('Connected')
  })

  it('forgets it when the model is edited, and keeps what was typed', () => {
    const form = connectionStep(passed('m1'), { type: 'model-typed', model: 'm12' })
    expect(form.tested).toBeNull()
    expect(form.model).toBe('m12')
    expect(chip(form)).toBe('Not connected')
  })

  it('lets the Model box be emptied and typed again, since nothing keys off it being filled', () => {
    // On the phone an emptied Model box locked itself: the field was editable
    // only while "connected", and connected meant non-empty.
    const form = after(
      passed('m1'),
      { type: 'model-typed', model: '' },
      { type: 'model-typed', model: 'm2' },
    )
    expect(form.model).toBe('m2')
    expect(form.tested).toBeNull()
  })

  it('keeps a failure up when the model is edited: the test never asked about the model', () => {
    const failed = after(connectionAt(LOCAL), { type: 'test-failed', failure: UNREACHABLE })
    const form = connectionStep(failed, { type: 'model-typed', model: 'm1' })
    expect(form.failure).toBe(UNREACHABLE)
    expect(chip(form)).toBe('No answer')
  })

  it('forgets a pass the moment a key is typed', () => {
    const form = connectionStep(passed('m1'), { type: 'key-typed' })
    expect(form.tested).toBeNull()
    expect(form.model).toBe('m1')
    expect(chip(form)).toBe('Not connected')
  })

  it('forgets a failure the moment a key is typed', () => {
    const failed = after(connectionAt(LOCAL), { type: 'test-failed', failure: UNREACHABLE })
    const form = connectionStep(failed, { type: 'key-typed' })
    expect(form).toMatchObject({ tested: null, failure: null })
    expect(chip(form)).toBe('Not connected')
  })

  it('forgets everything the test was about when the provider is switched', () => {
    const form = connectionStep(passed('m1'), {
      type: 'provider-chosen',
      endpoint: 'http://localhost:11434',
    })
    expect(form).toMatchObject({
      endpoint: 'http://localhost:11434',
      model: '',
      tested: null,
      failure: null,
    })
    expect(chip(form)).toBe('Not connected')

    const failed = after(connectionAt(LOCAL), { type: 'test-failed', failure: UNREACHABLE })
    expect(chip(connectionStep(failed, { type: 'provider-chosen', endpoint: '' }))).toBe(
      'Not connected',
    )
  })

  it('fills the boxes from a saved server without calling it connected', () => {
    // Both apps' saved list said a row was "safe to treat as connected". It was
    // verified when it was saved, which may be months ago.
    const row: ModelServer = { id: serverId(AT, 'm9'), name: 'Desk', endpoint: AT, model: 'm9' }
    const failed = after(passed('m1'), { type: 'test-failed', failure: UNREACHABLE })
    for (const from of [connectionAt(LOCAL), passed('m1'), failed]) {
      const form = connectionStep(from, { type: 'server-loaded', server: row })
      expect(form).toMatchObject({ endpoint: AT, model: 'm9', nameEdit: null, failure: null })
      expect(form.tested).toBeNull()
      expect(chip(form)).toBe('Not connected')
    }
  })

  it('leaves the verdict alone when only the saved name is edited or kept', () => {
    const typed = connectionStep(passed('m1'), { type: 'name-typed', name: 'Desk' })
    expect(typed.nameEdit).toBe('Desk')
    expect(chip(typed)).toBe('Connected')
    const kept = connectionStep(typed, { type: 'name-kept' })
    expect(kept.nameEdit).toBeNull()
    expect(chip(kept)).toBe('Connected')
  })
})

describe('which model a passed test leaves in the box', () => {
  it('keeps the typed model when the server lists it', () => {
    expect(modelToKeep('org/m3', ['01-ai/yi-large', 'org/m3'])).toBe('org/m3')
  })

  it('compares the typed model trimmed, and keeps it trimmed', () => {
    expect(modelToKeep('  org/m3 ', ['01-ai/yi-large', 'org/m3'])).toBe('org/m3')
  })

  it('takes the first model listed when the box is empty or names one the server lacks', () => {
    expect(modelToKeep('', ['m2', 'm1'])).toBe('m2')
    expect(modelToKeep('   ', ['m2', 'm1'])).toBe('m2')
    expect(modelToKeep('gone', ['m2', 'm1'])).toBe('m2')
  })

  it('is empty rather than undefined for a list with nothing in it', () => {
    expect(modelToKeep('m1', [])).toBe('')
  })
})

describe('what gets stored', () => {
  const CLAUDE: ModelSettings = {
    provider: 'anthropic',
    endpoint: 'https://api.anthropic.com/v1',
    model: 'claude-sonnet-4-5',
    apiKey: 'sk-ant-1',
    contextWindow: 64000,
  }

  it('drops the key, the model and the address when the provider is switched', () => {
    // The phone carried the key across, which would have sent an Anthropic key
    // to OpenAI in an Authorization header.
    const next = settingsForProvider(CLAUDE, 'ollama')
    expect(next).toEqual({
      provider: 'ollama',
      endpoint: 'http://localhost:11434',
      model: '',
      apiKey: '',
      contextWindow: 64000,
    })
  })

  it('loads a saved row back whole: its provider, its address, its model and its key', () => {
    const row: ModelServer = {
      id: serverId('https://api.groq.com/openai/v1', 'llama-3.3-70b-versatile'),
      name: 'Groq',
      endpoint: 'https://api.groq.com/openai/v1',
      model: 'llama-3.3-70b-versatile',
      provider: 'groq',
      apiKey: 'gsk_1',
    }
    expect(settingsForServer(CLAUDE, row)).toEqual({
      provider: 'groq',
      endpoint: 'https://api.groq.com/openai/v1',
      model: 'llama-3.3-70b-versatile',
      apiKey: 'gsk_1',
      contextWindow: 64000,
    })
  })

  it('leaves the typed key and the chosen provider alone for a row saved before either was kept', () => {
    const row: ModelServer = { id: serverId(AT, 'm1'), name: 'm1', endpoint: AT, model: 'm1' }
    expect(settingsForServer(CLAUDE, row)).toEqual({ ...CLAUDE, endpoint: AT, model: 'm1' })
    // And writes no `apiKey` at all where there was none to keep.
    expect('apiKey' in settingsForServer(LOCAL, row)).toBe(false)
  })

  it('reads a row naming a provider this build does not know as the open-ended one', () => {
    const row: ModelServer = {
      id: serverId(AT, 'm1'),
      name: 'm1',
      endpoint: AT,
      model: 'm1',
      provider: 'from-a-newer-build',
    }
    expect(settingsForServer(CLAUDE, row).provider).toBe('openai-compatible')
  })

  it('tests and keeps the address trimmed, and tidies a pasted key', () => {
    expect(settingsToTest(LOCAL, `  ${AT} `).endpoint).toBe(AT)
    expect(settingsWith(LOCAL, ` ${AT}  `, 'm1')).toEqual({ ...LOCAL, endpoint: AT, model: 'm1' })
    expect(settingsForKey(LOCAL, '  sk-1\n').apiKey).toBe('sk-1')
  })

  it('remembers a server under the model’s name, with its provider and its key', () => {
    expect(serverToRemember(CLAUDE, CLAUDE.endpoint, 'claude-sonnet-4-5', undefined)).toEqual({
      name: 'claude-sonnet-4-5',
      endpoint: CLAUDE.endpoint,
      model: 'claude-sonnet-4-5',
      provider: 'anthropic',
      apiKey: 'sk-ant-1',
    })
  })

  it('remembers it under the name the person gave it, and without a key when there is none', () => {
    const saved: ModelServer = { id: serverId(AT, 'm1'), name: 'Desk', endpoint: AT, model: 'm1' }
    const entry = serverToRemember(LOCAL, AT, 'm1', saved)
    expect(entry).toEqual({
      name: 'Desk',
      endpoint: AT,
      model: 'm1',
      provider: 'openai-compatible',
    })
    expect('apiKey' in entry).toBe(false)
    expect('apiKey' in serverToRemember({ ...LOCAL, apiKey: '' }, AT, 'm1', saved)).toBe(false)
  })

  it('names the Saved-as field from the edit, then the stored row, then the model', () => {
    const saved: ModelServer = { id: serverId(AT, 'm1'), name: 'Desk', endpoint: AT, model: 'm1' }
    const form = passed('m1')
    expect(savedRowOf([saved], form)).toBe(saved)
    // The same address under another model is another row, not this one.
    expect(savedRowOf([saved], passed('m2'))).toBeUndefined()
    expect(nameShown(form, undefined)).toBe('m1')
    expect(nameShown(form, saved)).toBe('Desk')
    const edited = connectionStep(form, { type: 'name-typed', name: '' })
    // An emptied field is an edit, not "nothing typed": it shows empty.
    expect(nameShown(edited, saved)).toBe('')
  })
})

/**
 * An app, reduced to what the form is lent: a settings document, a saved list,
 * and a server whose answer the test decides.
 *
 * `render()` is one render of a panel — handlers built over the form and the
 * stored values as they are at that moment, which is what a component's
 * handlers close over.
 */
function app(start: ModelSettings, saved: readonly ModelServer[] = []) {
  let settings = start
  let servers = saved
  let form = connectionAt(start)
  const calls: string[] = []
  const asked: ModelSettings[] = []
  const remembered: ServerEntry[] = []
  let answer: (result: ModelsResult) => void = () => {}
  const render = () =>
    connectionActions(
      form,
      {
        settings,
        servers,
        save: (next) => {
          settings = next
          calls.push('save')
        },
        remember: (entry) => {
          servers = saveServer(servers, entry)
          remembered.push(entry)
          calls.push('remember')
        },
        rename: (id, name) => {
          servers = renameServer(servers, id, name)
          calls.push('rename')
        },
        listModels: (sent) => {
          asked.push(sent)
          calls.push('listModels')
          return new Promise<ModelsResult>((resolve) => {
            answer = resolve
          })
        },
        onConnected: (provider: ProviderId) => {
          calls.push(`connected:${provider}`)
        },
      },
      (event) => {
        form = connectionStep(form, event)
      },
      () => form,
    )
  return {
    render,
    calls,
    asked,
    remembered,
    answer: (result: ModelsResult) => {
      answer(result)
    },
    get form() {
      return form
    },
    get settings() {
      return settings
    },
    get servers() {
      return servers
    },
  }
}

describe('a whole press of Test connection, with no renderer', () => {
  it('asks the address in the box, then keeps the settings and the row once it answers', async () => {
    const panel = app({ ...LOCAL, endpoint: '' })
    panel.render().onEndpointChange(` ${AT}`)
    const pressed = panel.render().onTest()
    expect(panel.form.testing).toBe(true)
    expect(panel.asked).toEqual([{ ...LOCAL, endpoint: AT }])
    panel.answer({ ok: true, models: ['m1', 'm2'] })
    await pressed

    expect(chip(panel.form)).toBe('Connected')
    expect(panel.form.model).toBe('m1')
    expect(panel.settings).toEqual({ ...LOCAL, endpoint: AT, model: 'm1' })
    expect(panel.servers).toEqual([
      {
        id: serverId(AT, 'm1'),
        name: 'm1',
        endpoint: AT,
        model: 'm1',
        provider: 'openai-compatible',
      },
    ])
    // Reported once, on success, and by provider — never by address.
    expect(panel.calls).toEqual(['listModels', 'connected:openai-compatible', 'save', 'remember'])
    // The row it just saved is the one the Saved-as field now edits.
    expect(panel.render().saved?.id).toBe(serverId(AT, 'm1'))
  })

  it('stores nothing, reports nothing and keeps the typed model when the test fails', async () => {
    const panel = app(LOCAL)
    panel.render().onModelChange('gpt-4o')
    const pressed = panel.render().onTest()
    panel.answer(UNREACHABLE)
    await pressed

    expect(chip(panel.form)).toBe('No answer')
    expect(panel.form.failure?.reason).toBe('Nothing answered.')
    expect(panel.form.model).toBe('gpt-4o')
    expect(panel.settings).toBe(LOCAL)
    expect(panel.servers).toEqual([])
    expect(panel.calls).toEqual(['listModels'])
  })

  it('keeps a typed model the server confirms, rather than its first', async () => {
    const panel = app(LOCAL)
    panel.render().onModelChange('org/m3')
    const pressed = panel.render().onTest()
    panel.answer({ ok: true, models: ['01-ai/yi-large', 'org/m3'] })
    await pressed
    expect(panel.form.model).toBe('org/m3')
    expect(panel.settings.model).toBe('org/m3')
    expect(panel.remembered[0]?.model).toBe('org/m3')
  })

  it('keeps the name a person gave the row when the same model answers again', async () => {
    const row: ModelServer = { id: serverId(AT, 'm1'), name: 'Desk', endpoint: AT, model: 'm1' }
    const panel = app({ ...LOCAL, model: 'm1' }, [row])
    const pressed = panel.render().onTest()
    panel.answer({ ok: true, models: ['m1'] })
    await pressed
    expect(panel.remembered).toEqual([
      { name: 'Desk', endpoint: AT, model: 'm1', provider: 'openai-compatible' },
    ])
    expect(panel.servers).toHaveLength(1)
    expect(panel.servers[0]?.name).toBe('Desk')
  })

  it('asks about the address and model it was pressed with, whatever is typed while it is out', async () => {
    const panel = app(LOCAL)
    panel.render().onModelChange('m2')
    const pressed = panel.render().onTest()
    panel.render().onModelChange('m2-typed-while-waiting')
    expect(panel.asked).toEqual([{ ...LOCAL, endpoint: AT }])
    panel.answer({ ok: true, models: ['m1', 'm2'] })
    await pressed
    // The answer is about boxes that have changed, so it settles nothing.
    expect(panel.form.model).toBe('m2-typed-while-waiting')
    expect(panel.form.testing).toBe(false)
    expect(chip(panel.form)).toBe('Not connected')
  })

  it('stores nothing from a test whose address was changed while it was out', async () => {
    // The fields are not disabled during a test. The answer used to be applied
    // regardless: the chip went green for an address nothing had reached, and
    // the OLD address was saved over the one just typed.
    const panel = app(LOCAL)
    const pressed = panel.render().onTest()
    panel.render().onEndpointChange('http://10.0.0.9:8000/v1')
    panel.answer({ ok: true, models: ['m1'] })
    await pressed
    expect(panel.form.endpoint).toBe('http://10.0.0.9:8000/v1')
    expect(chip(panel.form)).toBe('Not connected')
    expect(panel.form.testing).toBe(false)
    expect(panel.settings).toBe(LOCAL)
    expect(panel.servers).toEqual([])
    expect(panel.calls).toEqual(['listModels'])
  })

  it('does not undo a provider switch made while a test was out', async () => {
    const panel = app(LOCAL)
    const pressed = panel.render().onTest()
    panel.render().onProvider('groq')
    const switched = panel.settings
    expect(switched.provider).toBe('groq')
    panel.answer({ ok: true, models: ['m1'] })
    await pressed
    // The stale pass saved `{ provider: openai-compatible, endpoint: AT }` here.
    expect(panel.settings).toBe(switched)
    expect(chip(panel.form)).toBe('Not connected')
    expect(panel.remembered).toEqual([])
    expect(panel.calls.filter((c) => c.startsWith('connected:'))).toEqual([])
  })

  it('drops a failure that arrives for boxes that have since changed', async () => {
    const panel = app(LOCAL)
    const pressed = panel.render().onTest()
    panel.render().onKeyChange('sk-new')
    panel.answer(UNREACHABLE)
    await pressed
    // "No answer" would be a verdict on a key nothing has tried.
    expect(chip(panel.form)).toBe('Not connected')
    expect(panel.form.failure).toBeNull()
    expect(panel.form.testing).toBe(false)
  })

  it('still settles a test when only the saved name was edited while it was out', async () => {
    const panel = app(LOCAL)
    const pressed = panel.render().onTest()
    panel.render().onNameChange('Desk')
    panel.answer({ ok: true, models: ['m1'] })
    await pressed
    // The name is no part of what the test asks.
    expect(chip(panel.form)).toBe('Connected')
    expect(panel.settings.model).toBe('m1')
  })

  it('keeps a trailing slash typed onto the same address from discarding its test', async () => {
    const panel = app(LOCAL)
    const pressed = panel.render().onTest()
    panel.render().onEndpointChange(`${AT}/`)
    panel.answer({ ok: true, models: ['m1'] })
    await pressed
    expect(chip(panel.form)).toBe('Connected')
  })

  it('sends the key with the test and keeps it on the remembered row', async () => {
    const panel = app({ provider: 'groq', endpoint: 'https://api.groq.com/openai/v1', model: '' })
    panel.render().onKeyChange(' gsk_1 ')
    expect(panel.settings.apiKey).toBe('gsk_1')
    const pressed = panel.render().onTest()
    expect(panel.asked[0]?.apiKey).toBe('gsk_1')
    panel.answer({ ok: true, models: ['llama-3.3-70b-versatile'] })
    await pressed
    expect(panel.remembered[0]).toMatchObject({ provider: 'groq', apiKey: 'gsk_1' })
    expect(panel.calls).toContain('connected:groq')
  })
})

describe('the other handlers a panel binds', () => {
  it('switches provider: the form empties, and the stored key goes with the model', () => {
    const panel = app({
      provider: 'anthropic',
      endpoint: 'https://x/v1',
      model: 'm',
      apiKey: 'sk-ant-1',
    })
    panel.render().onProvider('openai-compatible')
    expect(panel.form).toMatchObject({ endpoint: '', model: '', tested: null })
    expect(panel.settings).toEqual({
      provider: 'openai-compatible',
      endpoint: '',
      model: '',
      apiKey: '',
    })
  })

  it('types a key: the stored key changes and the pass before it is forgotten', async () => {
    const panel = app({ provider: 'groq', endpoint: 'https://api.groq.com/openai/v1', model: '' })
    const pressed = panel.render().onTest()
    panel.answer({ ok: true, models: ['llama-3.3-70b-versatile'] })
    await pressed
    expect(chip(panel.form)).toBe('Connected')

    panel.render().onKeyChange('gsk_2')
    expect(panel.settings.apiKey).toBe('gsk_2')
    expect(chip(panel.form)).toBe('Not connected')
    // The model the test found is not thrown away with the verdict.
    expect(panel.form.model).toBe('llama-3.3-70b-versatile')
  })

  it('loads a saved server into the boxes and the settings, untested', async () => {
    const row: ModelServer = {
      id: serverId(AT, 'm1'),
      name: 'Desk',
      endpoint: AT,
      model: 'm1',
      provider: 'ollama',
    }
    const panel = app({ ...LOCAL, endpoint: 'http://other:1/v1' }, [row])
    const pressed = panel.render().onTest()
    panel.answer({ ok: true, models: ['x'] })
    await pressed
    expect(chip(panel.form)).toBe('Connected')

    panel.render().onLoad(row)
    expect(panel.form).toMatchObject({ endpoint: AT, model: 'm1' })
    expect(chip(panel.form)).toBe('Not connected')
    expect(panel.settings).toMatchObject({ provider: 'ollama', endpoint: AT, model: 'm1' })
  })

  it('keeps what is in the Model box, trimmed, when the field is left', () => {
    const panel = app(LOCAL)
    panel.render().onEndpointChange(`${AT} `)
    panel.render().onModelChange('  m7 ')
    panel.render().onModelBlur()
    expect(panel.settings).toEqual({ ...LOCAL, endpoint: AT, model: 'm7' })
    // Keeping it is not testing it.
    expect(chip(panel.form)).toBe('Not connected')
  })

  it('renames the saved row from the Saved-as field, and goes back to reading the stored name', () => {
    const row: ModelServer = { id: serverId(AT, 'm1'), name: 'm1', endpoint: AT, model: 'm1' }
    const panel = app({ ...LOCAL, model: 'm1' }, [row])
    panel.render().onNameChange('Desk')
    expect(panel.render().name).toBe('Desk')
    panel.render().onRename()
    expect(panel.servers[0]?.name).toBe('Desk')
    expect(panel.form.nameEdit).toBeNull()
    expect(panel.render().name).toBe('Desk')

    // Blanked, the row falls back to the model id — and the field shows that,
    // because the buffer was dropped rather than left holding ''.
    panel.render().onNameChange('')
    panel.render().onRename()
    expect(panel.servers[0]?.name).toBe('m1')
    expect(panel.render().name).toBe('m1')
  })

  it('renames nothing when the boxes do not match a saved row', () => {
    const panel = app({ ...LOCAL, model: 'unsaved' })
    panel.render().onNameChange('Desk')
    panel.render().onRename()
    expect(panel.calls).toEqual([])
    expect(panel.form.nameEdit).toBe('Desk')
  })
})
