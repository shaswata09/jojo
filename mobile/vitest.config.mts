import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

/**
 * The test runner, for what is left of this app's own code.
 *
 * It used to cover 21 copied graph-layer test files plus `tools/coverage.test.ts`
 * — 333 tests, of which roughly 313 re-ran assertions the web app was already
 * making about the same source. That copy is gone: the graph layer is
 * `@jojo/service` and its suite runs there, once. What remains under `src/kg` is
 * `storage/rn-driver.ts`, the one genuinely platform-specific file in this
 * repo, and `storage/rn-conformance.test.ts`, which runs the SHARED `Driver`
 * contract over it. That file is the reason `src/kg` is still in the glob.
 *
 * `environment: 'node'`. Neither of the two included directories touches a DOM
 * or a React Native API — `rn-driver` reaches AsyncStorage through a mock — and
 * a runner that had to boot a React Native environment to exercise them would be
 * evidence that property had been lost.
 *
 * `src/theme` joined them, for one file. `tokens.ts` is numbers — no DOM, no
 * React Native API, nothing to render — and `slopFor` is the rule that decides
 * how big a control is under a thumb. There is no way to MEASURE a rendered
 * target here, which is exactly why the arithmetic behind them should not also
 * go unchecked: a `slopFor` that quietly stopped reaching 44 would leave every
 * call site reading correctly and every target too small.
 *
 * Rendering the screens is still out. They are React Native components, and
 * testing them needs a renderer, a native module mock table and a decision
 * about which of the two this project wants — the include below now reaches
 * their folders, for the pure modules that live beside them.
 * The cost of leaving them out is higher than it was: with the graph layer gone
 * from this package, `buildMonth`'s today marker and the label-tone swatches are
 * the sort of thing only a person looking at a phone will catch, which is why
 * the migration carries a written behavioural checklist alongside this file.
 */
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    environment: 'node',
    /**
     * One time zone for every machine (Q361): America/Chicago, where the
     * zone-dependent tests were measured. CI runs in UTC, where a day is never
     * split by the offset and DST never moves a clock, so four tests that
     * guarded their decisive assertion with "if this zone can tell" skipped it
     * there every time. A zone with an offset and a 23- and 25-hour day makes
     * them real everywhere. Tests that need another zone set it themselves
     * (`service/test/dayof.test.ts`).
     */
    env: { TZ: 'America/Chicago' },
    /**
     * Every `*.test.ts` under `src`, components and screens included (review
     * 2026-11-18, coverage-14). The list of four folders meant a test placed
     * next to a pure module in `src/components` (`tour-logic.ts`,
     * `scanner-page.ts`, …) never ran and the gate stayed green — the trap R35
     * closed for the service. Still `.ts` only and still `node`: a test that
     * needs to RENDER a screen is the decision deferred above, and would fail
     * here loudly rather than be skipped quietly.
     */
    include: ['src/**/*.test.ts'],
    /**
     * Thirty seconds, as the service's suite has (see its config for the
     * measurements). Alone, every file here finishes in well under the 5 s
     * default; with the web and service suites running beside it — as
     * concurrent sessions and review agents do in this repo — the launcher-icon
     * redraws and a first import that pulled in twenty locales' catalogs ran
     * past it (coverage-13). It failed for the machine's load rather than for
     * anything in the code, and a suite that goes red when something else is
     * compiling teaches people to re-run it rather than read it. 30 s still
     * fails a genuine hang.
     */
    testTimeout: 30_000,

    /**
     * A test that runs no assertion fails (Q361): an `expect` under an `if`
     * that a changed result skips is a test that checked nothing and passed.
     */
    expect: { requireAssertions: true },

    /**
     * Floors for the code this suite can run (Q361). `npm run test:coverage`,
     * which the gate and CI run. `.ts` only — screens are `.tsx` and are not
     * rendered here; what they decide lives in `src/lib` now, and the device
     * suite (`android/app/src/androidTest`) uses the screens themselves.
     * Measured 2026-11-29; a point or two under, so a new untested module
     * fails and ordinary churn does not. Raise when coverage rises.
     */
    coverage: {
      provider: 'v8',
      reporter: ['text-summary'],
      include: [
        'src/lib/**/*.ts',
        'src/kg/**/*.ts',
        'src/components/**/*.ts',
        'src/screens/**/*.ts',
      ],
      exclude: ['**/*.test.ts', '**/*.d.ts'],
      thresholds: {
        // Measured: lib 86.3 / 84.2 / 85.2 / 78.3, kg 91.7 / 88.0 / 88.2 / 86.8.
        'src/lib/**': { lines: 84, statements: 82, functions: 83, branches: 76 },
        'src/kg/**': { lines: 89, statements: 86, functions: 86, branches: 84 },
      },
    },
  },
})
