/**
 * What the Applications list shows of its pool, out where it can be run.
 *
 * `application-sort.ts` is how the rows are ordered; this is which rows there
 * are. The stage chip's filter and the counts beside each chip were two memo
 * bodies in `ApplicationsScreen.tsx`, and with `a.stage === stageFilter`
 * turned into `!==` every test still passed: choosing "Interview" listed
 * everything except the interviews, under a "shown of total" that agreed.
 *
 * The pool itself — role, keyword and search — stays in the screen: it reads
 * the two filter contexts and the language on screen.
 */

import type { Application, Stage } from '@jojo/service/core/model'
import { sortApplications } from '@/lib/application-sort'
import type { SortDir, SortKey } from '@/lib/application-sort'

/** The stage chip's value: one stage, or `'all'` for no narrowing at all. */
export type StageFilter = Stage | 'all'

/**
 * The list's rows: the pool narrowed to the chosen stage, then sorted.
 *
 * `'all'` keeps every record. A copy either way (`sortApplications`), because
 * the board draws from the same pool.
 */
export function listRows(
  pool: readonly Application[],
  stageFilter: StageFilter,
  sort: SortKey,
  dir: SortDir,
): Application[] {
  const filtered = stageFilter === 'all' ? pool : pool.filter((a) => a.stage === stageFilter)
  return sortApplications(filtered, sort, dir)
}

/**
 * How many of the pool sit at each stage — the number on each chip.
 *
 * Over the pool, not over everything and not over the filtered rows: counted
 * before the search they read `All 8` above four rows, and counted after the
 * stage filter every chip but the chosen one would read nothing.
 */
export function stageCountsOf(pool: readonly Application[]): Partial<Record<Stage, number>> {
  const map: Partial<Record<Stage, number>> = {}
  for (const a of pool) map[a.stage] = (map[a.stage] ?? 0) + 1
  return map
}
