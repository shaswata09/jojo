/**
 * The store provider's decisions: what a boot puts on screen, what the store
 * reports itself as, what a boot that throws falls back to, and what *Start
 * fresh* does with a delete that lands, fails, or is held by another tab.
 *
 * `StoreProvider` renders, so nothing here mounts it (D20) and nothing ran its
 * body. These are `store-boot.ts` now, run below on real in-memory sessions
 * (`bootInMemory`) and on drivers whose `destroy()` succeeds, fails, or never
 * settles, with the grace period on a fake clock.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { bootInMemory } from '@jojo/service/repo/boot'
import type { BootResult } from '@jojo/service/repo/boot'
import { createMemoryDriver } from '@jojo/service/storage/memory-driver'
import type { Driver, DriverResult } from '@jojo/service/storage/driver'
import { fallbackState, openOrFallBack, phaseOf, startFreshWith, stateOf } from './store-boot'

afterEach(() => {
  vi.useRealTimers()
})

const now = () => '2026-10-12T15:00:00.000Z'
const session = (dataSet: 'demo' | 'empty' = 'empty') => bootInMemory({ now, dataSet })

describe('what a boot puts on screen', () => {
  it('mounts a returning store without the first-run choice', () => {
    const s = session()
    expect(stateOf({ outcome: 'ready', session: s }, false, 7)).toEqual({
      phase: 'ready',
      session: s,
      hydratedAt: 7,
      firstRun: false,
    })
  })

  it('offers the first-run choice on a first run, and not again once it has been answered', () => {
    const result: BootResult = { outcome: 'first-run', session: session('demo') }
    expect(stateOf(result, false, 7)).toMatchObject({ phase: 'ready', firstRun: true })
    expect(stateOf(result, true, 7)).toMatchObject({ phase: 'ready', firstRun: false })
  })

  it('keeps the in-memory session of an unavailable store, and says why', () => {
    const s = session()
    const state = stateOf(
      { outcome: 'unavailable', reason: 'blocked', detail: 'Private window', session: s },
      false,
      7,
    )
    expect(state).toEqual({
      phase: 'unavailable',
      reason: 'blocked',
      detail: 'Private window',
      session: s,
      hydratedAt: 7,
    })
    expect(phaseOf(state)).toEqual({ phase: 'unavailable', reason: 'blocked' })
  })

  it('carries a corrupt store’s rescue up, and reports whether there was one', () => {
    const rescued = { nodes: [], edges: [], meta: [], ops: [] }
    const state = stateOf({ outcome: 'corrupt', detail: 'bad row', rescued }, false, 7)
    expect(state).toEqual({ phase: 'corrupt', detail: 'bad row', rescued })
    expect(phaseOf(state)).toEqual({ phase: 'corrupt', detail: 'bad row', rescued: true })
    expect(
      phaseOf(stateOf({ outcome: 'corrupt', detail: 'bad row', rescued: null }, false, 7)),
    ).toEqual({ phase: 'corrupt', detail: 'bad row', rescued: false })
  })
})

describe('what the store reports itself as', () => {
  it('reports a ready store with the data set its session holds', () => {
    expect(phaseOf(stateOf({ outcome: 'ready', session: session('demo') }, false, 9))).toEqual({
      phase: 'ready',
      dataSet: 'demo',
      hydratedAt: 9,
    })
    expect(phaseOf({ phase: 'loading' })).toEqual({ phase: 'loading' })
  })
})

describe('a boot that throws instead of reporting', () => {
  it('falls back with what it threw, as a sentence', async () => {
    const said: string[] = []
    await openOrFallBack(
      () => Promise.reject(new Error('IndexedDB exploded')),
      (d) => void said.push(d),
    )
    await openOrFallBack(
      () => Promise.reject('just a string'),
      (d) => void said.push(d),
    )
    expect(said).toEqual(['IndexedDB exploded', 'just a string'])
  })

  it('does not fall back when the boot reports', async () => {
    const said: string[] = []
    await openOrFallBack(
      () => Promise.resolve(),
      (d) => void said.push(d),
    )
    expect(said).toEqual([])
  })

  it('runs the app over the in-memory session, said to be unavailable rather than ready', () => {
    const s = session()
    const state = fallbackState('IndexedDB exploded', s, 11)
    expect(state).toEqual({
      phase: 'unavailable',
      reason: 'unsupported',
      detail: 'IndexedDB exploded',
      session: s,
      hydratedAt: 11,
    })
    expect(phaseOf(state)).toEqual({ phase: 'unavailable', reason: 'unsupported' })
  })
})

/** *Start fresh*'s collaborators, each step recorded in the order it ran. */
function fresh(destroy: () => Promise<DriverResult<void>>) {
  const steps: string[] = []
  const toasts: { title: string; description: string; tone: 'danger' }[] = []
  const driver: Pick<Driver, 'destroy' | 'close'> = {
    destroy: () => {
      steps.push('destroy')
      return destroy()
    },
    close: () => void steps.push('close'),
  }
  const run = () =>
    startFreshWith({
      driver,
      graceMs: 5_000,
      say: (toast) => {
        steps.push('say')
        toasts.push(toast)
      },
      reset: () => void steps.push('reset'),
      reopen: async () => void steps.push('reopen'),
      done: () => void steps.push('done'),
    })
  return { steps, toasts, run }
}

describe('Start fresh', () => {
  it('boots again only after the database was deleted', async () => {
    const memory = createMemoryDriver()
    const f = fresh(() => memory.destroy())
    expect(await f.run()).toBe('fresh')
    expect(f.steps).toEqual(['destroy', 'close', 'reset', 'reopen', 'done'])
    expect(f.toasts).toEqual([])
  })

  it('does not reopen a store it failed to delete, and says why', async () => {
    const f = fresh(async () => ({
      ok: false,
      error: { code: 'storage/unavailable', message: 'The delete was refused' },
    }))
    expect(await f.run()).toBe('failed')
    expect(f.steps).toEqual(['destroy', 'close', 'say', 'done'])
    expect(f.toasts).toEqual([
      {
        title: 'The database could not be deleted',
        description: 'The delete was refused. Another tab may still have it open.',
        tone: 'danger',
      },
    ])
  })

  it('stops waiting on a delete another tab is holding, says so, and does not reopen', async () => {
    vi.useFakeTimers()
    const f = fresh(() => new Promise<DriverResult<void>>(() => {}))
    const outcome = f.run()
    await vi.advanceTimersByTimeAsync(4_999)
    expect(f.steps).toEqual(['destroy'])
    await vi.advanceTimersByTimeAsync(1)
    expect(f.steps).toEqual(['destroy', 'close', 'say', 'done'])
    expect(await outcome).toBe('held')
    expect(f.toasts[0]?.title).toBe('Another jojo tab has the database open')
    expect(f.toasts[0]?.tone).toBe('danger')
  })
})
