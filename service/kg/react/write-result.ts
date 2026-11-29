/**
 * L4 — what a screen says when the write it just made was refused.
 *
 * The data hooks in this directory hand back the tool's result
 * (`{ ok: true, … }` or `{ ok: false, errors }`). A card that toasted "Saved"
 * straight after the call without looking said so over refusals too — "Cannot
 * be blank" landed and the screen announced success. Each such card asks this
 * first, and shows the refusal in the tool's own words instead of its success
 * line.
 *
 * This was written twice: `web/src/components/common/write-result.ts`, and
 * later a twin at `mobile/src/lib/write-result.ts` when the phone's stage
 * moves needed the same question. The two were the same lines apart from
 * where the title and the fallback sentence came from (web's `common`
 * catalog; the phone's `domain.write`), so the rule came down here with those
 * two sentences as a parameter, and each app's file is now the binding of its
 * own words — which is why no importer in either app changed. Same move
 * `toast.ts` and `undo.ts` made.
 *
 * The words are functions, read when a refusal is shown, so they follow the
 * language picked in Settings rather than the one at import time.
 *
 * Takes `unknown`-ish input on purpose: a hook that still returns nothing reads
 * as "not refused", so a card can adopt this before its hook does.
 *
 * Pure — no React, no platform — so `write-result.test.ts` checks it directly.
 */

export type WriteResult =
  { ok: true } | { ok: false; errors: readonly { message: string }[] } | null | undefined | void

export type RefusalToast = { title: string; description: string; tone: 'danger' }

/** The two sentences an app supplies, in the language on screen. */
export type RefusalWords = {
  /** The toast's title — "That did not save". */
  title: () => string
  /** The description when the tool refused without a message of its own. */
  fallback: () => string
}

/** The toast for a refused write, or `null` when it went through. */
export function refusalToastWith(result: WriteResult, words: RefusalWords): RefusalToast | null {
  if (!result || result.ok) return null
  return {
    title: words.title(),
    description: result.errors[0]?.message ?? words.fallback(),
    tone: 'danger',
  }
}

/**
 * `refusalToastWith`, shown: true when the write was refused and the toast is
 * up, so a card can write `if (announceRefusal(update(…), toast)) return` and
 * skip its success line.
 */
export function announceRefusalWith(
  result: WriteResult,
  toast: (options: RefusalToast) => void,
  words: RefusalWords,
): boolean {
  const refused = refusalToastWith(result, words)
  if (refused) toast(refused)
  return refused !== null
}
