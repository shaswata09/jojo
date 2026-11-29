/**
 * How a stage LOOKS on the web: one Tailwind class per stage, and the stage
 * list with that class on each entry.
 *
 * The web-only half of a shared vocabulary, beside `timeline-visuals.ts`, which
 * is the same split for dated items. The half that is a rule — the six stages,
 * their order and what each is called — is `STAGE_VALUES`, `STAGE_LABEL` and
 * the portable `STAGES` in `@jojo/service/core/model`, which the phone reads
 * too. What is here names a renderer, and means nothing to a native view.
 *
 * It was in `web/src/data/seed.ts`, a façade over the service's fixtures
 * package that every other name merely passed through. That file said "no
 * adaptation happening here and none may be added" while holding these two, so
 * it could never be deleted as its own header promised. They moved here on
 * 2026-11-29 and the façade folder went; `service/scripts/check-platform.mjs`
 * points at this file when a Tailwind class turns up in the service package.
 */
import { STAGES as PORTABLE_STAGES, type Stage } from '@jojo/service/core/model'

/**
 * One colour per phase.
 *
 * Draft and Closed both used --text-3, and Submitted and Screening call both
 * --info, so six stages rendered as four colours and the funnel read as though
 * it doubled back. The stage tokens are validated in index.css for contrast
 * against the bar track and for separation under colour-blind simulation.
 *
 * Whole class names, never interpolated: Tailwind scans source text, so
 * `bg-stage-${id}` would compile to no CSS at all.
 *
 * It was in the service package once, and its values are Tailwind class names,
 * which the phone compiles and cannot use — a package that claims to be
 * portable was carrying six strings meaningful only in a browser.
 */
export const STAGE_DOT: Record<Stage, string> = {
  draft: 'bg-stage-draft',
  submitted: 'bg-stage-submitted',
  screen: 'bg-stage-screen',
  interview: 'bg-stage-interview',
  offer: 'bg-stage-offer',
  closed: 'bg-stage-closed',
}

/**
 * The stage list, with the colour web renders it in.
 *
 * The same name as the portable list in `core/model`, on purpose: it is that
 * list with one field added, and every web module that maps over the stages
 * imports this one, so the board column and the stage menu can read `dot` off
 * the entry they are handed. A web module that imports `STAGES` from
 * `core/model` instead gets the portable shape, and the compiler refuses `.dot`
 * on it. The field is a Tailwind class, and the portable list is compiled into
 * React Native where that is six strings of nothing.
 */
export const STAGES: { id: Stage; label: string; dot: string }[] = PORTABLE_STAGES.map((stage) => ({
  ...stage,
  dot: STAGE_DOT[stage.id],
}))
