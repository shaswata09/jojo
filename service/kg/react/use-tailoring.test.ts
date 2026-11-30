/**
 * The tailoring card's decisions, driven without a renderer.
 *
 * `tailorWith` (the work itself) has its own suite. What `useTailoring` decides
 * around it — the job's id, that it streams and reports its progress in steps
 * of twenty words, that deleting a tailored document forgets the doubts its job
 * left behind, and which reason the card gives for offering nothing — lived in
 * `useCallback`s and the return, which nothing in this package can run (D20).
 * `tailorJobSpec`, `removeTailoredWith` and `tailoringBlocked` are those bodies.
 *
 * Delete is driven against a real repository, tool runtime and job registry.
 */

import { describe, expect, it } from 'vitest'
import type { Cancellation } from '../agent/loop'
import type { ModelSettings } from '../core/provider'
import { MutableSnapshot } from '../core/snapshot'
import type { TailorCandidate } from '../core/tailoring'
import { freshMeta } from '../repo/meta'
import { createRepository } from '../repo/repository'
import { createMemoryDriver } from '../storage/memory-driver'
import { createToolRuntime } from '../tools/runtime'
import type { ToolResult } from '../tools/runtime'
import { createJobs } from './jobs'
import type { JobOutcome } from './jobs'
import { TAILOR_STEP_LABEL } from './use-tailor'
import type { TailorOptions, TailorOutcome } from './use-tailor'
import { KIND, removeTailoredWith, tailorJobSpec, tailoringBlocked } from './use-tailoring'

const MODEL: ModelSettings = { provider: 'ollama', endpoint: 'http://model.test', model: 'gemma3' }
const START = Date.parse('2026-10-12T15:00:00.000Z')

const CV: TailorCandidate = {
  id: 'file:cv',
  name: 'CV.pdf',
  kind: 'cv',
  label: 'CV',
  already: false,
}

const must = <T>(result: ToolResult<T>): T => {
  if (!result.ok) throw new Error(result.errors.map((e) => e.message).join('; '))
  return result.output
}

const SAVED: TailorOutcome = {
  ok: true,
  snippetId: 'snippet:s',
  title: 'CV — Acme',
  marked: true,
  notes: [],
}

/** A tailor that streams `chunks` as its reply, then answers `outcome`. */
function tailorer(chunks: readonly string[] = [], outcome: TailorOutcome = SAVED) {
  const asked: TailorOptions<Cancellation>[] = []
  const tailor = async (options: TailorOptions<Cancellation>) => {
    asked.push(options)
    options.onStep?.('document')
    for (const soFar of chunks) options.onDelta?.(soFar)
    return outcome
  }
  return { tailor, asked }
}

const spec = (tailor = tailorer().tailor) =>
  tailorJobSpec({
    applicationId: 'app:a',
    candidate: CV,
    label: 'Your CV for Acme',
    tailor,
    settings: MODEL,
  })

const control = () => {
  const steps: string[] = []
  return { steps, signal: { aborted: false }, onStep: (s: string) => void steps.push(s) }
}

const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ')

describe('the job that tailors one document', () => {
  it('is named for what it is about, so asking twice cannot queue it twice, and announces itself', () => {
    expect(spec()).toMatchObject({
      id: `${KIND}:app:a:file:cv`,
      kind: 'tailor',
      label: 'Your CV for Acme',
      about: 'app:a',
      notify: true,
    })
  })

  it('tailors that document for that application, on the streamed road', async () => {
    const { tailor, asked } = tailorer()
    const c = control()

    await spec(tailor).run(c)

    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({
      applicationId: 'app:a',
      fileId: 'file:cv',
      name: 'CV.pdf',
      settings: MODEL,
      signal: c.signal,
    })
    // `onDelta` is what selects streaming; without it a long CV times out whole.
    expect(typeof asked[0]?.onDelta).toBe('function')
    expect(c.steps[0]).toBe(`${TAILOR_STEP_LABEL.document} · CV.pdf`)
  })

  it('tells the card the length so far in steps of twenty words, not on every chunk', async () => {
    const c = control()
    const chunks = ['', '   ', words(5), words(19), words(20), words(21), words(39), words(41)]

    await spec(tailorer(chunks).tailor).run(c)

    expect(c.steps.slice(1)).toEqual(['Writing · CV.pdf · 20 words', 'Writing · CV.pdf · 41 words'])
  })

  it('carries the doubts with the job when there are any, and the reason when it failed', async () => {
    const doubtful: TailorOutcome = { ...SAVED, notes: ['Nothing in the reply was marked.'] }
    const failed: TailorOutcome = { ok: false, step: 'writing', reason: 'The model stopped.' }

    expect(await spec().run(control())).toEqual({ ok: true })
    expect(await spec(tailorer([], doubtful).tailor).run(control())).toEqual({
      ok: true,
      notes: ['Nothing in the reply was marked.'],
    })
    expect(await spec(tailorer([], failed).tailor).run(control())).toEqual({
      ok: false,
      reason: 'The model stopped.',
    })
  })
})

/* ------------------------------- Delete -------------------------------- */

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
    // Every test job may run at once, so a settled one never waits on a held one.
    limit: 10,
  })
}

/** A store with one application and a tailored snippet under it, and a job registry. */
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
  const applicationId = must(
    runtime.run('application.create', {
      org: 'Acme',
      role: 'Research engineer',
      roleTag: 'Industry',
      stage: 'draft',
    }),
  )
  const snippetId = must(
    runtime.run('vault.snippet.create', {
      title: 'CV — Acme',
      tag: 'CV',
      body: 'I build **distributed systems**.',
      applicationIds: [applicationId],
    }),
  )
  const queue = registry()

  /** Queues a job and lets it settle with `outcome`. */
  const settled = async (id: string, outcome: JobOutcome, kind = KIND) => {
    queue.start({ id, kind, label: id, about: applicationId, run: async () => outcome })
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0)
    })
  }
  /** Queues a job that stays running. */
  const live = (id: string) => {
    queue.start({
      id,
      kind: KIND,
      label: id,
      about: applicationId,
      run: () => new Promise<JobOutcome>(() => {}),
    })
  }

  return { repo, runtime, queue, applicationId, snippetId, settled, live }
}

describe('deleting a tailored document', () => {
  it('deletes it, puts it back on Undo, and forgets the doubts its job left behind', async () => {
    const w = world()
    await w.settled('tailor:doubtful', { ok: true, notes: ['Nothing was marked.'] })
    await w.settled('tailor:clean', { ok: true })
    w.live('tailor:running')
    await w.settled('fit:doubtful', { ok: true, notes: ['Not a tailoring doubt.'] }, 'fit')
    const before = w.repo.getSnapshot().node(w.snippetId, 'snippet')
    expect(w.queue.get('tailor:doubtful')?.notes).toEqual(['Nothing was marked.'])

    const removed = removeTailoredWith(
      { graph: w.repo.getSnapshot(), repo: w.repo, run: w.runtime.run, queue: w.queue },
      w.queue.about(w.applicationId),
      w.snippetId,
    )

    expect(removed?.result.ok).toBe(true)
    expect(w.repo.getSnapshot().node(w.snippetId, 'snippet')).toBeUndefined()
    expect(w.queue.get('tailor:doubtful')).toBeUndefined()
    // Only finished tailoring work with doubts is forgotten.
    expect(w.queue.get('tailor:clean')?.state).toBe('done')
    expect(w.queue.get('tailor:running')?.state).toBe('running')
    expect(w.queue.get('fit:doubtful')?.notes).toEqual(['Not a tailoring doubt.'])

    expect(removed?.restore?.()).toMatchObject({ reverted: 1, superseded: [] })
    expect(w.repo.getSnapshot().node(w.snippetId, 'snippet')).toEqual(before)
  })

  it('does nothing when the document is already gone', async () => {
    const w = world()
    await w.settled('tailor:doubtful', { ok: true, notes: ['Nothing was marked.'] })
    must(w.runtime.run('vault.snippet.delete', { id: w.snippetId }))

    const removed = removeTailoredWith(
      { graph: w.repo.getSnapshot(), repo: w.repo, run: w.runtime.run, queue: w.queue },
      w.queue.about(w.applicationId),
      w.snippetId,
    )

    expect(removed).toBeNull()
    expect(w.queue.get('tailor:doubtful')?.notes).toEqual(['Nothing was marked.'])
  })

  it('keeps the doubts when the delete was refused', async () => {
    const w = world()
    await w.settled('tailor:doubtful', { ok: true, notes: ['Nothing was marked.'] })
    // The card's graph still shows it; another tab deleted it a moment ago.
    const now = w.repo.getSnapshot()
    const shown = MutableSnapshot.from([...now.nodes()], [...now.edges()])
    must(w.runtime.run('vault.snippet.delete', { id: w.snippetId }))

    const removed = removeTailoredWith(
      { graph: shown, repo: w.repo, run: w.runtime.run, queue: w.queue },
      w.queue.about(w.applicationId),
      w.snippetId,
    )

    expect(removed?.result.ok).toBe(false)
    expect(w.queue.get('tailor:doubtful')?.notes).toEqual(['Nothing was marked.'])
  })
})

describe('why the tailoring card offers nothing', () => {
  const source = { fileId: 'file:p', name: 'Posting.html', how: 'same-url' } as const
  const ready = { source, configured: true, candidates: [CV], documentsReady: true }

  it('names the first thing missing: a posting, then a model, then a document', () => {
    expect(tailoringBlocked({ ...ready, source: null, configured: false, candidates: [] })).toBe(
      'no-posting',
    )
    expect(tailoringBlocked({ ...ready, configured: false, candidates: [] })).toBe('no-model')
    expect(tailoringBlocked({ ...ready, candidates: [] })).toBe('no-documents')
    expect(tailoringBlocked(ready)).toBeNull()
  })

  it('says nothing about documents until the documents are known', () => {
    expect(tailoringBlocked({ ...ready, candidates: [], documentsReady: false })).toBeNull()
  })
})
