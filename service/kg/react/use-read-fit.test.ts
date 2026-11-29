/**
 * Reading what a posting asks for, driven without a renderer.
 *
 * `useReadFit` is a hook and nothing in this package renders (D20), so for as
 * long as the whole job was the body of its `useCallback` none of it had a
 * test: `service/test/live-fit.test.ts` re-implements the asking half by hand
 * because it could not call it. `readFitWith` is that body as a plain function,
 * and these drive it the way `use-read-cv.requests.test.ts` drives
 * `readCvWith` — a scripted model turn and a document reader that answers from
 * a string.
 *
 * The store is a real repository over the memory driver rather than a fake, on
 * purpose: this job's whole reason for existing is that the reading is KEPT
 * (see the header of `use-read-fit.ts`), so "it was stored" has to be a claim
 * about a graph, and "it was refused" has to be the tool's own refusal.
 */

import { describe, expect, it } from 'vitest'
import type { Cancellation } from '../agent/loop'
import { readingOn } from '../core/fit-reading'
import type { Turn } from '../core/model-server-turn'
import type { ModelSettings } from '../core/provider'
import { MutableSnapshot } from '../core/snapshot'
import { freshMeta } from '../repo/meta'
import { createRepository } from '../repo/repository'
import { createMemoryDriver } from '../storage/memory-driver'
import { createToolRuntime } from '../tools/runtime'
import type { ToolRuntime } from '../tools/runtime'
import type { AgentTurnFn, ReadDocumentFn } from './use-read-cv'
import { readFitWith } from './use-read-fit'
import type { FitStep } from './use-read-fit'

const MODEL: ModelSettings = { provider: 'ollama', endpoint: 'http://model.test', model: 'gemma3' }
const START = Date.parse('2026-10-12T15:00:00.000Z')
const NAME = 'Research engineer — Acme.html'

/** Long enough to be a posting rather than the blank shell of a JavaScript board. */
const POSTING = `# Research engineer\n\n${'Acme wants a PhD in computer science, Rust, and distributed systems. '.repeat(6)}`

const REQUIREMENTS = [
  { text: 'PhD in computer science', essential: true },
  { text: 'Rust', essential: false },
]

const answering = (text: string | null): Turn => ({
  ok: true,
  text,
  toolCalls: [],
  finishReason: 'stop',
})
const GOOD = answering(JSON.stringify({ requirements: REQUIREMENTS }))

/** A store holding one saved posting, and nothing read off it yet. */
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
  const added = runtime.run('vault.file.add', {
    files: [
      {
        name: NAME,
        kind: 'page',
        bucket: 'Job postings',
        size: '184 KB',
        sourceUrl: 'https://jobs.example.edu/4012',
      },
    ],
  })
  const fileId = added.ok ? added.output[0] : undefined
  if (fileId === undefined) throw new Error('vault.file.add returned no id.')

  return {
    repo,
    runtime,
    fileId,
    /** What is stored on the posting now. */
    reading: () => readingOn(repo.getSnapshot().node(fileId, 'file')),
    store: (requirements: typeof REQUIREMENTS, model = 'an-older-model') => {
      const kept = runtime.run('fit.reading.set', { fileId, requirements, model })
      if (!kept.ok) throw new Error(kept.errors.map((e) => e.message).join('; '))
    },
  }
}

/** A model that gives one scripted answer and remembers what it was asked. */
function model(reply: Turn, during?: () => void) {
  const asked: Parameters<AgentTurnFn<Cancellation>>[] = []
  const turn: AgentTurnFn<Cancellation> = async (...args) => {
    asked.push(args)
    during?.()
    return reply
  }
  return { turn, asked }
}

/** A reader that answers every document with the same text, and counts. */
function reader(markdown: string = POSTING) {
  const opened: string[] = []
  const readDocument: ReadDocumentFn = async (fileId) => {
    opened.push(fileId)
    return { ok: true, markdown }
  }
  return { readDocument, opened }
}

describe('reading what a posting asks for (readFitWith)', () => {
  it('opens the document, asks the model with no tools, and stores what came back against it', async () => {
    const w = world()
    const { turn, asked } = model(GOOD)
    const { readDocument, opened } = reader()
    const steps: FitStep[] = []

    const outcome = await readFitWith({ turn, readDocument, repo: w.repo, runtime: w.runtime })({
      fileId: w.fileId,
      name: NAME,
      settings: MODEL,
      onStep: (step) => steps.push(step),
    })

    expect(outcome).toEqual({ ok: true, requirements: REQUIREMENTS, cached: false })
    expect(steps).toEqual(['reading', 'asking'])
    expect(opened).toEqual([w.fileId])

    // One turn, to the configured model, about this posting, offering no tools.
    expect(asked).toHaveLength(1)
    const [settings, messages, tools] = asked[0] ?? []
    expect(settings).toBe(MODEL)
    expect(tools).toEqual([])
    expect(messages?.at(-1)?.content).toContain(`Posting: ${NAME}`)
    expect(messages?.at(-1)?.content).toContain('distributed systems')

    // Kept in the graph, with the model that read it — what survives a reload.
    expect(w.reading()).toMatchObject({ requirements: REQUIREMENTS, model: 'gemma3' })
  })

  it('answers from the stored reading without opening the document or asking anybody', async () => {
    const w = world()
    w.store([{ text: 'A stored requirement', essential: true }])
    const { turn, asked } = model(GOOD)
    const { readDocument, opened } = reader()
    const steps: FitStep[] = []

    const outcome = await readFitWith({ turn, readDocument, repo: w.repo, runtime: w.runtime })({
      fileId: w.fileId,
      name: NAME,
      settings: MODEL,
      onStep: (step) => steps.push(step),
    })

    expect(outcome).toEqual({
      ok: true,
      requirements: [{ text: 'A stored requirement', essential: true }],
      cached: true,
    })
    expect(opened).toEqual([])
    expect(asked).toEqual([])
    expect(steps).toEqual([])
  })

  it('reads again past a stored reading when forced, which is what Re-run means', async () => {
    const w = world()
    w.store([{ text: 'A stored requirement', essential: true }])
    const { turn, asked } = model(GOOD)

    const outcome = await readFitWith({
      turn,
      readDocument: reader().readDocument,
      repo: w.repo,
      runtime: w.runtime,
    })({ fileId: w.fileId, name: NAME, settings: MODEL, force: true })

    expect(outcome).toMatchObject({ ok: true, cached: false })
    expect(asked).toHaveLength(1)
    expect(w.reading()).toMatchObject({ requirements: REQUIREMENTS, model: 'gemma3' })
  })

  it('does not read past a cleared reading unless a person forces it', async () => {
    // The prewarm from the create form calls this unasked. Reading past the
    // tombstone would bring back a verdict the person had thrown away.
    const w = world()
    w.store(REQUIREMENTS)
    const cleared = w.runtime.run('fit.reading.clear', { fileId: w.fileId })
    expect(cleared.ok).toBe(true)
    const { turn, asked } = model(GOOD)
    const read = readFitWith({
      turn,
      readDocument: reader().readDocument,
      repo: w.repo,
      runtime: w.runtime,
    })

    expect(await read({ fileId: w.fileId, name: NAME, settings: MODEL })).toEqual({
      ok: true,
      requirements: [],
      cached: true,
    })
    expect(asked).toEqual([])
    expect(w.reading()?.clearedAt).toBeDefined()

    expect(
      await read({ fileId: w.fileId, name: NAME, settings: MODEL, force: true }),
    ).toMatchObject({
      ok: true,
      cached: false,
    })
    expect(w.reading()?.clearedAt).toBeUndefined()
  })

  it('refuses a capture too short to be a posting before paying for a model call', async () => {
    const w = world()
    const { turn, asked } = model(GOOD)

    const outcome = await readFitWith({
      turn,
      readDocument: reader('  <div id="root"></div>  ').readDocument,
      repo: w.repo,
      runtime: w.runtime,
    })({ fileId: w.fileId, name: NAME, settings: MODEL })

    expect(outcome).toMatchObject({ ok: false, step: 'reading' })
    expect(!outcome.ok && outcome.reason).toContain(`${NAME} came back nearly empty`)
    expect(asked).toEqual([])
    expect(w.reading()).toBeUndefined()
  })

  it('hands back the reader’s own reason when the document cannot be opened', async () => {
    const w = world()
    const { turn, asked } = model(GOOD)

    const outcome = await readFitWith({
      turn,
      readDocument: async () => ({ ok: false, reason: 'No document reader is set up.' }),
      repo: w.repo,
      runtime: w.runtime,
    })({ fileId: w.fileId, name: NAME, settings: MODEL })

    expect(outcome).toEqual({ ok: false, step: 'reading', reason: 'No document reader is set up.' })
    expect(asked).toEqual([])
  })

  it('reports an empty reply as the model having said nothing, and stores nothing', async () => {
    for (const text of ['', '   \n', null]) {
      const w = world()
      const outcome = await readFitWith({
        turn: model(answering(text)).turn,
        readDocument: reader().readDocument,
        repo: w.repo,
        runtime: w.runtime,
      })({ fileId: w.fileId, name: NAME, settings: MODEL })

      expect(outcome).toEqual({
        ok: false,
        step: 'asking',
        reason: 'The model answered with nothing at all.',
      })
      expect(w.reading()).toBeUndefined()
    }
  })

  it('passes a failed turn and an unreadable reply on as the asking step’s failure', async () => {
    const w = world()
    const deps = { readDocument: reader().readDocument, repo: w.repo, runtime: w.runtime }
    const unreachable: Turn = {
      ok: false,
      kind: 'unreachable',
      reason: 'The model server did not answer.',
    }

    expect(
      await readFitWith({ ...deps, turn: model(unreachable).turn })({
        fileId: w.fileId,
        name: NAME,
        settings: MODEL,
      }),
    ).toEqual({ ok: false, step: 'asking', reason: 'The model server did not answer.' })

    const prose = await readFitWith({
      ...deps,
      turn: model(answering('I could not find any requirements.')).turn,
    })({ fileId: w.fileId, name: NAME, settings: MODEL })
    expect(prose).toMatchObject({ ok: false, step: 'asking' })
    expect(w.reading()).toBeUndefined()
  })

  it('says so when the reading could not be saved, rather than reporting a read that worked', async () => {
    // The realistic refusal: the document is deleted while the model is thinking.
    const w = world()
    const { turn } = model(GOOD, () => {
      w.runtime.run('vault.file.delete', { id: w.fileId })
    })

    const outcome = await readFitWith({
      turn,
      readDocument: reader().readDocument,
      repo: w.repo,
      runtime: w.runtime,
    })({ fileId: w.fileId, name: NAME, settings: MODEL })

    expect(outcome).toMatchObject({ ok: false, step: 'asking' })
    expect(!outcome.ok && outcome.reason.length).toBeGreaterThan(0)
  })

  it('has a sentence of its own for a refusal that came with no reason', async () => {
    const w = world()
    const refusing = {
      run: (() => ({ ok: false, errors: [] })) as unknown as ToolRuntime['run'],
    }

    const outcome = await readFitWith({
      turn: model(GOOD).turn,
      readDocument: reader().readDocument,
      repo: w.repo,
      runtime: refusing,
    })({ fileId: w.fileId, name: NAME, settings: MODEL })

    expect(outcome).toEqual({
      ok: false,
      step: 'asking',
      reason: `${NAME} was read, but the reading could not be saved against it.`,
    })
  })

  it('counts what the reader dropped onto the stored reading', async () => {
    const w = world()
    const withJunk = answering(
      JSON.stringify({ requirements: [...REQUIREMENTS, { text: '', essential: true }, 7] }),
    )

    const outcome = await readFitWith({
      turn: model(withJunk).turn,
      readDocument: reader().readDocument,
      repo: w.repo,
      runtime: w.runtime,
    })({ fileId: w.fileId, name: NAME, settings: MODEL })

    expect(outcome).toMatchObject({ ok: true, requirements: REQUIREMENTS })
    expect(w.reading()?.skipped).toBeGreaterThan(0)
  })

  it('hands the caller’s own signal to the model turn, untouched', async () => {
    // Generic in the signal so each app can pass its real AbortSignal straight
    // through to its transport; this layer only ever forwards it.
    const w = world()
    const { turn, asked } = model(GOOD)
    const signal: Cancellation & { readonly mine: true } = { aborted: false, mine: true }

    await readFitWith({
      turn,
      readDocument: reader().readDocument,
      repo: w.repo,
      runtime: w.runtime,
    })({
      fileId: w.fileId,
      name: NAME,
      settings: MODEL,
      signal,
    })

    expect(asked[0]?.[3]).toBe(signal)
  })
})
