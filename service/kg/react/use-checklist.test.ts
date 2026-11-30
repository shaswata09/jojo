/**
 * The checklist card's decisions, driven without a renderer.
 *
 * `draftChecklistWith` (the drafting itself) has its own suite. What
 * `useChecklist` decides around it — that Draft queues nothing without a posting
 * and a model, the job it queues, and that deleting a step that is already gone
 * does nothing while deleting one that is there hands back the guarded Undo —
 * lived in `useCallback`s and the return, which nothing in this package can run
 * (D20). `checklistBlocked`, `checklistDraftSpec` and `removeChecklistItemWith`
 * are those bodies. Delete is driven against a real repository and tool runtime.
 */

import { describe, expect, it } from 'vitest'
import type { Cancellation } from '../agent/loop'
import { itemsOf } from '../core/checklist'
import type { NodeId } from '../core/model'
import type { ModelSettings } from '../core/provider'
import { MutableSnapshot } from '../core/snapshot'
import { freshMeta } from '../repo/meta'
import { createRepository } from '../repo/repository'
import { createMemoryDriver } from '../storage/memory-driver'
import { createToolRuntime } from '../tools/runtime'
import type { ToolResult } from '../tools/runtime'
import { checklistBlocked, checklistDraftSpec, removeChecklistItemWith } from './use-checklist'
import { CHECKLIST_STEP_LABEL } from './use-draft-checklist'
import type { DraftOptions, DraftOutcome } from './use-draft-checklist'

const MODEL: ModelSettings = { provider: 'ollama', endpoint: 'http://model.test', model: 'gemma3' }
const START = Date.parse('2026-10-12T15:00:00.000Z')
const SOURCE = { fileId: 'file:p', name: 'Posting.html', how: 'same-url' } as const

const must = <T>(result: ToolResult<T>): T => {
  if (!result.ok) throw new Error(result.errors.map((e) => e.message).join('; '))
  return result.output
}

/** A drafter that reports one step and answers as told. */
function drafter(outcome: DraftOutcome = { ok: true, added: 3, notes: [] }) {
  const asked: DraftOptions<Cancellation>[] = []
  const draft = async (options: DraftOptions<Cancellation>) => {
    asked.push(options)
    options.onStep?.('drafting')
    return outcome
  }
  return { draft, asked }
}

const request = (over: Partial<Parameters<typeof checklistDraftSpec>[0]> = {}) => ({
  applicationId: 'app:a',
  settings: MODEL,
  draft: drafter().draft,
  source: SOURCE,
  configured: true,
  ...over,
})

const control = () => {
  const steps: string[] = []
  return { steps, signal: { aborted: false }, onStep: (s: string) => void steps.push(s) }
}

describe('why Draft is not offered', () => {
  it('names a missing posting before a missing model', () => {
    expect(checklistBlocked(null, false)).toBe('no-posting')
    expect(checklistBlocked(null, true)).toBe('no-posting')
    expect(checklistBlocked(SOURCE, false)).toBe('no-model')
    expect(checklistBlocked(SOURCE, true)).toBeNull()
  })
})

describe('the job Draft queues', () => {
  it('queues nothing without a posting to read or a model to read it with', () => {
    expect(checklistDraftSpec(request({ source: null }))).toBeNull()
    expect(checklistDraftSpec(request({ configured: false }))).toBeNull()
  })

  it('is named for the application, so pressing twice cannot queue two runs, and announces itself', () => {
    expect(checklistDraftSpec(request())).toMatchObject({
      id: 'checklist:app:a',
      kind: 'checklist',
      label: 'Your checklist',
      about: 'app:a',
      notify: true,
    })
  })

  it('drafts for that application with the model in Settings, and words its steps', async () => {
    const { draft, asked } = drafter()
    const c = control()

    await checklistDraftSpec(request({ draft }))?.run(c)

    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ applicationId: 'app:a', settings: MODEL, signal: c.signal })
    expect(c.steps).toEqual([CHECKLIST_STEP_LABEL.drafting])
  })

  it('carries the doubts with the job when there are any, and the reason when it failed', async () => {
    const run = async (outcome: DraftOutcome) =>
      checklistDraftSpec(request({ draft: drafter(outcome).draft }))?.run(control())

    expect(await run({ ok: true, added: 2, notes: [] })).toEqual({ ok: true })
    expect(await run({ ok: true, added: 0, notes: ['Nothing new to add.'] })).toEqual({
      ok: true,
      notes: ['Nothing new to add.'],
    })
    expect(await run({ ok: false, step: 'posting', reason: 'No posting.' })).toEqual({
      ok: false,
      reason: 'No posting.',
    })
  })
})

/** An application with two steps on its checklist. */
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
  const id = must(
    runtime.run('application.create', {
      org: 'Rice',
      role: 'Assistant professor',
      roleTag: 'Assistant Professor',
      stage: 'draft',
    }),
  ) as NodeId
  must(runtime.run('application.checklist.item.add', { id, text: 'Ask for two letters' }))
  must(runtime.run('application.checklist.item.add', { id, text: 'Write the teaching statement' }))
  const items = () => itemsOf(repo.getSnapshot().node(id, 'application')?.props.checklist)
  return { repo, runtime, id, items }
}

describe('deleting a step', () => {
  it('deletes it and hands back an Undo that puts it back', () => {
    const w = world()
    const before = w.items()
    const [first] = before
    if (first === undefined) throw new Error('no step to delete')

    const removed = removeChecklistItemWith(
      { repo: w.repo, run: w.runtime.run },
      w.id,
      before,
      first.id,
    )

    expect(removed?.result.ok).toBe(true)
    expect(w.items().map((i) => i.text)).toEqual(['Write the teaching statement'])
    expect(removed?.restore?.()).toMatchObject({ reverted: 1, superseded: [] })
    expect(w.items()).toEqual(before)
  })

  it('does nothing when the list no longer holds the step', () => {
    const w = world()
    const before = w.items()

    const removed = removeChecklistItemWith(
      { repo: w.repo, run: w.runtime.run },
      w.id,
      before,
      'not-a-step',
    )

    expect(removed).toBeNull()
    expect(w.items()).toEqual(before)
  })

  it('declines the Undo once a step has been ticked since, rather than unticking it', () => {
    const w = world()
    const [first, second] = w.items()
    if (first === undefined || second === undefined) throw new Error('no steps')
    const removed = removeChecklistItemWith(
      { repo: w.repo, run: w.runtime.run },
      w.id,
      w.items(),
      first.id,
    )
    must(
      w.runtime.run('application.checklist.item.set', { id: w.id, itemId: second.id, done: true }),
    )

    const outcome = removed?.restore?.()

    expect(outcome?.reverted).toBe(0)
    expect(w.items().map((i) => [i.text, i.doneOn !== undefined])).toEqual([
      ['Write the teaching statement', true],
    ])
  })
})
