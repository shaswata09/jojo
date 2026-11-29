/**
 * The two sentences a one-shot model job ends on when it has nothing to show
 * for the call. L1 core.
 *
 * Reading what a posting asks for, tailoring a document and drafting a
 * checklist (`readFitWith`, `tailorWith`, `draftChecklistWith` in `kg/react`)
 * each end the same two ways besides their own: the model replied with an
 * empty turn, or the person pressed Stop. Each wrote both sentences out — the
 * first three times, the second four — and a sentence written four times is
 * four sentences the day one of them is reworded.
 *
 * A leaf, with no imports, in core rather than beside the three jobs: the
 * agent layer says the same two things (`askForPosting` in
 * `agent/read-posting.ts`, `runFlow` in `agent/flow.ts`) and may not import
 * from `kg/react`, and a leaf is one no caller pays anything to reach.
 */

/** An OK turn with no text in it. Not a parse failure: there was nothing to parse. */
export const NO_REPLY = 'The model answered with nothing at all.'

/** The person cancelled, and the job noticed before it wrote anything. */
export const STOPPED = 'Stopped.'
