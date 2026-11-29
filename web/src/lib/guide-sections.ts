/**
 * The Guide's sections, as data: the ids the overview page and the "Every
 * screen" page are cut into, in the order each is rendered.
 *
 * Under `lib` because the Guide is not their only reader. The search palette
 * (`lib/search-places.ts`) lists every section as a place to jump to, and it
 * read these out of `components/guide/overview/sections.ts` and
 * `components/guide/screens/sections.ts` — a `lib` module importing a feature
 * folder, which `scripts/check-lib-imports.mjs` now refuses. The two lists
 * moved here whole, and the Guide's pages import them from here. It is the
 * arrangement the Guide's PAGES already had: `GUIDE_PAGES` is declared in
 * `lib/links.ts` and `components/guide/pages.ts` reads it.
 *
 * Ids only, no words. Each label is a catalog key built from the id where the
 * list is drawn — `guide:overview.sections.<id>` and
 * `guide:screens.sections.<id>` — so nothing here freezes a language at import.
 */

/**
 * The sections of the overview page, in the order they are rendered.
 *
 * The labels are shorter than the headings they land on, for the same reason
 * the rail's pills are shorter than the pages' titles: this is a control, and a
 * control that wraps to three lines has stopped being one.
 *
 * A hand-written contents list on a page this long fails the same way every
 * time — someone renames a section, the anchor above it goes on pointing at a
 * fragment that no longer exists, and the page looks broken rather than stale.
 * `SCREEN_IDS` below states the same rule for page two.
 *
 * Each label is the catalog key `guide:overview.sections.<id>`, translated
 * where the list is rendered rather than here.
 */
export const OVERVIEW_SECTIONS = [
  { id: 'application' },
  { id: 'dates' },
  { id: 'vault' },
  { id: 'profile' },
  { id: 'keys' },
  { id: 'keywords' },
  { id: 'graph' },
  { id: 'data' },
  { id: 'ladder' },
] as const

/**
 * The thirteen sections of "Every screen", declared once.
 *
 * The ids are read twice — by the jump list at the top and by the `id` on each
 * panel — so they come from one object rather than being typed out in both
 * places. A hand-written contents list on a page this long fails the same way
 * every time: someone renames a section and the anchor above it goes on
 * pointing at a fragment that no longer exists, which scrolls nowhere and looks
 * like a broken page rather than a stale link.
 *
 * The page's panels import this as `S`, the name it had in
 * `screens/sections.ts`.
 */
export const SCREEN_IDS = {
  doors: 'doors',
  dashboard: 'dashboard',
  applications: 'applications',
  calendar: 'calendar',
  vault: 'vault',
  scout: 'scout',
  statistics: 'statistics',
  graph: 'graph',
  transfer: 'transfer',
  profile: 'profile',
  assistant: 'assistant',
  settings: 'settings',
  guide: 'guide',
} as const

/** The jump list, in page order. Each label is `guide:screens.sections.<id>`. */
export const SCREENS_SECTIONS: readonly { id: string }[] = [
  { id: SCREEN_IDS.doors },
  { id: SCREEN_IDS.dashboard },
  { id: SCREEN_IDS.applications },
  { id: SCREEN_IDS.calendar },
  { id: SCREEN_IDS.vault },
  { id: SCREEN_IDS.scout },
  { id: SCREEN_IDS.statistics },
  { id: SCREEN_IDS.graph },
  { id: SCREEN_IDS.transfer },
  { id: SCREEN_IDS.profile },
  { id: SCREEN_IDS.assistant },
  { id: SCREEN_IDS.settings },
  { id: SCREEN_IDS.guide },
]
