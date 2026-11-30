import { describe, expect, it } from 'vitest'
import onboardingSource from './Onboarding.tsx?raw'
import settingsSource from '@/routes/Settings.tsx?raw'
import crashPanelSource from '@/components/settings/CrashPanel.tsx?raw'
import { nextSetupStage } from '@/lib/onboarding'

// @ts-expect-error TS2307 — node:fs has no types under tsconfig.app.json; the phone's sources are outside this app.
const fs = (await import('node:fs')) as { readFileSync: (p: string, enc: 'utf8') => string }

/** Repo-relative from this file's directory (web/src/components/common). */
const ROOT = new URL('../../../../', import.meta.url).pathname
const mobile = (rel: string) => fs.readFileSync(`${ROOT}mobile/src/${rel}`, 'utf8')

/**
 * Q174 — crash reporting asks first, on the last setup step, and Settings can
 * change the answer, on both platforms.
 *
 * D20 rules out mounting the dialog sequence; its order is `nextSetupStage`, a
 * plain function. That order is the decision: the question comes after every
 * other setup step and before the tour, because the tour navigates away the
 * moment it is accepted. The phone's order is still only branch order in its
 * component, so it is read from source. What the answer then does is tested in
 * `analytics.requests.test.ts` and `core/crash.test.ts`.
 */

/** Position of a branch in the source, failing loudly if it is gone. */
function at(source: string, needle: string): number {
  const i = source.indexOf(needle)
  expect(i, needle).toBeGreaterThan(-1)
  return i
}

describe('Q174: the reporting question and the switch that changes it', () => {
  it('asks on the web as the last setup step, after the others and before the tour', () => {
    const none = {
      details: false,
      model: false,
      reader: false,
      extension: false,
      crash: false,
      tour: false,
    }
    const gate = (offered: Partial<typeof none>) => ({
      fresh: false,
      isBlank: false,
      modelConfigured: true,
      offered: { ...none, ...offered },
    })
    // Not before any other setup step…
    expect(nextSetupStage(gate({}))).toBe('model')
    expect(nextSetupStage(gate({ model: true }))).toBe('extension')
    expect(nextSetupStage(gate({ model: true, extension: true }))).toBe('reader')
    // …then it, and only then the tour.
    expect(nextSetupStage(gate({ model: true, extension: true, reader: true }))).toBe('crash')
    expect(nextSetupStage(gate({ model: true, extension: true, reader: true, crash: true }))).toBe(
      'tour',
    )
    // And the sequencer shows the reporting step for that stage.
    expect(onboardingSource).toMatch(/return <CrashStep onSkip=\{\(\) => finish\('crash'\)\}/)
  })

  it('does not record the question as asked when a build could ask nothing', () => {
    /*
     * The silent opt-in. With both capabilities compiled out the step is
     * passed over, and it used to call `finish('crash')` on the way — writing
     * the stage key that `analyticsEnabled()` reads as "asked, took the
     * default". A later build with analytics on then never asked, and read the
     * person as having answered. D20 rules out mounting the sequence, so the
     * branch is read from source: between the capability test and its
     * `return null`, nothing may mark the stage.
     */
    const start = at(
      onboardingSource,
      "if (CRASH_CAPABILITY === 'off' && ANALYTICS_CAPABILITY === 'off') {",
    )
    const branch = onboardingSource.slice(start, onboardingSource.indexOf('return null', start))
    expect(branch).not.toContain("finish('crash')")
    expect(branch).not.toContain('markOffered')
    expect(branch).toContain('setCrashOffered(true)')
  })

  it('asks on the phone before the tour, too', () => {
    const source = mobile('components/common/Onboarding.tsx')
    const ask = at(source, 'if (!offered.reporting && REPORTING_ASKABLE) {')
    expect(at(source, 'return <ReportingStep ')).toBeGreaterThan(ask)
    expect(ask).toBeLessThan(at(source, 'if (!offered.tour) {'))
  })

  it('lets Settings turn crash reports and usage on and off, on both platforms', () => {
    expect(settingsSource).toContain('<CrashPanel />')
    expect(crashPanelSource).toMatch(/setCrashEnabled\(next\)/)
    expect(crashPanelSource).toMatch(/setAnalyticsEnabled\(next\)/)

    expect(mobile('screens/SettingsScreen.tsx')).toContain('<CrashPanel />')
    const phonePanel = mobile('components/common/CrashPanel.tsx')
    expect(phonePanel).toMatch(/setCrashEnabled\(next\)/)
    expect(phonePanel).toMatch(/setAnalyticsEnabled\(next\)/)
  })
})

/**
 * Which switch in Settings' privacy panel changes which setting, and what each
 * switch shows. The call's spelling above (`setAnalyticsEnabled(next)`) passes
 * with the usage switch wired to the crash setting, or showing the crash
 * state; this reads each `SettingRow` on its own and holds its switch's
 * `checked`, its setter and its gate together. A text pin, not an executed
 * test: the panel is two switches with no decision between them (D20).
 */
describe('the privacy switches in Settings (web)', () => {
  const code = crashPanelSource
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')

  /** The setting row with this focus id, up to the end of its `control`. */
  const row = (focusId: string) => {
    const start = at(code, `focusId="${focusId}"`)
    return code.slice(start, code.indexOf('/>\n', code.indexOf('aria-label', start)))
  }

  /** The gate a row sits under: the nearest `X_CAPABILITY === 'off' ? null` before it. */
  const gateOf = (focusId: string) => {
    const before = code.slice(0, at(code, `focusId="${focusId}"`))
    return [...before.matchAll(/\{(\w+_CAPABILITY) === 'off' \? null : \(/g)].at(-1)?.[1]
  }

  const switchOf = (focusId: string) =>
    /<Switch\s+checked=\{(\w+)\}\s+onCheckedChange=\{\((\w+)\) => \{\s*(\w+)\(\2\)\s+(\w+)\(\2\)/.exec(
      row(focusId),
    )

  it('turns usage statistics on and off with the usage switch, which shows the usage setting', () => {
    const usage = switchOf('crash-usage')
    expect(usage, 'the usage row draws one switch').not.toBeNull()
    const [, shown, , setter, setShown] = usage ?? []
    expect(setter).toBe('setAnalyticsEnabled')
    expect(code).toMatch(
      new RegExp(`const \\[${shown}, ${setShown}\\] = useState\\(analyticsEnabled\\)`),
    )
    expect(gateOf('crash-usage')).toBe('ANALYTICS_CAPABILITY')
  })

  it('turns crash reports on and off with the crash switch, which shows the crash setting', () => {
    const crash = switchOf('crash-keep')
    expect(crash, 'the crash row draws one switch').not.toBeNull()
    const [, shown, , setter, setShown] = crash ?? []
    expect(setter).toBe('setCrashEnabled')
    expect(code).toMatch(
      new RegExp(`const \\[${shown}, ${setShown}\\] = useState\\(crashEnabled\\)`),
    )
    expect(gateOf('crash-keep')).toBe('CRASH_CAPABILITY')
  })
})
