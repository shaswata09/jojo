/**
 * What `useAgent` tells a run about the conversation it belongs to.
 *
 * Review 2026-11-17 found that the approval mode was captured once at send:
 * a person switched a running Auto conversation to Manual, the screen showed
 * Manual, and the run kept writing unasked until it ended. The fix has two
 * tested halves — `liveGate` reads the conversation as it is now
 * (`agent-runs.test.ts`), and the loop asks its gate before every call
 * (`agent/loop-guards.test.ts`) — and one line that joins them, which sat
 * inside the hook's `send`, where nothing ran it (D20). Put back to
 * `GATE_FOR[thread.approval ?? 'manual']`, a value captured at send, it broke
 * neither half's tests and brought the bug back whole.
 *
 * So the options are built by `threadRunOptions`, a plain function, and held
 * here two ways: by asking the gate it built, and by driving a real run
 * through the registry with exactly what the hook would hand it — the joined
 * path, because two correct halves composed wrongly is what survived.
 */

import { describe, expect, it, vi } from 'vitest'
import type { ToolHost } from '../agent/execute'
import type { GateMode } from '../agent/types'
import type { NodeId } from '../core/model'
import type { ChatMessage, Turn } from '../core/model-server'
import { MutableSnapshot } from '../core/snapshot'
import type { GraphSnapshot } from '../core/snapshot'
import { createRepository } from '../repo/repository'
import type { ToolName } from '../tools/index'
import { createToolRuntime } from '../tools/runtime'
import { createAgentRuns } from './agent-runs'
import type { AgentEntry, StartOptions } from './agent-runs'
import { threadRunOptions } from './use-agent'
import type { RunThread } from './use-agent'
/*
 * Loaded here so the registry's first run finds it cached. `agent-runs.ts`
 * imports the loop on a run's first use, not at boot, and that cold load alone
 * took longer than `vi.waitFor`'s one second on a busy machine — the first
 * run below timed out waiting for a step that was only late.
 */
import '../agent/loop'

type Options = Parameters<typeof createRepository>[0]

const nullDriver = (): Options['driver'] => ({
  open: async () => ({ ok: true, value: { version: 1, from: 0, migrated: [], crossTab: false } }),
  readAll: async () => ({ ok: true, value: { nodes: [], edges: [], meta: [], ops: [] } }),
  commit: async () => ({ ok: true, value: undefined }),
  replace: async () => ({ ok: true, value: undefined }),
  seedIfPristine: async () => ({ ok: true, value: true }),
  destroy: async () => ({ ok: true, value: undefined }),
  onRemoteCommit: () => () => {},
  onBlocking: () => () => {},
  close: () => {},
})

const START = Date.parse('2026-10-12T15:00:00.000Z')

/** A real repository and runtime, and the host `useToolHost` builds over them. */
function world() {
  let tick = 0
  const now = () => new Date(START + tick++ * 1000).toISOString()
  const repo = createRepository({
    driver: nullDriver(),
    snapshot: new MutableSnapshot(),
    meta: {
      schemaVersion: 1,
      createdAt: new Date(START).toISOString(),
      lastOpenedAt: new Date(START).toISOString(),
      dataSet: 'empty',
      seededAt: null,
      handoverAt: null,
    },
    now,
  })
  const runtime = createToolRuntime({ repo, now })
  const host: ToolHost = {
    memory: () => repo.getSnapshot() as GraphSnapshot,
    today: () => '2026-10-12',
    check: (name, input) => runtime.check(name as ToolName, input) as never,
    run: (name, input) => runtime.run(name as ToolName, input as never) as never,
  }
  /** A stored conversation, left on what it gets without choosing unless a mode is given. */
  const conversation = (mode?: 'manual' | 'semi' | 'auto'): NodeId => {
    const id = runtime.runOrThrow('assistant.thread.create', { title: 'Two applications' })
    if (mode !== undefined) runtime.runOrThrow('assistant.thread.auto.set', { id, mode })
    return id
  }
  /** The setting's control on the conversation's screen. */
  const switchTo = (id: NodeId, mode: 'manual' | 'semi' | 'auto') =>
    runtime.runOrThrow('assistant.thread.auto.set', { id, mode })
  const applications = () =>
    repo
      .getSnapshot()
      .ofType('application')
      .map((a) => repo.getSnapshot().one(a.id, 'AT', 'organisation')?.props.name)
  return { host, runtime, conversation, switchTo, applications }
}

/** The conversation as the screen held it when Send was pressed. */
const asSent = (over: Partial<RunThread> = {}): RunThread => ({
  history: [],
  entries: [],
  approval: undefined,
  context: undefined,
  focus: undefined,
  ...over,
})

/** What the loop is told when it asks the gate before a call. A captured mode answers itself. */
const ask = (options: Pick<StartOptions, 'gate'>): GateMode | undefined =>
  typeof options.gate === 'function' ? options.gate() : options.gate

describe('the approval gate a run is handed', () => {
  it('answers Manual for the next call once the conversation is switched from Auto', () => {
    const w = world()
    const id = w.conversation('auto')
    // Built once, at send, while the conversation was on Auto.
    const options = threadRunOptions(w.host, id, asSent({ approval: 'auto' }))
    expect(ask(options)).toBe('none')

    w.switchTo(id, 'manual')

    expect(ask(options)).toBe('writes')
  })

  it('follows every later change too, in either direction', () => {
    const w = world()
    const id = w.conversation('manual')
    const options = threadRunOptions(w.host, id, asSent({ approval: 'manual' }))

    w.switchTo(id, 'semi')
    expect(ask(options)).toBe('destructive')
    w.switchTo(id, 'auto')
    expect(ask(options)).toBe('none')
    w.switchTo(id, 'manual')
    expect(ask(options)).toBe('writes')
  })

  it('is Manual for a conversation with no stored mode', () => {
    const w = world()
    const id = w.conversation()
    expect(ask(threadRunOptions(w.host, id, asSent()))).toBe('writes')
  })

  it('is Manual when the conversation cannot be read and the screen had no mode either', () => {
    const w = world()
    const gone = 'thread:0192f3a2-1c4d-7000-8000-00000000dead' as NodeId
    expect(ask(threadRunOptions(w.host, gone, asSent()))).toBe('writes')
  })

  it('falls back to the mode the screen had at send only when the conversation cannot be read', () => {
    const w = world()
    const gone = 'thread:0192f3a2-1c4d-7000-8000-00000000dead' as NodeId
    expect(ask(threadRunOptions(w.host, gone, asSent({ approval: 'auto' })))).toBe('none')
    // Readable, so what is stored wins over what the screen believed.
    const id = w.conversation('manual')
    expect(ask(threadRunOptions(w.host, id, asSent({ approval: 'auto' })))).toBe('writes')
  })
})

describe('what else a run is told about its conversation', () => {
  const history: ChatMessage[] = [{ role: 'user', content: 'earlier' }]
  const entries: AgentEntry[] = [{ kind: 'you', id: 't0', text: 'earlier' }]

  it('carries the conversation it is for, its transcript both ways, and the host', () => {
    const w = world()
    const id = w.conversation()
    const options = threadRunOptions(
      w.host,
      id,
      asSent({ history, entries, context: 'They are applying to Rice.', focus: 'Rice — draft' }),
    )

    expect(options.threadId).toBe(id)
    // `history` is what the model reads; `entries` is what is written back.
    expect(options.history).toBe(history)
    expect(options.entries).toBe(entries)
    expect(options.host).toBe(w.host)
    expect(options.context).toBe('They are applying to Rice.')
    expect(options.focus).toBe('Rice — draft')
  })

  it('leaves the summary and the focus out when the conversation has none', () => {
    const w = world()
    const options = threadRunOptions(w.host, w.conversation(), asSent({ history, entries }))
    expect(Object.keys(options).sort()).toEqual(['entries', 'gate', 'history', 'host', 'threadId'])
  })
})

/*
 * The joined path. A scripted model asks for two writes; the registry and the
 * loop are the real ones, and the run is started with what `threadRunOptions`
 * built — the same spread `useAgent`'s `send` makes.
 */
describe('a run in a conversation whose approval mode changes while it works', () => {
  const calls = (name: string, args: unknown): Turn => ({
    ok: true,
    text: null,
    toolCalls: [{ id: 'c1', name, args, raw: JSON.stringify(args) }],
    finishReason: 'tool_calls',
  })
  const says = (text: string): Turn => ({ ok: true, text, toolCalls: [], finishReason: 'stop' })
  const application = (org: string) => ({
    org,
    role: 'Assistant professor',
    roleTag: 'Assistant Professor',
    stage: 'draft',
  })

  /** Asks to add Rice, then Baylor, then stops. `between` runs while it works out the second. */
  const twoWrites = (between: () => void) => {
    let turn = 0
    return async (): Promise<Turn> => {
      turn += 1
      if (turn === 1) return calls('application_create', application('Rice'))
      if (turn === 2) {
        between()
        return calls('application_create', application('Baylor'))
      }
      return says('Done.')
    }
  }

  it('stops and asks before the next write once the person switches Auto to Manual', async () => {
    const w = world()
    const id = w.conversation('auto')
    const runs = createAgentRuns()
    // The person reaches for the control after the first write has landed.
    const llm = twoWrites(() => w.switchTo(id, 'manual'))

    runs.start({
      ...threadRunOptions(w.host, id, asSent({ approval: 'auto' })),
      prompt: 'add Rice and Baylor',
      llm: () => llm,
    })

    // The second write is parked on the run, waiting for an answer.
    await vi.waitFor(() => expect(runs.get(id)?.pending?.step.name).toBe('application.create'))
    expect(runs.get(id)?.pending?.step.args).toMatchObject({ org: 'Baylor' })
    // The first ran unasked, under Auto; the second has not run.
    expect(w.applications()).toEqual(['Rice'])

    runs.decide(id, false)
    await vi.waitFor(() => expect(runs.get(id)?.busy).toBe(false))
    expect(w.applications()).toEqual(['Rice'])
  })

  it('goes on unasked while the conversation stays on Auto', async () => {
    const w = world()
    const id = w.conversation('auto')
    const runs = createAgentRuns()
    const llm = twoWrites(() => {})

    runs.start({
      ...threadRunOptions(w.host, id, asSent({ approval: 'auto' })),
      prompt: 'add Rice and Baylor',
      llm: () => llm,
    })

    await vi.waitFor(() => expect(runs.get(id)?.busy).toBe(false))
    expect(runs.get(id)?.pending).toBeNull()
    expect(w.applications()).toEqual(['Rice', 'Baylor'])
  })

  it('stops asking once the person switches Manual to Auto', async () => {
    const w = world()
    const id = w.conversation()
    const runs = createAgentRuns()
    const llm = twoWrites(() => {})

    runs.start({
      ...threadRunOptions(w.host, id, asSent()),
      prompt: 'add Rice and Baylor',
      llm: () => llm,
    })

    // Manual without choosing: the first write waits for an answer.
    await vi.waitFor(() => expect(runs.get(id)?.pending?.step.args).toMatchObject({ org: 'Rice' }))
    expect(w.applications()).toEqual([])

    w.switchTo(id, 'auto')
    runs.decide(id, true)

    // The second is not asked about at all.
    await vi.waitFor(() => expect(runs.get(id)?.busy).toBe(false))
    expect(w.applications()).toEqual(['Rice', 'Baylor'])
  })
})
