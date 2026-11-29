/**
 * One Save of the application form is one journal entry, and one Undo takes
 * it back whole — record, keyword set and deadline.
 *
 * `use-applications.test.ts` proves the two input builders FORWARD `deadline`
 * and `keywords`; `tools/application-fields.test.ts` proves what the tool's
 * `syncDeadline` does with a date (the rename, the tick on leaving Draft).
 * Neither joins them the way a form does: the hook's own input, with both
 * extras on it, through the real runtime and repository, under the
 * `undoableWith` a toast's Undo is built from. That joined path is what the
 * phone's `ApplicationSheet` was switched to. It used to make the save as
 * separate calls — `application.create`, then `keyword.record.set`, then a
 * `timeline.item.create` it had typed out itself — and the first block below
 * measures what that cost: three entries on the undo ring for one press of
 * Save, so one ⌘Z after adding an application took the deadline off the
 * calendar and left the application standing, which is the half-saved record
 * a single transaction exists to rule out.
 *
 * What is asserted is the whole graph, not the fields the form sends, so
 * anything the tool grows to write beside a save (the employer node it links,
 * the stamp on leaving Draft) has to come back with it or this fails.
 */

import { describe, expect, it } from 'vitest'
import type { NodeId } from '../core/model'
import { dayOf } from '../core/project'
import { MutableSnapshot } from '../core/snapshot'
import { freshMeta } from '../repo/meta'
import { createRepository } from '../repo/repository'
import { createMemoryDriver } from '../storage/memory-driver'
import { DEADLINE_DETAIL, applicationDeadlineOf, deadlineUrgency } from '../tools/support'
import { createToolRuntime } from '../tools/runtime'
import { undoableWith } from './undo'
import { applicationCreateInput, applicationUpdateInput } from './use-applications'
import type { ApplicationDraft, FormWrites } from './use-applications'

const START = Date.parse('2026-10-12T15:00:00.000Z')
const TODAY = dayOf(new Date(START).toISOString())

const okOr = <T>(
  result: { ok: true; output: T } | { ok: false; errors: readonly { message: string }[] },
): T => {
  if (!result.ok) throw new Error(result.errors.map((e) => e.message).join('; '))
  return result.output
}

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
  const referral = okOr(runtime.run('keyword.create', { name: 'Referral' })) as NodeId
  const remote = okOr(runtime.run('keyword.create', { name: 'Remote' })) as NodeId

  /** Every node and every edge, order-independent. */
  const graph = () => {
    const m = repo.getSnapshot()
    const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1)
    return structuredClone({
      nodes: [...m.nodes()].sort(byId),
      edges: [...m.edges()].sort(byId),
    })
  }

  return {
    repo,
    runtime,
    referral,
    remote,
    graph,
    /** Entries on the undo ring — what ⌘Z, and a toast's Undo, count in. */
    entries: () => repo.undoable.length,
    /** The hook's `add`, without the hook: same tool, same input builder. */
    add: (draft: ApplicationDraft) =>
      okOr(runtime.run('application.create', applicationCreateInput(draft))) as NodeId,
    /** The hook's `update`, likewise. */
    update: (
      id: NodeId,
      patch: Parameters<typeof applicationUpdateInput>[1],
      writes?: FormWrites,
    ) => runtime.run('application.update', applicationUpdateInput(id, patch, TODAY, writes)),
    keywordsOf: (id: NodeId) =>
      repo
        .getSnapshot()
        .in(id, 'TAGS')
        .map((edge) => edge.from)
        .sort(),
    deadlineOf: (id: NodeId) => applicationDeadlineOf(repo.getSnapshot(), id)?.props.date ?? null,
  }
}

const DRAFT: ApplicationDraft = {
  org: 'Acme',
  role: 'Eng',
  roleTag: 'Industry',
  stage: 'draft',
  note: '',
}

describe('adding an application from the form', () => {
  it('was three entries when the screen wrote the keywords and the deadline itself', () => {
    const w = world()
    const before = w.entries()

    // The phone sheet's old `createNow`, call for call.
    const id = w.add(DRAFT)
    okOr(w.runtime.run('keyword.record.set', { record: id, keywords: [w.referral, w.remote] }))
    okOr(
      w.runtime.run('timeline.item.create', {
        title: 'Acme — Eng',
        detail: DEADLINE_DETAIL,
        date: '2026-11-01',
        kind: 'deadline',
        urgency: deadlineUrgency(TODAY, '2026-11-01'),
        applicationIds: [id],
        remind: false,
      }),
    )
    expect(w.entries() - before).toBe(3)

    // One step back took the newest of the three only: the application and its
    // keywords stayed, with the deadline the toast had just announced gone.
    okOr(w.runtime.undo())
    expect(w.repo.getSnapshot().node(id, 'application')).toBeDefined()
    expect(w.keywordsOf(id)).toHaveLength(2)
    expect(w.deadlineOf(id)).toBeNull()
  })

  it('is one entry when the draft carries them', () => {
    const w = world()
    const before = w.entries()

    const id = w.add({ ...DRAFT, deadline: '2026-11-01', keywords: [w.referral, w.remote] })

    expect(w.entries() - before).toBe(1)
    expect(w.keywordsOf(id)).toEqual([w.referral, w.remote].sort())
    expect(w.deadlineOf(id)).toBe('2026-11-01')
  })

  it('goes back out whole on one Undo: the record, its keywords and its deadline', () => {
    const w = world()
    const before = w.graph()

    const { value: id, restore } = undoableWith(w.repo, () =>
      w.add({ ...DRAFT, deadline: '2026-11-01', keywords: [w.referral, w.remote] }),
    )
    expect(w.deadlineOf(id)).toBe('2026-11-01')

    expect(restore?.()).toEqual({ reverted: 1, superseded: [], alreadyUndone: 0 })

    // The two keywords themselves are still there (they predate the save);
    // nothing the save wrote is.
    expect(w.graph()).toEqual(before)
  })

  it('refuses the whole add over a keyword that is gone, and writes none of it', () => {
    // Why a form filters its staged keywords to the ones that still exist
    // before it saves: the set rides in the same call now, so one stale id
    // is the whole save. (As a separate `keyword.record.set` it was that
    // write alone that failed — unseen, and with every keyword lost.)
    const w = world()
    okOr(w.runtime.run('keyword.delete', { id: w.remote }))
    const before = w.graph()

    const result = w.runtime.run(
      'application.create',
      applicationCreateInput({
        ...DRAFT,
        deadline: '2026-11-01',
        keywords: [w.referral, w.remote],
      }),
    )

    // "That record is no longer here." today; the wording is the runtime's to
    // change, so only the refusal and the untouched graph are held here.
    expect(result.ok).toBe(false)
    expect(w.graph()).toEqual(before)
  })

  it('takes the posting’s filing back with the application it was filed under', () => {
    const w = world()
    const [file] = okOr(
      w.runtime.run('vault.file.add', {
        files: [{ name: 'posting.html', kind: 'page', bucket: 'Job postings', size: '12 KB' }],
      }),
    ) as NodeId[]
    if (file === undefined) throw new Error('no file')
    const before = w.graph()

    // The sheet's burst: the add, then the page it was read from filed under it.
    const { restore } = undoableWith(w.repo, () => {
      const id = w.add({ ...DRAFT, deadline: '2026-11-01', keywords: [w.referral] })
      okOr(w.runtime.run('vault.file.update', { id: file, applicationIds: [id] }))
      return id
    })

    expect(restore?.()).toEqual({ reverted: 2, superseded: [], alreadyUndone: 0 })
    expect(w.graph()).toEqual(before)
  })
})

describe('saving an edit from the form', () => {
  const saved = (w: ReturnType<typeof world>) =>
    w.add({ ...DRAFT, deadline: '2026-11-01', keywords: [w.referral] })

  it('writes the fields, the keyword set and a moved deadline as one entry', () => {
    const w = world()
    const id = saved(w)
    const before = w.entries()

    const result = w.update(
      id,
      { role: 'Staff Eng', lastAction: 'Details edited' },
      { keywords: [w.remote], deadline: '2026-11-08' },
    )

    expect(result.ok).toBe(true)
    expect(w.entries() - before).toBe(1)
    expect(w.keywordsOf(id)).toEqual([w.remote])
    expect(w.deadlineOf(id)).toBe('2026-11-08')
  })

  it('puts all three back on one Undo', () => {
    const w = world()
    const id = saved(w)
    const before = w.graph()

    const { value, restore } = undoableWith(w.repo, () =>
      w.update(
        id,
        { role: 'Staff Eng', lastAction: 'Details edited' },
        { keywords: [w.remote], deadline: '2026-11-08' },
      ),
    )
    expect(value.ok).toBe(true)

    expect(restore?.()).toEqual({ reverted: 1, superseded: [], alreadyUndone: 0 })
    expect(w.graph()).toEqual(before)
  })

  it('brings a cleared deadline back with the rest of the save it was cleared in', () => {
    const w = world()
    const id = saved(w)
    const before = w.graph()

    const { restore } = undoableWith(w.repo, () =>
      w.update(id, { location: 'Houston' }, { keywords: [w.referral], deadline: null }),
    )
    expect(w.deadlineOf(id)).toBeNull()

    expect(restore?.()).toEqual({ reverted: 1, superseded: [], alreadyUndone: 0 })
    // The same item, not a new one minted in its place: the calendar's row, its
    // reminder switch and anything filed against it are the ones that were there.
    expect(w.graph()).toEqual(before)
  })

  it('leaves the deadline and the keywords alone when the form sends neither', () => {
    const w = world()
    const id = saved(w)

    expect(w.update(id, { location: 'Houston' }).ok).toBe(true)

    expect(w.keywordsOf(id)).toEqual([w.referral])
    expect(w.deadlineOf(id)).toBe('2026-11-01')
  })

  it('offers no Undo for a save the tool refused, and writes none of it', () => {
    const w = world()
    const id = saved(w)
    const before = w.graph()

    const { value, restore } = undoableWith(w.repo, () =>
      w.update(id, { org: '   ' }, { keywords: [w.remote], deadline: '2026-11-08' }),
    )

    expect(value.ok).toBe(false)
    expect(restore).toBeNull()
    expect(w.graph()).toEqual(before)
  })
})
