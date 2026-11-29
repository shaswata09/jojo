/**
 * What a screen says when the write it just made was refused.
 *
 * The phone's half of the web's `components/common/write-result.ts`, and here
 * for the same reason: the data hooks hand back the tool's result
 * (`{ ok: true, … }` or `{ ok: false, errors }`), and a screen that toasted
 * "Moved to Submitted" straight after the call without looking said so over a
 * refusal too. Every screen that announces a write asks this first, and shows
 * the refusal in the tool's own words instead of its success line.
 *
 * The rule itself is the service's (`@jojo/service/react/write-result`), shared
 * with web: this file used to be a line-for-line twin of web's, and what stays
 * here is the phone's two sentences bound to it. The title and the fallback
 * are core's (`domain.write`), the sentences the shared `useTool` toast already
 * uses, so no catalog grew a key for this.
 *
 * Pure — no React, no React Native — so the binding is checked in
 * `write-result.test.ts` rather than read as text.
 */

import { announceRefusalWith, refusalToastWith } from '@jojo/service/react/write-result'
import type { RefusalToast, RefusalWords, WriteResult } from '@jojo/service/react/write-result'
import { domain } from '@/i18n/domain'

export type { RefusalToast, WriteResult }

/** Read at call time, so the sentences follow the language on screen. */
const WORDS: RefusalWords = {
  title: () => domain.write.refused(),
  fallback: () => domain.write.didNotFit(),
}

/** The toast for a refused write, or `null` when it went through. */
export function refusalToast(result: WriteResult): RefusalToast | null {
  return refusalToastWith(result, WORDS)
}

/**
 * `refusalToast`, shown: true when the write was refused and the toast is up,
 * so a screen can write `if (announceRefusal(moved, toast)) return` and skip
 * its success line.
 */
export function announceRefusal(
  result: WriteResult,
  toast: (options: RefusalToast) => void,
): boolean {
  return announceRefusalWith(result, toast, WORDS)
}
