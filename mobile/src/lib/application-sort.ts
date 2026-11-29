/**
 * How the Applications list orders its rows, out where it can be run.
 *
 * It was four lines inside the `rows` memo in `ApplicationsScreen.tsx`, and it
 * had been wrong there for as long as the toolbar has had a direction control:
 * `dir` was drawn on the icon and read out in the menu, and never reached the
 * comparator OR the memo's dependency list. Tapping "Oldest first" changed the
 * arrow, changed the sentence under it, and left every row exactly where it was.
 * That is not a bug a screen test would have caught first — nothing renders in
 * this app's suite (D20) — so the rule moved here, which is the only place it
 * can be checked at all.
 *
 * The web app stated the same rule in `components/applications/list-query.ts`
 * and stated it correctly. The COMPARATOR is shared now: it is
 * `compareApplications` in `@jojo/service/core/application-sort`, which both
 * apps re-export, and the HERMES note about `localeCompare` went there with it.
 * The rest of web's module is deliberately not shared yet: it carries the
 * search, the counts and the empty-reason wording as well, and web's search
 * joins fields while this screen's `matchesQuery` folds accents and does not.
 * Sharing the sort alone is what is honest to share today.
 *
 * What stays here is the shape this screen calls it in — a key and a direction
 * held as two pieces of state — and the copy that keeps the pool intact.
 */

import { compareApplications } from '@jojo/service/core/application-sort'
import type { ApplicationSort } from '@jojo/service/core/application-sort'
import type { Application } from '@jojo/service/core/model'

export type SortKey = ApplicationSort['key']
export type SortDir = ApplicationSort['dir']

/**
 * Core's comparator, under the name this module always exported.
 *
 * ONE signature now — `compareApplications({ key, dir })`, the web's — where
 * this file used to take `(key, dir)`. Nothing outside this file called the
 * old one; `sortApplications` below is what the screen imports, and it still
 * takes the two apart.
 */
export { compareApplications }

/** The rows, sorted. A copy: `sort` mutates, and the pool is shared with the board. */
export function sortApplications(
  pool: readonly Application[],
  key: SortKey,
  dir: SortDir,
): Application[] {
  return [...pool].sort(compareApplications({ key, dir }))
}
