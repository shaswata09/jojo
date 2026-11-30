import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { negotiateLocale, resolveLocale } from '@jojo/service/core/locale'
import type { LocaleChoice, LocaleCode } from '@jojo/service/core/locale'
import { i18next, loadLocale } from '@/i18n/i18n'
import { LocaleContext } from '@/i18n/locale-context'
import {
  markRoot,
  readChoice as readChoiceFrom,
  saveChoice,
  switchLocale,
} from '@/i18n/locale-switch'
import { readStored, writeStored } from '@/lib/storage'

const deviceLocale = (): LocaleCode =>
  negotiateLocale(
    typeof navigator === 'undefined' ? [] : (navigator.languages ?? [navigator.language]),
  )

const readChoice = (): LocaleChoice => readChoiceFrom(readStored)

/**
 * The language on screen, kept in step with the person's choice.
 *
 * It also sets `<html lang dir>`: `lang` so screen readers pronounce the page
 * in the right voice and the browser hyphenates and picks fonts correctly, and
 * `dir` so Arabic reads right to left. A language change waits for its catalog
 * before switching, so the page never flashes half English, half the new one.
 */
export function LocaleProvider({ children }: { children: ReactNode }) {
  const [choice, setChoiceState] = useState<LocaleChoice>(readChoice)
  const [device, setDevice] = useState<LocaleCode>(deviceLocale)
  const [locale, setLocale] = useState<LocaleCode>(() =>
    resolveLocale(readChoice(), [deviceLocale()]),
  )

  // The browser's own language can change under an open tab.
  useEffect(() => {
    const onChange = () => setDevice(deviceLocale())
    window.addEventListener('languagechange', onChange)
    return () => window.removeEventListener('languagechange', onChange)
  }, [])

  useEffect(() => {
    let current = true
    // Waits for the catalog, then switches; a failed load keeps the page as it is.
    void switchLocale(choice, device, {
      load: loadLocale,
      change: (target) => i18next.changeLanguage(target),
      settle: setLocale,
      current: () => current,
    })
    return () => {
      current = false
    }
  }, [choice, device])

  useEffect(() => {
    markRoot(document.documentElement, locale)
  }, [locale])

  const setChoice = useCallback((next: LocaleChoice) => {
    saveChoice(next, { show: setChoiceState, write: writeStored })
  }, [])

  const value = useMemo(
    () => ({ choice, locale, device, setChoice }),
    [choice, locale, device, setChoice],
  )
  return <LocaleContext value={value}>{children}</LocaleContext>
}
