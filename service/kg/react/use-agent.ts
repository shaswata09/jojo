/**
 * L4 — useAgent(): one conversation, as the screen showing it sees it.
 *
 * It used to OWN the run. Every piece of a run — the transcript, the busy flag,
 * the abort object, the pending approval — was state on this hook, which made a
 * run's lifetime a component's lifetime, and produced three separate failures
 * that all read as "the chat stopped":
 *
 *   - Leaving the page orphaned the run: the work carried on and still saved,
 *     but nothing rendered it, and coming back mid-run showed a conversation
 *     with the question missing and a live composer. Asking again then
 *     overwrote the first exchange, because `assistant.thread.set` replaces the
 *     entry list wholesale.
 *   - Opening another conversation aborted this one, and its answer was then
 *     written into the conversation now on screen. Unreachable only because the
 *     thread list disabled every row while anything ran — which is precisely
 *     the thing a person wanted to do.
 *   - A destructive step reached after the page closed parked `runAgent` on a
 *     promise resolved by a button that no longer existed. Forever.
 *
 * The run lives in `agent-runs.ts` now, in a registry above the router, keyed by
 * conversation. This reads it. What is left here is the part that genuinely is
 * per-screen: which conversation is being shown, and what to fall back to when
 * it is not running — the stored transcript.
 *
 * WHAT IT KEEPS THAT THE LOOP THROWS AWAY. The registry keeps the steps, so
 * their `undo` stays callable after the run has finished. An agent whose work
 * cannot be taken back once it has stopped running is an agent nobody should
 * let write.
 */

import { useCallback, useMemo } from 'react'
import { GATE_FOR } from '../agent/gate'
import type { AgentOptions, AgentStep, LlmTurnFn } from '../agent/loop'
import type { ToolHost } from '../agent/execute'
import type { ChatMessage } from '../core/model-server'
import type { ApprovalMode, NodeId } from '../core/model'
import { approvalOf } from '../core/model'
import { useAgentRun, useAgentRuns } from './agent-runs-context'
import type { AgentEntry, RunSignal, StartOptions } from './agent-runs'
import { useToolHost } from './use-tool-host'

export type { AgentEntry } from './agent-runs'

export type AgentState = {
  entries: readonly AgentEntry[]
  /** True from the moment a prompt is sent until the run settles. */
  busy: boolean
  send: (prompt: string) => void
  stop: () => void
  clear: () => void
  /** Every step of this conversation that can still be taken back, newest first. */
  undoable: readonly AgentStep[]
}

export type UseAgentOptions = {
  /**
   * The model call, built per run, or null when nothing is connected.
   *
   * A FACTORY rather than the function itself, so each run can close over its
   * own cancellation and abort its own HTTP request — pressing Stop used to
   * leave the socket open to its sixty-second timeout with the UI already
   * saying the run had stopped. See `RunSignal`.
   *
   * Null rather than a throwing stub: "is there a model" is a question the
   * screen has to answer anyway to decide what to render, and a hook that
   * pretends otherwise until you press send is a hook that fails late.
   */
  llm: ((signal: RunSignal) => LlmTurnFn) | null
  maxSteps?: number
  /**
   * The model's context window, in tokens — `contextOf(settings)`.
   *
   * Passed through so the loop can trim the conversation before the server
   * truncates it. Optional here because a caller without a configured model has
   * no honest number to give; the loop treats absence as "do not trim", which
   * is the behaviour everything had before this existed.
   */
  window?: number
  /**
   * A second, smaller agent that chooses this turn's tools, and one that
   * summarises what a trim would otherwise drop.
   *
   * Both take a model call of their own, both are optional, and both are
   * allowed to fail — see `retrieve-llm.ts` and `compact.ts`. An app that has a
   * model configured should pass them: choosing costs about a sixth of what it
   * saves, and summarising is the difference between a long chat losing detail
   * and losing memory.
   */
  chooser?: AgentOptions['chooser']
  summariser?: AgentOptions['summariser']
  /** Offer the model only these tools, by registry name. See `loop.ts`. */
  tools?: readonly string[]
  /**
   * Turns a stored document into Markdown, when the app has a reader configured.
   *
   * Passed in rather than built here for the reason `execute.ts` gives: both
   * halves — finding the bytes and sending them — are platform work this package
   * may not do.
   */
  convert?: ToolHost['convert']
  /**
   * The conversation on screen, and what is stored for it.
   *
   * `id` is null for a conversation nobody has started yet. It used to be an
   * opaque `key`, which was enough to notice a swap and not enough to key a run
   * — a run has to know which conversation it belongs to, or its answer lands
   * in whichever one happens to be open when it finishes.
   */
  thread: {
    id: NodeId | null
    entries: readonly AgentEntry[]
    history: readonly ChatMessage[]
    /**
     * What a previous compaction established — `ThreadProps.context`.
     *
     * The caller passes this AND a `history` that excludes the entries it
     * covers, so the summary stands in for those exchanges rather than sitting
     * beside them.
     */
    context?: string
    /**
     * How much this conversation may do without being asked.
     *
     * `manual` stops every write, not just deletes — that is the point, and it
     * is what a conversation gets without choosing. `semi` stops the fifteen
     * tools that remove a record. `auto` stops nothing.
     */
    approval?: ApprovalMode
    /**
     * The record this conversation is about, as `focusLine` words it. The
     * screen decides — the filed application, or the one open when a new
     * conversation was started — and the loop only carries it.
     */
    focus?: string
  }
  /**
   * Mints a conversation for a first question, and returns its id.
   *
   * Called at SEND rather than at settle, which is the ordering that fixes two
   * things at once: the run gets a stable key before its first token, and the
   * question is stored immediately, so an interrupted run leaves the question
   * behind rather than nothing at all.
   *
   * The old comment here argued the opposite — that creating up front would
   * change the loaded thread's key mid-exchange and the reload would replace
   * the live turns with the empty ones just written. That was true while the
   * transcript came from storage. It comes from the run now, so a reload of the
   * stored thread cannot overwrite anything live.
   */
  startThread?: (prompt: string) => NodeId | null
  /**
   * Called once when an exchange settles, with the conversation it was FOR.
   *
   * The id is handed back rather than read from "which is open now", which is
   * what used to let one conversation's answer overwrite another's.
   */
  onSettled?: (
    threadId: NodeId,
    entries: readonly AgentEntry[],
    history: readonly ChatMessage[],
  ) => void
  /**
   * Persist a summary the loop wrote this turn.
   *
   * Called only when a compaction happened, which is rare. The caller stores it
   * on the thread with `assistant.thread.context.set`, so the next turn sends
   * the summary and only the part it does not cover rather than paying for
   * another summarisation.
   */
  onCompacted?: (threadId: NodeId, context: string, throughMessages: number) => void
}

export function useAgent({
  llm,
  maxSteps,
  window,
  chooser,
  summariser,
  onCompacted,
  tools,
  convert,
  thread,
  startThread,
  onSettled,
}: UseAgentOptions): AgentState {
  const runs = useAgentRuns()
  const run = useAgentRun(thread.id)

  /**
   * The functions the agent is allowed. Shared with the MCP link, which drives
   * the same tools from an outside client — see `use-tool-host.ts` for why
   * every one of them is a getter rather than a captured value.
   */
  const host = useToolHost({ convert })

  const send = useCallback(
    (prompt: string) => {
      const clean = prompt.trim()
      if (clean.length === 0 || !llm) return
      const id = thread.id ?? startThread?.(clean) ?? null
      if (id === null) return

      runs.start({
        // What the conversation itself decides — its transcript, its approval
        // gate, what it is about. Field by field, so `send` keeps depending on
        // the fields and not on the object the caller built this render.
        ...threadRunOptions(host, id, {
          history: thread.history,
          entries: thread.entries,
          approval: thread.approval,
          context: thread.context,
          focus: thread.focus,
        }),
        prompt: clean,
        llm,
        ...(tools === undefined ? {} : { tools }),
        ...(maxSteps === undefined ? {} : { maxSteps }),
        ...(window === undefined ? {} : { window }),
        ...(chooser === undefined ? {} : { chooser }),
        ...(summariser === undefined ? {} : { summariser }),
        ...(onCompacted === undefined ? {} : { onCompacted }),
        ...(onSettled ? { onSettled } : {}),
      })
    },
    [
      host,
      llm,
      maxSteps,
      onSettled,
      runs,
      startThread,
      thread.approval,
      thread.entries,
      thread.history,
      thread.id,
      tools,
      window,
      chooser,
      summariser,
      onCompacted,
      thread.context,
      thread.focus,
    ],
  )

  const stop = useCallback(() => {
    if (thread.id !== null) runs.stop(thread.id)
  }, [runs, thread.id])

  const clear = useCallback(() => {
    if (thread.id !== null) runs.forget(thread.id)
  }, [runs, thread.id])

  /*
   * The live run when there is one, the stored conversation otherwise.
   *
   * In that order, and it is the fix for the symptom people actually saw: come
   * back to a conversation mid-run and the run has the question and the answer
   * so far, while storage has neither — the exchange is written once, at the
   * end. Reading storage first is what made a working conversation look stopped.
   */
  const entries = run?.entries ?? thread.entries

  /**
   * Newest first, because undoing out of order is how a person un-does the
   * wrong thing. The most recent write is the one they meant.
   */
  const undoable = useMemo(
    () =>
      entries
        .filter((e): e is Extract<AgentEntry, { kind: 'step' }> => e.kind === 'step')
        .map((e) => e.step)
        .filter((s) => s.status === 'done' && typeof s.undo === 'function')
        .reverse(),
    [entries],
  )

  return { entries, busy: run?.busy ?? false, send, stop, clear, undoable }
}

/**
 * The conversation as `threadRunOptions` takes it: the five fields of
 * `UseAgentOptions['thread']` a run is built from. Each is required, and
 * `undefined` is spelled out, so the hook cannot leave one behind without the
 * compiler saying so.
 */
export type RunThread = {
  history: readonly ChatMessage[]
  entries: readonly AgentEntry[]
  approval: ApprovalMode | undefined
  context: string | undefined
  focus: string | undefined
}

/**
 * What a run is told about the conversation it belongs to.
 *
 * Out of `useAgent`'s `send` so a test can run it. The line that hands the
 * LIVE approval setting to the loop sat inside that `useCallback`, which
 * nothing executes (D20): it could be replaced by the mode captured at send —
 * the 2026-11-17 bug, an Auto run that keeps writing after the person
 * switches to Manual — with `liveGate` and the loop each still passing their
 * own tests. `use-agent.test.ts` builds these options against a real
 * repository and drives a real run through the registry with them.
 */
export function threadRunOptions(
  host: ToolHost,
  id: NodeId,
  thread: RunThread,
): Pick<StartOptions, 'threadId' | 'history' | 'entries' | 'host' | 'gate' | 'context' | 'focus'> {
  return {
    threadId: id,
    // The stored transcript, because an exchange only starts once the last
    // one settled and saved. One run per conversation is what makes that
    // true rather than hopeful.
    history: thread.history,
    /*
     * The same conversation as ENTRIES, for the registry to start from when
     * it has never seen this thread. `history` is what the model reads and
     * was always right; `entries` is what gets written back, and without
     * this it started empty after a reload and replaced the stored turns
     * with only the new one. See `agent-runs.ts` `start`.
     */
    entries: thread.entries,
    host,
    /*
     * The conversation's own setting, mapped to what the loop understands.
     * `manual` is the default a thread gets without choosing, so a person
     * who never touches this is asked about every write.
     *
     * Read from the graph before every call rather than captured here: the
     * setting can be changed while the run is going — it is the control a
     * person reaches for to stop an Auto run writing — and it showed the
     * new mode at once while the run kept the old one to the end
     * (review 2026-11-17). The mode at send stands in only if the thread
     * cannot be read.
     */
    gate: liveGate(host, id, thread.approval ?? 'manual'),
    ...(thread.context === undefined ? {} : { context: thread.context }),
    ...(thread.focus === undefined ? {} : { focus: thread.focus }),
  }
}

/**
 * The approval gate for one run, as the loop reads it before each call: the
 * conversation's CURRENT setting, so a change made mid-run applies to the
 * rest of that run. See `AgentOptions.gate`.
 */
export function liveGate(host: Pick<ToolHost, 'memory'>, threadId: NodeId, atSend: ApprovalMode) {
  return () => {
    const node = host.memory().node(threadId, 'thread')
    return GATE_FOR[node === undefined ? atSend : approvalOf(node.props)]
  }
}
