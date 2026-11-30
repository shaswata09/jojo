/**
 * What the reminder and event dialog saves, from what its fields hold.
 *
 * `ItemForm` built this record inside its submit handler, which a test cannot
 * reach without mounting the dialog (D20). A review inverted `allDay` there and
 * the suite stayed green. The record is `itemPatch` now, run below; the last
 * test writes it through the real tool and reads the store back, because "all
 * day" is not stored — the store derives it from the start time being absent —
 * and the copy the dialog hands on has to say the same thing the store will.
 */

import { describe, expect, it } from 'vitest'
import { MutableSnapshot } from '@jojo/service/core/snapshot'
import type { NodeId } from '@jojo/service/core/model'
import { createRepository } from '@jojo/service/repo/repository'
import { createToolRuntime } from '@jojo/service/tools/runtime'
import { DEFAULT_DURATION_MINS, clockValue, itemPatch, minutesOf } from './item-defaults'
import type { ItemFields } from './item-defaults'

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
  return { repo, runtime: createToolRuntime({ repo, now }) }
}

/** The dialog as it opens on a new event, with a title typed. */
const fields = (over: Partial<ItemFields> = {}): ItemFields => ({
  title: 'Campus visit',
  detail: '',
  note: '',
  date: '2026-10-20',
  allDay: false,
  time: '14:30',
  duration: 45,
  kind: 'interview',
  applicationIds: [],
  remind: false,
  ...over,
})

describe('the clock field', () => {
  it('reads a time back as the minutes it was printed from', () => {
    expect(clockValue(14 * 60 + 30)).toBe('14:30')
    expect(minutesOf('14:30')).toBe(14 * 60 + 30)
    expect(minutesOf(clockValue(9 * 60))).toBe(9 * 60)
  })

  it('reads a cleared time as no time, never as a number', () => {
    expect(minutesOf('')).toBeUndefined()
  })
})

describe('itemPatch', () => {
  it('saves a timed item as not all day, with its start and its length', () => {
    const patch = itemPatch(fields({ allDay: false, time: '14:30', duration: 45 }))
    expect(patch.allDay).toBe(false)
    expect(patch.startMins).toBe(14 * 60 + 30)
    expect(patch.durationMins).toBe(45)
  })

  it('saves an all-day item as all day, with no start and no length', () => {
    // The time field keeps what was typed while the switch is on, so that
    // switching it off again gives the time back; none of it may be saved.
    const patch = itemPatch(fields({ allDay: true, time: '14:30', duration: 45 }))
    expect(patch.allDay).toBe(true)
    expect(patch.startMins).toBeUndefined()
    expect(patch.durationMins).toBeUndefined()
  })

  it('saves an item whose time was cleared as all day, switch off or not', () => {
    const patch = itemPatch(fields({ allDay: false, time: '', duration: DEFAULT_DURATION_MINS }))
    expect(patch.allDay).toBe(true)
    expect(patch.startMins).toBeUndefined()
    expect(patch.durationMins).toBeUndefined()
  })

  it('keeps midnight as a time, not as no time', () => {
    const patch = itemPatch(fields({ allDay: false, time: '00:00' }))
    expect(patch.allDay).toBe(false)
    expect(patch.startMins).toBe(0)
  })

  it('carries the other fields as typed, and blank text as absent', () => {
    const patch = itemPatch(
      fields({
        detail: '  Room 204  ',
        note: '   ',
        kind: 'call',
        applicationIds: ['a1', 'a2'],
        remind: true,
      }),
    )
    expect(patch).toMatchObject({
      title: 'Campus visit',
      detail: 'Room 204',
      date: '2026-10-20',
      kind: 'call',
      applicationIds: ['a1', 'a2'],
      remind: true,
    })
    expect(patch.note).toBeUndefined()
  })

  it('says all day exactly when the store will hold the item with no start time', () => {
    for (const typed of [
      fields({ allDay: false, time: '14:30' }),
      fields({ allDay: true, time: '14:30' }),
      fields({ allDay: false, time: '' }),
    ]) {
      const h = harness()
      const patch = itemPatch(typed)
      // What `useTimeline().add` sends: a key only when the patch carries it.
      const created = h.runtime.run('timeline.item.create', {
        title: patch.title,
        date: patch.date,
        kind: patch.kind,
        remind: patch.remind,
        ...(patch.startMins === undefined ? {} : { startMins: patch.startMins }),
        ...(patch.durationMins === undefined ? {} : { durationMins: patch.durationMins }),
      })
      if (!created.ok) throw new Error('create failed')
      const stored = h.repo.getSnapshot().node(created.output as NodeId, 'timelineItem')?.props
      expect(stored).toBeDefined()
      expect(patch.allDay).toBe(stored?.startMins === undefined)
      expect(stored?.durationMins).toBe(patch.durationMins)
    }
  })
})
