/**
 * The round, and the two ways it used to leave the engine worse than it found it.
 *
 * `usePipelines` cannot be rendered here — nothing in this package renders — so
 * the round is a module-level function and these tests drive it directly. Both
 * cases below are silent failures: neither shows an error, and both look like
 * the feature simply not working.
 */

import { describe, expect, it } from 'vitest'
import { MutableSnapshot } from '../core/snapshot'
import type { ToolHost } from '../agent/execute'
import type { AgentRun, AgentStep } from '../agent/loop'
import { createToolRuntime } from '../tools/runtime'
import type { ToolResult, ToolRuntime } from '../tools/runtime'
import type { Pipeline } from '../core/model'
import { WORKING_GAP_MS } from '../core/pipeline-schedule'
import { freshMeta } from '../repo/meta'
import { createRepository } from '../repo/repository'
import { createMemoryDriver } from '../storage/memory-driver'
import { abortInFlight, listedByBoard, runPipelineRound } from './pipeline-round'
import type { PipelineLogEntry, RoundDeps } from './pipeline-round'
import { createProjections } from './projections'
import {
  appendLog,
  approveAllWith,
  approveWith,
  dismissShutdownWith,
  dueAt,
  nextDue,
  pendingOf,
  setEnabledWith,
  shutdownCandidate,
} from './use-pipelines'

const host: ToolHost = {
  memory: () => new MutableSnapshot(),
  today: () => '2026-09-14',
  check: (_n, input) => ({ ok: true, value: input }),
  run: () => ({ ok: true, output: null, announcement: { title: 'Done' }, undo: null }),
}

const pipeline: Pipeline = {
  id: 'pipeline:a',
  name: 'Rust jobs in Berlin',
  source: '—',
  schedule: 'daily',
  filter: '—',
  enabled: true,
  kind: 'scout',
}

/** A model round that ended the way `stopped` says, having done nothing. */
const finishing =
  (stopped: AgentRun['stopped']): RoundDeps['agent'] =>
  async () => ({ messages: [], answer: null, steps: [], stopped, offered: null })

function harness(agent: RoundDeps['agent']) {
  const recorded: { name: string; input: unknown }[] = []
  const log: PipelineLogEntry['tone'][] = []
  const busy = { current: false }
  const cancel: RoundDeps['cancel'] = { current: null }
  const running: (string | null)[] = []

  const run = ((name: string, input: unknown) => {
    recorded.push({ name, input })
    return { ok: true, output: undefined, announcement: { title: 'Pipeline ran' } }
  }) as unknown as ToolRuntime['run']

  const deps: RoundDeps = {
    llm: async () => ({ ok: true, text: '', toolCalls: [], finishReason: 'stop' }),
    host,
    runtime: { run } satisfies Pick<ToolRuntime, 'run'>,
    note: (_id, _text, tone) => log.push(tone),
    busy,
    cancel,
    setRunning: (id) => running.push(id),
    setActivity: () => {},
    agent,
  }
  return { deps, recorded, log, busy, cancel, running }
}

describe('the lock a round holds', () => {
  /*
   * `busy` is one lock for the whole engine, so one throw stopped every
   * pipeline: the tick loop returned at its first line forever, Run now did
   * nothing, and the panel kept showing the pipeline that failed as working.
   * Only a reload recovered it.
   */
  it('releases the engine lock when the agent throws', async () => {
    const { deps, busy, cancel, running, log } = harness(() => {
      throw new Error('the graph query had a missing endpoint')
    })

    await runPipelineRound(pipeline, deps)

    expect(busy.current).toBe(false)
    expect(cancel.current).toBeNull()
    expect(running.at(-1)).toBeNull()
    // And the person is told, because the tick loop drops this promise.
    expect(log).toEqual(['error'])
  })

  it('releases it when the record of the round throws', async () => {
    const { deps, busy } = harness(finishing('answered'))
    deps.runtime = {
      run: (() => {
        throw new Error('the store went away mid-commit')
      }) as unknown as ToolRuntime['run'],
    }

    await runPipelineRound(pipeline, deps)

    expect(busy.current).toBe(false)
  })

  it('still lets the next round run after one threw', async () => {
    const { deps, recorded } = harness(() => {
      throw new Error('first round')
    })
    await runPipelineRound(pipeline, deps)

    deps.agent = finishing('answered')
    await runPipelineRound(pipeline, deps)

    expect(recorded.map((r) => r.name)).toEqual(['pipeline.run.record'])
  })

  it('refuses a second round while one is already in flight', async () => {
    const { deps, busy } = harness(finishing('answered'))
    busy.current = true

    await runPipelineRound(pipeline, deps)

    // Left exactly as it was found: the round in flight still owns the lock.
    expect(busy.current).toBe(true)
  })
})

describe('what an aborted round is allowed to write', () => {
  /*
   * Saving model settings rebuilds `llm`, which tears down the tick effect,
   * whose cleanup aborts the round in flight — and Settings saves per
   * keystroke. Recording that as a finished round cost the pipeline both a
   * schedule gap and a place on the idle counter.
   */
  it('records nothing when the round was aborted', async () => {
    const { deps, recorded } = harness(finishing('aborted'))

    await runPipelineRound(pipeline, deps)

    expect(recorded).toEqual([])
  })

  it('still records a round that answered with nothing to raise', async () => {
    const { deps, recorded } = harness(finishing('answered'))

    await runPipelineRound(pipeline, deps)

    expect(recorded).toEqual([
      { name: 'pipeline.run.record', input: { id: 'pipeline:a', raised: 0 } },
    ])
  })

  /** A run that hit its step cap DID run. Only a stop is not a round. */
  it('records a round that ran out of steps', async () => {
    const { deps, recorded } = harness(finishing('cap'))

    await runPipelineRound(pipeline, deps)

    expect(recorded.map((r) => r.name)).toEqual(['pipeline.run.record'])
  })
})

/**
 * A round that throws must still reach the crash log.
 *
 * Catching it inside the hook fixed a real problem — a rejected round left the
 * schedule wedged — and silently took away the only durable record of it. The
 * throw used to escape into the dropped promise at `void runRoundRef.current`
 * and reach the app's `unhandledrejection` listener, which writes to the crash
 * ring the Diagnostics panel reads and to the one analytics event this app
 * sends. `note()` replaced all of that with an in-memory list capped at two
 * hundred entries and gone on reload.
 */
describe('a round that throws', () => {
  it('is reported as well as noted', async () => {
    const boom = new Error('the model went away')
    const { deps, log } = harness(() => {
      throw boom
    })
    const reported: unknown[] = []

    await runPipelineRound(pipeline, { ...deps, onError: (thrown) => reported.push(thrown) })

    // Both: the log is what an unattended pipeline leaves behind, and the port
    // is what survives a reload.
    expect(log).toContain('error')
    expect(reported).toEqual([boom])
  })
})

describe('what a round is told, and when it may start', () => {
  const twin: Pipeline = { ...pipeline, id: 'pipeline:t', name: 'Me', kind: 'twin', auto: true }

  /*
   * An auto twin is handed the real host, so its writes land — and it was
   * told, in the prompt every pipeline shares, that nothing takes effect and
   * every call is a card. A model that believes that writes more freely.
   */
  it('tells an auto twin that its writes land and can be undone', async () => {
    let prompt = ''
    const { deps } = harness(async (options) => {
      prompt = options.prompt
      return { messages: [], answer: null, steps: [], stopped: 'answered', offered: null }
    })
    await runPipelineRound(twin, deps)
    expect(prompt).toContain('takes effect immediately')
    expect(prompt).toContain('undo')
    expect(prompt).not.toContain('Nothing you call takes effect immediately')

    await runPipelineRound({ ...twin, auto: false }, deps)
    expect(prompt).toContain('Nothing you call takes effect immediately')
  })

  /*
   * Switching a pipeline off set a flag the loop reads between steps; the
   * request in flight ran on, and the engine-wide lock with it.
   */
  it('cancels the round’s own request when the round is stopped', async () => {
    const cancelled: string[] = []
    const { deps, cancel } = harness(async (options) => {
      await options.llm([], [])
      return { messages: [], answer: null, steps: [], stopped: 'aborted', offered: null }
    })
    deps.llmFor = (signal) => () =>
      new Promise((resolve) => {
        signal.onAbort?.(() => {
          cancelled.push('request')
          resolve({ ok: false, error: 'aborted' } as never)
        })
      })
    const round = runPipelineRound(pipeline, deps)
    await Promise.resolve()
    abortInFlight(cancel)
    await round
    expect(cancelled).toEqual(['request'])
  })

  /*
   * The blob index loads after the scheduler's first tick, so the first twin
   * round of a session was told there was no CV.
   */
  it('does not start a twin round before the documents are known', async () => {
    let ran = false
    const { deps, busy } = harness(async () => {
      ran = true
      return { messages: [], answer: null, steps: [], stopped: 'answered', offered: null }
    })
    deps.documentsReady = false
    await runPipelineRound(twin, deps)
    expect(ran).toBe(false)
    expect(busy.current).toBe(false)

    // A scout does not read documents and is not held up by them.
    await runPipelineRound(pipeline, deps)
    expect(ran).toBe(true)
  })
})

describe('what a board read listed', () => {
  /*
   * The background reader opens a suggestion's page in the person's own,
   * signed-in browser, so it may only open what a board actually listed — not
   * any address the model wrote into a suggestion (R6).
   */
  const step = (name: string, status: 'done' | 'failed', output: unknown) => ({
    id: 's1',
    name,
    title: name,
    effect: 'read' as const,
    destructive: false,
    args: { url: 'https://cra.org/ads/' },
    status,
    output,
  })

  it('remembers the postings a finished board.search returned, per pipeline', async () => {
    const { deps } = harness(async (options) => {
      options.onEvent?.({
        type: 'step',
        step: step('board.search', 'done', {
          postings: [{ url: 'https://cra.org/ads/4411', title: 'Lecturer' }],
        }),
      } as never)
      // A second board read in the same round adds to the first.
      options.onEvent?.({
        type: 'step',
        step: step('board.search', 'done', {
          postings: [{ url: 'https://cra.org/ads/5522', title: 'Professor' }],
        }),
      } as never)
      options.onEvent?.({
        type: 'step',
        step: step('board.search', 'failed', {
          postings: [{ url: 'https://cra.org/ads/9999', title: 'Not read' }],
        }),
      } as never)
      options.onEvent?.({
        type: 'step',
        step: step('scout.posting.save', 'done', {
          postings: [{ url: 'https://mail.example/inbox', title: 'x' }],
        }),
      } as never)
      return { messages: [], answer: null, steps: [], stopped: 'answered', offered: null }
    })
    await runPipelineRound({ ...pipeline, id: 'pipeline:listed' }, deps)
    expect(listedByBoard('pipeline:listed', 'https://cra.org/ads/4411')).toBe(true)
    expect(listedByBoard('pipeline:listed', 'https://cra.org/ads/5522')).toBe(true)
    expect(listedByBoard('pipeline:other', 'https://cra.org/ads/4411')).toBe(false)
    expect(listedByBoard('pipeline:listed', 'https://cra.org/ads/9999')).toBe(false)
    expect(listedByBoard('pipeline:listed', 'https://mail.example/inbox')).toBe(false)
  })
})

describe('a pipeline that names a site whose terms forbid automated reading', () => {
  /*
   * LinkedIn's and Indeed's terms forbid automated access, and the scout runs
   * unattended. `board.search` refuses them, but the round still told the
   * model to read linkedin.com, and logged "Read https://www.linkedin.com/…"
   * for the refusal — the log, which is what an unattended pipeline leaves
   * behind, said the opposite of what happened.
   */
  const scout: Pipeline = {
    ...pipeline,
    id: 'pipeline:forbidden',
    source: 'linkedin.com/jobs, cra.org/ads',
  }

  function capturing(agent: RoundDeps['agent']) {
    const { deps } = harness(agent)
    const lines: { text: string; tone: PipelineLogEntry['tone'] }[] = []
    deps.note = (_id, text, tone) => lines.push({ text, tone })
    return { deps, lines }
  }

  const searched = (url: string, output: unknown) =>
    ({
      type: 'step',
      step: {
        id: 's1',
        name: 'board.search',
        title: 'Read a job board',
        effect: 'read',
        destructive: false,
        args: { url },
        status: 'done',
        output,
      },
    }) as never

  it('leaves the site out of the prompt and says why in the log, every round', async () => {
    let prompt = ''
    const { deps, lines } = capturing(async (options) => {
      prompt = options.prompt
      return { messages: [], answer: null, steps: [], stopped: 'answered', offered: null }
    })
    await runPipelineRound(scout, deps)
    expect(prompt).toContain('https://cra.org/ads')
    expect(prompt).not.toContain('linkedin')
    expect(lines).toContainEqual({
      text: expect.stringContaining('linkedin.com does not allow automated reading'),
      tone: 'note',
    })
  })

  it('tells the model not to search when every board it names is refused', async () => {
    let prompt = ''
    const { deps } = capturing(async (options) => {
      prompt = options.prompt
      return { messages: [], answer: null, steps: [], stopped: 'answered', offered: null }
    })
    await runPipelineRound({ ...scout, source: 'uk.indeed.com' }, deps)
    expect(prompt).not.toContain('indeed')
    expect(prompt).toContain('do not call board.search')
  })

  it('logs "Read" only for a board.search that read', async () => {
    const { deps, lines } = capturing(async (options) => {
      options.onEvent?.(
        searched('https://www.linkedin.com/jobs', {
          ok: false,
          hint: 'linkedin.com does not allow automated reading in its terms of use.',
        }),
      )
      options.onEvent?.(searched('https://cra.org/ads', { ok: true, postings: [] }))
      return { messages: [], answer: null, steps: [], stopped: 'answered', offered: null }
    })
    await runPipelineRound(scout, deps)
    const reads = lines.filter((l) => l.text.startsWith('Read '))
    expect(reads).toEqual([{ text: 'Read https://cra.org/ads', tone: 'note' }])
  })
})

/*
 * What a round is worth, and what it leaves behind for the person who was not
 * watching. The count feeds the idle counter — a pipeline that keeps running
 * and never raises anything backs off its schedule and then offers to switch
 * itself off — and the log is the whole account of an unattended round.
 */
describe('what a round counts as work, and what it logs', () => {
  const step = (over: Partial<AgentStep> = {}): AgentStep => ({
    id: 's1',
    name: 'scout.match.save',
    title: 'Add match',
    effect: 'create',
    destructive: false,
    args: {},
    status: 'done',
    ...over,
  })

  const read = (over: Partial<AgentStep> = {}): AgentStep =>
    step({ name: 'memory.list', title: 'List records', effect: 'read', ...over })

  /** A round that ended normally, having taken these steps and said this. */
  const ending =
    (steps: AgentStep[], answer: string | null = null): RoundDeps['agent'] =>
    async () => ({ messages: [], answer, steps, stopped: 'answered', offered: null })

  /** A round whose agent reports these events as it goes. */
  const reporting =
    (...events: unknown[]): RoundDeps['agent'] =>
    async (options) => {
      for (const event of events) options.onEvent?.(event as never)
      return { messages: [], answer: null, steps: [], stopped: 'answered', offered: null }
    }

  function logging(agent: RoundDeps['agent']) {
    const made = harness(agent)
    const lines: { id: string; text: string; tone: PipelineLogEntry['tone'] }[] = []
    const activity: (string | null)[] = []
    made.deps.note = (id, text, tone) => lines.push({ id, text, tone })
    made.deps.setActivity = (text) => activity.push(text)
    return { ...made, lines, activity }
  }

  const raisedBy = (recorded: { name: string; input: unknown }[]) =>
    recorded.map((r) => (r.input as { raised?: unknown }).raised)

  it('counts the steps that changed something, and neither a read nor a failure', async () => {
    const { deps, recorded } = logging(
      ending([
        read({ id: 's1' }),
        step({ id: 's2' }),
        step({ id: 's3', status: 'failed' }),
        step({ id: 's4', status: 'declined' }),
      ]),
    )

    await runPipelineRound(pipeline, deps)

    expect(recorded).toEqual([
      { name: 'pipeline.run.record', input: { id: 'pipeline:a', raised: 1 } },
    ])
  })

  it('counts a round that only read as idle, however much it read', async () => {
    // Looked at everything and proposed nothing: exactly the round the idle
    // counter exists to notice.
    const { deps, recorded } = logging(
      ending([
        read({ id: 's1' }),
        read({ id: 's2', name: 'board.search', args: { url: 'https://cra.org/ads' } }),
        read({ id: 's3' }),
      ]),
    )

    await runPipelineRound(pipeline, deps)

    expect(raisedBy(recorded)).toEqual([0])
  })

  it('logs what the model said at the end of an idle round, as a note', async () => {
    const { deps, lines } = logging(ending([read()], 'Nothing new on the board today.'))

    await runPipelineRound(pipeline, deps)

    expect(lines).toEqual([
      { id: 'pipeline:a', text: 'Nothing new on the board today.', tone: 'note' },
    ])
  })

  it('leaves the closing words out of the log when the round raised something', async () => {
    // The suggestion's own line is the account of that round.
    const { deps, lines, recorded } = logging(ending([step()], 'I suggested one posting.'))

    await runPipelineRound(pipeline, deps)

    expect(raisedBy(recorded)).toEqual([1])
    expect(lines).toEqual([])
  })

  it('logs nothing for an idle round that had nothing to say', async () => {
    const { deps, lines } = logging(ending([read()], null))

    await runPipelineRound(pipeline, deps)

    expect(lines).toEqual([])
  })

  it('shows the model’s narration while it works, and clears it when the round ends', async () => {
    const { deps, lines, activity } = logging(
      reporting(
        { type: 'note', text: 'Reading the CRA board.' },
        { type: 'note', text: 'Two of these fit the filter.' },
      ),
    )

    await runPipelineRound(pipeline, deps)

    expect(activity).toEqual([null, 'Reading the CRA board.', 'Two of these fit the filter.', null])
    // Narration is activity, not a log line.
    expect(lines).toEqual([])
  })

  it('gives a suggestion the model’s latest words as its reason', async () => {
    const calls: { name: string; input: unknown }[] = []
    const { deps } = logging(async (options) => {
      options.onEvent?.({ type: 'note', text: 'Reading the CRA board.' })
      options.onEvent?.({ type: 'note', text: 'This one fits the filter.' })
      options.host.run('scout.match.save', { role: 'Rice — Lecturer', detail: '', fit: 80 })
      return { messages: [], answer: null, steps: [], stopped: 'answered', offered: null }
    })
    deps.host = {
      ...host,
      run: (name, input) => {
        calls.push({ name, input })
        return { ok: true, output: 'proposal:1', announcement: { title: 'Suggested' }, undo: null }
      },
    }

    await runPipelineRound(pipeline, deps)

    expect(calls.map((c) => c.name)).toEqual(['pipeline.proposal.raise'])
    expect(calls[0]?.input).toMatchObject({
      pipelineId: 'pipeline:a',
      tool: 'scout.match.save',
      rationale: 'This one fits the filter.',
    })
  })

  it('logs a model error under the pipeline it happened to', async () => {
    const { deps, lines } = logging(
      reporting({ type: 'error', reason: 'The model server refused the request.' }),
    )

    await runPipelineRound(pipeline, deps)

    expect(lines).toEqual([
      { id: 'pipeline:a', text: 'The model server refused the request.', tone: 'error' },
    ])
  })

  it('logs a step that failed as an error, with its reason when it gave one', async () => {
    const { deps, lines } = logging(
      reporting(
        {
          type: 'step',
          step: step({ id: 's1', status: 'failed', detail: 'That role is already in the list.' }),
        },
        { type: 'step', step: step({ id: 's2', status: 'failed' }) },
      ),
    )

    await runPipelineRound(pipeline, deps)

    expect(lines).toEqual([
      { id: 'pipeline:a', text: 'That role is already in the list.', tone: 'error' },
      { id: 'pipeline:a', text: 'Add match did not work.', tone: 'error' },
    ])
  })

  it('logs a finished write once, as a suggestion, in the words the tool announced', async () => {
    const { deps, lines } = logging(
      reporting(
        // Still running: the same step is reported again when it settles.
        { type: 'step', step: step({ id: 's1', status: 'running' }) },
        {
          type: 'step',
          step: step({
            id: 's1',
            announcement: { title: 'Suggested', description: 'Rice — Lecturer' },
          }),
        },
        { type: 'step', step: step({ id: 's2', announcement: { title: 'Suggested' } }) },
        { type: 'step', step: step({ id: 's3' }) },
        // Declined is neither a failure nor a write, and a plain read is the
        // agent thinking: neither is worth a line.
        { type: 'step', step: step({ id: 's4', status: 'declined' }) },
        { type: 'step', step: read({ id: 's5' }) },
      ),
    )

    await runPipelineRound(pipeline, deps)

    expect(lines).toEqual([
      { id: 'pipeline:a', text: 'Suggested — Rice — Lecturer', tone: 'suggested' },
      { id: 'pipeline:a', text: 'Suggested', tone: 'suggested' },
      { id: 'pipeline:a', text: 'Add match', tone: 'suggested' },
    ])
  })

  it('logs a write as applied only for a pipeline that runs unattended', async () => {
    const twin: Pipeline = { ...pipeline, id: 'pipeline:t', name: 'Me', kind: 'twin', auto: true }
    const wrote = { type: 'step', step: step({ announcement: { title: 'Profile updated' } }) }

    const unattended = logging(reporting(wrote))
    await runPipelineRound(twin, unattended.deps)
    expect(unattended.lines).toEqual([
      { id: 'pipeline:t', text: 'Profile updated', tone: 'applied' },
    ])

    // Auto asked for on a kind that may not have it is still a suggestion.
    const asking = logging(reporting(wrote))
    await runPipelineRound({ ...pipeline, auto: true }, asking.deps)
    expect(asking.lines.map((l) => l.tone)).toEqual(['suggested'])
  })
})

/*
 * The decisions around a round, which were lines inside the hook.
 *
 * Which pipeline the tick starts, which suggestions Approve all covers, what a
 * refused approval leaves on its card, when a switch stops a round — each was
 * written in an effect or a `useCallback` nothing here can run (D20), and each
 * could be broken with every test green. They are plain functions of their
 * collaborators now, and the ones that write are driven against a real
 * repository and tool runtime, because "the other pipeline's suggestions were
 * left alone" has to be a claim about a store.
 */

const HOUR = 60 * 60 * 1000
const NOW = '2026-09-14T12:00:00.000Z'
const ago = (ms: number) => new Date(Date.parse(NOW) - ms).toISOString()
const named = (id: string, over: Partial<Pipeline> = {}): Pipeline => ({ ...pipeline, id, ...over })

describe('which pipeline the scheduler starts', () => {
  it('never starts a pipeline that is switched off, however overdue it is', () => {
    const neverRun = named('pipeline:new', { enabled: false })
    const longAgo = named('pipeline:old', {
      enabled: false,
      lastRunAt: ago(30 * 24 * HOUR),
      idleRounds: 2,
    })

    expect(dueAt([neverRun, longAgo], NOW)).toEqual([])
    expect(nextDue([neverRun, longAgo], NOW, true)).toBeUndefined()
  })

  it('leaves a switched-on pipeline alone until its gap has passed', () => {
    const justRan = named('pipeline:a', { lastRunAt: ago(WORKING_GAP_MS - 1) })

    expect(dueAt([justRan], NOW)).toEqual([])
    expect(nextDue([justRan], NOW, true)).toBeUndefined()
  })

  it('starts a switched-on pipeline that is due', () => {
    const neverRun = named('pipeline:new')
    const waited = named('pipeline:a', { lastRunAt: ago(WORKING_GAP_MS) })

    expect(dueAt([neverRun, waited], NOW)).toEqual([neverRun, waited])
    expect(nextDue([waited], NOW, true)).toBe(waited)
  })

  it('holds a pipeline that has run out of work to its schedule, not the working gap', () => {
    const idleHourly = (minutes: number, idleRounds: number) =>
      named('pipeline:a', {
        schedule: 'hourly',
        lastRunAt: ago(minutes * 60_000),
        idleRounds,
      })

    // Two empty rounds: back off to the hour.
    expect(nextDue([idleHourly(59, 2)], NOW, true)).toBeUndefined()
    expect(nextDue([idleHourly(60, 2)], NOW, true)).toMatchObject({ id: 'pipeline:a' })
    // One empty round is not proof: the next round is seconds away.
    expect(nextDue([idleHourly(1, 1)], NOW, true)).toMatchObject({ id: 'pipeline:a' })
  })

  it('starts the one that has waited longest, and one that has never run before any', () => {
    const recent = named('pipeline:recent', { lastRunAt: ago(HOUR) })
    const oldest = named('pipeline:oldest', { lastRunAt: ago(3 * HOUR) })
    const neverRun = named('pipeline:new')

    // First in the list is not first to run: that starved every other pipeline.
    expect(nextDue([recent, oldest], NOW, true)).toBe(oldest)
    expect(nextDue([recent, oldest, neverRun], NOW, true)).toBe(neverRun)
  })

  it('skips a twin while the documents are still loading, and starts the next one', () => {
    const twin = named('pipeline:twin', { kind: 'twin' })
    const scout = named('pipeline:scout', { lastRunAt: ago(HOUR) })

    // The twin has waited longest, and would win every tick if it were picked.
    expect(nextDue([twin, scout], NOW, true)).toBe(twin)
    expect(nextDue([twin, scout], NOW, false)).toBe(scout)
    expect(nextDue([twin], NOW, false)).toBeUndefined()
  })

  it('does not reorder the list it was handed', () => {
    const list = [named('pipeline:b', { lastRunAt: ago(HOUR) }), named('pipeline:a')]
    nextDue(list, NOW, true)
    expect(list.map((p) => p.id)).toEqual(['pipeline:b', 'pipeline:a'])
  })
})

describe('the log a session keeps', () => {
  const line = (n: number): PipelineLogEntry => ({
    id: `log-${String(n)}`,
    pipelineId: 'pipeline:a',
    at: NOW,
    text: `line ${String(n)}`,
    tone: 'note',
  })

  it('adds each new line at the end', () => {
    expect(appendLog([line(1)], line(2)).map((e) => e.id)).toEqual(['log-1', 'log-2'])
  })

  it('holds two hundred lines, and drops the oldest to make room for the next', () => {
    const full = Array.from({ length: 200 }, (_, i) => line(i + 1))
    expect(appendLog(full.slice(1), line(201))).toHaveLength(200)

    const next = appendLog(full, line(201))

    expect(next).toHaveLength(200)
    expect(next[0]?.id).toBe('log-2')
    expect(next.at(-1)?.id).toBe('log-201')
  })
})

const START = Date.parse('2026-09-14T09:00:00.000Z')

/** A real store and tool runtime, with the pipelines and suggestions a test makes. */
function world() {
  let tick = 0
  const now = () => new Date(START + tick++ * 1000).toISOString()
  const repo = createRepository({
    driver: createMemoryDriver(),
    snapshot: new MutableSnapshot(),
    meta: freshMeta(new Date(START).toISOString(), 'empty'),
    now,
  })
  const runtime = createToolRuntime({ repo, now })
  const projections = createProjections('2026-09-14')

  const must = <T>(result: ToolResult<T>): T => {
    if (!result.ok) throw new Error(result.errors.map((e) => e.message).join('; '))
    return result.output
  }
  const pipelines = () => projections.pipelines(repo.getSnapshot())
  const proposals = () => projections.proposals(repo.getSnapshot())

  return {
    repo,
    runtime,
    pipelines,
    proposals,
    /** A scout pipeline, switched on. Its id. */
    pipeline: (name: string) =>
      must(
        runtime.run('scout.pipeline.create', {
          name,
          source: 'https://jobs.example.edu',
          schedule: 'daily',
          filter: '',
        }),
      ),
    pipelineOf: (id: string) => {
      const found = pipelines().find((p) => p.id === id)
      if (found === undefined) throw new Error(`No pipeline ${id}.`)
      return found
    },
    /** A suggestion to save a posting — or, with `input`, whatever the model sent. */
    suggest: (pipelineId: string, slug: string, input?: object, tool = 'scout.posting.save') =>
      must(
        runtime.run('pipeline.proposal.raise', {
          pipelineId,
          kind: 'scout',
          tool,
          input: JSON.stringify(
            input ?? { url: `https://jobs.example.edu/${slug}`, title: `Posting ${slug}` },
          ),
          title: `Save ${slug}`,
          rationale: '',
        }),
      ),
    statusOf: (id: string) => proposals().find((p) => p.id === id)?.status,
    postings: () =>
      repo
        .getSnapshot()
        .ofType('posting')
        .map((n) => n.props.url),
  }
}

describe('which suggestions belong to one pipeline’s queue', () => {
  it('lists the waiting suggestions of that pipeline, and nothing answered or another pipeline’s', () => {
    const queue = [
      { id: 'p1', pipelineId: 'pipeline:a', status: 'pending' },
      { id: 'p2', pipelineId: 'pipeline:b', status: 'pending' },
      { id: 'p3', pipelineId: 'pipeline:a', status: 'approved' },
      { id: 'p4', pipelineId: 'pipeline:a', status: 'failed' },
      { id: 'p5', pipelineId: null, status: 'pending' },
      { id: 'p6', pipelineId: 'pipeline:a', status: 'pending' },
    ] as const

    expect(pendingOf(queue, 'pipeline:a').map((p) => p.id)).toEqual(['p1', 'p6'])
    expect(pendingOf(queue, 'pipeline:b').map((p) => p.id)).toEqual(['p2'])
    expect(pendingOf(queue, 'pipeline:none')).toEqual([])
  })
})

describe('answering a suggestion', () => {
  it('carries it out, marks it approved, and hands back the record it made', () => {
    const w = world()
    const id = w.suggest(w.pipeline('Rust jobs'), 'one')

    const made = approveWith(w.runtime.run, id)

    expect(made).not.toBeNull()
    expect(w.repo.getSnapshot().node(made ?? '', 'posting')?.props.url).toBe(
      'https://jobs.example.edu/one',
    )
    expect(w.statusOf(id)).toBe('approved')
  })

  it('writes every reason on the card when the approval is refused, and hands back nothing', () => {
    const w = world()
    // A match with none of its three fields: the tool refuses each by name.
    const id = w.suggest(w.pipeline('Rust jobs'), 'bad', {}, 'scout.match.save')

    expect(approveWith(w.runtime.run, id)).toBeNull()

    expect(w.proposals().find((p) => p.id === id)).toMatchObject({
      status: 'failed',
      error: 'Needs to be text.; Needs to be text.; Needs to be a number.',
    })
    expect(w.repo.getSnapshot().ofType('match')).toEqual([])
  })
})

describe('Approve all on one pipeline', () => {
  it('approves that pipeline’s waiting suggestions and leaves every other pipeline’s waiting', () => {
    const w = world()
    const mine = w.pipeline('Rust jobs')
    const other = w.pipeline('Go jobs')
    const first = w.suggest(mine, 'mine-1')
    const theirs = w.suggest(other, 'theirs-1')
    const second = w.suggest(mine, 'mine-2')

    approveAllWith(w.runtime.run, w.proposals(), mine)

    expect(w.statusOf(first)).toBe('approved')
    expect(w.statusOf(second)).toBe('approved')
    expect(w.statusOf(theirs)).toBe('pending')
    // Nothing the person did not review was written to their tracker.
    expect(w.postings()).toEqual([
      'https://jobs.example.edu/mine-1',
      'https://jobs.example.edu/mine-2',
    ])
  })

  it('does not answer a suggestion a second time', () => {
    const w = world()
    const mine = w.pipeline('Rust jobs')
    const declined = w.suggest(mine, 'declined')
    const waiting = w.suggest(mine, 'waiting')
    expect(w.runtime.run('pipeline.proposal.discard', { id: declined }).ok).toBe(true)

    approveAllWith(w.runtime.run, w.proposals(), mine)

    // Approving the declined one would be refused and re-marked as failed.
    expect(w.statusOf(declined)).toBe('discarded')
    expect(w.statusOf(waiting)).toBe('approved')
  })

  it('keeps the approvals that worked when one of them is refused', () => {
    const w = world()
    const mine = w.pipeline('Rust jobs')
    const first = w.suggest(mine, 'one')
    const bad = w.suggest(mine, 'bad', {}, 'scout.match.save')
    const last = w.suggest(mine, 'two')

    approveAllWith(w.runtime.run, w.proposals(), mine)

    expect([first, bad, last].map(w.statusOf)).toEqual(['approved', 'failed', 'approved'])
  })
})

describe('switching a pipeline off or on', () => {
  /** A round in flight, and whether its request was cancelled. */
  const inFlight = () => {
    const fired: string[] = []
    const cancel: RoundDeps['cancel'] = {
      current: { aborted: false, fire: () => fired.push('fired') },
    }
    return { cancel, fired }
  }

  it('stops the round in flight when the pipeline running it is switched off', () => {
    const w = world()
    const id = w.pipeline('Rust jobs')
    const { cancel, fired } = inFlight()

    const result = setEnabledWith(
      { run: w.runtime.run, running: id, cancel },
      w.pipelineOf(id),
      false,
    )

    expect(result.ok).toBe(true)
    expect(w.pipelineOf(id).enabled).toBe(false)
    expect(cancel.current?.aborted).toBe(true)
    expect(fired).toEqual(['fired'])
  })

  it('leaves another pipeline’s round running', () => {
    const w = world()
    const id = w.pipeline('Rust jobs')
    const working = w.pipeline('Go jobs')
    const { cancel, fired } = inFlight()

    setEnabledWith({ run: w.runtime.run, running: working, cancel }, w.pipelineOf(id), false)

    expect(w.pipelineOf(id).enabled).toBe(false)
    expect(cancel.current?.aborted).toBe(false)
    expect(fired).toEqual([])
  })

  it('does not stop the round when the pipeline is switched on', () => {
    const w = world()
    const id = w.pipeline('Rust jobs')
    const { cancel } = inFlight()

    const result = setEnabledWith(
      { run: w.runtime.run, running: id, cancel },
      w.pipelineOf(id),
      true,
    )

    expect(result.ok).toBe(true)
    expect(cancel.current?.aborted).toBe(false)
  })

  it('does not stop the round when the switch was refused, and says why', () => {
    const w = world()
    const id = w.pipeline('Rust jobs')
    const gone = w.pipelineOf(id)
    // Deleted in another tab while its round was still running here.
    expect(w.runtime.run('scout.pipeline.delete', { id }).ok).toBe(true)
    const { cancel } = inFlight()

    const result = setEnabledWith({ run: w.runtime.run, running: id, cancel }, gone, false)

    expect(result.ok).toBe(false)
    expect(cancel.current?.aborted).toBe(false)
  })
})

describe('saying "not yet" to the offer to switch a pipeline off', () => {
  it('resets the idle count, so the same question is not asked again straight away', () => {
    const w = world()
    const id = w.pipeline('Rust jobs')
    w.runtime.run('pipeline.run.record', { id, raised: 0 })
    w.runtime.run('pipeline.run.record', { id, raised: 0 })
    const offer = shutdownCandidate(w.pipelines(), w.proposals(), null)
    expect(offer?.id).toBe(id)

    dismissShutdownWith(w.runtime, offer)

    expect(w.pipelineOf(id).idleRounds).toBe(0)
    expect(w.pipelineOf(id).enabled).toBe(true)
    expect(shutdownCandidate(w.pipelines(), w.proposals(), null)).toBeNull()
  })

  it('writes nothing when no pipeline is being asked about', () => {
    const calls: string[] = []
    const runtime = {
      run: ((name: string) => {
        calls.push(name)
        return { ok: false, errors: [] }
      }) as unknown as ToolRuntime['run'],
    }

    dismissShutdownWith(runtime, null)

    expect(calls).toEqual([])
  })
})
