/**
 * The day a snooze says is the day the snooze writes.
 *
 * "Push out by 3 days" on the dashboard does two things with that 3: it hands
 * it to the snooze tool, and it prints the day the item now sits on in a toast.
 * A review gave the tool one day more than the toast and nothing failed — the
 * handler lived in `OwedThisWeek`, which cannot be mounted here (D20). It is
 * `pushOut` now, run below against the real `timeline.item.snooze` and
 * `timeline.item.reschedule` on a real repository, with the toast recorded.
 *
 * The clock is pinned and the module imported after, as `snooze.test.ts` does:
 * the printing half reads `TODAY`, which is sampled when `lib/today` loads.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { MutableSnapshot } from '@jojo/service/core/snapshot'
import type { NodeId } from '@jojo/service/core/model'
import { createRepository } from '@jojo/service/repo/repository'
import { createToolRuntime } from '@jojo/service/tools/runtime'

afterEach(() => {
  vi.useRealTimers()
  vi.resetModules()
})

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

/** Monday 12 October 2026, nine in the morning, wherever this runs. */
const pinClock = () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 9, 12, 9, 0, 0))
}

/** A store on the pinned clock, the dashboard's two writes, and the toasts it raised. */
async function harness() {
  pinClock()
  const { pushOut } = await import('./push-out')
  const { SNOOZE_STEPS } = await import('@/components/common/snooze')
  const { announceRefusal } = await import('@/components/common/write-result')

  const now = () => new Date().toISOString()
  const repo = createRepository({
    driver: nullDriver(),
    snapshot: new MutableSnapshot(),
    meta: {
      schemaVersion: 1,
      createdAt: now(),
      lastOpenedAt: now(),
      dataSet: 'empty',
      seededAt: null,
      handoverAt: null,
    },
    now,
  })
  const runtime = createToolRuntime({ repo, now })

  const said: { landsOn: string; undo: () => void }[] = []
  const refusals: unknown[] = []

  const add = (date: string) => {
    const made = runtime.run('timeline.item.create', {
      title: 'Chase Rice',
      date,
      kind: 'follow-up',
    })
    if (!made.ok) throw new Error('create failed')
    return { id: made.output as string, date }
  }
  const dateOf = (id: string) => repo.getSnapshot().node(id as NodeId, 'timelineItem')?.props.date

  return {
    runtime,
    said,
    refusals,
    add,
    dateOf,
    steps: SNOOZE_STEPS.map((step) => step.days),
    /** `pushOut` with what `OwedThisWeek` hands it: the hook's two writes, as the tools they run. */
    push: (item: { id: string; date: string }, by: number) =>
      pushOut(
        {
          snooze: (id, days) => runtime.run('timeline.item.snooze', { id, days }),
          reschedule: (id, date) => runtime.run('timeline.item.reschedule', { id, date }),
          refused: (result) => announceRefusal(result, (toast) => void refusals.push(toast)),
          say: (landsOn, undo) => void said.push({ landsOn, undo }),
        },
        item,
        by,
      ),
  }
}

/** Overdue, due today, and dated ahead: the three places a snooze counts from. */
const DATES = ['2026-10-05', '2026-10-12', '2026-10-20']

describe('pushing an item out from the dashboard', () => {
  it('names the day the store now holds, for every step on every kind of date', async () => {
    const h = await harness()
    expect(h.steps).toEqual([1, 3, 7])
    for (const date of DATES) {
      for (const by of h.steps) {
        const item = h.add(date)
        h.push(item, by)
        const toast = h.said.at(-1)
        expect(toast?.landsOn, `${date} by ${by}`).toBe(h.dateOf(item.id))
      }
    }
    expect(h.said).toHaveLength(DATES.length * h.steps.length)
    expect(h.refusals).toEqual([])
  })

  it('counts an overdue item from today and a later one from its own date', async () => {
    const h = await harness()
    const overdue = h.add('2026-10-05')
    h.push(overdue, 3)
    expect(h.dateOf(overdue.id)).toBe('2026-10-15')
    expect(h.said.at(-1)?.landsOn).toBe('2026-10-15')

    const ahead = h.add('2026-10-20')
    h.push(ahead, 7)
    expect(h.dateOf(ahead.id)).toBe('2026-10-27')
    expect(h.said.at(-1)?.landsOn).toBe('2026-10-27')
  })

  it('puts the item back on the day it came from when Undo is pressed', async () => {
    const h = await harness()
    for (const date of DATES) {
      const item = h.add(date)
      h.push(item, 3)
      expect(h.dateOf(item.id)).not.toBe(date)
      h.said.at(-1)?.undo()
      expect(h.dateOf(item.id)).toBe(date)
    }
  })

  it('says the refusal, and no new day, when the snooze is refused', async () => {
    const h = await harness()
    const item = h.add('2026-10-20')
    const gone = h.runtime.run('timeline.item.delete', { id: item.id })
    expect(gone.ok).toBe(true)

    h.push(item, 3)

    expect(h.said).toEqual([])
    expect(h.refusals).toHaveLength(1)
  })
})
