/**
 * Done on a Today card ticks the item off. It does not delete it.
 *
 * What `complete` does — and that `destroy` is a different thing — is run in
 * `use-item-actions.test.ts`, against a real store. What is left in the screen
 * is one line of JSX saying which of the two the Done button calls, and that
 * line was swapped for `actions.destroy(item)` with every test green: ticking
 * a reminder off on Today deleted it.
 *
 * `TodayScreen.tsx` imports React Native and nothing here mounts it (see
 * `vitest.config.mts`), so this is a TEXT pin, not an executed test: the
 * element and its handler, comments removed, formatting tolerated.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const today = readFileSync(path.join(SRC, 'screens/TodayScreen.tsx'), 'utf8')
  .replace(/\{\/\*[\s\S]*?\*\/\}/g, ' ')
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/(^|[^:])\/\/[^\n]*/g, '$1')

/** One component's source: from its `function Name(` to the next top-level `function`. */
function component(name: string): string {
  const from = today.indexOf(`function ${name}(`)
  expect(from, name).toBeGreaterThan(-1)
  const next = today.indexOf('\nfunction ', from + 1)
  return today.slice(from, next === -1 ? undefined : next)
}

describe('the Done button on a Today card', () => {
  const controls = component('ItemControls')

  it('completes the item it is drawn for', () => {
    expect(controls).toMatch(
      /<Button\s+label=\{t\('today\.decision\.done'\)\}\s+icon="check"\s+variant="ghost"\s+onPress=\{\(\) => actions\.complete\(item\)\}\s*\/>/,
    )
  })

  it('has no way to delete from the card’s two controls', () => {
    expect(controls).not.toMatch(/actions\.destroy/)
    // Snooze opens the menu; the write is the menu's.
    expect(controls).toMatch(
      /<Button\s+label=\{t\('today\.decision\.snooze'\)\}\s+icon="clock"\s+variant="ghost"\s+onPress=\{\(\) => onSnooze\(item\)\}\s*\/>/,
    )
  })

  it('is handed the deck’s one set of item actions', () => {
    expect(today).toMatch(/const itemActions = useItemActions\(\)/)
    expect(component('DecisionCard')).toMatch(
      /<ItemControls itemId=\{action\.itemId\} actions=\{actions\} onSnooze=\{onSnooze\} \/>/,
    )
    expect(today.match(/<DecisionCard\b[^>]*\bactions=\{itemActions\}/g)).toHaveLength(2)
  })
})
