import path from 'node:path'
// `vitest/config` rather than `vite`: it is the same `defineConfig` widened to
// accept the `test` block below. Imported from 'vite', `test` is an excess
// property and the config fails to typecheck.
import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { execFile } from 'node:child_process'
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs'
import { loadEnv } from 'vite'
import type { Plugin } from 'vite'
import { withScriptPolicy } from './scripts/csp.mjs'
import { buildCodeGraph, collectSources } from './scripts/code-graph.mjs'
import { readFileSync as readManifest } from 'node:fs'
import {
  MIT_TEXT,
  RUNTIME,
  creditProblems,
  packageOfModule,
} from './src/components/guide/credits.ts'
import type { BundledCopy } from './src/components/guide/credits.ts'
import {
  noticeFor,
  renderNotices,
  resolvePackage,
  uniqueNotices,
} from './scripts/licence-notices.mjs'
import type { PackageNotice } from './scripts/licence-notices.mjs'

// https://vite.dev/config/
/**
 * Where the built app will be served from.
 *
 * '/' everywhere except GitHub Pages, which serves a project site under the
 * repository name — so the deploy workflow sets `BASE_PATH=/jojo/` and every
 * asset URL Vite writes is rewritten to match. An env var rather than a
 * literal, because the repository name is deployment configuration and not a
 * fact about this code: a custom domain, or a fork under another name, needs a
 * different value and no code change.
 *
 * `App.tsx` reads the same value back through `import.meta.env.BASE_URL` for
 * the router's basename. One source, so the two cannot disagree.
 */
const base = process.env.BASE_PATH ?? '/'

/**
 * Keeps the Settings page's extension download no older than the extension.
 *
 * `npm run dev` packs `extension/` into `public/jojo-extension.zip` once, before
 * Vite starts, and nothing packed it again — so an extension changed while the
 * dev server ran was served as the OLD zip. Measured 2026-09-11: the zip was
 * built at 11:55, a fix to `background.js` landed at 12:06, and a copy unzipped
 * from Settings went on failing after every Reload, because Reload re-reads the
 * same stale folder.
 *
 * Checked when the zip is ASKED FOR rather than on every save, so editing the
 * extension does not reload the app each time the zip is rewritten: a download
 * whose sources are newer than it is repacked first, and a current one is served
 * as it is. Dev only — `npm run build` packs before it bundles.
 *
 * SERVED HERE, not handed back to Vite. The pack deletes the old zip before it
 * writes the new one, and Vite's list of public files follows its file watcher,
 * which lags: handed on straight after a repack, 3 of 25 downloads came back as
 * the app's index.html — a 200 that was not a zip — because for that moment Vite
 * believed the file did not exist and fell through to the SPA fallback. A corrupt
 * download is worse than a stale one, so the file is streamed from disk here,
 * where it is known to be complete.
 */
function freshExtensionZip(): Plugin {
  const here = fileURLToPath(new URL('.', import.meta.url))
  const extension = path.join(here, 'extension')
  const zip = path.join(here, 'public', 'jojo-extension.zip')
  const newest = (dir: string): number =>
    readdirSync(dir, { withFileTypes: true }).reduce((latest, entry) => {
      const full = path.join(dir, entry.name)
      return Math.max(latest, entry.isDirectory() ? newest(full) : statSync(full).mtimeMs)
    }, 0)
  const pack = () =>
    new Promise<void>((resolve) => {
      execFile(
        process.execPath,
        // `--dev`: this zip is served by the dev server, to a developer whose
        // own server is on one of the localhost ports the shipped zip leaves
        // out (see `scripts/extension-origins.mjs`).
        [path.join(here, 'scripts', 'pack-extension.mjs'), '--dev'],
        { cwd: here },
        () => {
          resolve()
        },
      )
    })
  return {
    name: 'jojo:fresh-extension-zip',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!(req.url ?? '').split('?')[0]?.endsWith('/jojo-extension.zip')) {
          next()
          return
        }
        const serve = () => {
          // A pack that failed leaves nothing to send: let Vite answer as usual.
          if (!existsSync(zip)) {
            next()
            return
          }
          res.statusCode = 200
          res.setHeader('Content-Type', 'application/zip')
          res.setHeader('Content-Length', String(statSync(zip).size))
          if (req.method === 'HEAD') {
            res.end()
            return
          }
          createReadStream(zip).pipe(res)
        }
        const stale = !existsSync(zip) || newest(extension) > statSync(zip).mtimeMs
        if (stale) void pack().then(serve)
        else serve()
      })
    },
  }
}

/**
 * The built page's `script-src` and `worker-src`, hashed from the HTML the
 * build emits. Build only — see `scripts/csp.mjs` for why, and for each source.
 */
function contentSecurityPolicy(analytics: boolean): Plugin {
  return {
    name: 'jojo:csp',
    apply: 'build',
    transformIndexHtml: {
      // Last, so the hash is taken from the inline script as it will ship.
      order: 'post',
      handler: (html) => withScriptPolicy(html, { analytics }),
    },
  }
}

/**
 * The code flow graph the Guide's Control flow graph page draws, computed from
 * the repository's source at build time and served as a virtual module.
 *
 * Never committed: a graph someone has to remember to regenerate is wrong by
 * the next commit. In dev it is recomputed whenever a source file changes, so
 * the page reloads with the graph as the code now stands.
 */
function codeGraph(): Plugin {
  const ID = 'virtual:jojo-code-graph'
  const RESOLVED = `\0${ID}`
  const root = fileURLToPath(new URL('..', import.meta.url))
  return {
    name: 'jojo:code-graph',
    resolveId: (id) => (id === ID ? RESOLVED : null),
    load(id) {
      if (id !== RESOLVED) return null
      return `export default ${JSON.stringify(buildCodeGraph(collectSources(root)))}`
    },
    handleHotUpdate({ file, server }) {
      if (!/\.(ts|tsx|js|mjs)$/.test(file)) return
      const module = server.moduleGraph.getModuleById(RESOLVED)
      if (module) server.moduleGraph.invalidateModule(module)
    },
  }
}

/**
 * Fails the build when it ships a package the Guide's Built with page does not
 * credit, or credits under a licence the package does not state.
 *
 * Read from what the bundle actually contains — every module of every chunk,
 * traced back to the package folder it came from — rather than from
 * package.json, which lists only what jojo imports. That is how the d3 modules
 * (ISC), pako (MIT and Zlib) and tslib (0BSD) shipped uncredited: three levels
 * down, under @xyflow/react and pdf-lib. A module tree-shaken to nothing is
 * not counted; it ships no code. Build only — dev serves no bundle.
 */
function creditedBundle(): Plugin {
  return {
    name: 'jojo:credited-bundle',
    apply: 'build',
    generateBundle(_, bundle) {
      const copies = new Map<string, BundledCopy>()
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk') continue
        for (const [id, rendered] of Object.entries(output.modules)) {
          if (rendered.renderedLength === 0) continue
          const pkg = packageOfModule(id)
          if (pkg === null || copies.has(pkg.dir)) continue
          let manifest: { version?: unknown; license?: unknown } = {}
          try {
            manifest = JSON.parse(
              readManifest(`${pkg.dir}/package.json`, 'utf8'),
            ) as typeof manifest
          } catch {
            // No readable manifest: credited by name, with nothing stated.
          }
          const licence = manifest.license
          copies.set(pkg.dir, {
            name: pkg.name,
            version: typeof manifest.version === 'string' ? manifest.version : '?',
            licence: typeof licence === 'string' ? licence : null,
          })
        }
      }
      const problems = creditProblems([...copies.values()])
      if (problems.length > 0) {
        this.error(
          `jojo:credited-bundle — the bundle ships code the Built with page does not credit:\n  ${problems.join('\n  ')}`,
        )
      }
    },
  }
}

/**
 * Writes the licence texts the bundle owes into `dist/`, beside the code.
 *
 * The minifier strips every licence comment, so without this the built app
 * redistributed MIT, ISC, BSD and Apache-2.0 code — firebase, pdfjs-dist and
 * class-variance-authority among it — with none of the notices those licences
 * require to go with it, and the Guide said the Apache text "ships at
 * node_modules/<pkg>/LICENSE", which is not a place a visitor to GitHub Pages
 * can look. Three files, linked from Guide → Built with:
 *
 *   LICENSE.txt               jojo's own licence, the full Apache-2.0 text.
 *   NOTICE.txt                the repository's NOTICE, which §4(d) asks to pass on.
 *   THIRD-PARTY-NOTICES.txt   every package this build put in the bundle, with
 *                             its own licence and NOTICE files verbatim and the
 *                             Apache-2.0 terms once (`scripts/licence-notices.mjs`),
 *                             then THIRD-PARTY-NOTICES.md for what is not a
 *                             package (the model, the vendored components).
 *
 * The package list is the bundle's own: every module of every chunk traced to
 * its package folder, as `jojo:credited-bundle` does. Added to it are the
 * credited packages whose output reaches `dist/` without being a module of a
 * chunk — the fonts' .woff2 files and the CSS Tailwind compiles in — and the
 * credits marked `inside` another package (core-js, compiled into pdf.js),
 * which no trace can see. A `.txt` name rather than a bare `LICENSE`, because
 * GitHub Pages serves an extensionless file as a download.
 *
 * Build only: the dev server has no bundle to read, and a list made up for it
 * would be the kind of notices file this replaces.
 */
function licenceNotices(): Plugin {
  const web = fileURLToPath(new URL('.', import.meta.url))
  const repo = path.join(web, '..')
  return {
    name: 'jojo:licence-notices',
    apply: 'build',
    generateBundle(_, bundle) {
      const dirs = new Set<string>()
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk') continue
        for (const [id, rendered] of Object.entries(output.modules)) {
          if (rendered.renderedLength === 0) continue
          const pkg = packageOfModule(id)
          if (pkg !== null) dirs.add(pkg.dir)
        }
      }
      for (const credit of RUNTIME) {
        if (credit.inside !== undefined) continue
        const dir = resolvePackage(credit.name, web)
        if (dir !== null) dirs.add(dir)
      }
      const embedded: PackageNotice[] = RUNTIME.filter((c) => c.inside !== undefined).map((c) => ({
        name: c.name,
        version: c.version,
        licence: c.licence,
        texts: [
          {
            file: `compiled into ${c.inside ?? ''}`,
            text: `Copyright (c) ${c.holder ?? ''}\n\n${c.licence === 'MIT' ? MIT_TEXT : ''}`.trim(),
          },
        ],
        notices: [],
        missing: null,
        shared: [],
      }))
      // A folder with no readable manifest still shipped code: it is named
      // from its path, with the gap said, rather than dropped or fatal.
      const read = (dir: string): PackageNotice => {
        try {
          return noticeFor(dir)
        } catch {
          return {
            name: path.basename(dir),
            version: '?',
            licence: null,
            texts: [],
            notices: [],
            missing: `No readable package.json in ${path.relative(repo, dir)}; see the Built with page's credit.`,
            shared: [],
          }
        }
      }
      const notices = uniqueNotices([...[...dirs].map(read), ...embedded])
      const text = (file: string) => readManifest(path.join(repo, file), 'utf8')
      this.emitFile({
        type: 'asset',
        fileName: 'THIRD-PARTY-NOTICES.txt',
        source: renderNotices({
          title: 'jojo web app: third-party notices',
          preface: `The web app at this address is jojo, Copyright 2026 Shaswata Mitra, licensed under the Apache License, Version 2.0 (LICENSE.txt beside this file; NOTICE.txt carries the project's notice). It is built from the open-source packages listed below, each under its own licence. This file was generated by the build from the packages the bundle contains: each package's own licence and NOTICE files are reproduced as the package ships them, and where a package ships the full Apache-2.0 text it is printed once, under "Apache License 2.0", instead of once per package.`,
          notices,
          extra: [
            {
              heading: 'What is not an npm package (THIRD-PARTY-NOTICES.md)',
              text: text('THIRD-PARTY-NOTICES.md'),
            },
          ],
        }),
      })
      this.emitFile({ type: 'asset', fileName: 'LICENSE.txt', source: text('LICENSE') })
      this.emitFile({ type: 'asset', fileName: 'NOTICE.txt', source: text('NOTICE') })
    },
  }
}

const envDir = fileURLToPath(new URL('..', import.meta.url))
/** Same test as `ANALYTICS_CAPABILITY` needs at least: a measurement id to load gtag for. */
const analyticsBuilt =
  (loadEnv('production', envDir, 'VITE_')['VITE_ANALYTICS_ID'] ?? '').trim() !== ''

export default defineConfig({
  base,
  plugins: [
    react(),
    tailwindcss(),
    freshExtensionZip(),
    contentSecurityPolicy(analyticsBuilt),
    codeGraph(),
    creditedBundle(),
    licenceNotices(),
  ],
  /*
   * `.env` lives at the REPO ROOT, not in `web/`.
   *
   * Vite's default is its own root, which is this directory — and that would put
   * the Firebase config and the two reporting flags inside the web workspace,
   * where the phone build cannot see them and where a second copy would appear
   * the first time somebody needed one of the same values elsewhere. One file at
   * the top, gitignored, listed in `.env.example`.
   *
   * The VITE_ prefix rule still applies and is the safety mechanism: anything in
   * that file without the prefix is not exposed to the bundle at all.
   */
  envDir,
  /**
   * A same-origin path to MarkItDown, because a browser cannot reach it directly.
   *
   * `markitdown-mcp` sends no CORS headers and answers the preflight with 405 —
   * measured against 0.0.1a4, not assumed — so a page on one port cannot POST to
   * it on another however local both are. React Native has no such rule, which
   * is why the phone talks to it straight and only the web needs this.
   *
   * The proxy is the dev server's, so it is the dev story. A built copy of jojo
   * needs the same path served by whatever is serving the app; the Settings card
   * says so rather than leaving someone to discover it from an opaque
   * `TypeError`.
   */
  server: {
    proxy: {
      '/reader': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
        rewrite: (at) => at.replace(/^\/reader/, ''),
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
    /*
     * One React in the bundle, and under the workspace this has to be said.
     *
     * `mobile/` pins react 19.1.0 (Expo 54 / RN 0.81) and this app needs
     * >=19.2.7 for react-router, so the two genuinely cannot meet — npm hoists
     * mobile's copy to the root and nests web's. That is correct, and harmless
     * only for as long as nothing pulls the hoisted one into THIS bundle.
     *
     * `@jojo/service/react` is what changed the risk: it lives outside this
     * package and resolves its own `react`, so without deduping, a shared hook
     * and the component calling it could hold different React instances — which
     * surfaces as "invalid hook call" or, worse, two separate dispatchers with
     * silently unshared context.
     *
     * `tsconfig.app.json` pins the TYPE side through `paths` for the same
     * reason; this is the runtime half of that pair.
     */
    dedupe: ['react', 'react-dom'],
  },
  /**
   * One chunk per language, not one per catalog file.
   *
   * `src/i18n/i18n.ts` loads a language's catalogs lazily, and each JSON file
   * would otherwise be its own chunk: picking Japanese meant ~40 requests for
   * files of a few kilobytes each. Grouped, it is one request per language,
   * and English — bundled eagerly — is left where it is.
   */
  build: {
    /**
     * `dist/` unless `JOJO_DIST` says otherwise — the same variable
     * `scripts/spa-fallback.mjs` and `scripts/make-sw.mjs` read. gate.sh sets
     * it to a scratch directory so that checking the build does not wipe a
     * `dist/` somebody is serving; because the directory is a parameter of the
     * real `build:bundle` script, the gate runs that script and not a copy of
     * its steps. `emptyOutDir` is spelled out because Vite only empties by
     * default when the directory is inside the project, and a scratch one is not.
     */
    outDir: process.env.JOJO_DIST ?? 'dist',
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: (id: string) => {
                const locale = /\/src\/i18n\/locales\/([^/]+)\/[^/]+\.json$/.exec(id)?.[1]
                return locale === undefined || locale === 'en' ? null : `locale-${locale}`
              },
            },
          ],
        },
      },
    },
  },
  /**
   * Vitest reads this file, so the `@/` alias above is the one the tests get —
   * there is no second copy to keep in step.
   *
   * `environment: 'node'` because nothing under test renders. The graph, the
   * reducer and the whole of `src/kg` are plain functions, and jsdom would cost
   * seconds of startup per run to provide a DOM none of them touch. A test that
   * needs IndexedDB imports `fake-indexeddb/auto` itself rather than paying for
   * a browser-shaped environment globally.
   */
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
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
     * Thirty seconds, as the service suite has (`service/vitest.config.mts`
     * explains it at length), so only a genuine hang fails.
     *
     * With several suites running at once — concurrent sessions and review
     * agents do that in this repo — tests that pass alone in under a second
     * timed out at the default five (review 3, coverage-13). The two measured
     * here had causes of their own, fixed rather than hidden: one compiled a
     * module graph inside the test with a dynamic `import()`
     * (`reader-relay.test.ts`), the other ran an `expect` per bone per frame
     * (`robot-rig.test.ts`). What remains slow does real work against real
     * sockets (`mcp-link.test.ts`), and a loaded machine stretches it. A red
     * gate caused by load teaches people to re-run rather than read the
     * failure.
     */
    testTimeout: 30_000,
    /**
     * Only so that `import css from '@/index.css?raw'` returns the stylesheet.
     *
     * Vitest stubs every id matching `.css` with an empty module by default,
     * and it matches on the id, so the `?raw` query does not escape it — the
     * import silently yields `''`. A test that reads an empty stylesheet finds
     * no tokens and no selectors, and then passes, which is the failure mode
     * this whole test suite exists to avoid.
     *
     * The cost is nil: no test imports a stylesheet for its styles, and the one
     * that reads `index.css` reads it as text. Turning this on does not put a
     * DOM anywhere — `environment` above is still `node`.
     */
    css: true,

    /**
     * A test that runs no assertion fails (Q361). The coverage review found
     * tests whose only `expect` sat under an `if` that a changed result shape
     * would skip — green, having checked nothing.
     */
    expect: { requireAssertions: true },

    /**
     * Floors for the code this suite can actually run (Q361).
     *
     * `npm run test:coverage`, which the gate and CI run. `.ts` only: the
     * `.tsx` components are not rendered here (D20), so counting them would
     * score this suite on work it does not do — their behaviour is held by the
     * plain modules lifted out of them, by the browser smoke test of the built
     * app (`scripts/smoke.mjs`), and that is the point of both. Measured
     * 2026-11-29 after the test-coverage work; each floor is a point or two
     * under, so ordinary churn passes and a new untested module does not.
     * Raise them when coverage rises; lowering one is a decision to write here.
     */
    coverage: {
      provider: 'v8',
      reporter: ['text-summary'],
      include: ['src/lib/**/*.ts', 'src/kg/**/*.ts', 'src/components/**/*.ts', 'src/i18n/**/*.ts'],
      exclude: ['**/*.test.ts', '**/*.d.ts'],
      thresholds: {
        // Measured: lib 80.4 / 79.2 / 77.0 / 73.7, kg 94.1 / 92.2 / 91.8 / 82.6,
        // components (the .ts modules) 80.2 / 80.2 / 81.7 / 77.3.
        'src/lib/**': { lines: 78, statements: 77, functions: 75, branches: 71 },
        'src/kg/**': { lines: 92, statements: 90, functions: 89, branches: 80 },
        'src/components/**': { lines: 78, statements: 78, functions: 79, branches: 75 },
      },
    },
  },
})
