/**
 * L1 — how a list of applications is ordered, once, for both apps.
 *
 * The comparator had two copies with two signatures: `compareApplications(sort)`
 * in the web's `components/applications/list-query.ts` and
 * `compareApplications(key, dir)` in the phone's `lib/application-sort.ts`.
 * Both headers named the service layer as where it should end up, and the
 * phone's said why only the sort: the web module also carries the search, the
 * counts and the empty-reason wording, and its search joins fields where the
 * phone's folds accents — those two are not the same rule and are not here.
 *
 * The two bodies were compared case by case before this was written, and
 * agreed on all of them, so this is one rule moved rather than two reconciled:
 *
 *  - `daysAgo` is numeric, smallest first ascending — the most recent action;
 *  - `stage` is pipeline order (`STAGE_VALUES`), not the alphabet;
 *  - `role` is the row's DISPLAY name through a bare `localeCompare` — no
 *    locale argument in either app, so the runtime's default collation;
 *  - direction multiplies the result, for every key;
 *  - NO tie-break in either: two rows that compare equal keep the order they
 *    arrived in (`Array.prototype.sort` is stable), so the caller's pool order
 *    is the second key.
 *
 * Both apps re-export this from the module they already imported it from, so
 * no call site moved.
 *
 * HERMES NOTE, carried from both of those files: `localeCompare` without full
 * ICU does not throw, it silently sorts differently. A name order that
 * disagrees between the phone and the browser on the same records is the
 * failure nobody reports. Sharing the comparator makes the CODE the same on
 * both; it cannot make the collation under it the same.
 */

import { STAGE_VALUES, displayName } from './model'
import type { Application, Stage } from './model'

/**
 * A sort key and a direction — the three columns a list header offers.
 *
 * Spelled out rather than imported from the web's `lib/links`, which owns the
 * URL codec for the same three strings: that module pulls in react-router, and
 * nothing under `kg` may know an app has routes. The strings have to match, and
 * they are three strings.
 */
export type ApplicationSort = { key: 'daysAgo' | 'stage' | 'role'; dir: 'asc' | 'desc' }

/**
 * Position in the funnel. -1 for a stage the model does not list — which is
 * what the `STAGES.findIndex` in both apps' copies returned, and `STAGES` is
 * `STAGE_VALUES` mapped, so the order is the same one.
 */
const stageRank = (stage: Stage) => STAGE_VALUES.indexOf(stage)

/**
 * The comparator for one key in one direction.
 *
 * Direction is a factor on the result rather than a branch per key, because a
 * branch per key is three chances to forget one — and forgetting one is the
 * shape the phone's original bug had, at the scale of all three: `dir` was
 * drawn on the toolbar and never reached the comparator.
 */
export function compareApplications(sort: ApplicationSort) {
  const sign = sort.dir === 'asc' ? 1 : -1

  return (a: Application, b: Application) => {
    if (sort.key === 'daysAgo') return (a.daysAgo - b.daysAgo) * sign
    if (sort.key === 'stage') return (stageRank(a.stage) - stageRank(b.stage)) * sign
    // 'role' sorts by the record's display name — employer first, then role —
    // because that is the column's text, and sorting a column by something
    // other than what it prints is the sort nobody trusts twice.
    return displayName(a).localeCompare(displayName(b)) * sign
  }
}
