/**
 * What each button on an approval card answers.
 *
 * The card (`ApprovalHost.tsx`) has two buttons and each used to spell its own
 * answer inline — `runs.decide(run.threadId, false)` on one,
 * `runs.decide(run.threadId, true)` on the other. Nothing renders a component
 * here (D20), so turning the Decline button's `false` into `true` passed the
 * whole gate: the person presses Decline and the delete runs anyway. The
 * mapping lives here so a test can run it against the real run registry; the
 * card names the choice and nothing else.
 */

import type { NodeId } from '@jojo/service/core/model'

/** The two things a person can press on the card. */
export type ApprovalChoice = 'allow' | 'decline'

/**
 * `allowed` is what the parked run is told; `decision` is what is reported.
 * Side by side, so the answer and the word for it are read as one line.
 */
export const APPROVAL_ANSWERS = {
  allow: { allowed: true, decision: 'approved' },
  decline: { allowed: false, decision: 'declined' },
} as const satisfies Record<ApprovalChoice, { allowed: boolean; decision: 'approved' | 'declined' }>

export type ApprovalDeps = {
  /** `AgentRuns.decide` — resolves the approval the run is parked on. */
  decide: (threadId: NodeId, allowed: boolean) => void
  report: (
    event: 'assistant_tool_decided',
    params: { decision: 'approved' | 'declined'; destructive: boolean },
  ) => void
}

/** Answers the waiting step of one conversation, then reports the answer. */
export function answerApproval(
  choice: ApprovalChoice,
  threadId: NodeId,
  destructive: boolean,
  deps: ApprovalDeps,
): void {
  const answer = APPROVAL_ANSWERS[choice]
  deps.decide(threadId, answer.allowed)
  deps.report('assistant_tool_decided', { decision: answer.decision, destructive })
}
