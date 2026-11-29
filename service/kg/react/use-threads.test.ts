/**
 * The two readings of a stored conversation.
 *
 * Pure functions only — no renderer, per D20. What they are worth testing FOR is
 * the pairing: a server rejects a `tool` message whose `tool_call_id` has no
 * preceding assistant turn asking for it, and rejects it without naming either,
 * so a thread that continues wrongly fails as an opaque 400 several turns later.
 */
import { describe, expect, it } from 'vitest'
import type { NodeId, NodePropsByType, NodeType, StoredNode, ThreadEntry } from '../core/model'
import { TRIM_MARKER, TRIM_SAID_TO_MODEL } from '../core/model'
import { edgeId, newNodeId } from '../core/ref'
import { MutableSnapshot } from '../core/snapshot'
import { createRepository } from '../repo/repository'
import { createToolRuntime } from '../tools/runtime'
import {
  entriesForMessages,
  historyFor,
  nextContextThrough,
  readThreads,
  toAgentEntries,
  toThreadEntries,
  toTranscript,
} from './use-threads'
import type { AgentEntry } from './use-agent'
import type { Thread } from './use-threads'
import type { ChatMessage } from '../core/model-server'

const step = (over: Partial<Extract<ThreadEntry, { kind: 'step' }>> = {}) =>
  ({
    kind: 'step',
    tool: 'memory.list',
    title: 'List records',
    effect: 'read',
    args: { type: 'application' },
    status: 'done',
    detail: '[]',
    ...over,
  }) as ThreadEntry

describe('the transcript a model continues from', () => {
  it('puts the assistant turn before the tool result, as servers require', () => {
    const out = toTranscript([{ kind: 'you', text: 'what is here' }, step()])
    expect(out.map((m) => m.role)).toEqual(['user', 'assistant', 'tool'])
    const assistant = out[1] as unknown as {
      tool_calls: { id: string; function: { name: string } }[]
    }
    const tool = out[2] as unknown as { tool_call_id: string }
    expect(tool.tool_call_id).toBe(assistant.tool_calls[0]?.id)
  })

  it('sends the wire spelling of a tool name, not the registry one', () => {
    // OpenAI function names forbid a dot, and a server rejects the whole request
    // rather than the one tool.
    const out = toTranscript([step({ tool: 'graph.query' })])
    const assistant = out[0] as unknown as { tool_calls: { function: { name: string } }[] }
    expect(assistant.tool_calls[0]?.function.name).toBe('graph_query')
  })

  it('collapses consecutive steps into one assistant turn, as they arrived', () => {
    const out = toTranscript([step(), step({ tool: 'memory.get' }), { kind: 'answer', text: 'ok' }])
    expect(out.map((m) => m.role)).toEqual(['assistant', 'tool', 'tool', 'assistant'])
    const assistant = out[0] as unknown as { tool_calls: unknown[] }
    expect(assistant.tool_calls).toHaveLength(2)
  })

  it('mints ids from position, so re-deriving a thread twice agrees with itself', () => {
    const thread: ThreadEntry[] = [{ kind: 'you', text: 'x' }, step()]
    expect(JSON.stringify(toTranscript(thread))).toBe(JSON.stringify(toTranscript(thread)))
  })

  it('tells the model its own failure as an observation, not as something it said', () => {
    // An assistant turn reading "Nothing answered" is a sentence it will
    // helpfully repeat.
    const out = toTranscript([{ kind: 'error', text: 'Nothing answered.' }])
    expect(out[0]?.role).toBe('user')
    expect((out[0] as { content: string }).content).toContain('previous attempt failed')
  })

  it('never emits a tool turn with no call in front of it', () => {
    // The invariant, over every arrangement the store can hold.
    const messy: ThreadEntry[] = [
      step(),
      { kind: 'answer', text: 'a' },
      step({ status: 'failed', detail: 'Error: no' }),
      step(),
      { kind: 'you', text: 'again' },
      { kind: 'error', text: 'boom' },
      step(),
    ]
    const out = toTranscript(messy)
    const open = new Set<string>()
    for (const m of out) {
      if (m.role === 'assistant' && 'tool_calls' in m && m.tool_calls) {
        for (const c of m.tool_calls) open.add(c.id)
      }
      if (m.role === 'tool') {
        expect(open.has(m.tool_call_id)).toBe(true)
        open.delete(m.tool_call_id)
      }
    }
    expect(open.size).toBe(0)
  })
})

describe('the round trip a screen makes', () => {
  it('survives storing and re-reading every turn shape', () => {
    const stored: ThreadEntry[] = [
      { kind: 'you', text: 'hello' },
      { kind: 'note', text: 'looking' },
      // The app's own voice, which the round trip used to silently demote to
      // the model's. See the two tests below.
      { kind: 'note', text: 'This conversation was trimmed.', app: true },
      step(),
      { kind: 'answer', text: 'done' },
      { kind: 'error', text: 'oops' },
    ]
    expect(toThreadEntries(toAgentEntries(stored))).toEqual(stored)
  })

  /*
   * `app` is the only field on a note that changes what the MODEL is told, and
   * both readings rebuilt notes field by field without it. So the flag lived
   * exactly as long as the run did: the trim note and "the model stopped
   * mid-reply because it hit its own output limit" were saved as ordinary
   * narration, and the next turn replayed them to the model as its own prior
   * speech — in the long conversations where the extra message also costs the
   * context the trim was there to save.
   */
  it('keeps an app note an app note on the way to storage', () => {
    const live: AgentEntry[] = [
      { kind: 'note', id: 'e1', text: 'This conversation was trimmed.', app: true },
      { kind: 'note', id: 'e2', text: 'Let me look that up.' },
    ]
    const stored = toThreadEntries(live)
    expect(stored[0]).toEqual({ kind: 'note', text: 'This conversation was trimmed.', app: true })
    // And absence still means the model said it — `app: false` is not a thing.
    expect(stored[1]).toEqual({ kind: 'note', text: 'Let me look that up.' })
  })

  it('leaves toTranscript able to refuse a saved app note', () => {
    const live: AgentEntry[] = [
      { kind: 'note', id: 'e1', text: 'This conversation was trimmed.', app: true },
      { kind: 'answer', id: 'e2', text: 'Here it is.' },
    ]
    const out = toTranscript(toThreadEntries(live))
    expect(out.map((m) => m.content)).toEqual(['Here it is.'])
  })

  it('keeps it on the way back out of storage too', () => {
    // Otherwise the flag survives one save and is lost on the reload after it,
    // when the screen re-saves what it just read.
    const back = toAgentEntries([{ kind: 'note', text: 'trimmed', app: true }])
    expect(back[0]).toEqual({ kind: 'note', id: 't0', text: 'trimmed', app: true })
  })

  it('never stores a step still running', () => {
    // An exchange is saved once it has settled, and a step frozen mid-flight
    // would read as a hang forever.
    const live: AgentEntry[] = [
      {
        kind: 'step',
        id: 's1',
        step: {
          id: 's1',
          name: 'memory.list',
          title: 'List',
          effect: 'read',
          destructive: false,
          args: {},
          status: 'running',
        },
      },
    ]
    const out = toThreadEntries(live)
    expect((out[0] as { status: string }).status).toBe('failed')
  })

  it('drops the undo closure, which cannot survive a reload', () => {
    const back = toAgentEntries([step()])
    expect((back[0] as { step: { undo?: unknown } }).step.undo).toBeUndefined()
  })
})

/**
 * The translation between what a thread stores and what a loop compacts.
 *
 * The loop counts MESSAGES and a thread stores ENTRIES, and a run of steps
 * collapses into one assistant turn plus a result each — so the two counts
 * diverge exactly where a conversation did work. Getting this wrong marks
 * entries as summarised that the summary never saw, and those exchanges then
 * vanish from the next turn with nothing standing in for them.
 */
describe('entriesForMessages', () => {
  const you = (text: string): ThreadEntry => ({ kind: 'you', text })
  const answer = (text: string): ThreadEntry => ({ kind: 'answer', text })
  const step = (_n: number): ThreadEntry => ({
    kind: 'step',
    tool: 'memory.list',
    title: 'List records',
    effect: 'read',
    args: {},
    status: 'done',
  })

  it('is one-to-one where the entries are plain turns', () => {
    const entries = [you('a'), answer('b'), you('c')]
    expect(entriesForMessages(entries, 3)).toBe(3)
    expect(entriesForMessages(entries, 2)).toBe(2)
  })

  it('never overshoots the messages the summary actually saw', () => {
    // THE property. Rounding up would mark an exchange summarised that the
    // summariser never read, and it would then be dropped with nothing in its
    // place.
    const entries = [you('a'), step(1), step(2), answer('b'), you('c')]
    for (let m = 0; m <= 8; m += 1) {
      const at = entriesForMessages(entries, m)
      expect(toTranscript(entries.slice(0, at)).length).toBeLessThanOrEqual(m)
    }
  })

  it('handles a run of steps, which is where the two counts diverge', () => {
    // Two steps become one assistant turn plus two results — three messages
    // from two entries, so a naive one-to-one would be wrong by one.
    const entries = [you('a'), step(1), step(2)]
    expect(toTranscript(entries).length).toBeGreaterThan(entries.length)
    expect(entriesForMessages(entries, toTranscript(entries).length)).toBe(entries.length)
  })

  it('answers zero and the whole list at the ends', () => {
    const entries = [you('a'), answer('b')]
    expect(entriesForMessages(entries, 0)).toBe(0)
    expect(entriesForMessages(entries, -5)).toBe(0)
    expect(entriesForMessages(entries, 1000)).toBe(entries.length)
    expect(entriesForMessages([], 5)).toBe(0)
  })
})

/**
 * Where a second compaction's summary reaches.
 *
 * The loop counts messages, and the messages it counted came from
 * `entries.slice(contextThrough)` — not from the whole thread. Measuring
 * against the full list moved the boundary BACKWARDS on every compaction after
 * the first, un-covering entries the summary had already replaced so they were
 * sent again beside a summary that contained them.
 */
describe('nextContextThrough', () => {
  const you = (text: string): ThreadEntry => ({ kind: 'you', text })
  const answer = (text: string): ThreadEntry => ({ kind: 'answer', text })
  const entries = Array.from({ length: 20 }, (_, i) =>
    i % 2 === 0 ? you(`q${String(i)}`) : answer(`a${String(i)}`),
  )

  it('moves forward from where the last summary reached', () => {
    // Six already covered, of which three are the person's turns and were
    // replayed ahead of the tail; the loop cut those three and four more ->
    // ten, not four (the old backwards bug) and not thirteen (the head charged
    // as tail).
    expect(historyFor(entries, 6).replayed).toBe(3)
    expect(nextContextThrough(entries, 6, 3 + 4)).toBe(10)
  })

  /*
   * The join between the two readings, and the property the whole boundary
   * rests on: what `historyFor` puts in front is exactly what this takes back
   * out, for every boundary and every cut depth. A count that under-subtracts
   * marks exchanges summarised that the summary never saw; one that
   * over-subtracts sends the same exchanges beside the summary again.
   */
  it('takes back out exactly what historyFor replayed, at every boundary', () => {
    for (const from of [0, 1, 6, 7, 12, 19, 20]) {
      const { history, replayed } = historyFor(entries, from)
      const tail = history.length - replayed
      for (let cut = 0; cut <= tail; cut += 1) {
        expect(nextContextThrough(entries, from, replayed + cut)).toBe(
          from + entriesForMessages(entries.slice(from), cut),
        )
      }
    }
  })

  it('does not over-advance when the loop counted replayed turns inside its cut', () => {
    // The loop reports a boundary over the history it was SENT, whose first
    // three messages are the replay. Charging them to the tail would cover
    // three entries the summary never saw.
    expect(nextContextThrough(entries, 6, 7)).toBe(10)
    expect(nextContextThrough(entries, 6, 7)).not.toBe(13)
  })

  it('stays put when the cut reached no further than the replayed head', () => {
    // A cut of three is the three replayed turns and nothing of the tail; a
    // cut of two is less than the head. Neither covers a new entry, and neither
    // may move the boundary back.
    expect(nextContextThrough(entries, 6, 3)).toBe(6)
    expect(nextContextThrough(entries, 6, 2)).toBe(6)
    expect(nextContextThrough(entries, 6, 0)).toBe(6)
  })

  it('never moves backwards', () => {
    for (const from of [0, 3, 6, 12, 19]) {
      for (const messages of [0, 1, 5, 100]) {
        expect(nextContextThrough(entries, from, messages)).toBeGreaterThanOrEqual(from)
      }
    }
  })

  it('is the plain count when nothing was covered before', () => {
    expect(nextContextThrough(entries, 0, 4)).toBe(entriesForMessages(entries, 4))
  })

  it('stays inside the list whatever it is handed', () => {
    expect(nextContextThrough(entries, 99, 5)).toBe(entries.length)
    expect(nextContextThrough(entries, -3, 0)).toBe(0)
    // A boundary below zero replays nothing, so nothing is subtracted: the
    // count is the plain one. (Measuring the head from the raw `from` would
    // slice off the END of the list and subtract nine.)
    expect(nextContextThrough(entries, -3, 2)).toBe(2)
    expect(nextContextThrough([], 0, 5)).toBe(0)
  })
})

/**
 * The history a turn is sent once a thread has been compacted.
 *
 * The summary holds no user words by design — the summariser is never shown a
 * user turn — so the loop carries them ahead of the tail verbatim. That carry
 * lived one turn: the stored boundary then advanced past them and the next
 * request began after them. Measured under the endurance bench: 1 of 18 cells
 * kept the turn-one fact before the carry, 7–8 of 18 with it, and the fact was
 * in the recall request in all 18 only once the app replayed it every turn.
 */
describe('historyFor', () => {
  const you = (text: string): ThreadEntry => ({ kind: 'you', text })
  const answer = (text: string): ThreadEntry => ({ kind: 'answer', text })
  const entries: ThreadEntry[] = [
    you('I moved to Boston in March'),
    answer('Noted.'),
    step(),
    you('Which cities did I mention?'),
    answer('Boston.'),
    you('And the month?'),
    answer('March.'),
  ]

  it('replays the covered user turns byte-identically, ahead of the tail', () => {
    const { history, replayed } = historyFor(entries, 5)
    expect(replayed).toBe(2)
    // The same renderer as the loop's own carry: identical `content`, not a
    // paraphrase or a reformat.
    expect(history.slice(0, 2)).toEqual(
      toTranscript([you('I moved to Boston in March'), you('Which cities did I mention?')]),
    )
    expect(history.slice(0, 2).map((m) => m.role)).toEqual(['user', 'user'])
    // And the tail exactly as it was sent before this existed.
    expect(history.slice(2)).toEqual(toTranscript(entries.slice(5)))
  })

  it('replays only what the person said, never the model, the app, or a failure', () => {
    // An `error` entry is user-ROLE on the wire, which is the trap: it is the
    // app reporting a failed attempt, not a fact the person stated.
    const covered: ThreadEntry[] = [
      answer('the model said this'),
      step(),
      { kind: 'note', text: 'This conversation was trimmed.', app: true },
      { kind: 'error', text: 'Nothing answered.' },
      you('the only line that comes back'),
    ]
    const { history, replayed } = historyFor([...covered, you('tail')], covered.length)
    expect(replayed).toBe(1)
    expect(history.map((m) => m.content)).toEqual(['the only line that comes back', 'tail'])
  })

  it('replays nothing for a thread nothing has summarised', () => {
    const { history, replayed } = historyFor(entries, 0)
    expect(replayed).toBe(0)
    expect(history).toEqual(toTranscript(entries))
  })

  it('stays inside the list whatever it is handed', () => {
    // Past the end: everything the person said, and no tail.
    const past = historyFor(entries, 99)
    expect(past.replayed).toBe(3)
    expect(past.history).toHaveLength(3)
    // Below zero: the same as zero, not a slice off the END of the list.
    expect(historyFor(entries, -3)).toEqual(historyFor(entries, 0))
    expect(historyFor([], 4)).toEqual({ history: [], replayed: 0 })
  })
})

describe('what the model thought, in a saved conversation', () => {
  const thread: ThreadEntry[] = [
    { kind: 'you', text: 'Which are at interview?' },
    { kind: 'thought', text: 'The user wants the interview stage.' },
    { kind: 'answer', text: 'Baylor.' },
  ]

  it('is kept for the person and never replayed to the model', () => {
    expect(toTranscript(thread)).toEqual([
      { role: 'user', content: 'Which are at interview?' },
      { role: 'assistant', content: 'Baylor.' },
    ])
    expect(toAgentEntries(thread)[1]).toEqual({
      kind: 'thought',
      id: 't1',
      text: 'The user wants the interview stage.',
    })
  })

  it('counts as no message when a compaction measures the thread', () => {
    // Two messages come from three entries; the thought produces none.
    expect(entriesForMessages(thread, 2)).toBe(3)
  })

  it('is stored capped, so one long monologue cannot swell the thread', () => {
    const long: AgentEntry = { kind: 'thought', id: 'x', text: 'y'.repeat(20000) }
    const [stored] = toThreadEntries([long])
    expect(stored?.kind).toBe('thought')
    expect((stored as { text: string }).text.length).toBe(8000)
  })
})

/*
 * A thread keeps its identity across a commit that did not touch it.
 *
 * Rebuilt on every commit, every open chat window was handed a "new" thread for
 * a sticky note moved on the dashboard, and re-derived and re-drew its whole
 * transcript. The other direction matters more: a reused thread after a real
 * change would show a stale conversation.
 */
describe('readThreads', () => {
  const NOW = '2026-11-14T09:00:00.000Z'
  let clock = Date.UTC(2026, 10, 14)
  const node = <T extends NodeType>(
    type: T,
    props: NodePropsByType[T],
    at = NOW,
  ): StoredNode<T> => {
    clock += 1
    return {
      id: newNodeId(type, clock),
      type,
      props,
      createdAt: at,
      updatedAt: at,
    } as StoredNode<T>
  }
  const thread = (title: string, at = NOW) =>
    node('thread', { slug: title, title, entries: [{ kind: 'you', text: title }] }, at)

  it('reuses every thread, and the list, when the commit touched none of them', () => {
    const a = thread('a')
    const g = MutableSnapshot.from([a, thread('b')])
    const first = readThreads(g, null)
    g.putNode(node('stickyNote', { text: 'x' } as NodePropsByType['stickyNote']))
    const second = readThreads(g, first)
    expect(second.list).toBe(first.list)
    expect(second.list.find((t) => t.id === a.id)).toBe(first.list.find((t) => t.id === a.id))
  })

  it('rebuilds the thread that changed and keeps the one that did not', () => {
    const a = thread('a')
    const b = thread('b')
    const g = MutableSnapshot.from([a, b])
    const first = readThreads(g, null)
    g.putNode({
      ...a,
      props: { ...a.props, entries: [...a.props.entries, { kind: 'answer', text: 'ok' }] },
    })
    const second = readThreads(g, first)
    expect(second.list).not.toBe(first.list)
    expect(second.list.find((t) => t.id === a.id)?.entries).toHaveLength(2)
    expect(second.list.find((t) => t.id === b.id)).toBe(first.list.find((t) => t.id === b.id))
  })

  it('sees a conversation filed under an application, which changes no prop on it', () => {
    const a = thread('a')
    const app = node('application', {
      slug: 'rice',
      role: '',
      note: '',
      roleTag: 'Assistant Professor',
      stage: 'draft',
      lastAction: 'Draft created',
      lastActionAt: NOW,
    } as NodePropsByType['application'])
    const g = MutableSnapshot.from([a, app])
    const first = readThreads(g, null)
    g.putEdge({
      id: edgeId(a.id, 'FILED_UNDER', app.id),
      rel: 'FILED_UNDER',
      from: a.id,
      to: app.id,
      props: {},
      createdAt: NOW,
    })
    const second = readThreads(g, first)
    expect(second.list[0]?.applicationId).toBe(app.id)
  })

  it('drops a deleted conversation', () => {
    const a = thread('a')
    const g = MutableSnapshot.from([a, thread('b')])
    const first = readThreads(g, null)
    g.removeNode(a.id)
    expect(readThreads(g, first).list.map((t) => t.title)).toEqual(['b'])
  })
})

/*
 * The joined path: what `assistant.thread.set` stores past its cap, read back
 * the way a screen reads it (`readThreads`) and sent the way a turn sends it
 * (`historyFor`). Review 2026-11-17's leftover: the cap took the person's
 * turns from the summarised part along with the replies, and those turns are
 * exactly what `historyFor` replays verbatim — so the model silently stopped
 * being sent words the compaction design keeps.
 */
describe('a conversation the store has capped', () => {
  const NOW = '2026-11-14T09:00:00.000Z'
  type Driver = Parameters<typeof createRepository>[0]['driver']
  const driver = (): Driver => ({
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

  /**
   * A conversation driven the way the app drives one, `exchanges` long: each
   * exchange saved onto what the store holds, and a compaction every tenth
   * that leaves the last two exchanges uncovered. `check` sees each save: the
   * list sent, the boundary it was sent under, and what the store kept.
   */
  function converse(
    exchanges: number,
    check: (sent: readonly ThreadEntry[], from: number, kept: Thread) => void = () => {},
  ): Thread {
    let tick = 0
    const now = () => new Date(Date.parse(NOW) + tick++ * 1000).toISOString()
    const repo = createRepository({
      driver: driver(),
      snapshot: new MutableSnapshot(),
      meta: {
        schemaVersion: 1,
        createdAt: NOW,
        lastOpenedAt: NOW,
        dataSet: 'empty',
        seededAt: null,
        handoverAt: null,
      },
      now,
    })
    const runtime = createToolRuntime({ repo, now })
    const made = runtime.run('assistant.thread.create', { title: 't' })
    if (!made.ok) throw new Error('create')
    const id = made.output as NodeId
    const read = (): Thread => {
      const t = readThreads(repo.getSnapshot(), null).list.find((x) => x.id === id)
      if (!t) throw new Error('gone')
      return t
    }
    for (let i = 0; i < exchanges; i += 1) {
      const before = read()
      const sent: ThreadEntry[] = [
        ...before.entries,
        { kind: 'you', text: `Q${String(i)}` },
        step({ detail: `R${String(i)}` }),
        { kind: 'answer', text: `A${String(i)}` },
      ]
      if (!runtime.run('assistant.thread.set', { id, entries: sent }).ok) throw new Error('set')
      const after = read()
      check(sent, before.contextThrough, after)
      if (i % 10 === 9) {
        const through = after.entries.length - 6
        runtime.run('assistant.thread.context.set', { id, context: `to ${String(i)}`, through })
      }
    }
    return read()
  }

  const userTurns = (history: readonly ChatMessage[]) =>
    history.flatMap((m) => (m.role === 'user' && typeof m.content === 'string' ? [m.content] : []))

  const asked = (from: number, to: number) =>
    Array.from({ length: to - from }, (_, i) => `Q${String(from + i)}`)

  it('sends the model every one of the person’s turns after the cap has trimmed', () => {
    let trimmed = 0
    const last = converse(150, (sent, from, kept) => {
      if (kept.entries.length < sent.length) trimmed += 1
      // What the untrimmed list would have sent is what the kept one sends,
      // byte for byte: the cap took only what the model was not sent anyway.
      expect(historyFor(kept.entries, kept.contextThrough)).toEqual(historyFor(sent, from))
      expect(kept.entries.length).toBeLessThanOrEqual(200)
    })
    expect(trimmed).toBeGreaterThan(0)
    expect(last.entries[0]).toEqual({ kind: 'note', app: true, text: TRIM_MARKER.replies })
    const { history } = historyFor(last.entries, last.contextThrough)
    expect(userTurns(history)).toEqual(asked(0, 150))
    // The transcript the person reads holds the same turns of theirs.
    const shown = toAgentEntries(last.entries).flatMap((e) => (e.kind === 'you' ? [e.text] : []))
    expect(shown).toEqual(asked(0, 150))
  })

  it('tells the model, as the transcript tells the person, when their own turns had to go', () => {
    const last = converse(300, (sent, from, kept) => {
      // Never what the summary does not account for.
      expect(kept.entries.slice(kept.contextThrough)).toEqual(sent.slice(from))
      expect(kept.entries.length).toBeLessThanOrEqual(200)
    })
    expect(last.entries[0]).toEqual({ kind: 'note', app: true, text: TRIM_MARKER.messages })
    const { history, replayed } = historyFor(last.entries, last.contextThrough)
    expect(history[0]).toEqual({ role: 'user', content: TRIM_SAID_TO_MODEL })
    // What is left of theirs is the newest, unbroken, up to the last question.
    const theirs = userTurns(history).slice(1)
    const first = Number(theirs[0]?.slice(1))
    expect(first).toBeGreaterThan(0)
    expect(theirs).toEqual(asked(first, 300))
    // And the transcript shows the same turns the model is sent.
    const shown = toAgentEntries(last.entries).flatMap((e) => (e.kind === 'you' ? [e.text] : []))
    expect(shown).toEqual(theirs)
    // The marker's line is part of the head, so the boundary arithmetic takes
    // it back out with the replayed turns rather than counting it as covered.
    expect(nextContextThrough(last.entries, last.contextThrough, replayed)).toBe(
      last.contextThrough,
    )
  })
})
