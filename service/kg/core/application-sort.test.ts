/**
 * The one comparator both apps sort their Applications list with.
 *
 * The web's `list-query.test.ts` and the phone's `application-sort.test.ts`
 * still run against their own re-exports. What is pinned here is what neither
 * of them states and a shared rule has to: that ties are left alone, and that
 * the stage order is the model's whole funnel rather than the three stages a
 * fixture happened to use.
 */

import { describe, expect, it } from 'vitest'
import { compareApplications } from './application-sort'
import type { ApplicationSort } from './application-sort'
import { STAGE_VALUES } from './model'
import type { Application } from './model'

/** Only the fields the three orderings read; the rest of an Application is noise here. */
const app = (id: string, org: string, role: string, stage: Application['stage'], daysAgo: number) =>
  ({ id, org, role, stage, daysAgo }) as Application

// Deliberately jumbled, and no key agrees with another: a pool already sorted
// by the key under test cannot fail.
const POOL = [
  app('zeta', 'Zeta', 'Analyst', 'draft', 9),
  app('acme', 'Acme', 'Analyst', 'offer', 4),
  app('milo', 'Milo', 'Analyst', 'screen', 1),
]

const ids = (sort: ApplicationSort, pool: readonly Application[] = POOL) =>
  [...pool].sort(compareApplications(sort)).map((a) => a.id)

describe('the three keys an Applications list sorts by', () => {
  it('orders by days since the last action, smallest first ascending', () => {
    expect(ids({ key: 'daysAgo', dir: 'asc' })).toEqual(['milo', 'acme', 'zeta'])
    expect(ids({ key: 'daysAgo', dir: 'desc' })).toEqual(['zeta', 'acme', 'milo'])
  })

  it('orders by the funnel, not by the spelling of the stage', () => {
    // Alphabetically 'draft' < 'offer' < 'screen'; the funnel puts screen first.
    expect(ids({ key: 'stage', dir: 'asc' })).toEqual(['zeta', 'milo', 'acme'])
    expect(ids({ key: 'stage', dir: 'desc' })).toEqual(['acme', 'milo', 'zeta'])
  })

  it('walks every stage the model lists in the order the model lists them', () => {
    const reversed = [...STAGE_VALUES].reverse().map((stage) => app(stage, 'Org', 'Role', stage, 0))
    expect(ids({ key: 'stage', dir: 'asc' }, reversed)).toEqual([...STAGE_VALUES])
  })

  it('orders the role column by the display name, employer first', () => {
    // 'Acme — Zebra' before 'Bravo — Alpha': a sort keyed on `role` alone would
    // put these the other way round.
    const pool = [app('b', 'Bravo', 'Alpha', 'draft', 1), app('a', 'Acme', 'Zebra', 'draft', 1)]
    expect(ids({ key: 'role', dir: 'asc' }, pool)).toEqual(['a', 'b'])
    expect(ids({ key: 'role', dir: 'desc' }, pool)).toEqual(['b', 'a'])
  })

  it('reverses every key, so no key is left behind when one is fixed', () => {
    for (const key of ['daysAgo', 'stage', 'role'] as const) {
      expect(ids({ key, dir: 'desc' }), `${key} ignored the direction`).toEqual(
        [...ids({ key, dir: 'asc' })].reverse(),
      )
    }
  })
})

describe('two applications the key cannot tell apart', () => {
  /**
   * Neither app's copy had a tie-break, so neither does this: equal rows keep
   * the order of the pool they came in, in BOTH directions. A tie-break added
   * here would reorder a list on one app or the other, which is a decision and
   * not a move.
   */
  it('keeps them in the order they arrived, whichever way the sort runs', () => {
    const pool = [
      app('second', 'Same', 'Role', 'screen', 3),
      app('first', 'Same', 'Role', 'screen', 3),
      app('other', 'Other', 'Role', 'draft', 1),
    ]
    for (const key of ['daysAgo', 'stage', 'role'] as const) {
      for (const dir of ['asc', 'desc'] as const) {
        const tied = ids({ key, dir }, pool).filter((id) => id !== 'other')
        expect(tied, `${key} ${dir} reordered a tie`).toEqual(['second', 'first'])
      }
    }
  })
})
