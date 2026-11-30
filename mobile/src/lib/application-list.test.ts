/**
 * The stage chip on the Applications list, run: which rows it leaves, and the
 * number each chip carries. `application-sort.test.ts` has the order.
 */

import { describe, expect, it } from 'vitest'
import type { Application } from '@jojo/service/core/model'
import { listRows, stageCountsOf } from './application-list'

/** Only the fields the filter, the counts and the sort read. */
const app = (id: string, stage: Application['stage'], daysAgo: number) =>
  ({
    id,
    org: id,
    role: 'Analyst',
    note: '',
    roleTag: 'ML Engineer',
    stage,
    lastAction: '',
    daysAgo,
  }) as Application

// Two interviews among other stages, and not in any sorted order.
const POOL: Application[] = [
  app('zeta', 'interview', 9),
  app('acme', 'draft', 1),
  app('milo', 'interview', 4),
  app('nori', 'offer', 6),
]

const ids = (rows: readonly Application[]) => rows.map((a) => a.id)

describe('listRows', () => {
  it('keeps only the chosen stage', () => {
    expect(ids(listRows(POOL, 'interview', 'daysAgo', 'asc'))).toEqual(['milo', 'zeta'])
    expect(ids(listRows(POOL, 'offer', 'daysAgo', 'asc'))).toEqual(['nori'])
  })

  it('keeps every record when the chip is on All', () => {
    expect(ids(listRows(POOL, 'all', 'daysAgo', 'asc'))).toEqual(['acme', 'milo', 'nori', 'zeta'])
  })

  it('is empty for a stage nothing is at, rather than falling back to everything', () => {
    expect(listRows(POOL, 'closed', 'daysAgo', 'asc')).toEqual([])
  })

  it('sorts what the filter left, in the direction asked for', () => {
    expect(ids(listRows(POOL, 'interview', 'daysAgo', 'desc'))).toEqual(['zeta', 'milo'])
    expect(ids(listRows(POOL, 'all', 'daysAgo', 'desc'))).toEqual(['zeta', 'nori', 'milo', 'acme'])
  })

  it('leaves the pool as it was, for the board that shares it', () => {
    const before = ids(POOL)
    listRows(POOL, 'all', 'daysAgo', 'desc')
    listRows(POOL, 'interview', 'daysAgo', 'asc')
    expect(ids(POOL)).toEqual(before)
  })
})

describe('stageCountsOf', () => {
  it('counts the pool per stage, and has no entry for a stage nothing is at', () => {
    expect(stageCountsOf(POOL)).toEqual({ interview: 2, draft: 1, offer: 1 })
    expect(stageCountsOf([])).toEqual({})
  })

  it('agrees with the rows each chip would show', () => {
    const counts = stageCountsOf(POOL)
    for (const stage of ['draft', 'interview', 'offer', 'closed'] as const) {
      expect(listRows(POOL, stage, 'daysAgo', 'asc'), stage).toHaveLength(counts[stage] ?? 0)
    }
  })
})
