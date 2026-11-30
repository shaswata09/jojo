/**
 * What a row or card's actions do to the store, and what their Undo undoes.
 *
 * `use-row-actions.tsx` is the one file every stage move, delete and duplicate
 * goes through, and the only test that read it was about the mascot. Its
 * decisions are `row-actions.ts` now; this runs them against a real repository
 * and tool runtime, with the writes spelled the way `useApplications` spells
 * them, and presses the toast's Undo for real.
 *
 * What is left in the hook is which handler calls which function, and that
 * delete is only reachable through the confirmation. Nothing here renders a
 * component (D20), so those bindings are read as source at the end — text
 * pins, not executed tests.
 */

import { describe, expect, it, vi } from 'vitest'
import { ACTION_PHRASES } from '@jojo/service/core/domain-text'
import { STAGE_LABEL } from '@jojo/service/core/model'
import type { Application, Stage } from '@jojo/service/core/model'
import { MutableSnapshot } from '@jojo/service/core/snapshot'
import { createRepository } from '@jojo/service/repo/repository'
import { createToolRuntime } from '@jojo/service/tools/runtime'
import { createProjections } from '@jojo/service/react/projections'
import type { ToastOptions } from '@jojo/service/react/toast'
import { undoableWith } from '@jojo/service/react/undo'
import { applicationUpdateInput } from '@jojo/service/react/use-applications'
import { dropMove } from './board/drop-move'
import { deleteRow, duplicateRow, flagPatch, moveRowStage } from './row-actions'
import hook from './use-row-actions.tsx?raw'

type Options = Parameters<typeof createRepository>[0]

const nullDriver = (): Options['driver'] => ({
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

const START = Date.parse('2026-10-12T15:00:00.000Z')
const TODAY = '2026-10-12'

/** `t`, keeping the key and the values so a test can read both. */
const t = (key: string, values?: Record<string, string>) =>
  values ? `${key} ${JSON.stringify(values)}` : key

/**
 * A real repository and tool runtime, and the hook's collaborators over them:
 * `duplicate`, `remove` and `setStage` as `useApplications` builds them,
 * `undoable` as `useUndoable` does, and a toast that keeps what it was shown.
 */
function harness() {
  let tick = 0
  const now = () => new Date(START + tick++ * 1000).toISOString()
  const repo = createRepository({
    driver: nullDriver(),
    snapshot: new MutableSnapshot(),
    meta: {
      schemaVersion: 1,
      createdAt: new Date(START).toISOString(),
      lastOpenedAt: new Date(START).toISOString(),
      dataSet: 'empty',
      seededAt: null,
      handoverAt: null,
    },
    now,
  })
  const runtime = createToolRuntime({ repo, now })
  const projections = createProjections(TODAY)

  const all = () => projections.applications(repo.getSnapshot())
  const get = (id: string) => all().find((a) => a.id === id)

  const add = (org: string, stage: Stage = 'draft'): Application => {
    const created = runtime.run('application.create', {
      org,
      role: 'Assistant professor',
      roleTag: 'Assistant Professor',
      stage,
    })
    if (!created.ok) throw new Error('create failed')
    const made = get(created.output)
    if (!made) throw new Error('the application could not be read back')
    return made
  }

  const duplicate = (id: string) => {
    const result = runtime.run('application.duplicate', { id })
    return result.ok ? get(result.output) : undefined
  }
  const remove = (id: string) => {
    const result = runtime.run('application.delete', { id })
    return { restore: (result.ok && result.undo) || (() => {}) }
  }
  const setStage = (id: string, stage: Stage) =>
    runtime.run(
      'application.update',
      applicationUpdateInput(id, { stage, lastAction: `Moved to ${STAGE_LABEL[stage]}` }, TODAY),
    )
  const undoable = <T>(write: () => T) => undoableWith(repo, write)

  const toasts: ToastOptions[] = []
  const toast = (options: ToastOptions) => {
    toasts.push(options)
  }
  const report = vi.fn()
  const landed = vi.fn()

  /** Everything `moveRowStage` is handed by the hook. */
  const moving = { setStage, undoable, toast, report, landed, t, stageName: (s: Stage) => `<${s}>` }

  return {
    repo,
    all,
    get,
    add,
    duplicate,
    remove,
    setStage,
    toast,
    toasts,
    t,
    report,
    landed,
    moving,
    /** How many writes the journal holds — a write that did not happen adds none. */
    written: () => repo.undoable.length,
    props: (id: string) => repo.getSnapshot().node(id as never, 'application')?.props,
  }
}

describe('duplicating a row', () => {
  it('makes a second record and says so, naming the copy', () => {
    const h = harness()
    const rice = h.add('Rice University')

    duplicateRow(rice, h)

    expect(h.all()).toHaveLength(2)
    expect(h.toasts).toHaveLength(1)
    expect(h.toasts[0]?.title).toContain('rowActions.duplicated')
    expect(h.toasts[0]?.description).toBe('rowActions.duplicatedBody')
    expect(h.toasts[0]?.action?.label).toBe('common.undo')
  })

  it('removes the copy on Undo and leaves the original where it was', () => {
    const h = harness()
    const rice = h.add('Rice University')

    duplicateRow(rice, h)
    const copy = h.all().find((a) => a.id !== rice.id)
    expect(copy).toBeDefined()

    h.toasts[0]?.action?.onClick()

    expect(h.all().map((a) => a.id)).toEqual([rice.id])
    expect(h.get(rice.id)).toEqual(rice)
  })

  it('says nothing when there was nothing to copy', () => {
    const h = harness()
    const rice = h.add('Rice University')
    h.remove(rice.id)

    duplicateRow(rice, h)

    expect(h.all()).toHaveLength(0)
    expect(h.toasts).toHaveLength(0)
  })
})

describe('moving a row to another stage', () => {
  it('writes the stage and says where the record went and where it was', () => {
    const h = harness()
    const rice = h.add('Rice University')

    moveRowStage(rice, 'submitted', h.moving)

    expect(h.get(rice.id)?.stage).toBe('submitted')
    expect(h.toasts).toHaveLength(1)
    expect(h.toasts[0]?.title).toBe(
      `rowActions.moved ${JSON.stringify({ name: 'Rice University — Assistant professor', stage: '<submitted>' })}`,
    )
    expect(h.toasts[0]?.description).toBe(
      `rowActions.movedBody ${JSON.stringify({ from: '<draft>', stage: '<submitted>' })}`,
    )
    expect(h.toasts[0]?.tone).toBeUndefined()
  })

  it('puts the record back exactly as it was on Undo, dates included', () => {
    const h = harness()
    const rice = h.add('Rice University')
    const before = { ...h.props(rice.id) }

    moveRowStage(rice, 'submitted', h.moving)
    // The move did stamp it — otherwise the assertion below proves nothing.
    expect(h.props(rice.id)?.submittedOn).toBeDefined()

    expect(h.toasts[0]?.action?.label).toBe('common.undo')
    h.toasts[0]?.action?.onClick()

    expect(h.props(rice.id)).toEqual(before)
  })

  it('writes nothing and says nothing when the record is already in that stage', () => {
    const h = harness()
    const rice = h.add('Rice University', 'screen')
    const before = h.written()

    moveRowStage(rice, 'screen', h.moving)

    expect(h.written()).toBe(before)
    expect(h.toasts).toHaveLength(0)
    expect(h.report).not.toHaveBeenCalled()
    expect(h.landed).not.toHaveBeenCalled()
  })

  it('shows the refusal, and neither the success line nor the celebration, when the write is refused', () => {
    const h = harness()
    const rice = h.add('Rice University')
    // Gone by the time the menu is used: the write has nothing to land on.
    h.remove(rice.id)

    moveRowStage(rice, 'submitted', h.moving)

    expect(h.toasts).toHaveLength(1)
    expect(h.toasts[0]?.tone).toBe('danger')
    expect(h.toasts[0]?.title).not.toContain('rowActions.moved')
    expect(h.toasts[0]?.action).toBeUndefined()
    expect(h.report).not.toHaveBeenCalled()
    expect(h.landed).not.toHaveBeenCalled()
  })

  it('reports an advance with the stage reached, and does not report a move back to draft', () => {
    const h = harness()
    const rice = h.add('Rice University')

    moveRowStage(rice, 'interview', h.moving)
    expect(h.report.mock.calls).toEqual([['application_advanced', { to: 'interview' }]])

    const moved = h.get(rice.id)
    if (!moved) throw new Error('the application could not be read back')
    moveRowStage(moved, 'draft', h.moving)
    expect(h.get(rice.id)?.stage).toBe('draft')
    expect(h.report).toHaveBeenCalledTimes(1)
  })

  it('tells the caller the stage the record left, once the move has landed', () => {
    const h = harness()
    const rice = h.add('Rice University', 'screen')
    const seen: (string | undefined)[] = []
    h.landed.mockImplementation(() => {
      // Already written when the mascot is told, and the toast not yet up.
      seen.push(h.get(rice.id)?.stage, String(h.toasts.length))
    })

    moveRowStage(rice, 'offer', h.moving)

    expect(h.landed.mock.calls).toEqual([['screen']])
    expect(seen).toEqual(['offer', '0'])
  })
})

describe('a card dropped on the board', () => {
  it('writes nothing when it is dropped back on its own column', () => {
    const h = harness()
    const rice = h.add('Rice University', 'screen')
    const before = h.written()

    const { app, stage } = dropMove(h.all(), rice.id, 'screen')
    expect({ app, stage }).toEqual({ app: rice, stage: 'screen' })
    if (stage && app) moveRowStage(app, stage, h.moving)

    expect(h.written()).toBe(before)
    expect(h.toasts).toHaveLength(0)
  })

  it('moves the card that was dragged, and no other, to the column it landed on', () => {
    const h = harness()
    const rice = h.add('Rice University')
    const duke = h.add('Duke University')

    const { app, stage } = dropMove(h.all(), duke.id, 'interview')
    if (stage && app) moveRowStage(app, stage, h.moving)

    expect(h.get(duke.id)?.stage).toBe('interview')
    expect(h.get(rice.id)?.stage).toBe('draft')
  })
})

describe('deleting a row', () => {
  it('does nothing while no confirmation is open', () => {
    const h = harness()
    h.add('Rice University')
    const before = h.written()

    deleteRow(null, h)

    expect(h.written()).toBe(before)
    expect(h.all()).toHaveLength(1)
    expect(h.toasts).toHaveLength(0)
  })

  it('removes the confirmed record, and only that one, and says so as a danger', () => {
    const h = harness()
    const rice = h.add('Rice University')
    const duke = h.add('Duke University')

    deleteRow(rice, h)

    expect(h.all().map((a) => a.id)).toEqual([duke.id])
    expect(h.toasts).toHaveLength(1)
    expect(h.toasts[0]?.title).toBe(
      `rowActions.deleted ${JSON.stringify({ name: 'Rice University — Assistant professor' })}`,
    )
    expect(h.toasts[0]?.description).toBe('rowActions.deletedBody')
    expect(h.toasts[0]?.tone).toBe('danger')
  })

  it('puts the record back on Undo', () => {
    const h = harness()
    const rice = h.add('Rice University')
    const duke = h.add('Duke University')

    deleteRow(rice, h)
    expect(h.toasts[0]?.action?.label).toBe('common.undo')
    h.toasts[0]?.action?.onClick()

    expect(h.all().map((a) => a.id)).toEqual([rice.id, duke.id])
    expect(h.get(rice.id)).toEqual(rice)
  })
})

describe('flagging a row', () => {
  it('writes the other state, with the line that says which way it went', () => {
    expect(flagPatch({ flagged: undefined })).toEqual({
      flagged: true,
      lastAction: ACTION_PHRASES.flagged,
    })
    expect(flagPatch({ flagged: false })).toEqual({
      flagged: true,
      lastAction: ACTION_PHRASES.flagged,
    })
    expect(flagPatch({ flagged: true })).toEqual({
      flagged: false,
      lastAction: ACTION_PHRASES.flagCleared,
    })
  })
})

/**
 * The bindings left in the hook, read as source (D20), comments stripped so a
 * paragraph about the wiring cannot stand in for it.
 */
const code = hook.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1')

describe('what the hook hands each control', () => {
  it('opens the edit form, for the record the row is', () => {
    expect(code).toMatch(
      /const onEdit = \(a: Application\) =>\s*open\('application', \{\s*mode: 'edit',\s*id: a\.id,?\s*\}\)/,
    )
  })

  it('asks before deleting: a row can only open the confirmation, and only the confirmation deletes', () => {
    expect(code).toMatch(/requestDelete: setPendingDelete\b/)
    expect(code).toMatch(
      /const onDelete = \(\) =>\s*deleteRow\(pendingDelete, \{\s*remove,\s*toast,\s*t,?\s*\}\)/,
    )
    const dialog = /<ConfirmDialog\b[\s\S]*?\/>/.exec(code)?.[0] ?? ''
    expect(dialog).toContain('open={pendingDelete !== null}')
    expect(dialog).toContain('onConfirm={onDelete}')
    // Neither the delete nor the store's `remove` is handed to a row.
    const returned = /return \{[\s\S]*?\n {2}\}\n/.exec(code)?.[0] ?? ''
    expect(returned).not.toBe('')
    expect(returned).not.toMatch(/\bonDelete\b|\bremove\b|\bdeleteRow\b/)
  })

  it('sends duplicate, the flag and a stage move through the functions tested above', () => {
    expect(code).toMatch(
      /const onDuplicate = \(a: Application\) =>\s*duplicateRow\(a, \{\s*duplicate,\s*remove,\s*toast,\s*t,?\s*\}\)/,
    )
    expect(code).toMatch(/const onFlag = \(a: Application\) =>\s*update\(a\.id, flagPatch\(a\)\)/)
    expect(code).toMatch(
      /\(a: Application, stage: Stage\) =>\s*moveRowStage\(a, stage, \{\s*setStage,\s*undoable,\s*toast,\s*report,/,
    )
  })
})
