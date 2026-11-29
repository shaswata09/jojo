/**
 * Tailoring one document for one application, driven without a renderer.
 *
 * `useTailor` is a hook and nothing in this package renders (D20). While the
 * run was the body of its `useCallback`, the two things it most has to get
 * right had no test at all: that a cancel leaves NOTHING saved — there are two
 * checks for it, one before the model is asked and one after it answers — and
 * that a reply cut off mid-document is not filed as the document. `tailorWith`
 * is that body as a plain function, driven here the way
 * `use-read-cv.requests.test.ts` drives `readCvWith`.
 *
 * The store is a real repository over the memory driver: "nothing was saved"
 * is a claim about a graph, and the write that can be refused is the tool's.
 */

import { describe, expect, it } from 'vitest'
import type { Cancellation } from '../agent/loop'
import { CUT_OFF } from '../agent/tailor-material'
import type { Turn } from '../core/model-server-turn'
import type { ModelSettings } from '../core/provider'
import { MutableSnapshot } from '../core/snapshot'
import { freshMeta } from '../repo/meta'
import { createRepository } from '../repo/repository'
import { createMemoryDriver } from '../storage/memory-driver'
import { createToolRuntime } from '../tools/runtime'
import { createProjections } from './projections'
import type { ReadDocumentFn } from './use-read-cv'
import { tailorWith } from './use-tailor'
import type { TailorStep, TailorTurnFn } from './use-tailor'

const MODEL: ModelSettings = { provider: 'ollama', endpoint: 'http://model.test', model: 'gemma3' }
const START = Date.parse('2026-10-12T15:00:00.000Z')
const POSTING_URL = 'https://jobs.example.edu/4012'

const POSTING = `# Research engineer\n\n${'Acme wants a PhD in computer science, Rust, and distributed systems. '.repeat(6)}`
const CV = `## Summary\nI build distributed systems.\n\n## Publications\n${'A paper about things.\n'.repeat(12)}`
/** The CV back with one marked change — what a model that did the job returns. */
const TAILORED = CV.replace(
  'I build distributed systems.',
  'I build distributed systems **for Acme, in Rust**.',
)

const REQUIREMENTS = [
  { text: 'PhD in computer science', essential: true },
  { text: 'Rust', essential: false },
  { text: 'Kubernetes operations', essential: true },
]

const answering = (text: string | null, finishReason = 'stop'): Turn => ({
  ok: true,
  text,
  toolCalls: [],
  finishReason,
})

const must = <T>(
  result: { ok: true; output: T } | { ok: false; errors: readonly { message: string }[] },
): T => {
  if (!result.ok) throw new Error(result.errors.map((e) => e.message).join('; '))
  return result.output
}

/**
 * An application, the posting it was saved from, and a CV to tailor.
 *
 * The posting is joined to the application by address (`postingSourceFor`'s
 * `same-url`), which is what the importer and the extension leave behind.
 */
function world({
  background = true,
  posting = true,
}: { background?: boolean; posting?: boolean } = {}) {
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
      deadline: '2026-11-01',
      ...(posting ? { url: POSTING_URL } : {}),
    }),
  )
  const [postingId, cvId] = must(
    runtime.run('vault.file.add', {
      files: [
        {
          name: 'Research engineer — Acme.html',
          kind: 'page',
          bucket: 'Job postings',
          size: '184 KB',
          sourceUrl: POSTING_URL,
        },
        { name: 'CV.pdf', kind: 'pdf', bucket: 'Applications', size: '90 KB' },
      ],
    }),
  )
  if (postingId === undefined || cvId === undefined)
    throw new Error('vault.file.add returned no ids.')
  if (background) {
    must(
      runtime.run('profile.background.add', {
        background: [
          { kind: 'skill', title: 'Rust' },
          {
            kind: 'education',
            title: 'PhD, Computer Science',
            where: 'University of Illinois',
            year: 2021,
          },
        ],
      }),
    )
  }

  /** A document reader over the two files, remembering the order they were opened in. */
  const opened: ('posting' | 'cv')[] = []
  const texts = { posting: POSTING, cv: CV }
  const readDocument: ReadDocumentFn = async (fileId) => {
    const which = fileId === postingId ? 'posting' : 'cv'
    opened.push(which)
    return { ok: true, markdown: texts[which] }
  }

  return {
    repo,
    runtime,
    projections: createProjections('2026-10-12'),
    applicationId,
    postingId,
    cvId,
    readDocument,
    opened,
    texts,
    /** What the fit panel would have stored before anybody pressed Tailor. */
    storeReading: () =>
      must(
        runtime.run('fit.reading.set', {
          fileId: postingId,
          requirements: REQUIREMENTS,
          model: 'm',
        }),
      ),
    snippets: () => repo.getSnapshot().ofType('snippet'),
  }
}

type World = ReturnType<typeof world>

/** A model that gives one scripted answer and remembers what it was asked. */
function model(reply: Turn, during?: () => void) {
  const asked: Parameters<TailorTurnFn<Cancellation>>[] = []
  const turn: TailorTurnFn<Cancellation> = async (...args) => {
    asked.push(args)
    during?.()
    return reply
  }
  return { turn, asked }
}

const depsOf = (w: World, turn: TailorTurnFn<Cancellation>) => ({
  turn,
  readDocument: w.readDocument,
  repo: w.repo,
  runtime: w.runtime,
  projections: w.projections,
})

const optionsOf = (w: World) => ({
  applicationId: w.applicationId,
  fileId: w.cvId,
  name: 'CV.pdf',
  settings: MODEL,
})

/** The user message of the one turn that was sent. */
const briefSent = (asked: Parameters<TailorTurnFn<Cancellation>>[]): string =>
  asked[0]?.[1].at(-1)?.content ?? ''

describe('tailoring a document for an application (tailorWith)', () => {
  it('opens the posting then the document, asks once, and files the result under the application', async () => {
    const w = world()
    w.storeReading()
    const { turn, asked } = model(answering(TAILORED))
    const steps: TailorStep[] = []

    const outcome = await tailorWith(depsOf(w, turn))({
      ...optionsOf(w),
      onStep: (s) => steps.push(s),
    })

    expect(steps).toEqual(['posting', 'document', 'writing', 'saving'])
    expect(w.opened).toEqual(['posting', 'cv'])
    expect(asked).toHaveLength(1)
    expect(asked[0]?.[0]).toBe(MODEL)

    const saved = w.snippets()
    expect(saved).toHaveLength(1)
    expect(outcome).toEqual({
      ok: true,
      snippetId: saved[0]?.id,
      title: 'CV — Acme',
      marked: true,
      notes: [],
    })
    expect(saved[0]?.props).toMatchObject({
      title: 'CV — Acme',
      tag: 'CV',
      tailored: { source: w.cvId, kind: 'cv', model: 'gemma3' },
    })
    expect(saved[0]?.props.body).toContain('**for Acme, in Rust**')
    // Under the application, which is where the card that shows it looks.
    expect(
      w.repo
        .getSnapshot()
        .many(w.applicationId, 'FILED_UNDER', 'in', 'snippet')
        .map((n) => n.id),
    ).toEqual([saved[0]?.id])
  })

  it('puts what the posting asks for, and how the person measures against it, in the brief', async () => {
    const w = world()
    w.storeReading()
    const { turn, asked } = model(answering(TAILORED))

    await tailorWith(depsOf(w, turn))(optionsOf(w))

    const brief = briefSent(asked)
    expect(brief).toContain('Posting: Research engineer at Acme (Research engineer — Acme.html)')
    expect(brief).toContain('- [required] PhD in computer science')
    expect(brief).toContain('- [preferred] Rust')
    // The gap the arithmetic found, which is the thing worth being ready for.
    expect(brief).toContain('Kubernetes operations')
    expect(brief).not.toContain('(no background recorded, so no fit was measured)')
    expect(brief).toContain('I build distributed systems.')
  })

  it('tells the model no fit was measured when nothing is recorded about the person', async () => {
    // `guidanceFor` answers null here on purpose. `guidanceFrom` would have a
    // "not measured" sentence, but it is addressed to the person — telling a
    // model to add a CV to the Vault is not a verdict on anybody's fit.
    const w = world({ background: false })
    w.storeReading()
    const { turn, asked } = model(answering(TAILORED))

    const outcome = await tailorWith(depsOf(w, turn))(optionsOf(w))

    expect(outcome.ok).toBe(true)
    const brief = briefSent(asked)
    expect(brief).toContain('(no background recorded, so no fit was measured)')
    expect(brief).not.toContain('jojo has not read anything about your background')
    // The requirements were read off the posting and are still worth sending.
    expect(brief).toContain('- [required] PhD in computer science')
  })

  it('sends the posting’s own text when no reading is stored, and none of a cleared one', async () => {
    const unread = world()
    const first = model(answering(TAILORED))
    await tailorWith(depsOf(unread, first.turn))(optionsOf(unread))
    expect(briefSent(first.asked)).toContain(
      '(nothing was extracted from the posting; read the posting text below)',
    )

    const cleared = world()
    cleared.storeReading()
    must(cleared.runtime.run('fit.reading.clear', { fileId: cleared.postingId }))
    const second = model(answering(TAILORED))
    await tailorWith(depsOf(cleared, second.turn))(optionsOf(cleared))
    expect(briefSent(second.asked)).not.toContain('- [required]')
  })

  it('reports the reply so far, whole, on every chunk', async () => {
    const w = world()
    const soFar: string[] = []
    const streaming: TailorTurnFn<Cancellation> = async (
      _settings,
      _messages,
      _signal,
      onDelta,
    ) => {
      onDelta?.(TAILORED.slice(0, 40))
      onDelta?.(TAILORED.slice(40))
      return answering(TAILORED)
    }

    await tailorWith(depsOf(w, streaming))({ ...optionsOf(w), onDelta: (text) => soFar.push(text) })

    expect(soFar).toEqual([TAILORED.slice(0, 40), TAILORED])
  })

  it('asks for no progress when the caller wants none', async () => {
    // The phone's transport cannot stream; it must not be handed a callback to ignore.
    const w = world()
    const { turn, asked } = model(answering(TAILORED))
    await tailorWith(depsOf(w, turn))(optionsOf(w))
    expect(asked[0]?.[3]).toBeUndefined()
  })

  it('never asks the model when Stop lands while the documents are being opened', async () => {
    const w = world()
    const { turn, asked } = model(answering(TAILORED))
    const signal = { aborted: false }
    // The reads do not take the signal, so a cancel during them is only seen after.
    const readDocument: ReadDocumentFn = async (fileId) => {
      if (fileId === w.cvId) signal.aborted = true
      return w.readDocument(fileId)
    }

    const outcome = await tailorWith({ ...depsOf(w, turn), readDocument })({
      ...optionsOf(w),
      signal,
    })

    expect(outcome).toEqual({ ok: false, step: 'document', reason: 'Stopped.' })
    expect(asked).toEqual([])
    expect(w.snippets()).toEqual([])
  })

  it('saves nothing when the reply arrives after Stop', async () => {
    // A transport that does not honour the signal answers whole, after Cancel.
    const w = world()
    const signal = { aborted: false }
    const { turn, asked } = model(answering(TAILORED), () => {
      signal.aborted = true
    })
    const steps: TailorStep[] = []

    const outcome = await tailorWith(depsOf(w, turn))({
      ...optionsOf(w),
      signal,
      onStep: (s) => steps.push(s),
    })

    expect(outcome).toEqual({ ok: false, step: 'writing', reason: 'Stopped.' })
    expect(asked[0]?.[2]).toBe(signal)
    expect(steps).not.toContain('saving')
    expect(w.snippets()).toEqual([])
  })

  it('refuses a reply cut off at the output limit rather than saving half a document', async () => {
    const w = world()
    const { turn } = model(answering(TAILORED, 'length'))

    const outcome = await tailorWith(depsOf(w, turn))(optionsOf(w))

    expect(outcome).toEqual({ ok: false, step: 'writing', reason: CUT_OFF })
    expect(w.snippets()).toEqual([])
  })

  it('reports an empty reply as the model having said nothing, and saves nothing', async () => {
    for (const text of ['', '  \n', null]) {
      const w = world()
      const outcome = await tailorWith(depsOf(w, model(answering(text)).turn))(optionsOf(w))
      expect(outcome).toEqual({
        ok: false,
        step: 'writing',
        reason: 'The model answered with nothing at all.',
      })
      expect(w.snippets()).toEqual([])
    }
  })

  it('passes a failed turn and a reply that is not a document on as the writing step’s failure', async () => {
    const w = world()
    const unreachable: Turn = {
      ok: false,
      kind: 'unreachable',
      reason: 'The model server did not answer.',
    }
    expect(await tailorWith(depsOf(w, model(unreachable).turn))(optionsOf(w))).toEqual({
      ok: false,
      step: 'writing',
      reason: 'The model server did not answer.',
    })

    const declined = answering(
      `I'm sorry, but I cannot tailor this document because ${'x'.repeat(220)}`,
    )
    expect(await tailorWith(depsOf(w, model(declined).turn))(optionsOf(w))).toMatchObject({
      ok: false,
      step: 'writing',
    })
    expect(w.snippets()).toEqual([])
  })

  it('stops before opening anything when there is no application, or no posting behind it', async () => {
    const gone = world()
    const first = model(answering(TAILORED))
    expect(
      await tailorWith(depsOf(gone, first.turn))({
        ...optionsOf(gone),
        applicationId: 'application:none',
      }),
    ).toEqual({ ok: false, step: 'posting', reason: 'That application is no longer in the store.' })
    expect(gone.opened).toEqual([])

    const typedIn = world({ posting: false })
    const second = model(answering(TAILORED))
    expect(await tailorWith(depsOf(typedIn, second.turn))(optionsOf(typedIn))).toEqual({
      ok: false,
      step: 'posting',
      reason: 'There is no saved posting behind this application to tailor for.',
    })
    expect(typedIn.opened).toEqual([])
    expect([...first.asked, ...second.asked]).toEqual([])
  })

  it('names the step a document could not be opened at, with the reader’s own reason', async () => {
    const w = world()
    const { turn, asked } = model(answering(TAILORED))
    const failing =
      (which: string): ReadDocumentFn =>
      async (fileId) =>
        fileId === which
          ? { ok: false, reason: 'That file is not on this device.' }
          : w.readDocument(fileId)

    expect(
      await tailorWith({ ...depsOf(w, turn), readDocument: failing(w.postingId) })(optionsOf(w)),
    ).toEqual({ ok: false, step: 'posting', reason: 'That file is not on this device.' })
    expect(
      await tailorWith({ ...depsOf(w, turn), readDocument: failing(w.cvId) })(optionsOf(w)),
    ).toEqual({
      ok: false,
      step: 'document',
      reason: 'That file is not on this device.',
    })
    expect(asked).toEqual([])
  })

  it('refuses a scanned document before asking the model', async () => {
    const w = world()
    w.texts.cv = '  (image)  '
    const { turn, asked } = model(answering(TAILORED))

    const outcome = await tailorWith(depsOf(w, turn))(optionsOf(w))

    expect(outcome).toMatchObject({ ok: false, step: 'document' })
    expect(!outcome.ok && outcome.reason).toContain('CV.pdf came back with almost no text')
    expect(asked).toEqual([])
  })

  it('says so at the saving step when the tailored text could not be filed', async () => {
    // The application is deleted while the model is writing.
    const w = world()
    const { turn } = model(answering(TAILORED), () => {
      must(w.runtime.run('application.delete', { id: w.applicationId }))
    })

    const outcome = await tailorWith(depsOf(w, turn))(optionsOf(w))

    expect(outcome).toMatchObject({ ok: false, step: 'saving' })
    expect(!outcome.ok && outcome.reason.length).toBeGreaterThan(0)
    expect(w.snippets()).toEqual([])
  })
})
