/**
 * What `useTimeline` decides, run rather than read.
 *
 * The hook is never mounted (D20), so anything it decided inside a
 * `useCallback` or a `useMemo` was decided where no test could reach it. The
 * done/reopen toggle could be inverted — ticking a reminder off reopened an
 * open item, which changes nothing, and un-ticking one stamped today as its
 * completion — and the two tests that read this file as text went on passing,
 * because they match other lines. The decisions are module-level functions
 * now, and the toggle is run here against a real repository and tool runtime,
 * since what it gets wrong is a write.
 */

import { describe, expect, it } from 'vitest'
import type { NodeId, TimelineItem } from '../core/model'
import { MutableSnapshot } from '../core/snapshot'
import { createRepository } from '../repo/repository'
import { createToolRuntime } from '../tools/runtime'
import { monthOf, thisWeekOf, toggleDoneWith } from './use-timeline'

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
  const reminder = (): NodeId =>
    runtime.runOrThrow('timeline.item.create', {
      title: 'Chase the chair',
      date: '2026-10-20',
      kind: 'follow-up',
      remind: true,
    })
  /** Exactly what the hook's `toggleDone` does with an id. */
  const toggle = (id: string) => toggleDoneWith(repo.getSnapshot(), runtime.run, TODAY, id)
  const completedOn = (id: NodeId) => repo.getSnapshot().node(id, 'timelineItem')?.props.completedOn
  return { repo, runtime, reminder, toggle, completedOn }
}

describe('ticking a timeline item', () => {
  it('completes an open item on the day it was ticked', () => {
    const h = harness()
    const id = h.reminder()
    expect(h.completedOn(id)).toBeUndefined()

    const result = h.toggle(id)

    expect(result?.ok).toBe(true)
    expect(h.completedOn(id)).toBe(TODAY)
  })

  it('reopens a completed item, and does not re-stamp it', () => {
    const h = harness()
    const id = h.reminder()
    // Done last week: a second tick must clear that, not move it to today.
    h.runtime.runOrThrow('timeline.item.complete', { id, on: '2026-10-05' })
    expect(h.completedOn(id)).toBe('2026-10-05')

    const result = h.toggle(id)

    expect(result?.ok).toBe(true)
    expect(h.completedOn(id)).toBeUndefined()
  })

  it('goes there and back in two ticks', () => {
    const h = harness()
    const id = h.reminder()
    h.toggle(id)
    h.toggle(id)
    expect(h.completedOn(id)).toBeUndefined()
    h.toggle(id)
    expect(h.completedOn(id)).toBe(TODAY)
  })

  it('writes nothing for an item that is not there', () => {
    const h = harness()
    h.reminder()
    const before = h.repo.undoable.length

    expect(h.toggle('timelineItem:gone')).toBeUndefined()
    expect(h.repo.undoable).toHaveLength(before)
  })
})

/** A timeline item as the projection hands it over, with only the date and the tick varying. */
const item = (id: string, date: string, completedOn?: string): TimelineItem => ({
  id,
  title: id,
  date,
  allDay: true,
  kind: 'follow-up',
  urgency: 'gray',
  applicationIds: [],
  remind: true,
  ...(completedOn === undefined ? {} : { completedOn }),
})

const ids = (items: readonly TimelineItem[]) => items.map((i) => i.id)

describe('this week on the timeline', () => {
  it('is today and the six days after it, both ends in', () => {
    const all = [
      item('yesterday', '2026-10-11'),
      item('today', '2026-10-12'),
      item('six-days-out', '2026-10-18'),
      item('seven-days-out', '2026-10-19'),
    ]
    expect(ids(thisWeekOf(all, TODAY))).toEqual(['today', 'six-days-out'])
  })

  it('leaves out what has been ticked off', () => {
    const all = [item('open', '2026-10-14'), item('done', '2026-10-14', '2026-10-12')]
    expect(ids(thisWeekOf(all, TODAY))).toEqual(['open'])
  })

  it('runs across the end of a month', () => {
    const all = [item('next-month', '2026-11-03'), item('too-far', '2026-11-05')]
    expect(ids(thisWeekOf(all, '2026-10-29'))).toEqual(['next-month'])
  })
})

describe('one month of the timeline', () => {
  const all = [
    item('this-october', '2026-10-31'),
    item('next-october', '2027-10-01'),
    item('january', '2026-01-15'),
    item('november', '2026-11-01'),
  ]

  it('is that month of that year only', () => {
    expect(ids(monthOf(all, 2026, 10))).toEqual(['this-october'])
    expect(ids(monthOf(all, 2027, 10))).toEqual(['next-october'])
  })

  it('finds a single-digit month, which a date spells with two', () => {
    expect(ids(monthOf(all, 2026, 1))).toEqual(['january'])
  })

  it('does not take October for January because both start with a 1', () => {
    expect(ids(monthOf(all, 2026, 1))).not.toContain('this-october')
    expect(ids(monthOf(all, 2026, 11))).toEqual(['november'])
  })
})
