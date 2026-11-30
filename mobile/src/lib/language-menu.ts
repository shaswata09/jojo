/**
 * The rows of the language picker, and what pressing each one chooses —
 * decided once, where it can be run.
 *
 * These were built inline in `components/settings/LanguageRow.tsx`, a component
 * nothing can mount (D20), and writing `setChoice(DEVICE_LOCALE)` on every row
 * passed every test in the app: the menu would have listed twenty languages,
 * ticked none of them, and put the phone's own language back whichever one was
 * pressed. A row has to choose the language written on it.
 *
 * Kept off React Native so the suite can load it. The shape is `MenuAction`'s
 * (`components/ui/Menu.tsx`), spelled out here because that file is a component.
 */

import { DEVICE_LOCALE, LOCALES } from '@jojo/service/core/locale'
import type { LocaleChoice } from '@jojo/service/core/locale'

export type LanguageAction = {
  id: string
  label: string
  hint?: string
  checked: boolean
  onPress: () => void
}

/**
 * "Follow the phone" first, then every language, each named in itself.
 *
 * `systemLabel` is the first row's text, which the picker translates and fills
 * with the phone's own language. `setChoice` is the locale provider's: it puts
 * the language on screen and stores it for the next launch.
 */
export function languageActions(
  choice: LocaleChoice,
  systemLabel: string,
  setChoice: (choice: LocaleChoice) => void,
): LanguageAction[] {
  return [
    {
      id: DEVICE_LOCALE,
      label: systemLabel,
      checked: choice === DEVICE_LOCALE,
      onPress: () => setChoice(DEVICE_LOCALE),
    },
    ...LOCALES.map((l) => ({
      id: l.code,
      label: l.native,
      hint: l.english,
      checked: choice === l.code,
      onPress: () => setChoice(l.code),
    })),
  ]
}
