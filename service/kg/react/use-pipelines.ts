/**
 * L4 — usePipelines(): the thing that actually runs a pipeline.
 *
 * Everything below this file is pure or transactional. This is where the two
 * impure facts live: a clock, and the decision to start a model round.
 *
 * WHERE THIS IS MOUNTED, AND WHY IT MATTERS. Above the router, through
 * `pipelines-context.ts` — not from the Job Scout page. Calling it from the page
 * made a pipeline's lifetime that page's lifetime: the cleanup below cleared the
 * interval and aborted the round in flight the moment you navigated away, while
 * the panel went on telling the user they "work while this tab is open". The
 * promise is the correct one; owning the engine above the router is what makes
 * it true.
 *
 * WHAT "RUNS IN THE BACKGROUND" MEANS HERE, EXACTLY. It means "while jojo is
 * open". Neither platform can do better and nothing installed pretends
 * otherwise: the web app has no service worker and a hidden tab's timers are
 * throttled to the point of uselessness; the phone app is bare React Native
 * with no background-task module, and its JavaScript is suspended outright when
 * the app leaves the foreground. So a pipeline is a loop that ticks while the
 * app is running, and every piece of state it needs to resume — when it last
 * ran, how many empty rounds it has had, what it has proposed — is in the
 * graph rather than in this hook. Close the tab mid-round and the round is
 * lost; reopen it and the pipeline picks up from the last thing it committed.
 * The UI says this in words, because a toggle that implies a daemon is a
 * promise the app cannot keep.
 *
 * ONE AT A TIME. `busy` is a ref, not state, and it gates every round. Two
 * pipelines against one local model would interleave two conversations through
 * one context window and halve the speed of both; and two agents proposing at
 * once produce a queue where the user cannot tell which suggestion came from
 * which search. The tick loop is a scheduler with a lock, which is the smallest
 * thing that is correct.
 *
 * WHY A TICKING INTERVAL AND NOT AN EFFECT PER PIPELINE. The obvious version
 * re-runs an effect whose deps include the pipeline list — and the pipeline
 * list changes on every graph write, including the writes the running pipeline
 * is making. That effect would tear down and restart mid-round, forever. So
 * there is one interval, keyed on the model connection alone, and it reads
 * current state off a ref that every render refreshes.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { runAgent } from '../agent/loop'
import type { Cancellation } from '../agent/loop'
import type { LlmTurnFn } from '../agent/loop'
import type { ToolHost } from '../agent/execute'
import { WORKING_GAP_MS, isDue, shouldOfferShutdown } from '../core/pipeline-schedule'
import type { Instant, Pipeline, Proposal } from '../core/model'
import type { ToolResult, ToolRuntime } from '../tools/runtime'
import { useGraph, useKg } from './kg-context'
import { abortInFlight, kindOf, runPipelineRound } from './pipeline-round'
import type { PipelineLogEntry, RoundDeps, RoundStop } from './pipeline-round'
import { useRun } from './use-tool'
import { useToolHost } from './use-tool-host'

/*
 * Re-exported, not moved out from under their importers. These three were
 * declared here until the round got a file of its own (`pipeline-round.ts`),
 * which needs them and may not import this one — it would bring React with it,
 * and the two files would import each other. Both apps' Job Scout screens name
 * `kindOf` and `isAuto` from this module, and it is still the right one for a
 * screen to name.
 */
export { isAuto, kindOf } from './pipeline-round'
export type { PipelineLogEntry } from './pipeline-round'

/** The agent loop, fetched on a pipeline's first round instead of at boot. */
const runAgentWhenNeeded: typeof runAgent = (options) =>
  import('../agent/loop').then((loop) => loop.runAgent(options))

/**
 * How often the scheduler looks at the clock. Not how often a pipeline runs.
 *
 * Matched to `WORKING_GAP_MS`, which is the shortest gap `isDue` can ask for: a
 * tick slower than that would stretch every gap to the tick, and a tick faster
 * would be date comparisons nobody reads. The cadence that matters is the
 * pipeline's own `schedule`, and `isDue` decides when that applies.
 */
const TICK_MS = WORKING_GAP_MS

/** The most log lines kept in memory. Oldest go; this is a session's record. */
const LOG_CAP = 200

export type PipelinesState = {
  pipelines: readonly Pipeline[]
  /** Every proposal, newest last. Filter with `pendingFor`. */
  proposals: readonly Proposal[]
  pendingFor: (pipelineId: string) => readonly Proposal[]
  /** The pipeline mid-round, if any. At most one. */
  running: string | null
  /** What the running pipeline last said about what it is doing. */
  activity: string | null
  log: readonly PipelineLogEntry[]
  /** Set when a pipeline has run out of work and wants to be switched off. */
  shutdownOffer: Pipeline | null
  /** True when no model is reachable, so nothing can run. */
  paused: boolean
  /**
   * Answers yes. Returns the id of the record the approval created — the match
   * or posting a scout suggestion saved — or null when it made none or failed.
   */
  approve: (id: string) => string | null
  /**
   * Answers no. The page kept to read it goes in the same change; the result
   * names it (`changed.deleted`), for an app that holds its bytes elsewhere.
   */
  discard: (id: string) => ToolResult<void>
  approveAll: (pipelineId: string) => void
  sweep: (pipelineId: string) => void
  /**
   * Empties the queue: declines what is pending, clears what is answered.
   * These three hand back the tool's result so a refusal can be said (R38).
   */
  clearAll: () => ToolResult<number>
  setEnabled: (pipeline: Pipeline, enabled: boolean) => ToolResult<unknown>
  setAuto: (pipeline: Pipeline, auto: boolean) => ToolResult<unknown>
  runNow: (pipelineId: string) => void
  acceptShutdown: () => void
  dismissShutdown: () => void
}

/**
 * The pipeline the shutdown modal asks about, or null. See `shutdownOffer` in
 * `usePipelines` for why it is derived; lifted out so a test can hold it.
 */
export function shutdownCandidate(
  pipelines: readonly Pipeline[],
  proposals: readonly Pick<Proposal, 'pipelineId' | 'status'>[],
  running: string | null,
): Pipeline | null {
  if (running !== null) return null
  return (
    pipelines.find(
      (p) =>
        p.enabled &&
        shouldOfferShutdown(
          p.idleRounds ?? 0,
          proposals.filter((q) => q.pipelineId === p.id && q.status === 'pending').length,
        ),
    ) ?? null
  )
}

/*
 * The decisions below this line were lines inside the hook's effect and
 * callbacks, where nothing could run them (D20: no component is ever mounted).
 * Each takes what it needs as arguments — the pipelines, the instant, the tool
 * call — and the hook is the thin call around it. `use-pipelines.test.ts` runs
 * them against a real repository.
 */

/**
 * The pipelines whose next round is due at `at`: switched ON, and past the gap
 * `isDue` asks for.
 *
 * Both halves, every time. `isDue` knows nothing about the switch — it answers
 * for a cadence — so a pipeline the person turned off stays overdue for ever,
 * and without `enabled` here it would go on reading job boards and spending
 * model calls on its schedule.
 */
export function dueAt(pipelines: readonly Pipeline[], at: Instant): Pipeline[] {
  return pipelines.filter((p) => p.enabled && isDue(p.schedule, p.lastRunAt, at, p.idleRounds ?? 0))
}

/**
 * The one pipeline the scheduler starts on this tick, or undefined.
 *
 * Longest-waiting first, not first-in-the-list.
 *
 * `find` was wrong here and the way it was wrong is worth keeping: only
 * one pipeline runs at a time, so taking the first due one every tick
 * meant the first pipeline in the list ran every round and every other
 * one starved forever. With three switched on, two of them never ran at
 * all — which looked exactly like the feature not working, rather than
 * like a scheduler picking badly. A pipeline that has never run sorts
 * first, so a newly created one goes next rather than last.
 */
export function nextDue(
  pipelines: readonly Pipeline[],
  at: Instant,
  documentsReady: boolean,
): Pipeline | undefined {
  return (
    dueAt(pipelines, at)
      // A twin waits for the document index, and is skipped rather than
      // picked: picked, it would win every tick and starve the rest.
      .filter((p) => kindOf(p) !== 'twin' || documentsReady)
      .sort((a, b) => (a.lastRunAt ?? '').localeCompare(b.lastRunAt ?? ''))[0]
  )
}

/** The log with one more line on it, the oldest dropped once it is full. */
export function appendLog(
  log: readonly PipelineLogEntry[],
  entry: PipelineLogEntry,
): readonly PipelineLogEntry[] {
  return log.length >= LOG_CAP ? [...log.slice(1), entry] : [...log, entry]
}

/**
 * The suggestions of ONE pipeline that are still waiting for an answer.
 *
 * What `pendingFor` lists and what Approve all covers — and the web's own
 * Approve all (`web/src/components/scout/use-proposal-actions.ts`) filters the
 * same way, so it can name this instead of spelling it again. Both conditions
 * are the point: without the pipeline, one click approves suggestions the
 * person was not looking at; without the status, it re-answers cards.
 */
export function pendingOf<P extends Pick<Proposal, 'pipelineId' | 'status'>>(
  proposals: readonly P[],
  pipelineId: string,
): P[] {
  return proposals.filter((p) => p.pipelineId === pipelineId && p.status === 'pending')
}

/**
 * Answers yes to one suggestion. The id of the record it made, or null.
 *
 * The failure path writes the reason onto the card in a second commit —
 * see `pipeline.proposal.fail`. It has to be a second one: the approval
 * that failed rolled its own transaction back.
 */
export function approveWith(run: ToolRuntime['run'], id: string): string | null {
  const result = run('pipeline.proposal.approve', { id })
  if (!result.ok) {
    run('pipeline.proposal.fail', {
      id,
      error: result.errors.map((e) => e.message).join('; '),
    })
    return null
  }
  return result.output
}

/**
 * Answers yes to every waiting suggestion of one pipeline.
 *
 * One at a time, not one transaction. They are independent decisions that
 * happen to have been made together, and a batch that rolls back because
 * the fourth card's application was deleted would discard three
 * approvals the user meant. Each is its own journal row and its own undo.
 */
export function approveAllWith(
  run: ToolRuntime['run'],
  proposals: readonly Pick<Proposal, 'id' | 'pipelineId' | 'status'>[],
  pipelineId: string,
): void {
  for (const p of pendingOf(proposals, pipelineId)) approveWith(run, p.id)
}

/**
 * Switches a pipeline on or off, and stops its round when it is the one running.
 *
 * Switching one off mid-round stops the round too; the derived offer
 * falls away on its own, because a disabled pipeline is not a candidate.
 * Only a switch that landed: a refused one left the pipeline running.
 */
export function setEnabledWith(
  deps: { run: ToolRuntime['run']; running: string | null; cancel: RoundDeps['cancel'] },
  pipeline: Pipeline,
  enabled: boolean,
): ToolResult<unknown> {
  const result = deps.run('scout.pipeline.enable.set', { id: pipeline.id, enabled })
  if (result.ok && !enabled && deps.running === pipeline.id) abortInFlight(deps.cancel)
  return result
}

/**
 * "Not yet" to the shutdown question.
 *
 * Dismissing resets the counter, so the same question is not asked again on
 * the very next round. "Not yet" has to mean something for at least one more
 * cycle, or the modal becomes a thing the user learns to click through.
 * `raised: 1` is what resets it: `pipeline.run.record` zeroes the idle count
 * for a round that raised something and adds one for a round that did not.
 */
export function dismissShutdownWith(
  runtime: Pick<ToolRuntime, 'run'>,
  offer: Pipeline | null,
): void {
  if (offer) runtime.run('pipeline.run.record', { id: offer.id, raised: 1 })
}

export function usePipelines({
  llm,
  llmFor,
  maxSteps,
  convert,
  scan,
  onError,
  hasDocument,
  documentsReady = true,
  schedule = true,
}: {
  /** `null` when no model is configured — the whole feature is then paused. */
  llm: LlmTurnFn | null
  /**
   * The model call for ONE round, given that round's Stop — used in place of
   * `llm` when present. Switching a pipeline off, or a settings change, aborts
   * the round in flight; with only `llm` that ended the loop between steps
   * while the HTTP request ran on, holding the engine-wide lock the whole
   * time. An app that can cancel a request hooks `signal.onAbort`.
   */
  llmFor?: (signal: Cancellation) => LlmTurnFn
  maxSteps?: number
  convert?: ToolHost['convert']
  /**
   * Whether a file record has a document behind it, where this platform keeps
   * documents. The twin's briefing lists the unread documents, and on the web
   * the record cannot say whether it has bytes — the blob store can. Absent
   * means the record is believed, which is right on the phone.
   */
  hasDocument?: (fileId: string) => boolean
  /**
   * Whether `hasDocument` can be believed yet. On the web the blob index loads
   * asynchronously and the scheduler ticks on mount, so the first twin round of
   * a session was told there was no CV to read. Twin rounds wait for this;
   * absent means ready, which is right where `hasDocument` is synchronous.
   */
  documentsReady?: boolean
  /**
   * Where a round that threw goes, beyond the pipeline's own log.
   *
   * Optional, and absent means the console only — every existing caller
   * constructed this hook without one.
   */
  onError?: (thrown: unknown) => void
  /**
   * Reads a job board, when this platform can. Absent is a supported state:
   * `board.search` then refuses with a sentence and the scout works from the
   * records instead.
   */
  scan?: ToolHost['scan']
  /**
   * Whether this copy of the hook runs the schedule. Absent means yes.
   *
   * False in a browser tab that is not the elected one: every open tab mounts
   * this hook, and each used to start the same due round, so a round ran once
   * per tab. A tab that does not schedule still answers, switches and runs a
   * round on Run now — only the ticking is left to one tab.
   */
  schedule?: boolean
}): PipelinesState {
  const graph = useGraph()
  const { runtime, projections, now } = useKg()
  const run = useRun()

  const pipelines = projections.pipelines(graph)
  /*
   * Swept rows are storage, not screen. They stay in the graph so the scout can
   * still tell that a job has been offered before (`agent/pipelines.ts`), and
   * they are filtered here — once, at the single place every surface reads
   * proposals from — so no component has to remember the distinction.
   */
  /*
   * Memoised on the graph: a fresh array every render meant `pendingFor`,
   * `shutdownOffer` and the context value all changed every render, so every
   * consumer of `PipelinesContext` re-rendered with them.
   */
  const proposals = useMemo(
    () => projections.proposals(graph).filter((p) => p.swept !== true),
    [graph, projections],
  )

  const [running, setRunning] = useState<string | null>(null)
  const [activity, setActivity] = useState<string | null>(null)
  const [log, setLog] = useState<readonly PipelineLogEntry[]>([])

  /*
   * Current state for the tick loop, refreshed every render.
   *
   * The loop cannot close over `pipelines` — see the header. It reads this.
   */
  const state = useRef({ pipelines, proposals, documentsReady })
  state.current = { pipelines, proposals, documentsReady }

  const busy = useRef(false)
  const cancel = useRef<RoundStop | null>(null)
  const logSeq = useRef(0)

  const note = useCallback(
    (pipelineId: string, text: string, tone: PipelineLogEntry['tone']) => {
      const entry: PipelineLogEntry = {
        id: `log-${String((logSeq.current += 1))}`,
        pipelineId,
        at: now(),
        text,
        tone,
      }
      setLog((prev) => appendLog(prev, entry))
    },
    [now],
  )

  /**
   * The same host `useAgent` hands the assistant, from the one hook that
   * builds it, plus the one capability only a pipeline has: reading a board.
   * This was a second copy of that hook's object literal.
   */
  const host = useToolHost({ convert, scan })

  /* --------------------------------- a round ------------------------------ */

  /*
   * The round itself is `runPipelineRound`, a plain function in
   * `pipeline-round.ts`.
   *
   * Not a tidying. Nothing in this package can render a hook, so for as long as
   * the round was a closure inside one, the `try`/`finally` that keeps the
   * engine-wide lock from being held forever had no test — and an untested
   * `finally` is the kind that gets deleted by the next person who reads the
   * function. The refs are plain `{current}` cells and the setters are plain
   * functions, so handing them over costs nothing.
   */
  const runRound = useCallback(
    async (pipeline: Pipeline) => {
      if (!llm) return
      await runPipelineRound(pipeline, {
        llm,
        ...(llmFor === undefined ? {} : { llmFor }),
        documentsReady: state.current.documentsReady,
        host,
        runtime,
        note,
        busy,
        cancel,
        setRunning,
        setActivity,
        ...(maxSteps === undefined ? {} : { maxSteps }),
        ...(onError === undefined ? {} : { onError }),
        ...(hasDocument === undefined ? {} : { hasDocument }),
        agent: runAgentWhenNeeded,
      })
    },
    [hasDocument, host, llm, llmFor, maxSteps, note, onError, runtime],
  )

  /* ------------------------------ the scheduler --------------------------- */

  const runRoundRef = useRef(runRound)
  runRoundRef.current = runRound

  const tickRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    if (!llm || !schedule) return
    const tick = () => {
      if (busy.current) return
      // Which one, if any, is `nextDue` — switched on, due, longest-waiting.
      const due = nextDue(state.current.pipelines, now(), state.current.documentsReady)
      if (due) void runRoundRef.current(due)
    }
    // Once immediately, so switching a pipeline on does something visible
    // rather than something that will happen within fifteen seconds.
    tick()
    tickRef.current = tick
    const id = setInterval(tick, TICK_MS)
    return () => {
      tickRef.current = null
      clearInterval(id)
      abortInFlight(cancel)
    }
  }, [llm, now, schedule])

  // The index arriving is a reason to look again now rather than a tick later.
  // Its own effect, because re-running the scheduler's would abort the round
  // in flight on the way.
  useEffect(() => {
    if (documentsReady) tickRef.current?.()
  }, [documentsReady])

  /* -------------------------------- answering ----------------------------- */

  // The fail-mark on a refused approval is `approveWith`.
  const approve = useCallback((id: string) => approveWith(run, id), [run])

  const discard = useCallback((id: string) => run('pipeline.proposal.discard', { id }), [run])

  // This pipeline's waiting suggestions only, each its own approval:
  // `approveAllWith`.
  const approveAll = useCallback(
    (pipelineId: string) => {
      approveAllWith(run, state.current.proposals, pipelineId)
    },
    [run],
  )

  const sweep = useCallback(
    (pipelineId: string) => void run('pipeline.proposal.sweep', { pipelineId }),
    [run],
  )

  /*
   * One call, not a loop over `sweep`. See `pipeline.proposal.clear`: a
   * proposal whose pipeline was deleted belongs to no pipeline and no loop
   * would reach it, and `sweep` leaves pending cards alone in any case.
   */
  const clearAll = useCallback(() => run('pipeline.proposal.clear', {}), [run])

  /* -------------------------------- the toggle ---------------------------- */

  const setEnabled = useCallback(
    // Switching the running one off stops its round too: `setEnabledWith`.
    (pipeline: Pipeline, enabled: boolean) =>
      setEnabledWith({ run, running, cancel }, pipeline, enabled),
    [run, running],
  )

  const setAuto = useCallback(
    (pipeline: Pipeline, auto: boolean) => run('scout.pipeline.update', { id: pipeline.id, auto }),
    [run],
  )

  const runNow = useCallback((pipelineId: string) => {
    const pipeline = state.current.pipelines.find((p) => p.id === pipelineId)
    if (pipeline) void runRoundRef.current(pipeline)
  }, [])

  const pendingFor = useCallback(
    (pipelineId: string) => pendingOf(proposals, pipelineId),
    [proposals],
  )

  /**
   * Derived, not set at the end of a round — and the difference is a bug.
   *
   * Setting it when a round finishes asks the question once, at the one moment
   * the answer is most likely to be "no": the round that just went idle is
   * usually the round whose suggestions are still sitting unanswered, and
   * pending work correctly suppresses the offer. The user then clears the
   * queue, at which point the condition becomes true and nothing is watching —
   * and the next round that could notice is a whole schedule away.
   *
   * As a derived value it re-evaluates when the queue changes, so answering the
   * last card is what raises the question, which is also when it reads as a
   * sensible thing to be asked.
   *
   * Suppressed while a round is in flight: a pipeline that is working is not a
   * pipeline with nothing to do, whatever the counter said a moment ago.
   */
  const shutdownOffer = useMemo(
    () => shutdownCandidate(pipelines, proposals, running),
    [pipelines, proposals, running],
  )

  const acceptShutdown = useCallback(() => {
    if (shutdownOffer) run('scout.pipeline.enable.set', { id: shutdownOffer.id, enabled: false })
  }, [run, shutdownOffer])

  /** Dismissing resets the idle counter — see `dismissShutdownWith`. */
  const dismissShutdown = useCallback(() => {
    dismissShutdownWith(runtime, shutdownOffer)
  }, [runtime, shutdownOffer])

  // One object per change rather than per render: it is a context value, and a
  // fresh one re-rendered every consumer of `PipelinesContext` on every render.
  const paused = !llm
  return useMemo(
    () => ({
      pipelines,
      proposals,
      pendingFor,
      running,
      activity,
      log,
      shutdownOffer,
      paused,
      approve,
      discard,
      approveAll,
      sweep,
      clearAll,
      setEnabled,
      setAuto,
      runNow,
      acceptShutdown,
      dismissShutdown,
    }),
    [
      pipelines,
      proposals,
      pendingFor,
      running,
      activity,
      log,
      shutdownOffer,
      paused,
      approve,
      discard,
      approveAll,
      sweep,
      clearAll,
      setEnabled,
      setAuto,
      runNow,
      acceptShutdown,
      dismissShutdown,
    ],
  )
}
