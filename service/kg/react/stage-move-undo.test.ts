/**
 * The Undo a stage move's toast offers, on the writes the two apps really make.
 *
 * `undo.test.ts` proves the mechanism on hand-built journal drafts, and
 * `tools/runtime-undo.test.ts` proves a revert of one `application.update`.
 * Neither joins them the way a screen does: `undoableWith` around the hook's
 * own input (`applicationUpdateInput`), with the timeline row the stage form
 * mints inside the same capture. That joined path is what the phone's stage
 * moves were switched to, away from a before-image patch built on the screen
 * (`{ stage, lastAction, daysAgo }` written back through `application.update`).
 * Measured before the switch, on this harness: after Draft → Submitted → that
 * patch, the record read `stage: 'draft'` and still carried
 * `submittedOn: '2026-10-12'` — an application counted as sent that never was
 * — plus a `stageDates: { draft: '2026-10-12' }` it did not start with,
 * because the "undo" was itself a stage move and got stamped as one. The tool
 * writes those on a stage change and no screen holds them to put back.
 *
 * So what is asserted here is the whole record, not the stage: anything the
 * tool grows to write beside a move has to come back with it or this fails.
 */

import { describe, expect, it } from 'vitest'
import type { NodeId } from '../core/model'
import { dayOf } from '../core/project'
import { plainStageMove } from '../core/stage-policy'
import { MutableSnapshot } from '../core/snapshot'
import { freshMeta } from '../repo/meta'
import { createRepository } from '../repo/repository'
import { createMemoryDriver } from '../storage/memory-driver'
import { applicationDeadlineOf } from '../tools/support'
import { createToolRuntime } from '../tools/runtime'
import { undoableWith } from './undo'
import { applicationUpdateInput } from './use-applications'

const START = Date.parse('2026-10-12T15:00:00.000Z')
const TODAY = dayOf(new Date(START).toISOString())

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
  const created = runtime.run('application.create', {
    org: 'Acme',
    role: 'Eng',
    roleTag: 'Industry',
    stage: 'draft',
    deadline: '2026-11-01',
  })
  if (!created.ok) throw new Error(created.errors.map((e) => e.message).join('; '))
  const id = created.output as NodeId

  return {
    repo,
    runtime,
    id,
    /** The hook's `update`, without the hook: same tool, same input builder. */
    update: (patch: Parameters<typeof applicationUpdateInput>[1]) =>
      runtime.run('application.update', applicationUpdateInput(id, patch, TODAY)),
    props: () => structuredClone(repo.getSnapshot().node(id, 'application')?.props),
    deadlineDoneOn: () => applicationDeadlineOf(repo.getSnapshot(), id)?.props.completedOn ?? null,
    items: () => repo.getSnapshot().ofType('timelineItem').length,
  }
}

describe('the Undo on a stage move, as a screen wires it', () => {
  it('puts the whole record back — the dates the move stamped included — and reopens the deadline', () => {
    const w = world()
    const before = w.props()

    const { value, restore } = undoableWith(w.repo, () => w.update(plainStageMove('submitted')))

    expect(value.ok).toBe(true)
    // What the screen never sees, and so could never have put back by hand.
    expect(w.props()).toMatchObject({ stage: 'submitted', submittedOn: TODAY })
    expect(w.deadlineDoneOn()).toBe(TODAY)

    expect(restore?.()).toEqual({ reverted: 1, superseded: [], alreadyUndone: 0 })

    expect(w.props()).toEqual(before)
    expect(w.deadlineDoneOn()).toBeNull()
  })

  it('takes the timeline row the stage form minted back out with the move', () => {
    const w = world()
    const before = w.props()
    const rows = w.items()

    const { restore } = undoableWith(w.repo, () => {
      const written = w.update({ stage: 'interview', lastAction: 'Interview scheduled' })
      // As the screens do: no row for a move that did not happen.
      if (written.ok) {
        w.runtime.run('timeline.item.create', {
          title: 'Interview — Acme',
          date: '2026-10-20',
          kind: 'interview',
          applicationIds: [w.id],
        })
      }
      return written
    })
    expect(w.items()).toBe(rows + 1)

    expect(restore?.()).toMatchObject({ reverted: 2, superseded: [] })

    expect(w.props()).toEqual(before)
    expect(w.items()).toBe(rows)
  })

  it('reopens an offer its Accept closed, with no Closed date left behind', () => {
    const w = world()
    w.update({ stage: 'offer', lastAction: 'Offer received' })
    const before = w.props()

    const { restore } = undoableWith(w.repo, () =>
      w.update({ stage: 'closed', outcome: 'accepted', lastAction: 'Offer accepted' }),
    )
    expect(w.props()).toMatchObject({ stage: 'closed', stageDates: { closed: TODAY } })

    restore?.()

    expect(w.props()).toEqual(before)
  })

  it('offers no Undo for a move the tool refused', () => {
    const w = world()
    const { value, restore } = undoableWith(w.repo, () =>
      w.update({ stage: 'nowhere' as never, lastAction: 'Moved' }),
    )
    expect(value.ok).toBe(false)
    expect(restore).toBeNull()
  })
})
