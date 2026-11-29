/**
 * L4 — one pipeline round, and what a round leaves behind. No React.
 *
 * `use-pipelines.ts` is the hook: the clock, the scheduler, the lock and the
 * decision to start a round. This is the round it starts. The two were one file
 * for as long as the round was a closure inside the hook, and stayed one after
 * the round was lifted to module level "so it has a test" — which left a file
 * that imports React holding four things that do not: the round runner and its
 * Stop, the log-line rule, and the registry of what each pipeline's board reads
 * listed. A test of any of them loaded the hook to reach them, and
 * `web/src/lib/scout-reading.tsx` imported the scheduler to ask one question
 * of the registry.
 *
 * So they are here, and the rule for this file is the one its tests rely on:
 * nothing in it may import React or anything that does. Whatever only the hook
 * can own — the refs, the setters, the log — arrives through `RoundDeps`.
 *
 * In `kg/react` rather than `kg/agent` because of what it holds, not what it
 * imports: `RoundDeps` is the hook's refs and setters by shape, the round
 * records itself through the tool runtime, and the registry is module state
 * with the lifetime of a page. The sentences a round sends the model are NOT
 * here — `roundPrompt` in `agent/pipelines.ts` owns those.
 */

import type { runAgent } from '../agent/loop'
import type { AgentStep, Cancellation } from '../agent/loop'
import type { LlmTurnFn } from '../agent/loop'
import type { ToolHost } from '../agent/execute'
import { proposingHost, roundPrompt, toolsForKind } from '../agent/pipelines'
import { AUTO_CAPABLE } from '../core/proposal'
import { noAutomatedAccessReason, parseSources, refusedSources } from '../core/board'
import type { Instant, Pipeline, PipelineKind } from '../core/model'
import type { ToolRuntime } from '../tools/runtime'
import { canonicalPostingUrl, postingIdentity } from '../core/posting-url'

/** A line in the action log. What an unattended pipeline leaves behind. */
export type PipelineLogEntry = {
  id: string
  pipelineId: string
  at: Instant
  text: string
  tone: 'applied' | 'suggested' | 'error' | 'note'
}

export const kindOf = (p: Pipeline): PipelineKind => p.kind ?? 'scout'

/** Auto is a property of the pipeline AND of its kind. Both, every time. */
export const isAuto = (p: Pipeline): boolean => p.auto === true && AUTO_CAPABLE[kindOf(p)]

/* ------------------------------- one round --------------------------------- */

/**
 * Stops the round in flight, if there is one.
 *
 * A function rather than two lines at each of its two call sites, because one
 * of those sites is an effect cleanup: `exhaustive-deps` cannot tell a ref
 * holding a cancellation flag from a ref holding a DOM node, and reading
 * `.current` in a cleanup is a real bug for the second kind. Reading it here
 * says which kind this is.
 */
export const abortInFlight = (cancel: RoundDeps['cancel']): void => {
  if (!cancel.current) return
  cancel.current.aborted = true
  // The request and the board scan in flight, not only the loop between steps.
  cancel.current.fire?.()
}

/**
 * A round's Stop: the flag the loop reads, plus listeners for whatever can be
 * cancelled outright — the model request, a document conversion. `fire` is
 * optional so a test can still hand in a bare `{ aborted }`.
 */
export type RoundStop = { aborted: boolean; fire?: () => void }

function roundStop(): RoundStop & Required<Pick<Cancellation, 'onAbort'>> {
  const listeners: (() => void)[] = []
  const stop = {
    aborted: false,
    onAbort: (fn: () => void) => {
      if (stop.aborted) fn()
      else listeners.push(fn)
    },
    fire: () => {
      for (const fn of listeners.splice(0)) fn()
    },
  }
  return stop
}

/** Everything a round needs that only the hook can own. See `runPipelineRound`. */
export type RoundDeps = {
  llm: LlmTurnFn
  /** This round's model call, built on its Stop. See `usePipelines`. */
  llmFor?: (signal: Cancellation) => LlmTurnFn
  /** False while the document index is loading: a twin round waits. See `usePipelines`. */
  documentsReady?: boolean
  host: ToolHost
  runtime: Pick<ToolRuntime, 'run'>
  note: (pipelineId: string, text: string, tone: PipelineLogEntry['tone']) => void
  /** The engine-wide lock. A `useRef` cell, which is a plain `{current}` box. */
  busy: { current: boolean }
  /** The round in flight, so the scheduler's cleanup and the toggle can stop it. */
  cancel: { current: RoundStop | null }
  setRunning: (id: string | null) => void
  setActivity: (text: string | null) => void
  maxSteps?: number
  /**
   * `runAgent`, handed in rather than reached for.
   *
   * The hook is where the decision to start a model round lives (see the
   * header of `use-pipelines.ts`); this is the function that carries it out,
   * and the two things a test has to be able to say about a round — it was
   * stopped, it threw — are things only the agent can say.
   */
  agent: typeof runAgent
  /**
   * Where a round that threw goes, beyond the pipeline's own log.
   *
   * A port rather than an import: this layer may not reach into an app, and the
   * two send it to different places — the phone has Crashlytics and the browser
   * does not. Same shape as `createAgentRuns`.
   */
  onError?: (thrown: unknown) => void
  /** See `usePipelines`. The twin's briefing is built from what can be opened. */
  hasDocument?: (fileId: string) => boolean
}

/**
 * One round, for one pipeline. Takes the lock, releases it whatever happens.
 */
export async function runPipelineRound(pipeline: Pipeline, deps: RoundDeps): Promise<void> {
  const {
    llm,
    host,
    runtime,
    note,
    busy,
    cancel,
    setRunning,
    setActivity,
    maxSteps,
    agent,
    onError,
    hasDocument,
  } = deps
  if (busy.current) return
  const kind = kindOf(pipeline)
  // Told there is no CV when the index simply has not loaded, a twin proposes
  // the wrong work for the whole round. The scheduler skips it; this covers Run now.
  if (kind === 'twin' && deps.documentsReady === false) {
    note(pipeline.id, 'Waiting for your documents to finish loading.', 'note')
    return
  }
  busy.current = true
  setRunning(pipeline.id)
  setActivity(null)

  const auto = isAuto(pipeline)
  const stop = roundStop()
  cancel.current = stop

  /*
   * A board this pipeline names on a site whose terms forbid automated reading
   * (`NO_AUTOMATED_ACCESS`) is left out of the prompt and never read, and the
   * log says so every round — the log is the whole of what an unattended
   * pipeline leaves behind, and a site silently skipped reads as a board with
   * nothing on it. A pipeline stored before the rule existed lands here too:
   * it keeps running on its other boards.
   */
  if (kind === 'scout') {
    for (const site of refusedSources(pipeline.source)) {
      note(pipeline.id, noAutomatedAccessReason(site), 'note')
    }
  }

  // The model's own prose, kept so the proposing host can use the latest of
  // it as a rationale. See `ProposalSink.rationale`.
  let latest = ''

  /*
   * The boards THIS pipeline may open, from the field the person typed.
   *
   * Same `parseSources` call the prompt uses a few lines down, deliberately:
   * the model is told exactly the set it is allowed, so the allowlist and
   * the instructions cannot drift apart. Passed even when empty, because an
   * empty list is a real answer — a pipeline whose `source` is prose has no
   * board to read, and `board.search` says so rather than opening whatever
   * the model came up with instead. See `ToolHost.boards`.
   */
  const withBoards: ToolHost = { ...host, boards: parseSources(pipeline.source) }

  const agentHost = auto
    ? withBoards
    : proposingHost(withBoards, {
        pipelineId: pipeline.id as never,
        kind,
        rationale: () => latest,
      })

  /*
   * `try`/`finally` around the whole round, and the `finally` is the point.
   *
   * `busy` is ONE lock for the WHOLE engine — see "ONE AT A TIME" in the header
   * of `use-pipelines.ts` — and until this wrapper existed a single throw held
   * it forever: the tick loop returned at its first line on every tick, so
   * every pipeline stopped, `runNow` did nothing, and the panel went on showing
   * the pipeline that failed as working. Nothing short of a reload recovered
   * it, and the person saw a feature that had quietly stopped rather than an
   * error.
   *
   * Both awaited things throw. `runAgent` does — `agent-runs.ts` documents the
   * two reachable ones it found, and says the same thing this does: fixing
   * either at its source would not have prevented the next. And
   * `pipeline.run.record` does, because `repo.commit` sits OUTSIDE the `try`
   * inside `runtime.run` and only a `ToolFailure` is turned into a result.
   */
  try {
    const result = await agent({
      host: agentHost,
      llm: deps.llmFor ? deps.llmFor(stop) : llm,
      history: [],
      // Through `host`, not `repo`: it is the seam the agent itself reads
      // the store through, and it is what the hook already hands down.
      prompt: roundPrompt(pipeline, kind, host.memory(), { hasDocument, auto }),
      tools: toolsForKind(kind),
      ...(maxSteps === undefined ? {} : { maxSteps }),
      signal: stop satisfies Cancellation,
      onEvent: (event) => {
        if (event.type === 'note') {
          latest = event.text
          setActivity(event.text)
          return
        }
        if (event.type === 'error') {
          note(pipeline.id, event.reason, 'error')
          return
        }
        if (event.type === 'step') {
          noteBoardListings(pipeline.id, event.step)
          recordStep(pipeline.id, event.step, auto, note)
        }
      },
    })

    // Reads do not count as work. A round that looked at everything and
    // proposed nothing is an idle round, which is the whole point of the
    // counter — a pipeline that keeps reading and never suggesting is exactly
    // the one that should offer to switch itself off.
    const raised = result.steps.filter((s) => s.status === 'done' && s.effect !== 'read').length
    if (result.answer && raised === 0) note(pipeline.id, result.answer, 'note')

    /*
     * A round that was STOPPED is not a round that found nothing.
     *
     * `pipeline.run.record` writes two things — `lastRunAt` and the idle
     * counter — and an abort corrupts both. Aborting is not rare: the tick
     * effect's cleanup fires on every change of `llm` identity, and that
     * identity is rebuilt from the model settings, which Settings saves as the
     * person types. So typing a server name while a pipeline is mid-round used
     * to bump its idle count and push `lastRunAt` forward: the pipeline lost a
     * whole schedule gap it had already waited for, and reached the "switch me
     * off?" offer a round earlier than it had earned. `stopped: 'aborted'` is
     * the loop saying it never got to the end, and it is the one outcome that
     * must leave the pipeline exactly as it found it.
     *
     * The throw path below is the same case for the same reason, and gets it
     * for free by never reaching this line.
     */
    if (result.stopped !== 'aborted') {
      runtime.run('pipeline.run.record', { id: pipeline.id, raised })
    }
  } catch (e) {
    // Written to the log, not only rethrown into nothing. The tick loop drops
    // this promise (`void runRoundRef.current(due)`), so without a line here a
    // round that threw is a pipeline that silently stopped producing anything
    // — and the log is the whole of what an unattended pipeline leaves behind.
    note(
      pipeline.id,
      e instanceof Error && e.message
        ? `That round did not finish: ${e.message}`
        : 'That round did not finish.',
      'error',
    )
    /*
     * AND reported, because catching it here took the only durable record away.
     *
     * The throw used to escape into the dropped promise at
     * `void runRoundRef.current(due)` and reach the app's `unhandledrejection`
     * listener, which writes to the console, to the crash ring the Diagnostics
     * panel reads, and to the one analytics event this app sends. Catching it
     * fixed a real problem — a rejected round left the schedule wedged — and
     * silently traded all three for a `note()` that is capped at two hundred
     * entries and gone on reload.
     *
     * A port rather than an import: this layer may not reach into an app, and
     * the two send it to different places — the phone has Crashlytics and the
     * browser does not. Same shape as `createAgentRuns`.
     */
    onError?.(e)
  } finally {
    busy.current = false
    cancel.current = null
    setRunning(null)
    setActivity(null)
  }
}

/* -------------------------------- the log --------------------------------- */

/** One step, as a log line. Only writes are worth a line. */
function recordStep(
  pipelineId: string,
  step: AgentStep,
  auto: boolean,
  note: (pipelineId: string, text: string, tone: PipelineLogEntry['tone']) => void,
): void {
  if (step.status === 'running') return

  /*
   * Reads leave no line, with one exception, and the exception is the point.
   *
   * `memory.list` and friends are the agent thinking, and a log full of them
   * buries the two lines that matter. Reading a job board is different in kind:
   * it is the pipeline reaching OUT to somebody else's server, which is the one
   * thing on this page a person might reasonably want an account of. A feature
   * whose honesty story is "the log is what an unattended pipeline leaves
   * behind" cannot leave that out.
   */
  if (step.effect === 'read') {
    if (step.name !== 'board.search' || step.status !== 'done') return
    /*
     * Only a read that READ. A refused board — a forbidden site, robots.txt, a
     * bot check, the day's budget — still finishes as a `done` step whose
     * output is `{ ok: false, hint }`, and logging "Read linkedin.com" for it
     * said the opposite of what happened. Its reason reaches the model, and
     * the forbidden sites are logged once per round with theirs.
     */
    if ((step.output as { ok?: unknown } | null | undefined)?.ok !== true) return
    const url = (step.args as { url?: unknown } | null)?.url
    note(pipelineId, `Read ${typeof url === 'string' ? url : 'a job board'}`, 'note')
    return
  }
  if (step.status === 'failed') {
    note(pipelineId, step.detail ?? `${step.title} did not work.`, 'error')
    return
  }
  if (step.status !== 'done') return
  note(
    pipelineId,
    step.announcement?.description
      ? `${step.announcement.title} — ${step.announcement.description}`
      : (step.announcement?.title ?? step.title),
    auto ? 'applied' : 'suggested',
  )
}

/* ------------------------------ board listings ---------------------------- */

/**
 * The posting addresses each pipeline's `board.search` reads listed, this page.
 *
 * What the background reader (web `ScoutReader`) may open on its own. It opens
 * a tab signed in as the person, and a suggestion's address is whatever the
 * model wrote — a prompt-injected listing could make that a webmail inbox. An
 * address a board read actually listed is one the board put there, not the
 * model. Memory, not the graph: after a reload the reader falls back to the
 * pipeline's own board hosts, and anything else waits for Approve.
 */
const listed = new Map<string, Set<string>>()

const listingKey = (url: string): string => postingIdentity(url) ?? canonicalPostingUrl(url)

/** Records what a finished `board.search` listed. Exported for its test. */
export function noteBoardListings(pipelineId: string, step: AgentStep): void {
  if (step.name !== 'board.search' || step.status !== 'done') return
  const postings = (step.output as { postings?: unknown } | null | undefined)?.postings
  if (!Array.isArray(postings)) return
  let seen = listed.get(pipelineId)
  if (seen === undefined) {
    seen = new Set()
    listed.set(pipelineId, seen)
  }
  for (const posting of postings) {
    const url = (posting as { url?: unknown } | null)?.url
    if (typeof url === 'string') seen.add(listingKey(url))
  }
}

/** Whether one of this pipeline's board reads listed `url` this page. */
export function listedByBoard(pipelineId: string, url: string): boolean {
  return listed.get(pipelineId)?.has(listingKey(url)) ?? false
}
