/**
 * The registry that owns a conversation's run instead of a component owning it.
 *
 * Every test here is a thing that was broken before it existed, and the ones
 * that matter most are the ones about IDENTITY: which conversation a run belongs
 * to, and whether answering one can overwrite another. Those were the silent
 * failures — the loud one (a run that stopped) was only ever the visible half.
 */

import { describe, expect, it, vi } from 'vitest'
import { MutableSnapshot } from '../core/snapshot'
import type { ToolHost } from '../agent/execute'
import type { ChatMessage, Turn } from '../core/model-server'
import type { NodeId } from '../core/model'
import { createAgentRuns } from './agent-runs'
import { RESERVED_FOR_REPLY } from '../agent/budget'
import { RESIDENT } from '../agent/retrieve'
import { CATALOG } from '../agent/catalog'
import type { RunSignal, StartOptions } from './agent-runs'
import { runAgent } from '../agent/loop'

/*
 * The real loop, watched. Every test below drives `runAgent` for real — that
 * is the point of a registry tested with a two-line fake model — but two of
 * `StartOptions`' fields were accepted, documented, and never handed on, and
 * only the options object itself can show that. So the loop is wrapped, not
 * replaced: it runs as it always did and also records what it was given.
 */
vi.mock('../agent/loop', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../agent/loop')>()
  return { ...actual, runAgent: vi.fn(actual.runAgent) }
})

const answering = (text: string): Turn => ({ ok: true, text, toolCalls: [], finishReason: 'stop' })

const host: ToolHost = {
  memory: () => new MutableSnapshot(),
  today: () => '2026-09-14',
  check: (_n, input) => ({ ok: true, value: input }),
  run: () => ({ ok: true, output: null, announcement: { title: 'Done' }, undo: null }),
}

/** A model that answers immediately with the question echoed back. */
const echo = async (messages: readonly ChatMessage[]) => {
  const asked = [...messages].reverse().find((m) => m.role === 'user')
  return answering(`answered:${String(asked?.content ?? '')}`)
}

/** A model that does not answer until told to. */
function heldModel() {
  let release: (turn: Turn) => void = () => {}
  const held = new Promise<Turn>((resolve) => {
    release = resolve
  })
  return { llm: async () => held, answer: (text: string) => release(answering(text)) }
}

const A = 'thread:a' as NodeId
const B = 'thread:b' as NodeId

const settle = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0)
  })

describe('a run that outlives whatever started it', () => {
  it('finishes and reports the thread it was FOR', async () => {
    const runs = createAgentRuns()
    const onSettled = vi.fn()
    runs.start({ threadId: A, prompt: 'hello', history: [], llm: () => echo, host, onSettled })

    await vi.waitFor(() => expect(onSettled).toHaveBeenCalled())
    const [threadId, entries] = onSettled.mock.calls[0]!
    expect(threadId).toBe(A)
    expect(entries.map((e: { kind: string }) => e.kind)).toEqual(['you', 'answer'])
  })

  it('keeps the question the moment it is asked, before any answer exists', () => {
    const runs = createAgentRuns()
    const { llm } = heldModel()
    runs.start({ threadId: A, prompt: 'what next', history: [], llm: () => llm, host })

    const run = runs.get(A)
    expect(run?.busy).toBe(true)
    expect(run?.entries).toEqual([{ kind: 'you', id: 'e1', text: 'what next' }])
  })

  /*
   * The literal complaint. Two conversations working at once was impossible
   * before — one hook, one `busy`, one abort object, one transcript — and the
   * thread list disabled every other conversation while anything ran.
   */
  it('runs two conversations at once, without either noticing the other', async () => {
    const runs = createAgentRuns()
    const first = heldModel()
    const second = heldModel()
    const settled: string[] = []
    const onSettled = (threadId: NodeId) => settled.push(threadId)

    runs.start({
      threadId: A,
      prompt: 'about A',
      history: [],
      llm: () => first.llm,
      host,
      onSettled,
    })
    runs.start({
      threadId: B,
      prompt: 'about B',
      history: [],
      llm: () => second.llm,
      host,
      onSettled,
    })

    expect([...runs.busyThreads()].sort()).toEqual([A, B])

    second.answer('B is done')
    await vi.waitFor(() => expect(settled).toEqual([B]))
    expect(runs.get(A)?.busy).toBe(true)
    expect(runs.busyThreads()).toEqual([A])

    first.answer('A is done')
    await vi.waitFor(() => expect(settled).toEqual([B, A]))
    expect(runs.busyThreads()).toEqual([])
  })

  /*
   * Each conversation keeps its own transcript. The old code had one `history`
   * ref and one `settled` array per hook, so a second run seeded itself from
   * the first's entries and whichever finished last overwrote the other —
   * `assistant.thread.set` replaces the list wholesale.
   */
  it('never lets one conversation’s answer land in another', async () => {
    const runs = createAgentRuns()
    const saved = new Map<NodeId, string[]>()
    const onSettled = (threadId: NodeId, entries: readonly { kind: string }[]) => {
      saved.set(
        threadId,
        entries.map((e) => e.kind),
      )
    }
    runs.start({ threadId: A, prompt: 'A', history: [], llm: () => echo, host, onSettled })
    runs.start({ threadId: B, prompt: 'B', history: [], llm: () => echo, host, onSettled })

    await vi.waitFor(() => expect(saved.size).toBe(2))
    expect(runs.get(A)?.entries.some((e) => e.kind === 'you' && e.text === 'A')).toBe(true)
    expect(runs.get(A)?.entries.some((e) => e.kind === 'you' && e.text === 'B')).toBe(false)
    expect(runs.get(B)?.entries.some((e) => e.kind === 'you' && e.text === 'B')).toBe(true)
  })

  it('refuses a second send into a conversation already working', () => {
    const runs = createAgentRuns()
    const { llm } = heldModel()
    runs.start({ threadId: A, prompt: 'first', history: [], llm: () => llm, host })
    runs.start({ threadId: A, prompt: 'second', history: [], llm: () => llm, host })

    expect(runs.get(A)?.entries.filter((e) => e.kind === 'you')).toHaveLength(1)
  })

  it('ignores an empty prompt rather than starting a run for it', () => {
    const runs = createAgentRuns()
    runs.start({ threadId: A, prompt: '   ', history: [], llm: () => echo, host })
    expect(runs.get(A)).toBeUndefined()
  })
})

describe('an approval that outlives the screen that asked', () => {
  /** A model that asks to delete something, once. */
  function deleting() {
    let asked = false
    const llm = async (): Promise<Turn> => {
      if (asked) return answering('done')
      asked = true
      return {
        ok: true,
        text: null,
        toolCalls: [{ id: 'c1', name: 'application_delete', args: { id: 'app:1' }, raw: '{}' }],
        finishReason: 'tool_calls',
      }
    }
    return llm
  }

  /*
   * The deadlock. The approval used to resolve from a button rendered inside
   * the transcript, so closing the page left `runAgent` parked on a promise
   * nobody could reach — forever, un-abortable, and the exchange was never
   * saved.
   */
  it('parks on the run, where anything can answer it', async () => {
    const runs = createAgentRuns()
    const onSettled = vi.fn()
    runs.start({
      threadId: A,
      prompt: 'delete it',
      history: [],
      llm: () => deleting(),
      host,
      onSettled,
    })

    await vi.waitFor(() => expect(runs.get(A)?.pending).not.toBeNull())
    expect(runs.waiting().map((r) => r.threadId)).toEqual([A])
    expect(runs.get(A)?.pending?.step.name).toBe('application.delete')

    runs.decide(A, true)
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalled())
    expect(runs.get(A)?.pending).toBeNull()
  })

  it('lets a parked run be stopped, rather than stranding it', async () => {
    const runs = createAgentRuns()
    const onSettled = vi.fn()
    runs.start({
      threadId: A,
      prompt: 'delete it',
      history: [],
      llm: () => deleting(),
      host,
      onSettled,
    })
    await vi.waitFor(() => expect(runs.get(A)?.pending).not.toBeNull())

    runs.stop(A)
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalled())
    expect(runs.get(A)?.busy).toBe(false)
    expect(runs.get(A)?.pending).toBeNull()
  })

  it('does nothing when asked to decide something that is not waiting', () => {
    const runs = createAgentRuns()
    expect(() => runs.decide(A, true)).not.toThrow()
  })
})

describe('what a screen subscribes to', () => {
  it('tells listeners when anything changes', async () => {
    const runs = createAgentRuns()
    const seen = vi.fn()
    const off = runs.subscribe(seen)
    runs.start({ threadId: A, prompt: 'hello', history: [], llm: () => echo, host })
    await settle()
    expect(seen).toHaveBeenCalled()
    off()
  })

  /*
   * `useSyncExternalStore` compares by reference, so a getter that mints a
   * fresh array on every call re-renders forever. `queue.ts` and
   * `kg-context.ts` both make this promise about their getters.
   */
  it('returns the same list between changes, so React can compare it', async () => {
    const runs = createAgentRuns()
    const { llm } = heldModel()
    runs.start({ threadId: A, prompt: 'hello', history: [], llm: () => llm, host })
    const once = runs.busyThreads()
    expect(runs.busyThreads()).toBe(once)
    await settle()
    expect(runs.busyThreads()).toBe(once)
  })

  it('stops unsubscribed listeners being called', async () => {
    const runs = createAgentRuns()
    const seen = vi.fn()
    runs.subscribe(seen)()
    runs.start({ threadId: A, prompt: 'hello', history: [], llm: () => echo, host })
    await settle()
    expect(seen).not.toHaveBeenCalled()
  })

  it('forgets a conversation on request, stopping it first', async () => {
    const runs = createAgentRuns()
    const { llm } = heldModel()
    runs.start({ threadId: A, prompt: 'hello', history: [], llm: () => llm, host })
    runs.forget(A)
    expect(runs.get(A)).toBeUndefined()
    expect(runs.busyThreads()).toEqual([])
  })

  it('stops everything when the store underneath is going away', async () => {
    const runs = createAgentRuns()
    const onSettled = vi.fn()
    runs.start({
      threadId: A,
      prompt: 'a',
      history: [],
      llm: () => heldModel().llm,
      host,
      onSettled,
    })
    runs.start({
      threadId: B,
      prompt: 'b',
      history: [],
      llm: () => heldModel().llm,
      host,
      onSettled,
    })
    runs.stopAll()
    // The flag is set; the loop notices between rounds. What matters here is
    // that neither is left parked on a person who has gone.
    expect(runs.waiting()).toEqual([])
  })
})

describe('stopping a run', () => {
  /*
   * Stop used to mean "finish this round first". The loop reads a plain
   * `{aborted}` flag between rounds, so on a slow model the UI said stopped
   * while the HTTP request stayed open to its sixty-second timeout. The flag
   * carries a subscription now, and the app hangs its AbortController on it.
   */
  it('tells the app to cancel its request, not just the loop', async () => {
    const runs = createAgentRuns()
    const cancelled = vi.fn()
    const held = heldModel()

    runs.start({
      threadId: A,
      prompt: 'hello',
      history: [],
      host,
      llm: (signal) => {
        signal.onAbort(cancelled)
        return held.llm
      },
    })

    expect(cancelled).not.toHaveBeenCalled()
    runs.stop(A)
    expect(cancelled).toHaveBeenCalledTimes(1)
  })

  it('fires immediately for a subscriber that arrives after the stop', () => {
    const runs = createAgentRuns()
    const late = vi.fn()
    // Collected rather than assigned to a `let`: TypeScript narrows a variable
    // initialised to `null` and cannot see the assignment inside the callback.
    const handed: RunSignal[] = []
    runs.start({
      threadId: A,
      prompt: 'hello',
      history: [],
      host,
      llm: (signal) => {
        handed.push(signal)
        return heldModel().llm
      },
    })
    runs.stop(A)
    handed[0]?.onAbort(late)
    expect(late).toHaveBeenCalledTimes(1)
  })
})

describe('carrying the tool set between turns', () => {
  it('starts the next turn from what the last one was offered', async () => {
    /*
     * The retriever's carry is grow-only and was never exercised: `carried` was
     * hard-wired to `null`, so turn one sent a narrowed set and turn two — "yes,
     * do that", which matches no seed and makes the retriever abstain — sent the
     * entire catalog. A conversation whose prompt prefix changes size between
     * turns cannot be prefix-cached, and on a small model the second message is
     * where the window runs out.
     */
    const runs = createAgentRuns()
    const seen: number[] = []
    /*
     * The answer is a QUESTION, and it has to be one now.
     *
     * This fixture is a model that calls nothing and says "done", which is
     * exactly the shape `verify-gate.ts` was built to catch — "add a reminder
     * for Thursday" answered with a bare completion and no write is the 44% of
     * the benchmark `bench-score.ts` records an agent scoring for no work. The
     * gate therefore spends one extra round sending it back, and `seen` grew a
     * third entry that belongs to turn ONE, so `seen[1]` stopped being turn
     * two's offer and this test stopped measuring the carry it is named for.
     *
     * A clarifying question is the one answer the gate must always accept — the
     * `ambiguity` conversations score asking as the correct move — so it keeps
     * one round per turn and leaves the assertions below measuring what they
     * say.
     */
    const llm = () => async (_m: readonly ChatMessage[], tools: readonly unknown[]) => {
      seen.push(tools.length)
      return answering('Which day did you mean?')
    }

    runs.start({ threadId: A, prompt: 'add a reminder for Thursday', history: [], llm, host })
    await vi.waitFor(() => expect(runs.get(A)?.busy).toBe(false))
    const narrowed = runs.get(A)?.offered
    expect(narrowed, 'the opener should have narrowed').not.toBeNull()

    runs.start({ threadId: A, prompt: 'yes, do that', history: [], llm, host })
    await vi.waitFor(() => expect(seen.length).toBe(2))

    /*
     * The follow-up must not be offered MORE than the opener. The carry is
     * grow-only, so equal or a little larger is correct; jumping to the whole
     * catalog is the defect.
     */
    expect(seen[1]).toBeLessThanOrEqual((seen[0] ?? 0) + RESIDENT.length)
    expect(seen[1]).toBeLessThan(CATALOG.length)
  })

  it('keeps two conversations’ tool sets apart', async () => {
    // Carried per thread. Two conversations about different things must not
    // inherit each other's tools.
    const runs = createAgentRuns()
    const llm = () => async () => answering('done')

    runs.start({ threadId: A, prompt: 'delete the Rice application', history: [], llm, host })
    await vi.waitFor(() => expect(runs.get(A)?.busy).toBe(false))
    runs.start({ threadId: B, prompt: 'what is on this week', history: [], llm, host })
    await vi.waitFor(() => expect(runs.get(B)?.busy).toBe(false))

    expect(runs.get(A)?.offered).not.toEqual(runs.get(B)?.offered)
  })
})

/**
 * The seam between a compaction and the conversation that has to remember it.
 *
 * The loop can summarise perfectly and the thread can store perfectly, and a
 * long chat still forgets everything if nothing carries one to the other. That
 * "nothing" is four lines in `start`, it has no visible symptom when it is
 * missing — the turn answers normally — and every other test in this file
 * passed without it. So it is tested here rather than trusted.
 */
describe('what a compaction has to tell the thread', () => {
  /**
   * Long enough that the fixed part plus history cannot fit the window — and
   * COARSE enough that the cut leaves room for a summary.
   *
   * The share `fitHistory` grants is bounded by the room the fitted tail
   * leaves under the ceiling, and the tail is packed in whole messages: with
   * 400-char turns it packed to within nothing of the ceiling and the share
   * came out at 0 chars, which is below `MIN_SUMMARY_CHARS` and so a turn on
   * which `compact` is never called. Measured at this window: 400-char turns
   * leave 0, 2,000-char turns leave 1,979 (40 dropped, 20 to summarise).
   */
  const longHistory = (turns: number): ChatMessage[] =>
    Array.from({ length: turns }, (_, i) => [
      { role: 'user' as const, content: `question ${String(i)} ${'x'.repeat(2000)}` },
      { role: 'assistant' as const, content: `answer ${String(i)} ${'y'.repeat(2000)}` },
    ]).flat()

  it('reports the summary, the thread it belongs to, and how far it reaches', async () => {
    const runs = createAgentRuns()
    const onCompacted = vi.fn()

    runs.start({
      threadId: A,
      prompt: 'and what about the last one',
      history: longHistory(20),
      llm: () => echo,
      host,
      tools: ['memory.overview'],
      // Relative to the reserve, not a bare number: `4_000` silently became an
      // OVERFLOW (nothing compacts, because no amount of history would help)
      // the moment the reply reserve was raised to what a reasoning model needs.
      window: RESERVED_FOR_REPLY + 4_000,
      summariser: { ask: async () => answering('You asked about twenty applications at Rice.') },
      onCompacted,
    })

    await vi.waitFor(() => expect(onCompacted).toHaveBeenCalled())
    const [threadId, context, through] = onCompacted.mock.calls[0]!
    expect(threadId).toBe(A)
    expect(context).toContain('twenty applications at Rice')
    // The count is what stops the NEXT turn summarising the same exchanges
    // again, so a zero here would be a compaction that repeats forever.
    expect(through).toBeGreaterThan(0)
  })

  it('says nothing when the conversation fit', async () => {
    const runs = createAgentRuns()
    const onCompacted = vi.fn()
    const onSettled = vi.fn()

    runs.start({
      threadId: A,
      prompt: 'hello',
      history: [],
      llm: () => echo,
      host,
      tools: ['memory.overview'],
      window: 128_000,
      summariser: { ask: async () => answering('should never be asked') },
      onCompacted,
      onSettled,
    })

    await vi.waitFor(() => expect(onSettled).toHaveBeenCalled())
    expect(onCompacted).not.toHaveBeenCalled()
  })
})

/**
 * What the loop is told about a conversation that has been compacted before.
 *
 * `use-agent.ts` passed `context` and `start` accepted it, and it stopped on
 * this side of `runAgent`: the summary was paid for, stored on the thread, and
 * then never sent. The next turn's history began after the covered prefix
 * with nothing standing in for it — every stored fact from before the boundary
 * was gone on the turn after it was written. `thread` is what lets the
 * summary's pointer line name the conversation the full exchange still lives
 * in, so a model missing a detail reads it back rather than guessing.
 */
describe('what a compacted thread is started with', () => {
  it('forwards the stored summary and the thread to the loop', async () => {
    const runs = createAgentRuns()
    const onSettled = vi.fn()
    vi.mocked(runAgent).mockClear()

    runs.start({
      threadId: A,
      prompt: 'and the deadline?',
      history: [],
      llm: () => echo,
      host,
      tools: ['memory.overview'],
      context: 'The person applied to Rice (app:0192a) and prefers remote roles.',
      onSettled,
    })

    await vi.waitFor(() => expect(onSettled).toHaveBeenCalled())
    const options = vi.mocked(runAgent).mock.calls[0]?.[0]
    expect(options?.context).toBe(
      'The person applied to Rice (app:0192a) and prefers remote roles.',
    )
    expect(options?.thread).toEqual({ id: A })
  })

  it('reaches the model as a note with the pointer to this conversation', async () => {
    // The join, not just the plumbing: what the model is actually sent.
    const runs = createAgentRuns()
    const onSettled = vi.fn()
    const seen: ChatMessage[][] = []
    const watching = async (messages: readonly ChatMessage[]) => {
      seen.push([...messages])
      return echo(messages)
    }

    runs.start({
      threadId: A,
      prompt: 'and the deadline?',
      history: [],
      llm: () => watching,
      host,
      tools: ['memory.overview'],
      context: 'The person applied to Rice (app:0192a).',
      onSettled,
    })

    await vi.waitFor(() => expect(onSettled).toHaveBeenCalled())
    const note = seen[0]?.find((m) => m.role === 'system' && m.content.includes('Rice (app:0192a)'))
    expect(note).toBeDefined()
    expect(note?.content).toContain(A)
  })

  it('leaves the loop without a summary when the thread has none', async () => {
    // `undefined` and absent are not the same thing under
    // `exactOptionalPropertyTypes`, and the loop's own guard is `=== undefined`
    // — but a key that is present is a key some future `in` check will see.
    const runs = createAgentRuns()
    const onSettled = vi.fn()
    vi.mocked(runAgent).mockClear()

    runs.start({ threadId: B, prompt: 'hello', history: [], llm: () => echo, host, onSettled })

    await vi.waitFor(() => expect(onSettled).toHaveBeenCalled())
    const options = vi.mocked(runAgent).mock.calls[0]?.[0]
    expect(options).toBeDefined()
    expect(options && 'context' in options).toBe(false)
    expect(options?.thread).toEqual({ id: B })
  })
})

/**
 * Two turns of one conversation, each calling a tool.
 *
 * `runAgent`'s step counter restarts at 0 every run, and `record` upserts by
 * entry id — so turn two's first step arrived as the same id as turn one's and
 * overwrote it IN PLACE. Turn one's tool row was destroyed, turn two's was
 * filed under turn one's question, and the result was persisted through
 * `assistant.thread.set`, which is `undoable: false`.
 *
 * The counter-example matters as much: a step is recorded twice, `running` then
 * `done`, and the shared id is what makes those one row. A fix that mints a
 * fresh id per event splits every tool call in two. Both are asserted here.
 */
describe('step rows across turns', () => {
  const callThenSay = (answer: string) => {
    let n = 0
    return async (): Promise<Turn> =>
      n++ === 0
        ? {
            ok: true,
            text: null,
            toolCalls: [{ id: 'c1', name: 'memory_overview', args: {}, raw: '{}' }],
            finishReason: 'tool_calls',
          }
        : answering(answer)
  }

  it('gives each turn its own step row, and each step exactly one', async () => {
    const runs = createAgentRuns()
    const settled = vi.fn()
    const turn = (prompt: string, history: readonly ChatMessage[], answer: string) => {
      runs.start({
        threadId: A,
        prompt,
        history,
        llm: () => callThenSay(answer),
        host,
        tools: ['memory.overview'],
        entries: runs.get(A)?.entries ?? [],
        onSettled: settled,
      })
    }

    turn('first', [], 'one')
    await vi.waitFor(() => expect(settled).toHaveBeenCalledTimes(1))
    turn('second', settled.mock.calls[0]![2] as ChatMessage[], 'two')
    await vi.waitFor(() => expect(settled).toHaveBeenCalledTimes(2))

    const kinds = (runs.get(A)?.entries ?? []).map((e) => e.kind)
    expect(kinds).toEqual(['you', 'step', 'answer', 'you', 'step', 'answer'])
    // Distinct ids, or one of them overwrote the other.
    const ids = (runs.get(A)?.entries ?? []).map((e) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

/*
 * A run that has been FORGOTTEN is not a run that is over.
 *
 * `forget` sets the abort flag and drops the run's state, but the promise is
 * still unwinding — an aborted request has to come back before `runAgent`
 * returns. Everything that happens after the await is keyed by thread id, so
 * whatever occupies that key when the abandoned run finally settles is what it
 * writes to. Both AskBoxes reach this in two clicks: "Ask something else" is
 * live mid-run, and so is the composer behind it.
 */
describe('a run abandoned while a new one takes its place', () => {
  it('does not clear the busy flag of the run that replaced it', async () => {
    const runs = createAgentRuns()
    const abandoned = heldModel()
    const replacement = heldModel()

    runs.start({ threadId: A, prompt: 'first', history: [], llm: () => abandoned.llm, host })
    runs.forget(A)
    runs.start({ threadId: A, prompt: 'second', history: [], llm: () => replacement.llm, host })

    abandoned.answer('the answer nobody is waiting for')
    await settle()

    expect(runs.get(A)?.busy).toBe(true)
    expect(runs.busyThreads()).toEqual([A])
  })

  it('leaves the replacement stoppable', async () => {
    const runs = createAgentRuns()
    const abandoned = heldModel()
    const cancelled = vi.fn()

    runs.start({ threadId: A, prompt: 'first', history: [], llm: () => abandoned.llm, host })
    runs.forget(A)
    runs.start({
      threadId: A,
      prompt: 'second',
      history: [],
      host,
      llm: (signal) => {
        signal.onAbort(cancelled)
        return heldModel().llm
      },
    })

    abandoned.answer('the answer nobody is waiting for')
    await settle()

    // `inner` is where the replacement's cancellation lives. The abandoned
    // run's `finally` deleted it by thread id, so Stop did nothing at all.
    runs.stop(A)
    expect(cancelled).toHaveBeenCalledTimes(1)
  })

  /*
   * A run that threw recorded its error on screen and saved nothing, so on
   * reload the question — and any writes its steps had already made — were
   * gone from the conversation. The settle path now runs for a throw too.
   */
  it('saves a run that threw, question and error both', async () => {
    const runs = createAgentRuns()
    const onSettled = vi.fn()
    runs.start({
      threadId: A,
      prompt: 'hello',
      history: [],
      llm: () => () => Promise.reject(new Error('socket closed')),
      host,
      onSettled,
    })
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalled())
    const [threadId, entries] = onSettled.mock.calls[0]!
    expect(threadId).toBe(A)
    expect(entries.map((e: { kind: string }) => e.kind)).toEqual(['you', 'error'])
  })

  /*
   * The registry remembers this session's copy of a conversation, and used to
   * prefer it to the stored one. A conversation that moved on elsewhere —
   * another tab, a restore — was then saved over with the stale copy plus the
   * new turn, and `assistant.thread.set` is not undoable.
   */
  it('starts from the stored conversation when it has moved on since this session ran', async () => {
    const runs = createAgentRuns()
    const onSettled = vi.fn()
    runs.start({ threadId: A, prompt: 'first', history: [], llm: () => echo, host, onSettled })
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1))

    const stored = [
      { kind: 'you' as const, id: 't0', text: 'first' },
      { kind: 'answer' as const, id: 't1', text: 'answered:first' },
      { kind: 'you' as const, id: 't2', text: 'asked in the other tab' },
      { kind: 'answer' as const, id: 't3', text: 'answered there' },
    ]
    runs.start({
      threadId: A,
      prompt: 'second',
      history: [],
      llm: () => echo,
      host,
      entries: stored,
      onSettled,
    })
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(2))
    const saved = (onSettled.mock.calls[1]![1] as { text?: string }[]).map((e) => e.text)
    expect(saved).toEqual([
      'first',
      'answered:first',
      'asked in the other tab',
      'answered there',
      'second',
      'answered:second',
    ])
  })

  /*
   * R14. The stored copy is `toAgentEntries(stored)`, which cannot carry an
   * `undo` closure — so preferring it whenever it was as long as the
   * registry's took per-step Undo off every earlier step the moment the
   * person sent a follow-up.
   */
  it('keeps an earlier step’s Undo across a follow-up, and still takes what the store added', async () => {
    const runs = createAgentRuns()
    const onSettled = vi.fn()
    const undo = vi.fn()
    const writing: ToolHost = {
      ...host,
      run: () => ({ ok: true, output: 'snippet:1', announcement: { title: 'Saved' }, undo }),
    }
    let n = 0
    const writeThenSay = async (): Promise<Turn> =>
      n++ === 0
        ? {
            ok: true,
            text: null,
            toolCalls: [
              {
                id: 'c1',
                name: 'vault_snippet_create',
                args: { title: 'N', body: 'hello', tag: 'Email' },
                raw: '',
              },
            ],
            finishReason: 'tool_calls',
          }
        : answering('Saved.')
    runs.start({
      threadId: A,
      prompt: 'add a note',
      history: [],
      llm: () => writeThenSay,
      host: writing,
      gate: 'none',
      onSettled,
    })
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1))

    // What `use-agent` hands back: the stored transcript, read back, no closures.
    const strip = (entries: readonly { kind: string; id: string }[]) =>
      entries.map((e, i) =>
        e.kind === 'step'
          ? (() => {
              const { undo: _gone, ...step } = (e as unknown as { step: { undo?: unknown } }).step
              return { kind: 'step' as const, id: `t${String(i)}`, step }
            })()
          : { ...e, id: `t${String(i)}` },
      ) as never
    const stepUndo = () =>
      (runs.get(A)?.entries ?? [])
        .filter((e) => e.kind === 'step')
        .map((e) => typeof (e as unknown as { step: { undo?: unknown } }).step.undo)

    const same = strip(runs.get(A)?.entries ?? [])
    runs.start({
      threadId: A,
      prompt: 'thanks',
      history: [],
      llm: () => echo,
      host,
      entries: same,
      onSettled,
    })
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(2))
    expect(stepUndo()).toEqual(['function'])

    // The store moved on in another tab: its extra turns are taken, and the
    // step this session ran keeps its Undo.
    const moved = [
      ...strip(runs.get(A)?.entries ?? []),
      { kind: 'you', id: 'tx', text: 'asked in the other tab' },
      { kind: 'answer', id: 'ty', text: 'answered there' },
    ] as never
    runs.start({
      threadId: A,
      prompt: 'third',
      history: [],
      llm: () => echo,
      host,
      entries: moved,
      onSettled,
    })
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(3))
    expect(stepUndo()).toEqual(['function'])
    expect((runs.get(A)?.entries ?? []).map((e) => ('text' in e ? e.text : e.kind))).toEqual([
      'add a note',
      'step',
      'Saved.',
      'thanks',
      'answered:thanks',
      'asked in the other tab',
      'answered there',
      'third',
      'answered:third',
    ])
  })

  /*
   * A restore of the same length but different words is the graph moving on
   * too: the registry's copy must not win just because it has closures.
   */
  it('starts from the stored conversation when it differs at the same length', async () => {
    const runs = createAgentRuns()
    const onSettled = vi.fn()
    runs.start({ threadId: A, prompt: 'first', history: [], llm: () => echo, host, onSettled })
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1))
    const restored = [
      { kind: 'you' as const, id: 't0', text: 'restored question' },
      { kind: 'answer' as const, id: 't1', text: 'restored answer' },
    ]
    runs.start({
      threadId: A,
      prompt: 'second',
      history: [],
      llm: () => echo,
      host,
      entries: restored,
      onSettled,
    })
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(2))
    expect((onSettled.mock.calls[1]![1] as { text?: string }[]).map((e) => e.text)).toEqual([
      'restored question',
      'restored answer',
      'second',
      'answered:second',
    ])
  })

  it('keeps this session’s copy when the stored one is behind it', async () => {
    const runs = createAgentRuns()
    const onSettled = vi.fn()
    runs.start({ threadId: A, prompt: 'first', history: [], llm: () => echo, host, onSettled })
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1))
    // A caller whose save never landed hands back less than the registry has.
    runs.start({
      threadId: A,
      prompt: 'second',
      history: [],
      llm: () => echo,
      host,
      entries: [],
      onSettled,
    })
    await vi.waitFor(() => expect(onSettled).toHaveBeenCalledTimes(2))
    expect((onSettled.mock.calls[1]![1] as { text?: string }[]).map((e) => e.text)).toEqual([
      'first',
      'answered:first',
      'second',
      'answered:second',
    ])
  })

  it('never saves the replacement’s transcript under the abandoned run’s turn', async () => {
    const runs = createAgentRuns()
    const abandoned = heldModel()
    const onSettled = vi.fn()

    const start = (prompt: string, llm: StartOptions['llm']) => {
      runs.start({ threadId: A, prompt, history: [], llm, host, onSettled })
    }

    start('first', () => abandoned.llm)
    runs.forget(A)
    start('second', () => heldModel().llm)

    abandoned.answer('the answer nobody is waiting for')
    await settle()

    // `assistant.thread.set` REPLACES the stored entries and is `undoable:
    // false`, so a save carrying the live run's half-finished list is a
    // conversation destroyed on disk.
    expect(onSettled).not.toHaveBeenCalled()
    expect(runs.get(A)?.entries).toEqual([{ kind: 'you', id: 'e1', text: 'second' }])
  })

  /*
   * The same promises, for a run that had got as far as its model.
   *
   * The tests around these forget the run in the same tick it started, so the
   * run leaves at the check after the loop is loaded and never reaches its
   * settle path at all. The two clicks a person makes are not that fast: the
   * request is in flight, Clear aborts it, and the aborted request comes back
   * LATER — into a thread id that now belongs to the next question. That
   * return is the one that must leave nothing behind.
   */
  async function abandonedMidRequest() {
    const runs = createAgentRuns()
    const abandoned = heldModel()
    const replacement = heldModel()
    const asked = vi.fn()
    const dead = vi.fn()
    const live = vi.fn()

    runs.start({
      threadId: A,
      prompt: 'first',
      history: [],
      llm: () => () => {
        asked()
        return abandoned.llm()
      },
      host,
      tools: ['memory.overview'],
      onSettled: dead,
    })
    // In flight: past the loop's lazy load and waiting on the model.
    await vi.waitFor(() => expect(asked).toHaveBeenCalled())

    runs.forget(A)
    runs.start({
      threadId: A,
      prompt: 'second',
      history: [],
      llm: () => replacement.llm,
      host,
      onSettled: live,
    })

    // The dead run's request comes back and its loop returns.
    abandoned.answer('the answer nobody is waiting for')
    await settle()
    await settle()
    return { runs, replacement, dead, live }
  }

  it('lets a run abandoned mid-request finish without saving, and the replacement save its own', async () => {
    const { runs, replacement, dead, live } = await abandonedMidRequest()

    expect(dead).not.toHaveBeenCalled()
    expect(runs.get(A)?.entries).toEqual([{ kind: 'you', id: 'e1', text: 'second' }])

    replacement.answer('the real answer')
    await vi.waitFor(() => expect(live).toHaveBeenCalledTimes(1))
    expect(dead).not.toHaveBeenCalled()
    const [threadId, entries] = live.mock.calls[0]!
    expect(threadId).toBe(A)
    expect((entries as { text?: string }[]).map((e) => e.text)).toEqual([
      'second',
      'the real answer',
    ])
  })

  it('does not hand the new run the tool set of a run abandoned mid-request', async () => {
    const { runs } = await abandonedMidRequest()

    // The dead run was narrowed to one tool and the live one has offered
    // nothing yet: anything here but `null` is the dead run's set, carried
    // into the next turn of a conversation that never used it.
    expect(runs.get(A)?.busy).toBe(true)
    expect(runs.get(A)?.offered).toBeNull()
  })

  it('does not put the abandoned run’s failure on the new conversation', async () => {
    const runs = createAgentRuns()
    let fail: (reason: Error) => void = () => {}
    const throwing = new Promise<Turn>((_resolve, reject) => {
      fail = reject
    })
    // The abandoned run may never ask for its model at all now (the loop is
    // loaded on first use, and a run forgotten meanwhile stops there), so this
    // pre-made answer can be left with no reader; that is not the failure.
    throwing.catch(() => {})

    runs.start({ threadId: A, prompt: 'first', history: [], llm: () => () => throwing, host })
    runs.forget(A)
    runs.start({ threadId: A, prompt: 'second', history: [], llm: () => heldModel().llm, host })

    fail(new Error('the reader was never started'))
    await settle()

    expect(runs.get(A)?.entries.some((e) => e.kind === 'error')).toBe(false)
  })

  it('does not hand the abandoned run’s tool set to the new one', async () => {
    const runs = createAgentRuns()
    const abandoned = heldModel()

    runs.start({
      threadId: A,
      prompt: 'first',
      history: [],
      llm: () => abandoned.llm,
      host,
      tools: ['memory.overview'],
    })
    runs.forget(A)
    runs.start({ threadId: A, prompt: 'second', history: [], llm: () => heldModel().llm, host })

    abandoned.answer('the answer nobody is waiting for')
    await settle()

    // `offered` is what the NEXT turn carries. Inheriting a dead run's is a
    // conversation narrowed to tools it never used.
    expect(runs.get(A)?.offered).toBeNull()
  })
})

/*
 * The other half of the same identity problem, one line up the stack.
 *
 * The settle path was guarded and the EVENT path was not, so an abandoned run
 * went on reporting into whatever had taken its thread id over. Reachable in
 * the two clicks above: `forget` aborts the request, but a chunk the socket had
 * already read is still delivered to `onDelta`, and a tool already executing
 * still settles.
 */
describe('what an abandoned run is still allowed to say', () => {
  it('does not write a late delta into the conversation that replaced it', async () => {
    const runs = createAgentRuns()
    /** The delta sink of the run that is about to be abandoned. */
    let leak: ((text: string) => void) | undefined
    const never = new Promise<Turn>(() => {})
    const streaming = (_m: unknown, _t: unknown, onDelta?: (text: string) => void) => {
      leak = onDelta
      return never
    }

    runs.start({
      threadId: A,
      prompt: 'first',
      history: [],
      llm: () => streaming as never,
      host,
    })
    await settle()
    runs.forget(A)
    runs.start({ threadId: A, prompt: 'second', history: [], llm: () => heldModel().llm, host })

    // The buffered chunk, arriving after the abort was requested.
    leak?.('half a sentence from the run nobody is waiting for')
    await settle()

    // It landed as `e2` on the NEW conversation, and `onSettled` would then
    // have handed it to `assistant.thread.set`, which is `undoable: false`.
    expect(runs.get(A)?.entries).toEqual([{ kind: 'you', id: 'e1', text: 'second' }])
  })

  it('does not spend the replacement’s entry ids', async () => {
    const runs = createAgentRuns()
    let leak: ((text: string) => void) | undefined
    const never = new Promise<Turn>(() => {})
    const streaming = (_m: unknown, _t: unknown, onDelta?: (text: string) => void) => {
      leak = onDelta
      return never
    }
    const live = heldModel()

    runs.start({ threadId: A, prompt: 'first', history: [], llm: () => streaming as never, host })
    await settle()
    runs.forget(A)
    runs.start({ threadId: A, prompt: 'second', history: [], llm: () => live.llm, host })

    leak?.('nobody is waiting for this')
    await settle()
    live.answer('the real answer')
    await vi.waitFor(() => expect(runs.get(A)?.busy).toBe(false))

    // `nextId` reads `inner.get(threadId)`, which is the REPLACEMENT's counter:
    // an abandoned run minting from it pushes the live run's own entries along.
    expect(runs.get(A)?.entries.map((e) => e.id)).toEqual(['e1', 'e2'])
  })
})

/*
 * A streamed answer notifies once per delta, and most of those notifications
 * change nothing about who is busy or what is waiting.
 */
describe('what a subscriber is woken for', () => {
  it('keeps the busy list identical across a notification that did not change it', async () => {
    const runs = createAgentRuns()
    let emit: ((text: string) => void) | undefined
    const never = new Promise<Turn>(() => {})
    const streaming = (_m: unknown, _t: unknown, onDelta?: (text: string) => void) => {
      emit = onDelta
      return never
    }

    let changed = 0
    let last = runs.busyThreads()
    runs.subscribe(() => {
      const next = runs.busyThreads()
      if (next !== last) changed += 1
      last = next
    })

    runs.start({ threadId: A, prompt: 'hello', history: [], llm: () => streaming as never, host })
    await settle()
    const beforeStreaming = changed
    for (let i = 0; i < 50; i++) emit?.('tok ')

    // Measured at 50 before this: every consumer of `useBusyThreads` — the
    // thread list on both platforms — re-rendered once per token, for the
    // length of every answer.
    expect(changed - beforeStreaming).toBe(0)
    // Still live, though: the flag itself has to survive being reused.
    expect(runs.busyThreads()).toEqual([A])
  })

  /*
   * The other half of the same fix, and it had no test: `waiting()` was rebuilt
   * on every notification too, and the notification that fires most often is a
   * delta belonging to a DIFFERENT conversation. The approval host is mounted
   * above the router on both platforms, so the run parked on a person was
   * re-rendered once per token of whatever else happened to be streaming.
   *
   * Mutation-checked: guarding only `busySnapshot` and leaving
   * `waitingSnapshot = waiting` unconditional passed every other test in this
   * file.
   */
  it('keeps the waiting list identical while an unrelated conversation streams', async () => {
    const runs = createAgentRuns()
    let emit: ((text: string) => void) | undefined
    const never = new Promise<Turn>(() => {})
    const streaming = (_m: unknown, _t: unknown, onDelta?: (text: string) => void) => {
      emit = onDelta
      return never
    }
    /** Asks to delete something and parks there, waiting on a person. */
    const deleting = async (): Promise<Turn> => ({
      ok: true,
      text: null,
      toolCalls: [{ id: 'c1', name: 'application_delete', args: { id: 'app:1' }, raw: '{}' }],
      finishReason: 'tool_calls',
    })

    runs.start({ threadId: A, prompt: 'delete it', history: [], llm: () => deleting, host })
    await vi.waitFor(() => expect(runs.get(A)?.pending).not.toBeNull())
    runs.start({
      threadId: B,
      prompt: 'meanwhile',
      history: [],
      llm: () => streaming as never,
      host,
    })
    await settle()

    let changed = 0
    let last = runs.waiting()
    runs.subscribe(() => {
      const next = runs.waiting()
      if (next !== last) changed += 1
      last = next
    })
    for (let i = 0; i < 50; i++) emit?.('tok ')

    expect(changed).toBe(0)
    // Still the live question, not a frozen copy of one: keeping the array is
    // only safe because a run object is replaced whenever anything in it moves.
    expect(runs.waiting().map((r) => r.threadId)).toEqual([A])
    expect(runs.waiting()[0]?.pending?.step.name).toBe('application.delete')

    // And it must still move when the answer to it arrives.
    const parked = runs.waiting()
    runs.decide(A, false)
    await vi.waitFor(() => expect(runs.waiting()).toHaveLength(0))
    expect(runs.waiting()).not.toBe(parked)
  })

  it('still hands out a new list when the answer actually changes', async () => {
    const runs = createAgentRuns()
    const { llm, answer } = heldModel()
    runs.start({ threadId: A, prompt: 'hello', history: [], llm: () => llm, host })
    const working = runs.busyThreads()
    expect(working).toEqual([A])

    answer('done')
    await vi.waitFor(() => expect(runs.get(A)?.busy).toBe(false))
    expect(runs.busyThreads()).not.toBe(working)
    expect(runs.busyThreads()).toEqual([])
  })
})

/*
 * Review 2026-11-17: the gate `use-agent` hands a run is read from the
 * conversation before every call, so an approval mode changed mid-run applies
 * to the rest of it (the loop half is in `agent/loop-guards.test.ts`).
 */
describe('the approval gate a chat run is given', () => {
  it('is read from the conversation as it is now, not as it was at send', async () => {
    const { liveGate } = await import('./use-agent')
    const { createRepository } = await import('../repo/repository')
    const { createToolRuntime } = await import('../tools/runtime')
    const at = '2026-10-12T09:00:00.000Z'
    const ok = { ok: true as const, value: undefined }
    const repo = createRepository({
      driver: {
        open: async () => ({
          ok: true as const,
          value: { version: 1, from: 0, migrated: [], crossTab: false },
        }),
        readAll: async () => ({
          ok: true as const,
          value: { nodes: [], edges: [], meta: [], ops: [] },
        }),
        commit: async () => ok,
        replace: async () => ok,
        seedIfPristine: async () => ({ ok: true as const, value: true }),
        destroy: async () => ok,
        onRemoteCommit: () => () => {},
        onBlocking: () => () => {},
        close: () => {},
      } as never,
      snapshot: new MutableSnapshot(),
      meta: {
        schemaVersion: 1,
        createdAt: at,
        lastOpenedAt: at,
        dataSet: 'empty',
        seededAt: null,
        handoverAt: null,
      },
      now: () => at,
    })
    const runtime = createToolRuntime({ repo, now: () => at })
    const made = runtime.run('assistant.thread.create', { title: 't' })
    if (!made.ok) throw new Error('setup refused')
    const id = made.output as NodeId
    const gate = liveGate({ memory: () => repo.getSnapshot() }, id, 'manual')
    expect(gate()).toBe('writes')
    expect(runtime.run('assistant.thread.auto.set', { id, mode: 'auto' }).ok).toBe(true)
    expect(gate()).toBe('none')
    expect(runtime.run('assistant.thread.auto.set', { id, mode: 'semi' }).ok).toBe(true)
    expect(gate()).toBe('destructive')
  })

  it('falls back to the mode at send when the conversation cannot be read', async () => {
    const { liveGate } = await import('./use-agent')
    expect(
      liveGate({ memory: () => new MutableSnapshot() }, 'thread:gone' as NodeId, 'auto')(),
    ).toBe('none')
  })
})

/*
 * A reasoning model streams what it is thinking a token at a time and then
 * hands the whole thought over with its reply. Both arrive as events, and the
 * transcript is what gets saved to the thread — so the fragments must grow ONE
 * row, and the settled thought must land on that row rather than beside it.
 */
describe('what a reasoning model’s thinking becomes in the transcript', () => {
  type Streaming = (
    messages: readonly ChatMessage[],
    tools: readonly unknown[],
    onDelta?: (text: string) => void,
    onReasoning?: (text: string) => void,
  ) => Promise<Turn>

  /** Every list of entries a subscriber was shown, in order. */
  function watching(runs: ReturnType<typeof createAgentRuns>) {
    const seen: { kind: string; id: string; text?: string }[][] = []
    runs.subscribe(() => {
      seen.push((runs.get(A)?.entries ?? []).map((e) => ({ ...e })))
    })
    return seen
  }

  const thoughtsIn = (entries: readonly { kind: string; id: string; text?: string }[]) =>
    entries.filter((e) => e.kind === 'thought')

  it('grows one thought as it streams and settles it in place, apart from the answer', async () => {
    const runs = createAgentRuns()
    const seen = watching(runs)
    const thinker: Streaming = async (_m, _t, onDelta, onReasoning) => {
      onReasoning?.('Weighing ')
      onReasoning?.('the dates')
      onDelta?.('Thursday ')
      onDelta?.('is free.')
      return {
        ok: true,
        text: 'Thursday is free.',
        // What the reader hands back once the reply is whole — not the bare
        // concatenation, so the settled text can be told from the streamed one.
        reasoning: 'Weighing the dates. Thursday has nothing on it.',
        toolCalls: [],
        finishReason: 'stop',
      }
    }

    runs.start({ threadId: A, prompt: 'hello', history: [], llm: () => thinker, host })
    await vi.waitFor(() => expect(runs.get(A)?.busy).toBe(false))

    expect(runs.get(A)?.entries).toEqual([
      { kind: 'you', id: 'e1', text: 'hello' },
      { kind: 'thought', id: 'e2', text: 'Weighing the dates. Thursday has nothing on it.' },
      { kind: 'answer', id: 'e3', text: 'Thursday is free.' },
    ])

    // Never more than one thought row at any moment, and always the same one.
    for (const entries of seen) {
      expect(thoughtsIn(entries).map((e) => e.id)).toEqual(
        thoughtsIn(entries).length === 0 ? [] : ['e2'],
      )
    }
    // And it GREW: each fragment lengthened the row rather than replacing it.
    const texts = seen.flatMap((entries) => thoughtsIn(entries).map((e) => e.text))
    expect(texts).toContain('Weighing ')
    expect(texts).toContain('Weighing the dates')
  })

  it('gives each round its own thought, so one round’s thinking never runs into the next', async () => {
    const runs = createAgentRuns()
    let round = 0
    const thinker: Streaming = async (_m, _t, _onDelta, onReasoning) => {
      round += 1
      if (round === 1) {
        onReasoning?.('I should look ')
        onReasoning?.('first.')
        return {
          ok: true,
          text: null,
          reasoning: 'I should look first.',
          toolCalls: [{ id: 'c1', name: 'memory_overview', args: {}, raw: '{}' }],
          finishReason: 'tool_calls',
        }
      }
      onReasoning?.('Now I ')
      onReasoning?.('know.')
      return {
        ok: true,
        text: 'Nothing is due.',
        reasoning: 'Now I know.',
        toolCalls: [],
        finishReason: 'stop',
      }
    }

    runs.start({
      threadId: A,
      prompt: 'hello',
      history: [],
      llm: () => thinker,
      host,
      tools: ['memory.overview'],
    })
    await vi.waitFor(() => expect(runs.get(A)?.busy).toBe(false))

    expect(
      (runs.get(A)?.entries ?? []).map((e) => ('text' in e ? `${e.kind}:${e.text}` : e.kind)),
    ).toEqual([
      'you:hello',
      'thought:I should look first.',
      'step',
      'thought:Now I know.',
      'answer:Nothing is due.',
    ])
    const ids = (runs.get(A)?.entries ?? []).map((e) => e.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('files a thought that was never streamed as one row of its own', async () => {
    const runs = createAgentRuns()
    const quiet: Streaming = async () => ({
      ok: true,
      text: 'Thursday is free.',
      reasoning: 'Checked the week.',
      toolCalls: [],
      finishReason: 'stop',
    })

    runs.start({ threadId: A, prompt: 'hello', history: [], llm: () => quiet, host })
    await vi.waitFor(() => expect(runs.get(A)?.busy).toBe(false))

    expect(runs.get(A)?.entries).toEqual([
      { kind: 'you', id: 'e1', text: 'hello' },
      { kind: 'thought', id: 'e2', text: 'Checked the week.' },
      { kind: 'answer', id: 'e3', text: 'Thursday is free.' },
    ])
  })
})

/*
 * A throw under a run is a bug by definition — every expected refusal returns a
 * value — so it goes to whoever maintains the app as well as onto the screen.
 * The port is how each app sends it somewhere durable.
 */
describe('a run that throws', () => {
  it('is handed to the error port as well as shown', async () => {
    const reported: unknown[] = []
    const runs = createAgentRuns((thrown) => reported.push(thrown))
    const boom = new Error('socket closed')

    runs.start({
      threadId: A,
      prompt: 'hello',
      history: [],
      llm: () => () => Promise.reject(boom),
      host,
    })
    await vi.waitFor(() => expect(runs.get(A)?.busy).toBe(false))

    expect(reported).toEqual([boom])
    expect(runs.get(A)?.entries.map((e) => e.kind)).toEqual(['you', 'error'])
  })
})
