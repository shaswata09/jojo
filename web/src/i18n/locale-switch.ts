/**
 * What the language picker does, in steps a test can run: read the stored
 * choice, store a new one, switch to the language it resolves to once that
 * language's catalog has loaded, and mark the page with its language and
 * direction.
 *
 * These were the body of `LocaleProvider`, which a test cannot mount (D20), and
 * no test reached them at all: the picker could have stopped storing the
 * choice, stopped loading the catalog, or left an Arabic page reading left to
 * right, and the suite stayed green. The provider is the React state and the
 * effects around these now; `locale-switch.test.ts` runs them against the real
 * catalogs and `i18next`.
 */
import { DEVICE_LOCALE, isLocaleCode, localeInfo, resolveLocale } from '@jojo/service/core/locale'
import type { LocaleChoice, LocaleCode } from '@jojo/service/core/locale'
import { LOCALE_STORAGE_KEY } from '@/i18n/locale-context'

/** The choice kept in this browser; anything that is not a language reads as "follow the browser". */
export function readChoice(read: (key: string) => string | null): LocaleChoice {
  const stored = read(LOCALE_STORAGE_KEY)
  return isLocaleCode(stored) ? stored : DEVICE_LOCALE
}

/** A new choice: shown at once, and kept for the next visit. */
export function saveChoice(
  next: LocaleChoice,
  deps: { show: (choice: LocaleChoice) => void; write: (key: string, value: string) => unknown },
): void {
  deps.show(next)
  deps.write(LOCALE_STORAGE_KEY, next)
}

export type SwitchDeps = {
  /** `loadLocale`: fetches the language's catalog chunk. */
  load: (code: LocaleCode) => Promise<unknown>
  /** `i18next.changeLanguage`. */
  change: (code: LocaleCode) => Promise<unknown>
  /** Records the language now on screen. */
  settle: (code: LocaleCode) => void
  /** False once a newer switch has started, so a slow one does not land last. */
  current: () => boolean
}

/**
 * Switches to the language `choice` resolves to in this browser. It waits for
 * that language's catalog before switching, so the page never flashes half
 * English, half the new one.
 */
export function switchLocale(
  choice: LocaleChoice,
  device: LocaleCode,
  deps: SwitchDeps,
): Promise<void> {
  const target = resolveLocale(choice, [device])
  return deps
    .load(target)
    .then(() => deps.change(target))
    .then(() => {
      if (deps.current()) deps.settle(target)
    })
    .catch(() => {
      // A chunk that would not load (offline, before the service worker had
      // it) leaves the page in the language it was in, rather than broken.
    })
}

/**
 * `<html lang dir>`: `lang` so screen readers pronounce the page in the right
 * voice and the browser hyphenates and picks fonts correctly, and `dir` so
 * Arabic reads right to left.
 */
export function markRoot(root: { lang: string; dir: string }, locale: LocaleCode): void {
  root.lang = locale
  root.dir = localeInfo(locale).dir
}
