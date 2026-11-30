/**
 * Picking a language keeps the choice, loads that language before switching
 * to it, and marks the page with its language and direction.
 *
 * `LocaleProvider` cannot be mounted here (D20), and nothing reached its body.
 * The steps are `locale-switch.ts` now, run below against a recorded storage,
 * the real `loadLocale` and the real `i18next` — so a switch is proved by the
 * words `i18next` hands back, not by a call having been made.
 */

import { afterEach, describe, expect, it } from 'vitest'
import type { LocaleChoice, LocaleCode } from '@jojo/service/core/locale'
import { i18next, loadLocale } from '@/i18n/i18n'
import { LOCALE_STORAGE_KEY } from '@/i18n/locale-context'
import arCommon from '@/i18n/locales/ar/common.json'
import { markRoot, readChoice, saveChoice, switchLocale } from './locale-switch'

afterEach(async () => {
  await i18next.changeLanguage('en')
})

/** A browser's storage, as `readStored` and `writeStored` see it. */
function storage() {
  const kept = new Map<string, string>()
  return {
    kept,
    read: (key: string) => kept.get(key) ?? null,
    write: (key: string, value: string) => void kept.set(key, value),
  }
}

/** The real loader and `i18next`, with each step recorded in the order it ran. */
function realSwitch(
  over: { load?: (code: LocaleCode) => Promise<unknown>; current?: () => boolean } = {},
) {
  const steps: string[] = []
  const settled: LocaleCode[] = []
  const deps = {
    load: async (code: LocaleCode) => {
      steps.push(`load ${code}`)
      await (over.load ?? loadLocale)(code)
    },
    change: async (code: LocaleCode) => {
      steps.push(`change ${code}`)
      await i18next.changeLanguage(code)
    },
    settle: (code: LocaleCode) => {
      steps.push(`settle ${code}`)
      settled.push(code)
    },
    current: over.current ?? (() => true),
  }
  return { steps, settled, deps }
}

describe('the language choice', () => {
  it('is kept under the locale key and read back as the same language', () => {
    const s = storage()
    const shown: LocaleChoice[] = []
    saveChoice('ar', { show: (choice) => void shown.push(choice), write: s.write })
    expect(shown).toEqual(['ar'])
    expect(s.kept.get(LOCALE_STORAGE_KEY)).toBe('ar')
    expect(readChoice(s.read)).toBe('ar')
  })

  it('reads nothing stored, or something that is not a language, as following the browser', () => {
    expect(readChoice(() => null)).toBe('system')
    expect(readChoice(() => 'klingon')).toBe('system')
    expect(readChoice(() => '')).toBe('system')
    const s = storage()
    saveChoice('system', { show: () => {}, write: s.write })
    expect(readChoice(s.read)).toBe('system')
  })
})

describe('switching the language on screen', () => {
  it('loads the chosen language, then switches to it, then says it is on screen', async () => {
    const r = realSwitch()
    await switchLocale('ar', 'en', r.deps)
    expect(r.steps).toEqual(['load ar', 'change ar', 'settle ar'])
    expect(i18next.language).toBe('ar')
    expect(i18next.hasResourceBundle('ar', 'common')).toBe(true)
    // The words on screen are the catalog's Arabic, not the English fallback.
    expect(i18next.t('common:actions.undo')).toBe(arCommon.actions.undo)
    expect(arCommon.actions.undo).not.toBe('Undo')
  })

  it('follows the browser’s language when the choice is to follow it', async () => {
    const r = realSwitch()
    await switchLocale('system', 'fr', r.deps)
    expect(r.settled).toEqual(['fr'])
    expect(i18next.language).toBe('fr')
  })

  it('stays in the language it was in when the chosen one will not load', async () => {
    const r = realSwitch({ load: () => Promise.reject(new Error('offline')) })
    await expect(switchLocale('ja', 'en', r.deps)).resolves.toBeUndefined()
    expect(r.steps).toEqual(['load ja'])
    expect(r.settled).toEqual([])
    expect(i18next.language).toBe('en')
  })

  it('does not report a switch that a newer one has overtaken', async () => {
    const r = realSwitch({ current: () => false })
    await switchLocale('de', 'en', r.deps)
    expect(r.steps).toEqual(['load de', 'change de'])
    expect(r.settled).toEqual([])
  })
})

describe('the page’s language and direction', () => {
  it('reads Arabic and Urdu right to left, and the others left to right', () => {
    const root = { lang: '', dir: '' }
    markRoot(root, 'ar')
    expect(root).toEqual({ lang: 'ar', dir: 'rtl' })
    markRoot(root, 'ur')
    expect(root).toEqual({ lang: 'ur', dir: 'rtl' })
    markRoot(root, 'fr')
    expect(root).toEqual({ lang: 'fr', dir: 'ltr' })
    markRoot(root, 'en')
    expect(root).toEqual({ lang: 'en', dir: 'ltr' })
  })
})
