/**
 * The fit panel's decisions, driven without a renderer.
 *
 * `readFitWith` (the read itself) has its own suite. What `useFit` decides
 * around it — whether to queue a read, whether Re-run re-reads or hands back the
 * stored answer, what Clear stops before it writes, and which of three reasons
 * the panel gives for being empty — lived in an effect, a `useCallback` and the
 * return, which nothing in this package can run (D20). `fitStart`,
 * `cancelFitReads`, `clearFitWith` and `fitBlocked` are those bodies.
 *
 * Clear is driven against a real repository, tool runtime and job registry: "the
 * read in flight was stopped" is a claim about the queue, and "the reading came
 * back on Undo" is one about the graph.
 */

import { describe, expect, it } from 'vitest'
import type { Cancellation } from '../agent/loop'
import { isCleared, readingOn } from '../core/fit-reading'
import type { Job } from '../core/jobs'
import type { ModelSettings } from '../core/provider'
import { MutableSnapshot } from '../core/snapshot'
import { freshMeta } from '../repo/meta'
import { createRepository } from '../repo/repository'
import { createMemoryDriver } from '../storage/memory-driver'
import { createToolRuntime } from '../tools/runtime'
import type { ToolResult, ToolRuntime } from '../tools/runtime'
import { createJobs } from './jobs'
import type { JobOutcome } from './jobs'
import { cancelFitReads, clearFitWith, fitBlocked, fitStart } from './use-fit'
import type { FitOutcome, ReadFitOptions } from './use-read-fit'

const MODEL: ModelSettings = { provider: 'ollama', endpoint: 'http://model.test', model: 'gemma3' }
const START = Date.parse('2026-10-12T15:00:00.000Z')
const AT = new Date(START).toISOString()
const NAME = 'Research engineer — Acme.html'
const REQUIREMENTS = [{ text: 'PhD in computer science', essential: true }]

const must = <T>(result: ToolResult<T>): T => {
  if (!result.ok) throw new Error(result.errors.map((e) => e.message).join('; '))
  return result.output
}

/** A job as the registry reports it, in the given state. */
const job = (id: string, state: Job['state'], kind = 'fit'): Job => ({
  id,
  kind,
  label: id,
  about: 'app:a',
  state,
  queuedAt: AT,
})

/** A reader that records what it was asked and answers as told. */
function reader(answer: FitOutcome = { ok: true, requirements: REQUIREMENTS, cached: false }) {
  const asked: ReadFitOptions<Cancellation>[] = []
  const read = async (options: ReadFitOptions<Cancellation>) => {
    asked.push(options)
    return answer
  }
  return { read, asked }
}

const request = (over: Partial<Parameters<typeof fitStart>[0]> = {}) => ({
  startKey: 'file:f#0',
  fileId: 'file:f',
  name: NAME,
  applicationId: 'app:a',
  attempt: 0,
  job: undefined,
  read: reader().read,
  settings: MODEL,
  ...over,
})

const control = () => {
  const steps: string[] = []
  return { steps, signal: { aborted: false }, onStep: (s: string) => void steps.push(s) }
}

describe('whether the fit panel queues a read', () => {
  it('queues nothing until there is a key, a posting and a name', () => {
    expect(fitStart(request({ startKey: null }))).toBeNull()
    expect(fitStart(request({ fileId: undefined }))).toBeNull()
    expect(fitStart(request({ name: undefined }))).toBeNull()
  })

  it('asks for the automatic read once per key, and not again after it settled', () => {
    expect(fitStart(request())).not.toBeNull()
    expect(fitStart(request({ job: job('file:f#0', 'running') }))).not.toBeNull()
    for (const state of ['done', 'failed', 'cancelled'] as const) {
      expect(fitStart(request({ job: job('file:f#0', state) })), state).toBeNull()
    }
  })

  it('never refuses a person asking, even under a key whose job has settled', () => {
    // Re-run, Clear, then "Measure this posting": attempt 1 again, same key.
    const spec = fitStart(
      request({ startKey: 'file:f#1', attempt: 1, job: job('file:f#1', 'done') }),
    )
    expect(spec?.id).toBe('file:f#1')
  })

  it('queues a quiet fit job under the key, named for the posting and filed under the application', () => {
    const spec = fitStart(request())

    expect(spec).toMatchObject({
      id: 'file:f#0',
      kind: 'fit',
      label: `How you fit — ${NAME}`,
      about: 'app:a',
    })
    expect(spec && 'notify' in spec).toBe(false)
  })
})

describe('what the queued read asks for', () => {
  it('lets the automatic read hand back the stored reading', async () => {
    const { read, asked } = reader()
    const c = control()

    await fitStart(request({ read }))?.run(c)

    expect(asked).toEqual([
      {
        fileId: 'file:f',
        name: NAME,
        settings: MODEL,
        force: false,
        onStep: c.onStep,
        signal: c.signal,
      },
    ])
  })

  it('re-reads the posting on Re-run rather than returning the answer being rejected', async () => {
    for (const attempt of [1, 2]) {
      const { read, asked } = reader()
      await fitStart(request({ read, attempt, startKey: `file:f#${String(attempt)}` }))?.run(
        control(),
      )
      expect(asked[0]?.force, `attempt ${String(attempt)}`).toBe(true)
    }
  })

  it('reports a read that worked as done and one that failed with its reason', async () => {
    const worked = fitStart(request())
    const failed = fitStart(
      request({ read: reader({ ok: false, step: 'asking', reason: 'The model is down.' }).read }),
    )

    expect(await worked?.run(control())).toEqual({ ok: true })
    expect(await failed?.run(control())).toEqual({ ok: false, reason: 'The model is down.' })
  })
})

/* ------------------------------- Clear --------------------------------- */

/** A job whose completion the test decides, so it stays live. */
function held() {
  let finish: (outcome: JobOutcome) => void = () => {}
  const promise = new Promise<JobOutcome>((resolve) => {
    finish = resolve
  })
  return { run: () => promise, finish }
}

function registry() {
  let tick = 0
  return createJobs<{ aborted: boolean }>({
    newSignal: () => {
      const signal = { aborted: false }
      return {
        signal,
        abort: () => {
          signal.aborted = true
        },
      }
    },
    now: () => new Date(START + tick++ * 1000).toISOString(),
  })
}

const queued = (id: string, kind = 'fit') => ({
  id,
  kind,
  label: id,
  about: 'app:a',
  run: held().run,
})

/** A saved posting with a stored reading, and a job registry. */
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
  const [fileId] = must(
    runtime.run('vault.file.add', {
      files: [{ name: NAME, kind: 'page', bucket: 'Job postings', size: '184 KB' }],
    }),
  )
  if (fileId === undefined) throw new Error('vault.file.add returned no id.')
  must(runtime.run('fit.reading.set', { fileId, requirements: REQUIREMENTS, model: 'gemma3' }))
  const reading = () => readingOn(repo.getSnapshot().node(fileId, 'file'))

  return { repo, runtime, fileId, reading, queue: registry() }
}

describe('stopping the reads of one posting', () => {
  it('cancels every live fit read of that document, whatever attempt it was', () => {
    const queue = registry()
    queue.start(queued('file:f#1'))
    queue.start(queued('file:f#2'))
    queue.start(queued('file:other#1'))
    queue.start(queued('file:f#3', 'tailor'))

    cancelFitReads(queue, 'file:f')

    const state = (id: string) => queue.get(id)?.state
    expect(state('file:f#1')).toBe('cancelled')
    expect(state('file:f#2')).toBe('cancelled')
    // Another posting's read, and work that is not a fit read, are left alone.
    expect(state('file:other#1')).not.toBe('cancelled')
    expect(state('file:f#3')).not.toBe('cancelled')
  })

  it('does not take a document whose id merely begins the same way for this one', () => {
    const queue = registry()
    queue.start(queued('file:f2#1'))

    cancelFitReads(queue, 'file:f')

    expect(queue.get('file:f2#1')?.state).not.toBe('cancelled')
  })
})

describe('clearing the fit reading', () => {
  it('resets the attempt, stops the read in flight, then writes the tombstone', () => {
    const w = world()
    w.queue.start(queued(`${w.fileId}#1`))
    const order: string[] = []
    const run = ((name, input) => {
      order.push(name)
      return w.runtime.run(name, input)
    }) as ToolRuntime['run']
    const queue = {
      all: w.queue.all,
      cancel: (id: string) => {
        order.push(`cancel ${id}`)
        w.queue.cancel(id)
      },
    }

    const cleared = clearFitWith(
      { repo: w.repo, run, queue, reset: () => void order.push('reset') },
      w.fileId,
      w.reading(),
    )

    expect(cleared?.result.ok).toBe(true)
    expect(order).toEqual(['reset', `cancel ${w.fileId}#1`, 'fit.reading.clear'])
    expect(w.queue.get(`${w.fileId}#1`)?.state).toBe('cancelled')
    expect(isCleared(w.reading())).toBe(true)
  })

  it('puts the reading back on Undo', () => {
    const w = world()
    const before = w.reading()

    const cleared = clearFitWith(
      { repo: w.repo, run: w.runtime.run, queue: w.queue, reset: () => {} },
      w.fileId,
      before,
    )
    expect(cleared?.restore?.()).toMatchObject({ reverted: 1, superseded: [] })

    expect(w.reading()).toEqual(before)
  })

  it('does nothing at all when there is no posting or no reading to clear', () => {
    const w = world()
    w.queue.start(queued(`${w.fileId}#1`))
    let resets = 0
    const deps = { repo: w.repo, run: w.runtime.run, queue: w.queue, reset: () => void resets++ }

    expect(clearFitWith(deps, undefined, w.reading())).toBeNull()
    expect(clearFitWith(deps, w.fileId, undefined)).toBeNull()

    expect(resets).toBe(0)
    expect(w.queue.get(`${w.fileId}#1`)?.state).not.toBe('cancelled')
    expect(isCleared(w.reading())).toBe(false)
  })
})

describe('why the fit panel is empty', () => {
  const source = { fileId: 'file:f', name: NAME, how: 'same-url' } as const
  const ready = { answered: false, source, configured: true, background: [{}] }

  it('names the first thing missing: a posting, then a model, then a background', () => {
    expect(fitBlocked({ ...ready, source: null, configured: false, background: [] })).toBe(
      'no-posting',
    )
    expect(fitBlocked({ ...ready, configured: false, background: [] })).toBe('no-model')
    expect(fitBlocked({ ...ready, background: [] })).toBe('no-background')
    expect(fitBlocked(ready)).toBeNull()
  })

  it('gives no reason once there is an answer to show', () => {
    expect(
      fitBlocked({ answered: true, source: null, configured: false, background: [] }),
    ).toBeNull()
  })
})
