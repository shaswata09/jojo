/**
 * What a card says when the write it just made was refused.
 *
 * The data hooks hand back the tool's result (`{ ok: true, … }` or
 * `{ ok: false, errors }`). A card that toasted "Saved" straight after the call
 * without looking said so over refusals too — "Cannot be blank" landed and the
 * screen announced success. Each such card now asks this first, and shows the
 * refusal in the tool's own words instead of its success line.
 *
 * Takes `unknown`-ish input on purpose: a hook that still returns nothing reads
 * as "not refused", so a card can adopt this before its hook does.
 *
 * The rule itself is the service's (`@jojo/service/react/write-result`), shared
 * with the phone, which had grown a line-for-line twin of this file. What stays
 * here is the web's two sentences — the title and the fallback, from the
 * `common` catalog — bound to it, so every card keeps this import path.
 */

import { announceRefusalWith, refusalToastWith } from '@jojo/service/react/write-result'
import type { RefusalToast, RefusalWords, WriteResult } from '@jojo/service/react/write-result'
import { i18next } from '@/i18n/i18n'

export type { RefusalToast, WriteResult }

/** Read at call time, so the sentences follow the language on screen. */
const WORDS: RefusalWords = {
  title: () => i18next.t('common:writeResult.title'),
  fallback: () => i18next.t('common:writeResult.refused'),
}

/** The toast for a refused write, or `null` when it went through. */
export function refusalToast(result: WriteResult): RefusalToast | null {
  return refusalToastWith(result, WORDS)
}

/**
 * `refusalToast`, shown: true when the write was refused and the toast is up,
 * so a card can write `if (announceRefusal(update(…), toast)) return` and skip
 * its success line.
 */
export function announceRefusal(
  result: WriteResult,
  toast: (options: RefusalToast) => void,
): boolean {
  return announceRefusalWith(result, toast, WORDS)
}
