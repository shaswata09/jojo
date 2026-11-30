/**
 * How long the calm overview of a large graph takes to compute.
 *
 * Here rather than beside `kg/core/graph-view.test.ts` because it reads the
 * wall clock, which `check-platform` keeps out of kg/core and its tests.
 *
 * The approved redesign of /graph replaced an O(n²) force layout (8ms a tick at
 * 2,000 nodes, 192 ticks) with folding plus a deterministic cluster layout. The
 * promise was "fold + layout for 10,000 records under ~50 ms in Node"; measured
 * on an idle machine it is about 15 ms. Best of five, so a busy machine fails
 * it only when it is genuinely slow, not when one run was descheduled.
 *
 * THE LIMIT IS 50 ms ON THE MACHINE THE PROMISE WAS MADE ON, and stretches on a
 * slower one. A bare 50 went red in CI at 50.23 ms on a commit that had only
 * reformatted the layout: a shared runner under v8 coverage is about 2.7 times
 * slower than that machine, which is all the headroom there was. So each round
 * also times a fixed `yardstick` — the same kind of work, string-keyed maps and
 * a sort — and the limit is multiplied by how much slower than `YARDSTICK_MS`
 * it ran. It never shrinks below 50, so a fast machine is held to the promise
 * as written; and what this test is for, the layout going quadratic again, is
 * thirty times over the limit on any machine.
 */

import { describe, expect, it } from 'vitest'
import { clusterLayout, focusLayout, foldLeaves } from '../kg/core/graph-view'
import type { ViewEdge, ViewGraph, ViewNode } from '../kg/core/graph-view'

/** 2,100 applications, each with an employer, two dates and a file; five roles; 400 loose files. */
function bigStore(): ViewGraph {
  const nodes: ViewNode[] = []
  const edges: ViewEdge[] = []
  const stages = ['draft', 'submitted', 'screen', 'interview', 'offer', 'closed']
  for (let r = 0; r < 5; r++) nodes.push({ id: `role:${r}`, type: 'role', label: `Role ${r}` })
  for (let i = 0; i < 2100; i++) {
    const app = `app:${i}`
    nodes.push({
      id: app,
      type: 'application',
      label: `Employer ${i}`,
      groupKeys: { role: [`Role ${i % 5}`], stage: [stages[i % 6] ?? 'draft'], keyword: [] },
    })
    edges.push({ from: app, to: `role:${i % 5}`, rel: 'IS' })
    for (const kind of ['organisation', 'item', 'item', 'file']) {
      const id = `${kind}:${i}:${nodes.length}`
      nodes.push({ id, type: kind, label: id })
      edges.push({ from: id, to: app, rel: 'LINK' })
    }
  }
  for (let f = 0; f < 400; f++) nodes.push({ id: `loose:${f}`, type: 'file', label: `loose ${f}` })
  return { nodes, edges }
}

const canFold = (n: ViewNode) => n.type !== 'application' && n.type !== 'role'

/**
 * A fixed piece of work of the layout's own kind, timed to say how fast this
 * machine is right now: 20,000 string keys into a map, sorted, and looked up.
 */
function yardstick(): number {
  const started = performance.now()
  const seen = new Map<string, number>()
  for (let i = 0; i < 20_000; i++) seen.set(`item:${(i * 7919) % 20_000}:${i}`, i)
  const keys = [...seen.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  let sum = 0
  for (const key of keys) sum += seen.get(key) ?? 0
  expect(sum).toBe((20_000 * 19_999) / 2)
  return performance.now() - started
}

/**
 * What `yardstick` takes on the machine the 50 ms was promised on: 10.8 to
 * 11.2 ms there, uninstrumented, rounded up so an ordinary run on that machine
 * is held to the limit exactly as written. The layout itself costs about 1.25
 * yardsticks — measured plain, under coverage, and throttled to a sixth of the
 * speed — which is why one number can stand for the machine.
 */
const YARDSTICK_MS = 12

/** How many times slower than that machine this one is — never less than 1. */
const slowdown = (measured: number) => Math.max(1, measured / YARDSTICK_MS)

describe('performance of the overview', () => {
  it('folds and lays out 10,000 records in under 50 ms', () => {
    const g = bigStore()
    expect(g.nodes.length).toBeGreaterThanOrEqual(10_000)
    let best = Infinity
    let machine = Infinity
    for (let run = 0; run < 5; run++) {
      // Timed in the same round as the layout, so both see the same machine.
      machine = Math.min(machine, yardstick())
      // A fresh graph object each run, so the adjacency cache is not what is timed.
      const fresh: ViewGraph = { nodes: [...g.nodes], edges: [...g.edges] }
      const started = performance.now()
      const folding = foldLeaves(fresh, { canFold })
      clusterLayout(fresh, { by: 'stage', width: 960, height: 620, folding })
      best = Math.min(best, performance.now() - started)
    }
    expect(best).toBeLessThan(50 * slowdown(machine))
  })

  it('focuses a hub of 2,100 applications without drawing them all', () => {
    const g = bigStore()
    const machine = Math.min(yardstick(), yardstick(), yardstick())
    const started = performance.now()
    const F = focusLayout(g, 'role:0', { width: 960, height: 620 })
    expect(performance.now() - started).toBeLessThan(100 * slowdown(machine))
    expect(F.positions.size).toBeLessThanOrEqual(360)
    // A hub opens on its first neighbours and one "+N more" item for the rest.
    expect(F.more.get('@more:role:0')?.ids.length).toBeGreaterThan(300)
  })
})
