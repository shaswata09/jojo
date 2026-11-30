/**
 * A stage move and a delete, as the phone's screens make them — run.
 *
 * `service/kg/react/stage-move-undo.test.ts` owns what the journal's Undo puts
 * back. What it cannot see is the handler around it: that a move to the stage
 * a record is already in is no move at all, that a refusal is said as a
 * refusal, and that the toast after a delete is handed the restore. Those were
 * handler bodies in two screens until they moved to `application-actions.ts`,
 * and both of the changes its header names survived a green suite.
 *
 * Against a real repository and tool runtime. `setStage` and `remove` are the
 * hook's (`use-applications.ts`) without the hook: same tool, same input.
 */

import { describe, expect, it } from 'vitest'
import { STAGE_LABEL } from '@jojo/service/core/model'
import type { Application, NodeId, Stage } from '@jojo/service/core/model'
import { dayOf } from '@jojo/service/core/project'
import { MutableSnapshot } from '@jojo/service/core/snapshot'
import { nothingToRestore } from '@jojo/service/react/patch'
import { createProjections } from '@jojo/service/react/projections'
import { undoableWith } from '@jojo/service/react/undo'
import { applicationUpdateInput } from '@jojo/service/react/use-applications'
import { freshMeta } from '@jojo/service/repo/meta'
import { createRepository } from '@jojo/service/repo/repository'
import { createMemoryDriver } from '@jojo/service/storage/memory-driver'
import { createToolRuntime } from '@jojo/service/tools/runtime'
import { deleteWithUndo, moveStage } from './application-actions'
import type { ToastOptions } from './toast-context'

const START = Date.parse('2026-10-12T15:00:00.000Z')
const TODAY = dayOf(new Date(START).toISOString())

function world(stage: Stage = 'draft') {
  let tick = 0
  const now = () => new Date(START + tick++ * 1000).toISOString()
  const repo = createRepository({
    driver: createMemoryDriver(),
    snapshot: new MutableSnapshot(),
    meta: freshMeta(new Date(START).toISOString(), 'empty'),
    now,
  })
  const runtime = createToolRuntime({ repo, now })
  const created = runtime.run('application.create', {
    org: 'Acme',
    role: 'Eng',
    roleTag: 'Industry',
    stage,
    deadline: '2026-11-01',
  })
  if (!created.ok) throw new Error(created.errors.map((e) => e.message).join('; '))
  const id = created.output as NodeId
  const projections = createProjections(TODAY)
  const read = () => projections.application(repo.getSnapshot(), id)

  const toasts: ToastOptions[] = []
  const reports: unknown[][] = []
  const said = (from: Stage, to: Stage) => ({
    title: `Acme moved to ${to}`,
    description: `from ${from} to ${to}`,
  })

  return {
    repo,
    id,
    read,
    /** The record as a row holds it. */
    row: () => {
      const a = read()
      if (!a) throw new Error('the application is not in the store')
      return a
    },
    props: () => structuredClone(repo.getSnapshot().node(id, 'application')?.props),
    /** Timeline rows filed under the application — its deadline, here. */
    filed: () => repo.getSnapshot().many(id, 'ABOUT', 'in', 'timelineItem').length,
    writes: () => repo.undoable.length,
    toasts,
    reports,
    /** Presses the button on the toast raised last. */
    press: () => {
      const action = toasts.at(-1)?.action
      if (!action) throw new Error('the last toast carries no button')
      action.onPress()
    },
    move: (a: Application, to: Stage) =>
      moveStage(a, to, {
        setStage: (appId, next) =>
          runtime.run(
            'application.update',
            applicationUpdateInput(
              appId,
              { stage: next, lastAction: `Moved to ${STAGE_LABEL[next]}` },
              TODAY,
            ),
          ),
        undoable: (write) => undoableWith(repo, write),
        toast: (options) => toasts.push(options),
        report: (...call) => reports.push(call),
        moved: (from) => said(from, to),
        undo: 'Undo',
      }),
    remove: (appId: string) => {
      const result = runtime.run('application.delete', { id: appId })
      return { restore: (result.ok && result.undo) || nothingToRestore }
    },
  }
}

describe('moveStage', () => {
  it('writes nothing, says nothing and reports nothing for the stage the record is already in', () => {
    const w = world('interview')
    const before = w.props()
    const writes = w.writes()

    w.move(w.row(), 'interview')

    expect(w.writes()).toBe(writes)
    expect(w.props()).toEqual(before)
    expect(w.toasts).toEqual([])
    expect(w.reports).toEqual([])
  })

  it('moves the record, names both stages, and its Undo puts the whole record back', () => {
    const w = world('draft')
    const before = w.props()

    w.move(w.row(), 'submitted')

    expect(w.props()).toMatchObject({ stage: 'submitted', submittedOn: TODAY })
    expect(w.toasts).toHaveLength(1)
    expect(w.toasts[0]).toMatchObject({
      title: 'Acme moved to submitted',
      description: 'from draft to submitted',
      action: { label: 'Undo' },
    })

    w.press()

    // The dates the move stamped included, which no row holds to put back.
    expect(w.props()).toEqual(before)
  })

  it('reports a move forward as an advance, and a move back to draft as nothing', () => {
    const w = world('draft')

    w.move(w.row(), 'screen')
    expect(w.reports).toEqual([['application_advanced', { to: 'screen' }]])

    w.move(w.row(), 'draft')
    expect(w.read()?.stage).toBe('draft')
    expect(w.toasts).toHaveLength(2)
    expect(w.reports).toHaveLength(1)
  })

  it('says a refused move was refused: no "moved" toast, no Undo, no report', () => {
    const w = world('draft')
    const held = w.row()
    // Deleted elsewhere while the row was still on screen.
    w.remove(w.id)

    w.move(held, 'submitted')

    expect(w.toasts).toHaveLength(1)
    expect(w.toasts[0].tone).toBe('danger')
    expect(w.toasts[0].title).not.toBe('Acme moved to submitted')
    expect(w.toasts[0].action).toBeUndefined()
    expect(w.reports).toEqual([])
  })
})

describe('deleteWithUndo', () => {
  const words = { title: 'Acme — Eng deleted', description: 'Its deadline went too.', undo: 'Undo' }

  it('deletes the application and raises one danger toast that carries the way back', () => {
    const w = world('interview')

    deleteWithUndo(w.row(), { remove: w.remove, toast: (o) => w.toasts.push(o) }, words)

    expect(w.read()).toBeUndefined()
    expect(w.toasts).toEqual([
      {
        title: 'Acme — Eng deleted',
        description: 'Its deadline went too.',
        tone: 'danger',
        action: { label: 'Undo', onPress: expect.any(Function) },
      },
    ])
  })

  it('brings the application back from the toast, with what was filed under it', () => {
    const w = world('interview')
    const before = w.props()
    const row = w.row()
    expect(w.filed()).toBe(1)

    deleteWithUndo(row, { remove: w.remove, toast: (o) => w.toasts.push(o) }, words)
    expect(w.props()).toBeUndefined()

    w.press()

    expect(w.props()).toEqual(before)
    expect(w.read()).toEqual(row)
    // The deadline's link to it is back as well — the part nobody could retype.
    expect(w.filed()).toBe(1)
  })

  it('passes a missing description through as missing', () => {
    const w = world()
    deleteWithUndo(
      w.row(),
      { remove: w.remove, toast: (o) => w.toasts.push(o) },
      { ...words, description: undefined },
    )
    expect(w.toasts[0].description).toBeUndefined()
    expect(w.toasts[0].action?.label).toBe('Undo')
  })
})
