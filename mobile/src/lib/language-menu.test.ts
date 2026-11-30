/**
 * A row in the language picker chooses the language written on it.
 *
 * `setChoice` here is a cell holding the choice, as the locale provider's is,
 * and the menu is rebuilt from it after every press the way the row re-renders:
 * what is asserted is the language the picker ends up on and the row it ticks,
 * through the same `resolveLocale` the provider puts on screen.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { DEVICE_LOCALE, LOCALES, resolveLocale } from '@jojo/service/core/locale'
import type { LocaleChoice } from '@jojo/service/core/locale'
import { languageActions } from './language-menu'

const SYSTEM = 'System (Deutsch)'

/** The picker over a stored choice, on a phone set to German. */
function picker(start: LocaleChoice = DEVICE_LOCALE) {
  let choice = start
  const menu = () =>
    languageActions(choice, SYSTEM, (next) => {
      choice = next
    })
  return {
    menu,
    press: (id: string) =>
      menu()
        .find((a) => a.id === id)!
        .onPress(),
    choice: () => choice,
    onScreen: () => resolveLocale(choice, ['de']),
    ticked: () =>
      menu()
        .filter((a) => a.checked)
        .map((a) => a.id),
  }
}

describe('the language picker', () => {
  it('lists "follow the phone" first and then every language, each named in itself', () => {
    const rows = picker().menu()

    expect(rows.map((r) => r.id)).toEqual([DEVICE_LOCALE, ...LOCALES.map((l) => l.code)])
    expect(rows[0]).toMatchObject({ label: SYSTEM })
    expect(rows[0]).not.toHaveProperty('hint')
    expect(rows.slice(1).map((r) => [r.label, r.hint])).toEqual(
      LOCALES.map((l) => [l.native, l.english]),
    )
  })

  it('chooses the language on the row that was pressed, for every row', () => {
    for (const { code } of LOCALES) {
      const p = picker()

      p.press(code)

      expect(p.choice(), code).toBe(code)
      expect(p.onScreen(), code).toBe(code)
    }
  })

  it('goes back to the phone’s own language from the first row', () => {
    const p = picker('ja')
    expect(p.onScreen()).toBe('ja')

    p.press(DEVICE_LOCALE)

    expect(p.choice()).toBe(DEVICE_LOCALE)
    expect(p.onScreen()).toBe('de')
  })

  it('ticks the one row that is the current choice', () => {
    const p = picker()
    expect(p.ticked()).toEqual([DEVICE_LOCALE])

    p.press('ar')
    expect(p.ticked()).toEqual(['ar'])

    // The phone is set to German, and choosing German is still its own row:
    // "follow the phone" and "always German" are different answers.
    p.press('de')
    expect(p.ticked()).toEqual(['de'])
  })
})

/*
 * A text pin, not an executed test: nothing here can mount `LanguageRow`, so
 * the one thing left in it — that the menu's rows come from the function above,
 * over the provider's own choice and setter — is read off the source, comments
 * removed.
 */
describe('the language row in Settings', () => {
  const row = readFileSync(
    path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      '../components/settings/LanguageRow.tsx',
    ),
    'utf8',
  )
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')

  it('draws its menu from the tested rows, over the provider’s choice and setter', () => {
    expect(row).toMatch(
      /const \{ choice, locale, device, restartPending, setChoice \} = useLocale\(\)/,
    )
    expect(row).toMatch(
      /actions=\{languageActions\(\s*choice,\s*t\('language\.system', \{ name: localeInfo\(device\)\.native \}\),\s*setChoice,?\s*\)\}/,
    )
    // No row of its own, and no choice made anywhere but in a row.
    expect(row).not.toMatch(/\bsetChoice\(/)
  })
})
