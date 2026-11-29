/**
 * L3 — the handful of domain facts more than one tool module needs.
 *
 * Not a grab-bag: everything here is something two tool modules would otherwise
 * have spelled twice, and every one of those pairs is a place the app has
 * already drifted once. `guessRoleTag` lived inside `useScout` and was therefore
 * unreachable from the applications form; the stage labels were re-derived from
 * `STAGES` in four components; and "what counts as the application form's own
 * deadline" was written in a `components/` module that a domain write had to
 * reach up into.
 *
 * Time enters through `ctx.now` (D26). Nothing here reads a clock of its own.
 */

import { daysBetween } from '../core/dates'
import type { ISODate, NodeId, RoleTag, StoredNode, Urgency } from '../core/model'
import type { GraphSnapshot } from '../core/snapshot'
import type { ToolContext } from './tool'

/**
 * What each stage is called, re-exported and not redeclared.
 *
 * `kg/core/model.ts` owns it as a `Record<Stage, string>` annotation on an
 * object literal beside `STAGE_VALUES`, which is the only spelling where a
 * missing stage is a compile error. There were five copies of this lookup, each
 * built as `Object.fromEntries(STAGES.map(…)) as Record<Stage, string>` — and
 * the `as` turns "a missing stage is a compile error" into "a missing stage
 * renders `undefined`" in a chip, a toast and an aria-label. The one here was
 * the fifth.
 *
 * The re-export is now only a convenience for tool modules that already import
 * this file: it used to be load-bearing, because the map lived in `@/data/seed`
 * and `kg/react/use-applications.ts` may not import a fixture. That hook reads
 * `core/model.ts` directly now.
 */
export { STAGE_LABEL } from '../core/model'

/*
 * The unions a tool schema is built from are NOT here any more.
 *
 * `STAGE_IDS`, `TIMELINE_KINDS` and `URGENCIES` lived in this file as fresh
 * literals guarded by `satisfies` — which does not guard this. `['a','b'] as
 * const satisfies readonly Kind[]` asserts every element IS a Kind and says
 * nothing about every Kind being present, so a SHORTER list still compiles.
 * That split the model in half across two layers: `core/validate.ts` imports
 * `TIMELINE_KIND_VALUES` and so accepted a newly-added kind off disk, while
 * `s.enum(TIMELINE_KINDS)` refused to create or update it — the record loaded,
 * rendered, and could not be written by the tool that owns it. Journal replay
 * bypasses schemas, so undo put it back too: a value in the graph that no tool
 * could produce.
 *
 * `STAGE_IDS` was worse. It was `STAGES.map((s) => s.id) as readonly Stage[]` —
 * the schema for a persisted field, derived from the demo fixtures through a
 * cast that erased the only check that would have caught a gap.
 *
 * So every tool module imports `STAGE_VALUES`, `TIMELINE_KIND_VALUES`,
 * `URGENCY_VALUES` and the rest from `kg/core/model` directly, and the import
 * line says where the truth is. Where a tool genuinely needs a subset, spell it
 * as a filter over the const, never as a second list.
 * `tools.test.ts`'s "every value the model declares" case is what keeps this
 * from being re-derived by hand the next time.
 */

/**
 * The calendar day the user is standing in, from the transaction's instant.
 *
 * Defined in `core/project.ts` and re-exported here, which is where the eight
 * tool call sites below already look for it. It went down a layer when
 * `repo/seed.ts` needed it and could not import `tools`; the re-export is what
 * kept that from being a rename across eight files.
 */
export { dayOf } from '../core/project'

/**
 * Every write counts as activity.
 *
 * This replaces `daysAgo: 0`, which `useApplications.update` spread into every
 * patch (in the removed `store-context.ts`). An edit that left the timestamp alone sank the
 * row the user had just touched to the bottom of the recent feed, which is the
 * default sort on two screens.
 */
export function touch(ctx: ToolContext, id: NodeId, lastAction: string): void {
  ctx.tx.patch<'application'>(id, { lastAction, lastActionAt: ctx.now })
}

/**
 * Everything a save of the application form can change, as one comparable
 * string: the props, the employer, the keywords, and the deadline it owns.
 *
 * Read before and after the write, so `application.update` touches only when
 * something moved. Touching unconditionally stamped `lastActionAt`, which made
 * Save on an untouched form a real change — it took an undo slot and floated
 * the row to the top of a list sorted by that field.
 *
 * Keys sorted, because `tx.patch` rebuilds props by spreading and a key that
 * was deleted and put back moves.
 */
export function formStateOf(m: GraphSnapshot, appId: NodeId): string {
  const sorted = (_key: string, value: unknown): unknown =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : value
  return JSON.stringify(
    {
      props: m.node(appId, 'application')?.props,
      org: m.out(appId, 'AT').map((e) => e.to),
      keywords: m
        .in(appId, 'TAGS')
        .map((e) => e.from)
        .sort(),
      deadline: applicationDeadlineOf(m, appId)?.props,
    },
    sorted,
  )
}

/**
 * Spreads a key only when there is a value for it.
 *
 * `...(x === undefined ? {} : { note: x })` reads the same and does not compile
 * when `x` is a call rather than a variable: TypeScript narrows a property
 * access across the ternary but not a function result, so the second mention is
 * still `string | undefined` and `exactOptionalPropertyTypes` rejects it. Doing
 * it here also means a props object can never gain an explicit `undefined`,
 * which is the round-trip bug D21 names.
 */
export function opt<K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } {
  return (value === undefined ? {} : { [key]: value }) as { [P in K]?: V }
}

/* --------------------------------- text ----------------------------------- */

/**
 * A blank string clears the field rather than storing one.
 *
 * The form hands back `form.location.trim() || undefined`, and under
 * `exactOptionalPropertyTypes` an explicit `undefined` cannot cross a parsed
 * schema at all — `s.optional` drops the key. So emptiness arrives as `''`, and
 * the difference between "left blank" and "cleared" is settled here, once,
 * rather than in each of the nine fields.
 *
 * Once for the registry, too. It was written out in `application-fields.ts`,
 * `timeline.ts` and `vault-shared.ts`, and the profile tools imported the
 * application form's copy for a rule that has nothing to do with applications.
 */
export const cleared = (value: string | undefined) =>
  value === undefined ? undefined : value.trim() || undefined

/**
 * One line of at most `max` characters — `clamp` in `core/text.ts`, which is
 * where the arithmetic lives now that core's board reader needs it too.
 * Re-exported under the name the tools already import it by.
 */
export { clamp } from '../core/text'

/* -------------------------------- naming ---------------------------------- */

/*
 * What to call a record, once — for both layers.
 *
 * The rule existed in three copies: `labelOf` in `agent/records.ts`, `nameOf`
 * here — whose comment said it was a copy "kept here because tools may not
 * import from the agent layer" — and a third private `nameOf` in
 * `agent/pipelines.ts`. The layer rule only runs one way: the agent layer may
 * import this file and already did, for `displayOf`. So the one implementation
 * is here and the agent's two are callers of it.
 *
 * The copies had also drifted, which is the reason to do it rather than a
 * tidy-up. `displayOf` called an application 'Rice — Assistant professor' in
 * every `application.*` toast and on every proposal card; `nameOf` called the
 * same record 'Assistant professor — Rice' in the three tagging toasts, while
 * its comment claimed "`displayOf` says the same".
 *
 * TWO READERS, TWO SPELLINGS — on purpose.
 *
 * A PERSON is shown the employer first: `displayOf` / `givenName` / `nameOf`.
 * It is the order of the calendar titles (`application-fields.ts`), the
 * journal and the proposal queue, and web and mobile assert it in their own
 * tests. The tagging toasts were the outlier and now read the same.
 *
 * A MODEL reads the role first: `recordLabel`, the `label` on every record a
 * read returns. Left as it was deliberately. `queries.test.ts` and
 * `record-query.test.ts` pin that order, `memory.list` groups by it, and the
 * benchmark's probes were recorded against it — turning it round would change
 * what every model is shown for a rule no person ever sees. The two orders now
 * sit a screen apart in one file, which is what was missing: nothing said the
 * difference was a choice.
 */

export function orgNameOf(m: GraphSnapshot, appId: NodeId): string {
  return m.one(appId, 'AT', 'organisation')?.props.name ?? ''
}

/**
 * The one human-readable field, per type, in the order worth trying.
 *
 * A list rather than a switch over a dozen types, so a new record type is
 * legible for free: every one that has a name at all carries it as `name`,
 * `title` or `role`. No type carries two of the first two, so their order
 * decides nothing today — one copy tried `title` first and nobody could have
 * told.
 */
const NAME_KEYS = ['name', 'title', 'role'] as const

/**
 * The field a person would call this record's name, or `''` when it has none.
 *
 * Blank counts as none. Two of the three copies tested `length > 0` and would
 * have named a record by a run of spaces; the third trimmed first, and that is
 * the reading kept — a name nobody can see is not a name.
 *
 * Its OWN field only: an application's is its role, which says little alone.
 * `displayOf` and `recordLabel` are the two ways the employer joins it.
 */
function ownName(node: StoredNode): string {
  const props = node.props as Record<string, unknown>
  for (const key of NAME_KEYS) {
    const value = props[key]
    if (typeof value === 'string' && value.trim().length > 0) return value
  }
  return ''
}

/** The last resort. Most types have one, and where they do it is never nothing. */
function slugOf(node: StoredNode): string {
  const slug = (node.props as Record<string, unknown>)['slug']
  return typeof slug === 'string' ? slug : ''
}

/**
 * 'Rice — Assistant professor', or just 'Rice'.
 *
 * Only the employer is required, and a posting promoted from a URL that names no
 * job arrives with the role blank. Interpolating regardless left a dangling
 * separator on the end of the name — punctuation promising a second half that is
 * not there.
 *
 * The other half is guarded the same way, which is the one thing the copy in
 * `nameOf` had that this did not: with no employer to name, this is the role
 * alone and never ' — Assistant professor'. The employer is an EDGE, so "no
 * employer" is what an application whose `AT` edge is gone looks like.
 *
 * Application-only: `''` for every other type. `nameOf` is the general one.
 */
export function displayOf(m: GraphSnapshot, appId: NodeId): string {
  const app = m.node(appId, 'application')
  if (!app) return ''
  const org = orgNameOf(m, appId)
  if (!app.props.role.trim()) return org
  return org ? `${org} — ${app.props.role}` : app.props.role
}

/**
 * What a record is called where a PERSON reads it, or `''` when it has no name
 * of its own to give.
 *
 * An application answers with `displayOf`, so a toast, a journal row and the
 * proposal card that preceded them name one application identically. No slug:
 * a card that read "Edit note · note-3f9a" would be naming the record by its
 * plumbing — `agent/pipelines.ts` falls back to the bare verb instead.
 */
export function givenName(m: GraphSnapshot, id: NodeId): string {
  const node = m.node(id)
  if (!node) return ''
  return node.type === 'application' ? displayOf(m, id) : ownName(node)
}

/**
 * What to call ANY record, for an announcement that has to name one.
 *
 * `displayOf` is application-only — it returns `''` for every other type,
 * which is a silent empty description when used on a thread or a keyword. This
 * is the general one: `givenName`, then the slug as the last resort, which is
 * never nothing. `''` only for an id that is not in the store.
 */
export function nameOf(m: GraphSnapshot, id: NodeId): string {
  const node = m.node(id)
  if (!node) return ''
  return givenName(m, id) || slugOf(node)
}

/**
 * What a record is called where a MODEL reads it: the `label` on every row.
 *
 * Never empty — the slug, then the id, stand in for a record with no name.
 *
 * An application's role means little without the organisation — "Assistant
 * professor" is four of the twelve seeded records. The org is one hop away and
 * is what a person would have said. Role FIRST here; the note at the top of
 * this section says why that is not the order a person is shown.
 */
export function recordLabel(node: StoredNode, m: GraphSnapshot): string {
  const label = ownName(node) || slugOf(node) || node.id
  if (node.type !== 'application') return label
  const org = m.one(node.id, 'AT', 'organisation')
  return org ? `${label} — ${org.props.name}` : label
}

/**
 * The names of a batch of new records, for the line under its announcement.
 *
 * The first three and a count of the rest: a toast for ten files that lists
 * all ten is a paragraph nobody reads, and one that lists none says nothing
 * about which ten.
 */
export function namesOf(records: readonly { readonly name: string }[]): string {
  const shown = records.slice(0, 3).map((r) => r.name.trim())
  const rest = records.length - shown.length
  return rest > 0 ? `${shown.join(', ')} and ${rest} more` : shown.join(', ')
}

/* ------------------------------- deadlines -------------------------------- */

/** What the seed's application deadlines say, and what `application.*` writes. */
export const DEADLINE_DETAIL = 'Application deadline'

/**
 * The one dated item the application form owns.
 *
 * Three conditions, and the last two are each a measured bug rather than
 * defensiveness.
 *
 * KIND AND DETAIL. Told apart from every other `kind: 'deadline'` on the same
 * application by the detail line. Baylor's only deadline is its offer-response
 * date — matching on kind alone would let the form's date field move, or clear,
 * a decision deadline nobody touched. The match is a PREFIX because the seed's
 * deadlines carry an authored suffix (`'Application deadline · 3 reference
 * letters required'`) and go into the graph verbatim through `repo/seed.ts`;
 * requiring equality would make the form mint a second deadline on the first
 * edit of any demo application.
 *
 * ABOUT EXACTLY ONE APPLICATION. `ABOUT` was `fromCardinality: 'one'` when the
 * two lines above were written, so "every other deadline on the same
 * application" was the whole space. It is `'many'` now — a reference deadline
 * covering three jobs is the case it was widened FOR — and a shared item is
 * about this application without being the form's. Measured: two applications
 * created with no date, then one reference deadline about both with a detail
 * beginning 'Application deadline', then a date typed into each form.
 * `syncDeadline` found the shared item twice, moved it twice, and ended with
 * BOTH applications reporting the second date, no deadline of their own, and
 * the user's reference item destroyed. The form always writes
 * `applicationIds: [id]`, so an item about anything else is never the one it
 * owns.
 *
 * EXACT SENTINEL FIRST. `application-fields.ts` writes the detail as exactly
 * `DEADLINE_DETAIL`; only the seed and the user produce the prefixed form. Among
 * candidates, `find` returned whichever `many` yielded first, which is
 * edge-insertion order and NOT stable: measured, deleting the form's own
 * deadline and pressing undo re-inserts its ABOUT edge at the end, after a
 * user's own 'Application deadline · chase the letter' item — and from then on
 * the application reported the user's date as its deadline. Ranking the exact
 * match ahead makes the answer independent of the order edges happen to be
 * indexed in.
 *
 * What this still cannot settle: a single-application item the USER wrote whose
 * detail begins with the sentinel, when the form has no item of its own. It is
 * indistinguishable from a seeded deadline in the graph, and the sentinel's
 * contract says such an item IS the application's deadline — so the form adopts
 * it rather than minting a second. That is the design, not an oversight.
 */
export function applicationDeadlineOf(m: GraphSnapshot, appId: NodeId) {
  const owned = m
    .many(appId, 'ABOUT', 'in', 'timelineItem')
    .filter(
      (i) =>
        i.props.kind === 'deadline' &&
        (i.props.detail ?? '').startsWith(DEADLINE_DETAIL) &&
        m.out(i.id, 'ABOUT').length === 1,
    )
  return owned.find((i) => i.props.detail === DEADLINE_DETAIL) ?? owned[0]
}

export function deadlineUrgency(from: ISODate, date: ISODate): Urgency {
  const days = daysBetween(from, date)
  if (days <= 7) return 'red'
  if (days <= 21) return 'amber'
  return 'gray'
}

/* -------------------------------- guessing -------------------------------- */

/**
 * Best guess from a posting's own wording, checked most specific first so
 * "Assistant professor, data science" does not come back as a Researcher.
 *
 * A guess, offered as a default that the user can correct — never a value a tool
 * writes without one of them having had the chance to see it.
 */
export function guessRoleTag(text: string): RoleTag {
  const t = text.toLowerCase()
  if (t.includes('lecturer')) return 'Lecturer'
  if (t.includes('postdoc')) return 'Postdoc'
  if (t.includes('professor')) return 'Assistant Professor'
  if (t.includes('scientist') || t.includes('research')) return 'Researcher'
  return 'ML Engineer'
}
