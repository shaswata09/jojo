/**
 * Navigation calls are checked against the param lists in `types.ts`.
 *
 * Eight calls were written `… as never`: `navigate('Settings' as never)`,
 * `navigate(entry.screen as never)`, `setParams({ tool: undefined } as never)`
 * and the like. The cast was there because a field was typed wider than what
 * it could hold (`keyof RootStackParamList` for a route opened with no params,
 * `Record<string, unknown>` for a tab's params) or because `useNavigation()`
 * was called bare, and it bought a compile by switching off the one check the
 * param lists exist for: a route renamed, or a param misspelt, went through.
 *
 * Two halves, because they fail in two places:
 *
 * - The `@ts-expect-error` lines are read by `tsc --noEmit`, which includes
 *   this file. If a type is widened back, the error under one of them goes
 *   away and the compiler reports the unused directive. They run nothing.
 * - The source read is what vitest runs: no navigation call under `src` is
 *   cast, and no `useNavigation()` is left untyped to need one.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { ParamlessRoute, TabTarget } from '@/navigation/types'

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const strip = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1')

function sources(dir: string): [string, string][] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return sources(full)
    return /\.tsx?$/.test(name) && !name.includes('.test.')
      ? [[path.relative(SRC, full), strip(readFileSync(full, 'utf8'))] as [string, string]]
      : []
  })
}

/** A call that names a route or writes its params. */
const NAV_CALL = /\b(?:navigate|setParams|replaceParams|push|replace|popTo|toTab|tabAction)\(/

describe('routes a row can open by name alone', () => {
  it('are the ones whose every param is optional', () => {
    const open: ParamlessRoute[] = ['Search', 'JobScout', 'Statistics', 'Settings', 'Guide']
    // @ts-expect-error — a record's screen cannot open without its id.
    const record: ParamlessRoute = 'ApplicationDetail'
    // @ts-expect-error — nor the in-app browser without a URL.
    const browser: ParamlessRoute = 'PostingBrowser'
    // @ts-expect-error — and a name that is not a route is not one.
    const unknown: ParamlessRoute = 'Settingz'
    expect([...open, record, browser, unknown]).toHaveLength(8)
  })

  it('pair a tab with that tab’s own params', () => {
    const vault: TabTarget = { screen: 'Vault', params: { tool: 'links' } }
    // @ts-expect-error — `tool` is the Vault's param; the calendar takes a date.
    const calendar: TabTarget = { screen: 'Calendar', params: { tool: 'links' } }
    // @ts-expect-error — and the Vault has no tool by this name.
    const mistyped: TabTarget = { screen: 'Vault', params: { tool: 'linx' } }
    expect([vault, calendar, mistyped]).toHaveLength(3)
  })
})

describe('navigation calls in the app', () => {
  const files = sources(SRC)

  it('are not cast past the param lists', () => {
    const cast = files.flatMap(([file, text]) =>
      text
        .split('\n')
        .filter((line) => NAV_CALL.test(line) && /\bas (?:never|any)\b/.test(line))
        .map((line) => `${file}: ${line.trim()}`),
    )
    expect(cast).toEqual([])
  })

  it('come from a navigation prop that says which navigator it is', () => {
    const bare = files.filter(([, text]) => /\buseNavigation\(\)/.test(text)).map(([file]) => file)
    expect(bare).toEqual([])
  })
})
