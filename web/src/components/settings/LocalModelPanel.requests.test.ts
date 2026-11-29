import { describe, expect, it } from 'vitest'
import {
  connectionActions,
  connectionAt,
  connectionStep,
  isConnected,
} from '@jojo/service/core/model-connection'
import type { ModelConnection } from '@jojo/service/core/model-connection'
import type { ModelFailure } from '@jojo/service/core/model-server'
import type { ModelSettings } from '@jojo/service/core/provider'
import source from './LocalModelPanel.tsx?raw'

/**
 * Owner request Q172: a hosted provider's Test connection must not reset the form, and
 * re-entering a key must not show "Connected" until a test succeeds.
 *
 * Both were React state transitions written inside the panel, so (D20) they
 * were pinned on its source. The transitions are `core/model-connection` now —
 * one copy, shared with the phone, and runnable — so each is RUN here, and what
 * is still read off the source is only that the panel is wired to it. The whole
 * table is in `service/kg/core/model-connection.test.ts`. The third part of the
 * request — no GET with a body — is pinned behaviourally in
 * `lib/reader-relay.test.ts` ("a relayed GET carries no body") and
 * `core/model-server.test.ts`.
 */

const code = source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1')

const HOSTED: ModelSettings = {
  provider: 'openrouter',
  endpoint: 'https://openrouter.ai/api/v1',
  model: '',
  apiKey: 'sk-or-1',
}
const NO_ANSWER: ModelFailure = { ok: false, kind: 'unreachable', reason: 'Nothing answered.' }

/** A press of Test connection that fails, after `typed` was typed into Model. */
async function failedTest(typed: string) {
  let form: ModelConnection = connectionAt(HOSTED)
  const saves: ModelSettings[] = []
  const now = () =>
    connectionActions(
      form,
      {
        settings: HOSTED,
        servers: [],
        save: (next) => saves.push(next),
        remember: () => {
          throw new Error('a failed test remembered a server')
        },
        rename: () => {},
        listModels: () => Promise.resolve(NO_ANSWER),
        onConnected: () => {
          throw new Error('a failed test was reported as connected')
        },
      },
      (event) => {
        form = connectionStep(form, event)
      },
      () => form,
    )
  now().onModelChange(typed)
  await now().onTest()
  return { form, saves }
}

/** The API key Field's own JSX. */
const keyField = /<Field\s+label=\{t\('model\.apiKey\.label'\)\}[\s\S]*?\/>/.exec(source)?.[0] ?? ''

describe('the model card and the shared connection form', () => {
  it('binds each control on the card to the shared connection form', () => {
    // D20: nothing presses these, and a handler the hook returns but no control
    // calls is a rule that silently does nothing. So each binding is read off
    // the card.
    const field = (id: string) =>
      new RegExp(`<Field\\s+(?:label=[^\\n]*\\s+)?focusId="${id}"[^]*?/>`).exec(code)?.[0] ?? ''
    expect(field('model-endpoint')).toMatch(/onEndpointChange\(e\.target\.value\)/)
    expect(field('model-api-key')).toMatch(/onKeyChange\(e\.target\.value\)/)
    expect(field('model-name')).toMatch(
      /onModelChange\(e\.target\.value\)\s*\}\}\s*onBlur=\{onModelBlur\}/,
    )
    expect(field('model-saved-as')).toMatch(
      /onNameChange\(e\.target\.value\)\s*\}\}\s*onBlur=\{onRename\}/,
    )
    expect(code).toMatch(/<select[^]*?onProvider\(e\.target\.value as ProviderId\)/)
    expect(code).toMatch(
      /<SavedServers[^]*?onLoad=\{\(server\) => \{\s*setListOpen\(false\)\s*onLoad\(server\)\s*\}\}/,
    )
    // Lent to the hook as they are: this app's storage and this app's `fetch`.
    expect(code).toMatch(
      /useModelConnection\(\{\s*settings,\s*servers,\s*save,\s*remember,\s*rename,\s*listModels,\s*onConnected:/,
    )
    // Nothing on the card writes the connection's settings behind the form's
    // back: the only `save(` left is the context window's and the reasoning
    // mode's, neither of which a test is about.
    expect([...code.matchAll(/\bsave\(/g)]).toHaveLength(2)
    expect(code).not.toMatch(/\b(remember|rename|listModels)\(/)
  })
})

describe('Q172 — testing a connection', () => {
  it('reads the failure branch it means to', async () => {
    // The branch is the shared form's, and the panel's Test button presses it.
    const { form } = await failedTest('meta-llama/llama-3.3-70b-instruct')
    expect(form.tested).toBe(false)
    expect(form.failure).toBe(NO_ANSWER)
    expect(code).toMatch(/\bonTest,\s[\s\S]*?\} = useModelConnection\(\{/)
    expect(code).toMatch(/onClick=\{\(\) => \{\s*void onTest\(\)\s*\}\}/)
    // And the panel keeps no copy of that state for itself.
    expect(code).not.toMatch(/\bset(Tested|Failure|Model|Endpoint|Testing|NameEdit)\(/)
  })

  it('keeps the model the person typed when the test fails', async () => {
    const { form, saves } = await failedTest('meta-llama/llama-3.3-70b-instruct')
    expect(form.model).toBe('meta-llama/llama-3.3-70b-instruct')
    expect(saves).toEqual([])
  })

  it('calls the card connected only after a successful test', () => {
    const stored = connectionAt({ ...HOSTED, model: 'meta-llama/llama-3.3-70b-instruct' })
    expect(isConnected(stored)).toBe(false)
    expect(isConnected(connectionStep(stored, { type: 'model-typed', model: 'gpt-4o' }))).toBe(
      false,
    )
    // `edits` is the form's count when the test was pressed; an answer for a
    // different count is about boxes that have since changed, and is dropped.
    const answered = { edits: stored.edits }
    expect(
      isConnected(connectionStep(stored, { type: 'test-failed', failure: NO_ANSWER, ...answered })),
    ).toBe(false)
    expect(
      isConnected(connectionStep(stored, { type: 'test-passed', model: 'gpt-4o', ...answered })),
    ).toBe(true)
    // The card's `connected` is that answer, not one worked out here.
    expect(code).toMatch(/\bconnected,\s[\s\S]*?\} = useModelConnection\(\{/)
    expect(code).not.toMatch(/const connected =/)
    expect(code).toMatch(/\{connected \? \(\s*<Chip tone="green">/)
  })

  it('forgets the last verdict the moment a key is typed', () => {
    const start = connectionAt(HOSTED)
    const passed = connectionStep(start, {
      type: 'test-passed',
      model: 'gpt-4o',
      edits: start.edits,
    })
    expect(connectionStep(passed, { type: 'key-typed' }).tested).toBeNull()
    expect(keyField).toMatch(/onChange=\{\(e\) => \{[\s\S]*?onKeyChange\(e\.target\.value\)/)
  })
})
