/**
 * L1 — the empty `Profile` and the test for whether one is still empty.
 *
 * Both used to live in `src/data/profile.ts` beside `seedProfile()`, and three
 * modules under `kg/react` — `projections.ts`, `use-profile.ts`, `use-admin.ts`
 * — reached through the `@/data` alias to get them. That alias exists so
 * `repo/seed.ts` and `tools/memory.ts` can read the demo fixtures; it was
 * carrying the model's own default value instead, which is how a layer that is
 * supposed to ship on its own ended up naming a module full of one fictional
 * applicant's details.
 *
 * `data/profile.ts` re-exported both for a while, which kept every app caller
 * importing the blank profile from beside the demo applicant. It keeps
 * `seedProfile()` and exports nothing else now; callers import this file by
 * name, so it is a fixture module in fact as well as in name.
 */

import { DEFAULT_ROLES } from './model'
import type { Profile, ProfileText } from './model'

const BLANK_TEXT: ProfileText = {
  fullName: '',
  position: '',
  location: '',
  email: '',
  website: '',
  scholar: '',
  github: '',
  linkedin: '',
  targetRoles: '',
  regions: '',
}

/**
 * A fresh object on every call rather than an exported constant.
 *
 * The result goes straight into a node's `props` — as the projection's fallback
 * when no profile node exists — and props are patched in place, so a shared
 * object would let one session's edits reach the next reset. That is why this is
 * a function and not a const; it was originally written against a reducer that
 * no longer exists, and the mechanism changed while the hazard did not.
 * `seedProfile()` in `src/data/profile.ts` is a function for the same reason.
 *
 * Both switches start on: an untouched profile filters nothing out, and a scout
 * that silently excluded half the boards would be a setting nobody chose.
 */
export const emptyProfile = (): Profile => ({
  text: { ...BLANK_TEXT },
  matchTerms: [],
  // Seeded even on an empty profile, because `roleTag` is required on every
  // application: a store with no roles in it would open a create form whose
  // one mandatory picker had nothing to pick.
  roles: [...DEFAULT_ROLES],
  includeAcademia: true,
  includeIndustry: true,
})

/**
 * Whether anything has been filled in.
 *
 * The two switches are settings rather than content, so they are not counted:
 * a profile whose fields are all blank is an empty profile no matter which way
 * they point. Read by Settings' "is this store empty" signal and by the
 * Transfer manifest, which must not offer to move a record with nothing in it.
 */
export const profileIsBlank = (profile: Profile) =>
  profile.matchTerms.length === 0 &&
  Object.values(profile.text).every((value) => value.trim() === '')

/**
 * What the profile's two sector switches tell a scout round, as a sentence —
 * or '' when both are on and there is nothing to say.
 *
 * The switches ("Include academia / industry postings") were stored and read
 * by nothing: turning industry off changed no round. The scout's instructions
 * are where a preference about what to PROPOSE can act, so this is appended
 * to them. Both off is said plainly rather than left for the model to infer.
 */
export function sectorRule(p: { includeAcademia: boolean; includeIndustry: boolean }): string {
  if (p.includeAcademia && p.includeIndustry) return ''
  if (!p.includeAcademia && !p.includeIndustry) {
    return 'The person has switched off both academic and industry postings in their profile, so propose nothing this round and say why.'
  }
  return p.includeAcademia
    ? 'Only academic postings are wanted — universities, colleges and research institutes. Leave out jobs at companies.'
    : 'Only industry postings are wanted — jobs at companies. Leave out posts at universities, colleges and research institutes.'
}
