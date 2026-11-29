/**
 * L1 — when a pipeline's next round is due, and when it has earned the offer to
 * switch itself off.
 *
 * WHY THIS IS ITS OWN MODULE. These rules were the last two sections of
 * `proposal.ts`, a file whose header says it answers "may it, and is it new".
 * Cadence is neither: it says nothing about what a pipeline may write, and the
 * things that read it are the runner's tick (`react/use-pipelines.ts`) and the
 * two schedule pickers, none of which wanted the allowlists that came with the
 * import.
 *
 * The same constraint holds here as there. No clock and no timer: every
 * function takes its instants as arguments, because a scheduler that reads
 * "now" for itself is one no test can drive.
 */

import type { Instant } from './model'

/* --------------------------------- idling --------------------------------- */

/**
 * How many empty rounds before a pipeline offers to switch itself off.
 *
 * Two, not one. A single empty round is the normal state of a healthy pipeline
 * — the graph was already tidy this morning — and offering to shut down every
 * time nothing happened would train the user to dismiss the prompt. Two in a
 * row, with a model call between them, is weak evidence that there is nothing
 * left rather than nothing right now.
 */
export const IDLE_ROUNDS_BEFORE_SHUTDOWN = 2

/**
 * Should the user be asked whether to switch this pipeline off?
 *
 * Pending work counts as work even if the last round found nothing new: a queue
 * the user has not answered yet is the opposite of "nothing left to do", and
 * asking to shut down while five cards sit unanswered reads as the app giving
 * up on its own suggestions.
 */
export function shouldOfferShutdown(idleRounds: number, pending: number): boolean {
  return pending === 0 && idleRounds >= IDLE_ROUNDS_BEFORE_SHUTDOWN
}

/* -------------------------------- scheduling ------------------------------ */

/**
 * The three cadences a pipeline can be set to.
 *
 * Here rather than in each app's dialog, which is where the list lived twice
 * with nothing keeping the copies in step — and where `frequencyOf` existed on
 * both platforms specifically to cope with a stored value that matched neither
 * copy. One list, and a parser that still tolerates whatever is already stored.
 */
export const PIPELINE_SCHEDULES = ['hourly', 'daily', 'weekly'] as const

export type PipelineSchedule = (typeof PIPELINE_SCHEDULES)[number]

const HOUR = 60 * 60 * 1000

const INTERVAL: { readonly [S in PipelineSchedule]: number } = {
  hourly: HOUR,
  daily: 24 * HOUR,
  weekly: 7 * 24 * HOUR,
}

/** Whatever is stored, read as one of the three. Anything else is daily. */
export function scheduleOf(stored: string): PipelineSchedule {
  const folded = stored.trim().toLowerCase()
  return (PIPELINE_SCHEDULES as readonly string[]).includes(folded)
    ? (folded as PipelineSchedule)
    : 'daily'
}

export function intervalMs(stored: string): number {
  return INTERVAL[scheduleOf(stored)]
}

/**
 * The pause between rounds while a pipeline still has work to do.
 *
 * A pipeline that is finding things should keep going — "switch it on and it
 * works through the backlog" is what the toggle promises — so the schedule does
 * NOT apply until the work runs out. This is the floor that keeps "keep going"
 * from meaning "hammer the model": a round is a whole conversation and takes
 * seconds, so five is a pause between rounds rather than a rate limit.
 */
export const WORKING_GAP_MS = 5_000

/**
 * Is this pipeline's next round due?
 *
 * Three cases, and the middle one is the whole design:
 *
 *   1. Never run — due now. That is what makes switching a pipeline on feel
 *      like switching it on rather than like scheduling it.
 *   2. Still finding things, or not yet finished proving it has run out — due
 *      after `WORKING_GAP_MS`. The `schedule` is deliberately ignored here. A
 *      daily pipeline that found six things this morning has no business
 *      waiting until tomorrow to look for a seventh, and waiting would also put
 *      the second empty round — the one that decides whether to offer to shut
 *      down — a full day after the first, which is not a question anybody would
 *      connect to an answer.
 *   3. Proven idle — the schedule takes over. This is the state a pipeline
 *      spends most of its life in, and it is the one `schedule` was written
 *      for: how often to come back and check.
 *
 * Takes the instants rather than reading a clock, because this is L1 and a test
 * that cannot control "now" cannot test a scheduler at all.
 */
export function isDue(
  stored: string,
  lastRunAt: Instant | undefined,
  now: Instant,
  idleRounds = 0,
): boolean {
  if (lastRunAt === undefined) return true
  const last = Date.parse(lastRunAt)
  const at = Date.parse(now)
  if (Number.isNaN(last) || Number.isNaN(at)) return true
  const wait = idleRounds >= IDLE_ROUNDS_BEFORE_SHUTDOWN ? intervalMs(stored) : WORKING_GAP_MS
  return at - last >= wait
}
