/**
 * Drafting an application's checklist, driven without a renderer.
 *
 * `useDraftChecklist` is a hook and nothing in this package renders (D20). While
 * the run was the body of its `useCallback`, nothing held the promises its own
 * header makes: that the only document it opens is the posting, that what is
 * filed reaches the model as NAMES, and that a cancel leaves the list alone.
 * `draftChecklistWith` is that body as a plain function, driven here the way
 * `use-read-cv.requests.test.ts` drives `readCvWith`.
 *
 * The store is a real repository over the memory driver: the list the card
 * shows is rendered from the graph, so "two steps were added" and "nothing was
 * added" are claims about a graph.
 */

import { describe, expect, it } from 'vitest'
import type { Cancellation } from '../agent/loop'
import { itemsOf } from '../core/checklist'
import type { Turn } from '../core/model-server-turn'
import type { ModelSettings } from '../core/provider'
import { MutableSnapshot } from '../core/snapshot'
import { freshMeta } from '../repo/meta'
import { createRepository } from '../repo/repository'
import { createMemoryDriver } from '../storage/memory-driver'
import { createToolRuntime } from '../tools/runtime'
import type { ToolRuntime } from '../tools/runtime'
import { createProjections } from './projections'
import { draftChecklistWith } from './use-draft-checklist'
import type { ChecklistStep, DraftDeps } from './use-draft-checklist'

const MODEL: ModelSettings = { provider: 'ollama', endpoint: 'http://model.test', model: 'gemma3' }
const START = Date.parse('2026-10-12T15:00:00.000Z')
const POSTING_URL = 'https://jobs.example.edu/4012'

const POSTING = `# Research engineer\n\n${'Acme wants a PhD in computer science, Rust, and distributed systems. '.repeat(6)}`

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
const DRAFT = answering(
  JSON.stringify({ items: [{ text: 'Order a transcript' }, { text: 'Ask three referees' }] }),
)

const must = <T>(
  result: { ok: true; output: T } | { ok: false; errors: readonly { message: string }[] },
): T => {
  if (!result.ok) throw new Error(result.errors.map((e) => e.message).join('; '))
  return result.output
}

type Turning = DraftDeps<Cancellation>['turn']

/**
 * An application with a deadline, the posting it was saved from (joined by
 * address), and a CV filed under it.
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
  const [postingId] = must(
    runtime.run('vault.file.add', {
      files: [
        {
          name: 'Research engineer — Acme.html',
          kind: 'page',
          bucket: 'Job postings',
          size: '184 KB',
          sourceUrl: POSTING_URL,
        },
        {
          name: 'CV.pdf',
          kind: 'pdf',
          bucket: 'Applications',
          size: '90 KB',
          applicationIds: [applicationId],
        },
      ],
    }),
  )
  if (postingId === undefined) throw new Error('vault.file.add returned no ids.')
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

  const opened: string[] = []
  const readDocument: DraftDeps<Cancellation>['readDocument'] = async (fileId) => {
    opened.push(fileId)
    return { ok: true, markdown: POSTING }
  }

  return {
    repo,
    runtime,
    projections: createProjections('2026-10-12'),
    applicationId,
    postingId,
    readDocument,
    opened,
    storeReading: () =>
      must(
        runtime.run('fit.reading.set', {
          fileId: postingId,
          requirements: REQUIREMENTS,
          model: 'm',
        }),
      ),
    addStep: (text: string) =>
      must(runtime.run('application.checklist.item.add', { id: applicationId, text })),
    /** The steps on the application now, as the card would list them. */
    steps: () =>
      itemsOf(repo.getSnapshot().node(applicationId, 'application')?.props.checklist).map(
        (i) => i.text,
      ),
  }
}

type World = ReturnType<typeof world>

/** A model that gives one scripted answer and remembers what it was asked. */
function model(reply: Turn, during?: () => void) {
  const asked: Parameters<Turning>[] = []
  const turn: Turning = async (...args) => {
    asked.push(args)
    during?.()
    return reply
  }
  return { turn, asked }
}

const depsOf = (w: World, turn: Turning) => ({
  turn,
  readDocument: w.readDocument,
  repo: w.repo,
  runtime: w.runtime,
  projections: w.projections,
})

/** The user message of the one turn that was sent. */
const briefSent = (asked: Parameters<Turning>[]): string => asked[0]?.[1].at(-1)?.content ?? ''

describe('drafting a checklist for an application (draftChecklistWith)', () => {
  it('reads the posting, asks once, and adds the drafted steps to the application', async () => {
    const w = world()
    const { turn, asked } = model(DRAFT)
    const steps: ChecklistStep[] = []

    const outcome = await draftChecklistWith(depsOf(w, turn))({
      applicationId: w.applicationId,
      settings: MODEL,
      onStep: (s) => steps.push(s),
    })

    expect(outcome).toEqual({ ok: true, added: 2, notes: [] })
    expect(steps).toEqual(['posting', 'drafting', 'saving'])
    expect(asked).toHaveLength(1)
    expect(asked[0]?.[0]).toBe(MODEL)
    expect(w.steps()).toEqual(['Order a transcript', 'Ask three referees'])
  })

  it('opens no document but the posting, and sends what is filed by name only', async () => {
    // A filed CV in the prompt is thousands of tokens on every draft and tells
    // the model nothing about what to go and do.
    const w = world()
    w.addStep('Write the cover letter')
    const { turn, asked } = model(DRAFT)

    await draftChecklistWith(depsOf(w, turn))({ applicationId: w.applicationId, settings: MODEL })

    expect(w.opened).toEqual([w.postingId])
    const brief = briefSent(asked)
    expect(brief).toContain('Job: Research engineer at Acme')
    expect(brief).toContain('Already filed under this job:\n  - CV.pdf')
    // What is already a step, and what is already a date, so neither is proposed again.
    expect(brief).toContain(
      'Already on the list — do not repeat any of these, in any wording:\n  - Write the cover letter',
    )
    expect(brief).toContain('Already on the calendar for this job:')
    expect(brief).toContain('2026-11-01')
    expect(brief).toContain('distributed systems')
  })

  it('names where the person is weakest only when a fit could be measured', async () => {
    const measured = world()
    measured.storeReading()
    const first = model(DRAFT)
    await draftChecklistWith(depsOf(measured, first.turn))({
      applicationId: measured.applicationId,
      settings: MODEL,
    })
    expect(briefSent(first.asked)).toContain(
      'What it asks for, already read off the posting:\n  - PhD in computer science',
    )
    expect(briefSent(first.asked)).toContain(
      'Where this person is weakest against it:\n  - Kubernetes operations',
    )

    // Nothing recorded about the person: the requirements still go, the gaps do not —
    // every requirement would be a "gap" measured against nothing.
    const unmeasured = world({ background: false })
    unmeasured.storeReading()
    const second = model(DRAFT)
    await draftChecklistWith(depsOf(unmeasured, second.turn))({
      applicationId: unmeasured.applicationId,
      settings: MODEL,
    })
    expect(briefSent(second.asked)).toContain('What it asks for, already read off the posting:')
    expect(briefSent(second.asked)).not.toContain('Where this person is weakest against it:')

    // No reading at all: neither section.
    const unread = world()
    const third = model(DRAFT)
    await draftChecklistWith(depsOf(unread, third.turn))({
      applicationId: unread.applicationId,
      settings: MODEL,
    })
    expect(briefSent(third.asked)).not.toContain('What it asks for')
  })

  it('never asks the model when Stop has landed by the time the posting is read', async () => {
    const w = world()
    const { turn, asked } = model(DRAFT)
    const signal = { aborted: false }
    const readDocument: DraftDeps<Cancellation>['readDocument'] = async (fileId) => {
      signal.aborted = true
      return w.readDocument(fileId)
    }

    const outcome = await draftChecklistWith({ ...depsOf(w, turn), readDocument })({
      applicationId: w.applicationId,
      settings: MODEL,
      signal,
    })

    expect(outcome).toEqual({ ok: false, step: 'posting', reason: 'Stopped.' })
    expect(asked).toEqual([])
    expect(w.steps()).toEqual([])
  })

  it('leaves the list alone when the reply arrives after Stop', async () => {
    const w = world()
    const signal = { aborted: false }
    const { turn, asked } = model(DRAFT, () => {
      signal.aborted = true
    })
    const steps: ChecklistStep[] = []

    const outcome = await draftChecklistWith(depsOf(w, turn))({
      applicationId: w.applicationId,
      settings: MODEL,
      signal,
      onStep: (s) => steps.push(s),
    })

    expect(outcome).toEqual({ ok: false, step: 'drafting', reason: 'Stopped.' })
    expect(asked[0]?.[2]).toBe(signal)
    expect(steps).not.toContain('saving')
    expect(w.steps()).toEqual([])
  })

  it('keeps what a cut-off reply did finish, and says the list may be short', async () => {
    const w = world()
    const cut = answering('{"items":[{"text":"Order a transcript"},{"text":"Ask thr', 'length')

    const outcome = await draftChecklistWith(depsOf(w, model(cut).turn))({
      applicationId: w.applicationId,
      settings: MODEL,
    })

    expect(outcome).toMatchObject({ ok: true, added: 1 })
    expect(outcome.ok && outcome.notes.join(' ')).toContain('stopped mid-answer')
    expect(w.steps()).toEqual(['Order a transcript'])

    // The server's word is enough on its own. A reply that hit the limit can
    // still close its JSON — one entry short — and the reader cannot see that
    // from the text; only the turn's finish reason says so.
    const other = world()
    const closed = answering(JSON.stringify({ items: [{ text: 'Order a transcript' }] }), 'length')
    const told = await draftChecklistWith(depsOf(other, model(closed).turn))({
      applicationId: other.applicationId,
      settings: MODEL,
    })
    expect(told.ok && told.notes.join(' ')).toContain('stopped mid-answer')
    // And a reply that finished normally carries no such doubt.
    const whole = world()
    const finished = await draftChecklistWith(depsOf(whole, model(DRAFT).turn))({
      applicationId: whole.applicationId,
      settings: MODEL,
    })
    expect(finished).toMatchObject({ ok: true, notes: [] })
  })

  it('says nothing was added when every drafted step landed on the list in the meantime', async () => {
    // The person typed the same two steps while the model was thinking. The
    // snapshot the draft was read against did not have them; the store does.
    const w = world()
    const { turn } = model(DRAFT, () => {
      w.addStep('Order a transcript')
      w.addStep('Ask three referees')
    })

    const outcome = await draftChecklistWith(depsOf(w, turn))({
      applicationId: w.applicationId,
      settings: MODEL,
    })

    expect(outcome).toEqual({
      ok: true,
      added: 0,
      notes: ['Everything it suggested was already on your list, so nothing was added.'],
    })
    expect(w.steps()).toEqual(['Order a transcript', 'Ask three referees'])
  })

  it('reports an empty reply as the model having said nothing, and adds nothing', async () => {
    for (const text of ['', ' \n', null]) {
      const w = world()
      const outcome = await draftChecklistWith(depsOf(w, model(answering(text)).turn))({
        applicationId: w.applicationId,
        settings: MODEL,
      })
      expect(outcome).toEqual({
        ok: false,
        step: 'drafting',
        reason: 'The model answered with nothing at all.',
      })
      expect(w.steps()).toEqual([])
    }
  })

  it('passes a failed turn and an unreadable reply on as the drafting step’s failure', async () => {
    const w = world()
    const unreachable: Turn = {
      ok: false,
      kind: 'unreachable',
      reason: 'The model server did not answer.',
    }
    expect(
      await draftChecklistWith(depsOf(w, model(unreachable).turn))({
        applicationId: w.applicationId,
        settings: MODEL,
      }),
    ).toEqual({ ok: false, step: 'drafting', reason: 'The model server did not answer.' })

    expect(
      await draftChecklistWith(depsOf(w, model(answering('There is nothing to do.')).turn))({
        applicationId: w.applicationId,
        settings: MODEL,
      }),
    ).toMatchObject({ ok: false, step: 'drafting' })
    expect(w.steps()).toEqual([])
  })

  it('stops before opening anything when there is no application, or no posting behind it', async () => {
    const gone = world()
    const first = model(DRAFT)
    expect(
      await draftChecklistWith(depsOf(gone, first.turn))({
        applicationId: 'application:none',
        settings: MODEL,
      }),
    ).toEqual({ ok: false, step: 'posting', reason: 'That application is no longer in the store.' })

    const typedIn = world({ posting: false })
    const second = model(DRAFT)
    const outcome = await draftChecklistWith(depsOf(typedIn, second.turn))({
      applicationId: typedIn.applicationId,
      settings: MODEL,
    })
    expect(outcome).toMatchObject({ ok: false, step: 'posting' })
    expect(!outcome.ok && outcome.reason).toContain(
      'There is no saved posting behind this application',
    )

    expect([...gone.opened, ...typedIn.opened]).toEqual([])
    expect([...first.asked, ...second.asked]).toEqual([])
  })

  it('hands back the reader’s own reason when the posting cannot be opened', async () => {
    const w = world()
    const { turn, asked } = model(DRAFT)

    const outcome = await draftChecklistWith({
      ...depsOf(w, turn),
      readDocument: async () => ({ ok: false, reason: 'That file is not on this device.' }),
    })({ applicationId: w.applicationId, settings: MODEL })

    expect(outcome).toEqual({
      ok: false,
      step: 'posting',
      reason: 'That file is not on this device.',
    })
    expect(asked).toEqual([])
  })

  it('says so at the saving step when the steps could not be kept', async () => {
    // The application is deleted while the model is drafting.
    const w = world()
    const { turn } = model(DRAFT, () => {
      must(w.runtime.run('application.delete', { id: w.applicationId }))
    })
    const deleted = await draftChecklistWith(depsOf(w, turn))({
      applicationId: w.applicationId,
      settings: MODEL,
    })
    expect(deleted).toMatchObject({ ok: false, step: 'saving' })
    expect(!deleted.ok && deleted.reason.length).toBeGreaterThan(0)

    // And a refusal that came with no reason still gets a sentence.
    const other = world()
    const refusing = { run: (() => ({ ok: false, errors: [] })) as unknown as ToolRuntime['run'] }
    expect(
      await draftChecklistWith({ ...depsOf(other, model(DRAFT).turn), runtime: refusing })({
        applicationId: other.applicationId,
        settings: MODEL,
      }),
    ).toEqual({
      ok: false,
      step: 'saving',
      reason: 'The steps were drafted, but they could not be saved against this application.',
    })
  })
})
