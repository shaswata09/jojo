import { defineConfig } from 'vitest/config'

/**
 * The package's own suite. Three configs now cover one source set: this one over
 * `service/`, web's over `web/src`, mobile's over `mobile/src`. No file is run
 * twice and the union is the coverage — which is why `include` below is
 * anchored at this package and does not reach up into the apps.
 *
 * `environment: 'node'` because nothing here renders. The graph, the reducer and
 * the tools are plain functions, and jsdom would cost seconds of startup per run
 * to provide a DOM the layer guards forbid these layers from touching. The
 * IndexedDB tests that DO need a browser-shaped world stayed in web with the
 * IndexedDB driver.
 */
/*
 * There is no `resolve.alias` block, and its absence is the point. It used to
 * map `@/data` at `../web/src/data` so `repo/seed.ts` and `tools/memory.ts`
 * could reach the fixtures while they still lived in the web app. The fixtures
 * are `service/data` now and all 22 specifiers are relative, so the mapping and
 * its twin in tsconfig.base.json are both gone. Nothing replaces them: an alias
 * here would resolve for vitest and for nobody else, and Metro would keep
 * binding the same specifier to `mobile/src/data`.
 */
export default defineConfig({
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
    include: ['kg/**/*.test.ts', 'data/**/*.test.ts', 'test/**/*.test.ts'],

    /**
     * Thirty seconds, because some tests here do real work and the default is
     * five.
     *
     * `kg/crypto/end-to-end.test.ts` pushes a documents-sized backup through
     * the real AES-GCM convoy. Measured on an idle machine it takes about 2.8s
     * — comfortably inside the default — and on a busy one six and a half,
     * which is outside it. It then fails for the machine's load rather than for
     * anything in the code, and a suite that goes red when
     * something else is compiling teaches people to re-run it rather than read
     * it.
     *
     * It is also what made `npm run test:coverage` unrunnable: v8 instrumentation
     * slows it past five seconds every time, so the coverage script this
     * package ships could not complete on any machine.
     *
     * NOT A FIX FOR THE THROUGHPUT ITSELF. The convoy moves about 1.4 MB/s of
     * pure-JS AES-GCM, synchronously, on the device that owns the camera — a real
     * product question for a backup with documents in it, and one this line
     * deliberately does not hide: 30s still fails a genuine hang, which is what a
     * timeout is for.
     */
    testTimeout: 30_000,

    /**
     * A test that runs no assertion fails (Q361). The coverage review found
     * five here whose only `expect` sat under an `if` on the result: had the
     * result's shape changed, each would have passed having checked nothing.
     */
    expect: { requireAssertions: true },

    /**
     * What the coverage number is a number OF.
     *
     * `npm run test:coverage`. Two exclusions, and both are the difference
     * between a figure someone can act on and one they learn to ignore.
     *
     * `kg/react/use-*.ts` are React hooks. This suite is `environment: 'node'`
     * and renders nothing, so every one of them sits at 0% and drags the total
     * down by about nine points — not because they are untested in effect, but
     * because they are thin wrappers over the tools underneath, and those tools
     * are covered here directly. Counting them scores this suite on work it is
     * not the right suite to do. If they ever get a renderer, delete this line
     * before the tests, not after.
     *
     * `*-conformance.ts` are test HARNESSES — the shared driver and file-store
     * suites that web and mobile run against their own implementations. Their
     * uncovered branches are the harness's own failure paths, which only fire
     * when an implementation is broken. Measuring a ruler with itself.
     */
    coverage: {
      provider: 'v8',
      reporter: ['text-summary'],
      include: ['kg/**/*.ts'],
      exclude: ['**/*.test.ts', 'kg/react/use-*.ts', 'kg/**/*-conformance.ts'],

      /*
       * Floors, not targets, for the two layers whose tests are the product's
       * correctness argument. Measured 2026-11-11 on HEAD: core 97.2 lines /
       * 95.4 statements / 97.1 functions / 90.3 branches; agent 98.2 / 96.8 /
       * 98.1 / 89.6. Each floor is a point or two under, so ordinary churn
       * passes and a new untested module of any size does not. Raise them when
       * coverage rises; lowering one is a decision to write down here.
       *
       * Per directory rather than global: `kg/react` sits near 77% for the
       * reason given above, and a global number would let a drop in core hide
       * behind a rise in react.
       *
       * `kg/tools` and `kg/repo` joined them 2026-11-14, set under the lower
       * of two measurements taken that day while other work was landing in
       * both: tools 96.7 lines / 94.1 statements / 95.6 functions / 75.0
       * branches; repo 87.4 / 85.4 / 86.5 / 75.6. Lower than the other two,
       * and set where they are rather than where they ought to be — the point
       * is that the undo, salvage and boot paths in these two layers had no
       * gate signal at all, so new untested code there landed silently. The
       * branch gaps are concentrated in `tools/application.ts`,
       * `repo/boot.ts`, `repo/boot-live.ts` and `repo/seed.ts`; raise these as
       * those are tested.
       */
      /*
       * Raised 2026-11-29 (Q361), after the test-coverage review's tests landed,
       * measured on that tree: core 98.9 / 97.6 / 98.6 / 92.8; agent 98.6 /
       * 97.4 / 98.7 / 90.8; tools 98.0 / 96.3 / 98.1 / 81.8; repo 96.2 / 94.9 /
       * 95.3 / 88.4. And three layers that had no floor at all joined:
       * react 89.3 / 88.4 / 84.7 / 84.1 (the plain modules and the logic lifted
       * out of the hooks; the hook files themselves are still excluded above),
       * storage 99.6 / 97.7 / 97.1 / 92.5, crypto 100 with no branches to count.
       */
      thresholds: {
        'kg/core/**': { lines: 97, statements: 96, functions: 97, branches: 91 },
        'kg/agent/**': { lines: 97, statements: 96, functions: 97, branches: 89 },
        'kg/tools/**': { lines: 96, statements: 94, functions: 96, branches: 80 },
        'kg/repo/**': { lines: 94, statements: 93, functions: 93, branches: 86 },
        'kg/react/**': { lines: 87, statements: 86, functions: 82, branches: 82 },
        'kg/storage/**': { lines: 97, statements: 96, functions: 95, branches: 90 },
        'kg/crypto/**': { lines: 98, statements: 98, functions: 98 },
      },
    },
  },
})
