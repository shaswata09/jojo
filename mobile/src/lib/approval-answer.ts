/**
 * What each way of leaving the assistant's approval sheet answers — decided
 * once, where it can be run.
 *
 * The sheet asks before a step the person has to agree to: "Delete
 * application?" It can be left three ways, and they were three inline handlers
 * in `components/assistant/ApprovalSheet.tsx`, each passing its own `true` or
 * `false` to `runs.decide`. Nothing mounts that component (D20), so writing
 * `true` on the sheet's `onClose` passed every test in the app — and `onClose`
 * is where a swipe down, the backdrop, the ✕ and Android's back button all
 * arrive. Leaving a question is the commonest way of refusing it; it has to be
 * a refusal.
 *
 * Kept off React Native so the suite can load it. The sheet only says which of
 * the three happened.
 */

import type { EventParams } from '@jojo/service/core/analytics'
import type { NodeId } from '@jojo/service/core/model'

/** The registry's one call this needs: `AgentRuns['decide']`. */
export type Decides = { decide: (threadId: NodeId, allowed: boolean) => void }

/** `report` from `lib/analytics`, narrowed to the one event the sheet sends. */
export type ReportsDecision = (
  event: 'assistant_tool_decided',
  params: EventParams['assistant_tool_decided'],
) => unknown

export type ApprovalHandlers = {
  /** The sheet went away without a button: swipe, backdrop, ✕, Back. A no. */
  onDismiss: () => void
  /** "Don't". */
  onDecline: () => void
  /** "Allow" — the only one of the three that lets the step run. */
  onAllow: () => void
}

/**
 * The sheet's three handlers for the run it is showing.
 *
 * `run` is undefined when nothing is waiting; the sheet is closed then and a
 * stray call answers nothing. The two buttons are counted, a dismissal is not —
 * as it was when these were written inline.
 */
export function approvalHandlers(
  runs: Decides,
  run: { threadId: NodeId } | undefined,
  destructive: boolean,
  report: ReportsDecision,
): ApprovalHandlers {
  const answer = (allowed: boolean) => {
    if (run) runs.decide(run.threadId, allowed)
  }
  return {
    onDismiss: () => answer(false),
    onDecline: () => {
      answer(false)
      void report('assistant_tool_decided', { decision: 'declined', destructive })
    },
    onAllow: () => {
      answer(true)
      void report('assistant_tool_decided', { decision: 'approved', destructive })
    },
  }
}
