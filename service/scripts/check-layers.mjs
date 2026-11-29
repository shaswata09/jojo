/**
 * Enforces the import direction inside kg, and around src/data.
 *
 * The layer rule is the whole architecture: imports point strictly downward,
 * L4 -> L3 -> L2 -> L1 -> L0, never upward. Left to good intentions it survives
 * about two weeks — a tool reaches for a driver singleton because it is right
 * there, `core` imports a React type because the editor auto-imported it, and
 * by the time anyone notices, the boundary that made the model testable without
 * a browser is gone and getting it back is a refactor rather than a revert.
 *
 * So the boundary is greppable in the import line AND checked in `npm run
 * lint`. A violation is a failed lint, not a review comment somebody has to
 * remember to make.
 *
 * Deliberately regex-based rather than AST-based: the thing being matched is a
 * module specifier, which is a string literal at a fixed position in a
 * statement, and a parser dependency to read it would be a layer violation of
 * its own kind. False negatives here are cheap (a weird import spelling goes
 * unchecked); false positives would be expensive, so the patterns are narrow.
 *
 * This file only sees imports. `window.addEventListener` is not an import, so
 * the other half of the boundary — no DOM, no Node built-ins, no wall clock in
 * the portable layers — is enforced by `check-platform.mjs`, which parses
 * because identifiers, unlike module specifiers, cannot be matched by regex
 * without firing on `props.location` and the word "document" in a tool summary.
 * Both run in `npm run lint`.
 */

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import path from 'node:path'
/*
 * The patterns live next door, and the split is not tidiness.
 *
 * They ARE the guard — everything below is bookkeeping over the strings they
 * return, so a pattern that fails to match is a rule that silently does not
 * exist. That is not hypothetical: `[^\n;]*?` in the import clause meant a
 * multi-line import was invisible to every rule in this file, and the guard
 * printed its success line over a `core` -> `repo` edge. This file runs a walk
 * and calls `process.exit(1)` at import time, so it cannot be imported by a
 * test; `import-specifiers.mjs` has nothing to run, and
 * `test/import-specifiers.test.ts` holds the wrapped-import cases.
 */
import { specsIn, todayImportsIn } from './import-specifiers.mjs'
import { cyclesIn } from './import-cycles.mjs'
/*
 * The fixtures rule is next door for the same reason the patterns are: this
 * file exits at import time, and a rule a test cannot run is a rule nobody has
 * watched fail. `fixture-imports.mjs` is pure, and `test/fixture-imports.test.ts`
 * runs it on planted trees. See the fixtures section at the foot of this file.
 */
import { FIXTURES, findFixtureImports, findFixtureReexports } from './fixture-imports.mjs'

/*
 * `SERVICE` is the package root, not the app root. This guard used to live in
 * `web/scripts/` and resolve to `web/`, which is why mobile's copy of `src/kg`
 * was never checked by it: 18 layer violations sat there unreported for as
 * long as the copy existed. There is one tree now, it is this one, and both
 * apps reach the guard through `npm -w @jojo/service run lint`.
 *
 * `ROOT` is the repo root, because this guard no longer stops at the package
 * edge.
 *
 * The one platform-specific file left outside — `mobile/src/kg/storage/
 * rn-driver.ts` — is precisely the kind of file the layer rule exists for, and
 * it was the only file in the repo that no import guard had ever read. See
 * ADAPTERS at the foot of this file.
 *
 * Both roots, `appRoots()` (every app in the workspace) and `walk()` come from
 * `workspace.mjs`, which the three guards share and which carries the reason
 * all three stopped naming their two apps by hand.
 */
import { SERVICE, ROOT, appRoots, walk } from './workspace.mjs'
const KG = path.join(SERVICE, 'kg')
/*
 * Declared up here with KG rather than beside the data walk further down,
 * because the kg walk now has to recognise a `../../data/…` specifier as the
 * fixtures. `const` is not hoisted — left where it was, the first `repo/seed.ts`
 * import would have thrown a ReferenceError out of the temporal dead zone
 * instead of reporting a violation.
 */
const DATA = path.join(SERVICE, 'data')

/**
 * What each layer may import.
 *
 * `internal` is the set of sibling layers under kg. `alias` is the set of
 * `@/…` prefixes outside kg — empty for every layer now, and see below.
 * `packages: false` bans third-party imports outright, which is what "core
 * imports nothing outside core" actually means — not merely "no React".
 *
 * Every `alias` list read `['@/data']` for repo, tools and react until the
 * fixtures moved into this package. They are all `[]` now, and the emptiness is
 * the rule rather than a tidy-up: `@/` resolves against the CONSUMING app's
 * root, so the grant that let `repo/seed.ts` read the fixtures on web would have
 * bound the identical line to `mobile/src/data` on the phone. The grant itself
 * survives — the fixtures are `service/data` and DATA_READERS still names the
 * two modules allowed to read them — but it is spelled relatively and enforced
 * in the relative branch of the walk.
 */
const RULES = {
  core: {
    label: 'L1 core',
    internal: ['core'],
    alias: [],
    packages: false,
    react: false,
  },
  /*
   * The one layer that exists because an implementation must NOT be duplicated.
   *
   * Every other adapter in this repo lives in an app, because the platforms
   * genuinely differ. Cryptography is the exception: both ends of a pairing must
   * derive byte-identical keys, and two implementations that disagree fail at
   * the key confirmation — which looks exactly like being under attack. So the
   * `Secrets` port is implemented once, in pure JavaScript with no platform
   * surface, and both apps import the same module.
   *
   * `packages: true` because it is the whole point: `core` is `packages: false`
   * and must stay that way, so the primitives cannot live there. It may read
   * `core` for the port's types and nothing else — a crypto layer that learns
   * what an application is has stopped being a crypto layer.
   */
  crypto: {
    label: 'L1 crypto',
    internal: ['core', 'crypto'],
    alias: [],
    packages: true,
    react: false,
  },
  storage: {
    label: 'L0 storage',
    // Never `core`. This layer moves opaque JSON blobs plus a primary key; if
    // storage learns what an application is, the boundary has already failed.
    internal: ['storage'],
    alias: [],
    packages: true,
    react: false,
  },
  repo: {
    label: 'L2 repo',
    internal: ['core', 'storage', 'repo', 'log'],
    // `repo/seed.ts` compiles the fixtures into nodes and edges. It reads them
    // as `../../data/…` now; see DATA_READERS.
    alias: [],
    packages: true,
    react: false,
  },
  tools: {
    label: 'L3 tools',
    internal: ['core', 'tools', 'log'],
    alias: [],
    packages: true,
    react: false,
    // A tool takes the Repository INTERFACE. Never a driver, never a
    // singleton — a tool that reaches for the live repo cannot be run inside
    // someone else's transaction, which is the one thing `ctx.call` needs.
    //
    // `repo/seed` is on the list for the same reason rather than as an
    // exception: it is a pure function from the fixtures to nodes and edges.
    // `tools/memory.ts` calls it, which is what ended the two-compiler split —
    // and the entry is what lets `tools/memory.ts` come OFF DATA_READERS, so a
    // third walk over `../../data/…` cannot be written there without failing
    // this check.
    allow: ['repo/repository', 'repo/journal', 'repo/seed'],
  },
  agent: {
    /*
     * L3.5 — above tools, below react. It reads the tool REGISTRY, which is why
     * it may name `tools`; it is not a tool, which is why nothing under `tools`
     * may name it back, and the downward rule is what enforces that.
     *
     * `repo` is deliberately absent. The agent is handed a `ToolHost` — three
     * functions it can call — rather than a repository it could reach into, for
     * the same reason `tools` takes the Repository interface: a module that can
     * find the live store cannot be run inside someone else's transaction, and
     * cannot be tested against a two-line fake.
     *
     * No React either, though it is what the UI drives. The loop emits events
     * through a callback the caller supplies; a hook here would put the one
     * piece of this feature worth testing behind a renderer.
     */
    label: 'L3.5 agent',
    internal: ['core', 'tools', 'agent', 'log'],
    // Tests only. See `allowInTests` at the enforcement site for why this is not
    // a plain `allow`: the agent's tests run against a real repository so that
    // "the agent changed the graph" is a claim about the graph, while its
    // production code may only ever hold a `ToolHost`.
    allowInTests: ['repo/repository'],
    alias: [],
    packages: true,
    react: false,
  },
  react: {
    label: 'L4 react',
    internal: ['core', 'storage', 'repo', 'tools', 'agent', 'react', 'log'],
    /*
     * `@/lib` is gone, and it is worth saying why rather than leaving a shorter
     * list. It was allowed here because the toast context used to live in
     * `src/lib`; the interface moved to `kg/react/toast.ts` and only the web
     * adapter stayed behind. Since then `check-platform.mjs` has banned the same
     * import as a DOM module — so the two guards disagreed, and only the second
     * one was load-bearing. A rule that another rule already contradicts is a
     * rule nobody can reason from: whichever file you read first tells you the
     * wrong thing. There are no `@/lib` imports under `kg/react` to remove.
     *
     * Nothing replaced it. `projections.test.ts` reaches the fixtures, and it
     * does so relatively like everything else in the package.
     */
    alias: [],
    packages: true,
    react: true,
  },
  log: { label: 'log', internal: ['log'], alias: [], packages: false, react: false },
}

/**
 * The only production modules under kg that may import `@/data`.
 *
 * The alias on its own was never the rule anyone meant. The comment above `repo`
 * used to read "`repo/seed.ts` … is the only reader of them in the whole layer",
 * and it was false by a factor of six: `tools/support.ts` took `daysBetween` and
 * re-exported `STAGE_LABEL`, `tools/application.ts` and two siblings took
 * `shortDate`, `tools/keyword.ts` took a colour list, and four modules under
 * `kg/react` took date selectors, `profileIsBlank` and the stage vocabulary. A
 * grant written for two files had quietly become a grant for twelve, and the
 * comment describing it stayed accurate-sounding the whole time.
 *
 * It matters beyond tidiness because `@/…` resolves against the CONSUMER's
 * project root. The app in `mobile/` maps `@/*` to its own `src`, so a shared
 * `kg/tools/timeline.ts` asking for `@/data/timeline` used to get
 * `mobile/src/data/timeline.ts` — a file that existed, that had drifted from
 * this one, and that failed no check. The failure mode is not a missing module;
 * it is the wrong module, silently. That copy is deleted and `check-no-copies.
 * mjs` now forbids `mobile/src/data` from existing at all, so the hazard is
 * historical rather than live — but the grant stays narrow, because what made it
 * survivable was never the alias. Everything the service layer actually needed
 * moved into `kg/core` (`dates.ts`, `profile.ts`, `STAGE_LABEL` in `model.ts`).
 *
 * This paragraph used to end "and what is left here is genuinely the demo
 * dataset", and for as long as it said so it was false. `data/` still declared
 * `STAGES`, `PERIODS` and the three vault orderings, and re-exported the date
 * algebra and some twenty model names, because both APPS imported all of it
 * from there — 195 files of them — and this guard looked only at who under
 * `kg` read the fixtures, never at who outside the package did. The vocabulary
 * is in `kg/core/model-*.ts` now, the apps import `kg/core` by name, and the
 * sentence is true as of 2026-11-29: the fixtures section at the foot of this
 * file fails a `data/` module that re-exports anything, and an app file that
 * imports one without being named.
 *
 * ONE ENTRY, and that is the point of it. `tools/memory.ts` was the second, and
 * it was a second COMPILER over the same arrays — the R-1 shape, drifted, with
 * `memory.reset` producing dates and slugs `repo/seed.ts` did not. It calls
 * `seedToGraph` now and reads no fixture, so a set that has grown back to two
 * entries is the signal that a second one is being written.
 *
 * Tests are exempt. A test that seeds from the same fixture the seeder reads is
 * asserting against the real input, which is the point of it; the hazard above
 * is about code that SHIPS.
 */
const DATA_READERS = new Set(['repo/seed.ts'])

/** Banned everywhere under kg: a domain write must not reach up into the UI. */
const UPWARD = ['@/components', '@/routes', '@/kg/../']

/**
 * The package must never import itself by name. Measured, not theorised.
 *
 * With the fixtures relative, `tools/keyword.ts` writing `'../../data/labels'`
 * is reported by DATA_READERS below. The same file writing
 * `'@jojo/service/data/labels'` was reported by nothing at all — it is a bare
 * specifier, so it fell past the relative branch and past the `@/` branch and
 * out the far side as an ordinary package import, which `tools` is allowed to
 * make. The transcript read "check-layers: kg and data import direction is
 * clean", which is the worst possible output for an import that had just
 * side-stepped the allowlist.
 *
 * So the rule that keeps this package 100% relative internally is now a check
 * rather than a habit. Two independent reasons it has to hold anyway: the
 * exports map is a TYPE-level boundary and Metro was measured falling back to
 * file-based resolution with a warning rather than an error on an undeclared
 * subpath, and a self-import re-enters through the workspace symlink, which
 * gives the bundler a second copy of a module the graph expects to be a
 * singleton.
 */
const SELF = '@jojo/service'
const isSelfImport = (spec) => spec === SELF || spec.startsWith(`${SELF}/`)

const REACT_PACKAGES = /^(react|react-dom|react-router|@react-|radix-ui|cmdk|lucide-react)/

/**
 * The two packages a `*.test.ts` may import in a layer that bans packages.
 *
 * `core` and `log` are the layers that must import nothing, and their tests
 * still have to say `import { describe } from 'vitest'`. Exempting the whole
 * `packages` rule for test files would let `idb` into a core test and, from
 * there, into the module it is testing; naming the two runners keeps the ban
 * exactly as strict for everything that ships.
 */
const TEST_PACKAGES = /^(vitest|fake-indexeddb)(\/|$)/
const isTest = (file) => /\.test\.tsx?$/.test(file)

/** 'core/model.ts' -> 'core'; 'log.ts' -> 'log'. */
const layerOf = (relFromKg) => {
  const first = relFromKg.split(path.sep)[0]
  return first.endsWith('.ts') ? path.basename(first, '.ts') : first
}

const lineOf = (source, spec) => {
  const at =
    source.indexOf(`'${spec}'`) >= 0 ? source.indexOf(`'${spec}'`) : source.indexOf(`"${spec}"`)
  return at < 0 ? 1 : source.slice(0, at).split('\n').length
}

const failures = []
/**
 * Package-relative for the package's own files, repo-relative for the adapters.
 *
 * The adapters sit in `mobile/`, so `path.relative(SERVICE, …)` alone printed
 * `../mobile/src/kg/storage/rn-driver.ts` — a path that is correct and that no
 * editor jump-to-file understands from the repo root the command was run in.
 */
const relOf = (file) => {
  const inside = path.relative(SERVICE, file)
  return inside.startsWith('..') ? path.relative(ROOT, file) : inside
}
const fail = (file, line, message) => failures.push(`${relOf(file)}:${line}  ${message}`)

for (const file of walk(KG)) {
  const relFromKg = path.relative(KG, file)
  const layer = layerOf(relFromKg)
  const rule = RULES[layer]
  const source = readFileSync(file, 'utf8')

  if (!rule) {
    fail(file, 1, `sits in an unknown layer '${layer}'. Add it to RULES or move the file.`)
    continue
  }

  // Only the React layer may be .tsx. A component anywhere else means a layer
  // has grown a UI and the import ban below is about to be worked around.
  if (file.endsWith('.tsx') && layer !== 'react') {
    fail(file, 1, `is .tsx in ${rule.label}. Only kg/react may contain components.`)
  }

  for (const spec of todayImportsIn(source)) {
    fail(
      file,
      lineOf(source, spec),
      `imports TODAY from '${spec}'. D26: no module under kg may import TODAY — time enters through ToolContext.now.`,
    )
  }

  for (const spec of specsIn(source)) {
    const line = lineOf(source, spec)

    if (UPWARD.some((p) => spec.startsWith(p))) {
      fail(file, line, `imports '${spec}'. Nothing under kg may import from the UI.`)
      continue
    }

    if (isSelfImport(spec)) {
      fail(
        file,
        line,
        `imports this package by name ('${spec}'). Write it relative. A bare '@jojo/service/…' ` +
          `specifier is invisible to every allowlist in this file, and it re-enters through the ` +
          `workspace symlink as a second copy of a module the graph expects to be a singleton.`,
      )
      continue
    }

    // Resolve to a layer, whether spelled relatively or through the alias.
    let target = null
    if (spec.startsWith('.')) {
      const resolved = path.resolve(path.dirname(file), spec)
      /*
       * `../../data/…` is the fixtures, and it is the one relative path that
       * leaves `kg/` legitimately.
       *
       * It has to be recognised HERE rather than allowed by the escape check
       * below, because the fixtures moving into this package turned the reader
       * grant inside out. DATA_READERS was written in `@/` vocabulary and the
       * `@/data/…` branch further down is what enforces it; once `repo/seed.ts`
       * and `tools/memory.ts` say `../../data/seed` instead, that branch never
       * runs and the only thing left to see the import was the escape check,
       * which reported all 22 of them as violations and knew nothing about who
       * was allowed to write them. Routing the sibling edge into the same slot
       * keeps the allowlist meaning what its comment says.
       *
       * The `@jojo/service/data/…` spelling is the trap this avoids: it is a
       * bare package specifier, so it lands in neither branch and reads as
       * clean. That is why the package is 100% relative internally.
       */
      if (resolved.startsWith(DATA + path.sep)) {
        if (!isTest(file) && !DATA_READERS.has(relFromKg.split(path.sep).join('/'))) {
          fail(
            file,
            line,
            `imports the demo fixtures ('${spec}'). Only ${[...DATA_READERS].join(' and ')} may — ` +
              `see DATA_READERS in this file. If what you want is date maths, the stage labels or an ` +
              `empty profile, they are in kg/core (dates.ts, model.ts, profile.ts) and always were the model's.`,
          )
        }
        continue
      }
      if (!resolved.startsWith(KG)) {
        fail(file, line, `reaches outside kg/ with a relative path ('${spec}').`)
        continue
      }
      target = path.relative(KG, resolved)
    } else if (spec.startsWith('@/kg/')) {
      /*
       * This package is 100% relative internally, and the reason is mechanical
       * rather than stylistic.
       *
       * `@/` resolves against the CONSUMER's project root, so a `@/kg/…` line in
       * here binds to whichever app is doing the importing — and mobile maps
       * `@/*` to its own `src`, which is where the drifted copy used to live.
       * That is the "not a missing module, the WRONG module" hazard, and it
       * predates the extraction.
       *
       * The harder reason is that on mobile the specifier cannot resolve at all.
       * Expo's tsconfig-paths resolver bails out entirely when the importing
       * module's path contains `/node_modules/`, and this package is reached
       * through a workspace symlink under the root `node_modules`, so every
       * module in it matches. The failure is at bundle time, on a device, with
       * no compile-time warning anywhere — which is why it is a lint rule and
       * not a convention.
       */
      fail(
        file,
        line,
        `imports '${spec}'. Nothing under kg/ may use the '@/' alias to reach a sibling — ` +
          `write it relative ('${path.relative(path.dirname(file), path.join(KG, spec.slice('@/kg/'.length))).replace(/^(?!\.)/, './')}'). ` +
          `'@/' resolves against the importing APP's root, and Expo's resolver ignores it entirely ` +
          `for a module reached through node_modules — which this package always is on mobile.`,
      )
      continue
    }

    if (target !== null) {
      const targetLayer = layerOf(target)
      /*
       * `allowInTests` is the same grant as `allow`, restricted to test files.
       *
       * Written because `agent` needed one and `allow` was too blunt for it: the
       * agent's tests build a REAL repository on purpose — the undo and journal
       * bookkeeping is the repository's, and a hand-written fake would be
       * testing the fake — while the agent's production code must keep taking a
       * three-function `ToolHost` it cannot reach past. A plain `allow` would
       * have bought the tests their import and silently handed production the
       * same one, which is the shape of grant this file's own comments describe
       * going wrong before: "a grant written for two files had quietly become a
       * grant for twelve".
       */
      const grants = [...(rule.allow ?? []), ...(isTest(file) ? (rule.allowInTests ?? []) : [])]
      const allowed =
        rule.internal.includes(targetLayer) ||
        grants.some((a) => target === a || target.startsWith(`${a}.`))
      if (!allowed) {
        fail(
          file,
          line,
          `${rule.label} imports ${targetLayer} ('${spec}'). Allowed: ${rule.internal.join(', ') || 'nothing'}.`,
        )
      }
      continue
    }

    if (spec.startsWith('@/')) {
      if (!rule.alias.some((a) => spec === a || spec.startsWith(`${a}/`))) {
        fail(
          file,
          line,
          `${rule.label} imports '${spec}'. Allowed aliases: ${rule.alias.join(', ') || 'none'}.`,
        )
        continue
      }
      continue
    }

    if (!rule.react && REACT_PACKAGES.test(spec)) {
      fail(file, line, `${rule.label} imports '${spec}'. Only kg/react may import React.`)
      continue
    }

    if (!rule.packages && !(isTest(file) && TEST_PACKAGES.test(spec))) {
      fail(
        file,
        line,
        `${rule.label} imports the package '${spec}'. This layer must import nothing outside itself.`,
      )
    }
  }
}

/* -------------------------------------------------------------------------- */

/**
 * `data/`, which is inside the boundary whether or not it is inside `kg/`.
 *
 * This file walked `kg` and stopped there, and the omission was structural
 * rather than an oversight: the fixtures were described as leaves. They are not.
 * `repo/seed.ts` and `tools/memory.ts` import this directory, so anything it
 * imports is reachable from the model — a `react` import here would put React
 * inside `repo`, and an `@/lib` import would have put the web app underneath
 * `tools`, and until now nothing looked.
 *
 * The type system used not to cover the gap either, and that half is now closed
 * by the move rather than by this script. `tsconfig.core.json` pulled in the six
 * fixture modules the layer actually reached and checked them under
 * `"lib": ["ES2023"], "types": []` like everything else — but only those six.
 * `statistics.ts` and `calendar.ts` were reached by no kg module, so they were
 * compiled solely by web's `tsconfig.app.json`, with DOM in the lib and
 * `vite/client` in the types. They were pure domain code that two probes had
 * recommended moving down; they are `kg/core/statistics.ts` and
 * `kg/core/calendar.ts` now, and whatever they had picked up in the meantime
 * came with them — eight `noUncheckedIndexedAccess` errors, fixed on arrival.
 *
 * What is allowed: siblings in `data/`, and `kg/core`. `core` is where the types
 * these fixtures are annotated with live, and where the date and profile helpers
 * they used to own now live, so the edge points down and stays there. Nothing
 * else — no packages, no React, no app code, and no `kg/repo`, `kg/tools` or
 * `kg/react`, which would be a fixture reaching back up into the layers that
 * read it. Tests get vitest and the whole of `kg`: `seed.test.ts` builds a real
 * repository to assert the fixtures compile into a valid graph, which is exactly
 * the test worth having.
 *
 * All of it is spelled relatively now. The `@/data` and `@/kg/core` aliases that
 * used to be the permitted list are gone with the move — `@/` resolves against
 * the consuming APP's root, so it was never a specifier this package could keep
 * once mobile started importing it.
 */
for (const file of walk(DATA)) {
  const source = readFileSync(file, 'utf8')
  const test = isTest(file)

  if (file.endsWith('.tsx')) {
    fail(file, 1, `is .tsx in data/. Fixtures and domain data are not components.`)
  }

  for (const spec of todayImportsIn(source)) {
    fail(
      file,
      lineOf(source, spec),
      `imports TODAY from '${spec}'. D26 applies here too — data/ is read by repo and tools.`,
    )
  }

  for (const spec of specsIn(source)) {
    const line = lineOf(source, spec)

    if (UPWARD.some((p) => spec.startsWith(p))) {
      fail(file, line, `imports '${spec}'. data/ is below the UI, not beside it.`)
      continue
    }

    if (isSelfImport(spec)) {
      fail(
        file,
        line,
        `imports this package by name ('${spec}'). Write it relative. A bare '@jojo/service/…' ` +
          `specifier is invisible to every allowlist in this file, and it re-enters through the ` +
          `workspace symlink as a second copy of a module the graph expects to be a singleton.`,
      )
      continue
    }
    if (spec.startsWith('.')) {
      /*
       * A relative path used to be waved through here, which was safe only
       * because the fixtures lived in a different package from `kg` and could
       * not reach it relatively at all — the alias list was doing the work. Now
       * that both are in `service/`, `../kg/repo/boot` is one plausible typo
       * away and would invert the whole direction, so the target is resolved and
       * classified instead of trusted.
       */
      const resolved = path.resolve(path.dirname(file), spec)
      if (resolved.startsWith(DATA + path.sep)) continue
      if (resolved.startsWith(KG + path.sep)) {
        const targetLayer = layerOf(path.relative(KG, resolved))
        if (targetLayer === 'core' || (test && RULES[targetLayer])) continue
        fail(
          file,
          line,
          `data/ imports ${targetLayer} ('${spec}'). Only kg/core — the fixtures are the input to ` +
            `repo/seed.ts and tools/memory.ts, so an edge back up into those layers is a cycle.`,
        )
        continue
      }
      fail(file, line, `data/ reaches outside the package with a relative path ('${spec}').`)
      continue
    }
    if (spec.startsWith('@/')) {
      fail(
        file,
        line,
        `data/ imports '${spec}'. This package is 100% relative internally: '@/' resolves against ` +
          `the consuming APP's root, so on mobile this binds to mobile/src — a different module, silently.`,
      )
      continue
    }
    if (REACT_PACKAGES.test(spec)) {
      fail(file, line, `data/ imports '${spec}'. Only kg/react may import React.`)
      continue
    }
    if (!(test && TEST_PACKAGES.test(spec))) {
      fail(
        file,
        line,
        `data/ imports the package '${spec}'. It is reachable from repo and tools, which ship on three platforms.`,
      )
    }
  }
}

/* -------------------------------------------------------------------------- */

/**
 * The platform adapters, which live in the apps and are checked from here.
 *
 * `mobile/src/kg/storage/rn-driver.ts` is the whole reason this section exists.
 * It is the one file in the repo that implements a kg port outside the package,
 * and until this ran it was also the one file no import guard had ever read:
 * these two scripts derived their root from their own location, so they saw
 * `web/` and nothing else, and 18 layer plus 5 platform violations accumulated
 * in mobile's copy of `src/kg` for as long as that copy existed. Making both
 * apps invoke `npm -w @jojo/service run lint` fixes who RUNS the guard; it does
 * nothing about what the guard LOOKS at. This is that half.
 *
 * The rules are the mirror image of the package's own, and deliberately so:
 *
 * - Inside `service/`, `@jojo/service/…` is a violation and a relative path is
 *   the correct spelling. In an adapter it is exactly reversed — the package
 *   name is the only permitted spelling, because a relative `../../../service/
 *   kg/storage/driver` bypasses the exports map, and Metro was measured
 *   resolving relative paths without consulting `exports` at all. That is a
 *   second copy of a module the graph expects to be a singleton, arriving with
 *   no error message.
 * - Only `storage` and `log`. An adapter implements `Driver`, which moves
 *   opaque rows and a primary key; the moment it imports `core/model` it knows
 *   what an application is, and `RULES.storage` bans that inside the package
 *   for the same reason.
 * - No `@/`. An adapter is BELOW the app it ships in. A driver that reaches up
 *   into a screen cannot be handed to the conformance suite, and the
 *   conformance suite is the only thing standing between this file and a store
 *   that loses rows.
 *
 * REACT_PACKAGES is exempted here for one prefix, and the narrower-regex fix
 * was measured and rejected. `@react-` is the only thing banning React from
 * `storage`, `repo` and `tools`, all three of which have `packages: true`;
 * narrowing it to `@react-native-` or `@react-navigation/` would legalise
 * `@react-three/fiber` and `@react-three/drei` — both already direct
 * dependencies of `web` — inside those three layers. The false positive it
 * would have fixed fires on exactly one prefix in exactly one target, so the
 * exemption is spelled here rather than the ban being weakened everywhere.
 */
const ADAPTER_ALLOW = {
  'mobile/src/kg': {
    label: 'the React Native adapter',
    /** Package prefixes that are the point of this adapter existing. */
    allow: [/^@react-native-async-storage\//],
  },
  /*
   * The IndexedDB adapter, added because it was the half of this guard that
   * never landed.
   *
   * `check-platform.mjs` grew a fourth target for `web/src/kg` and wrote down
   * why at length — prepending `Date.now()` and an import of the L1 domain model
   * to `web/src/kg/storage/idb-driver.ts` left `npm -w web run lint` exiting 0,
   * while the identical pair inside mobile's `rn-driver.ts` failed BOTH apps.
   * Only the wall-clock half of that pair was actually fixed: the IMPORT axis is
   * this file's, and `ADAPTERS` still held one entry. Measured before adding
   * this one: an `import { RELS } from '@jojo/service/core/model'`, an
   * `import { Panel } from '@/components/common/Panel'`, and a new `.tsx` file
   * under `web/src/kg` each exited 0 through all three guards, and each failed
   * immediately under `mobile/src/kg`.
   *
   * The import axis is the one that matters most here, because it is the axis
   * the 813-line fork actually drifted on.
   */
  'web/src/kg': {
    label: 'the IndexedDB adapter',
    /*
     * `idb` is the wrapper this driver is written on, and it is not matched by
     * REACT_PACKAGES anyway — the entry is here so that the reason is written
     * down rather than depending on a regex happening not to fire. The two
     * genuinely-empty entries would be a lie of a different kind.
     */
    allow: [/^idb$/],
  },
}

/**
 * The adapters to scan, discovered from the workspace rather than listed.
 *
 * `ADAPTERS` was a two-entry literal, and an app added to the workspace was
 * therefore not scanned by this file at all — no relative-import rule, no
 * subpath rule, no `.tsx` rule — while lint still printed green. The same shape
 * was in all three guards; `check-no-copies.mjs` carries the full reason.
 *
 * An app with no entry in ADAPTER_ALLOW gets an EMPTY allow list rather than
 * being skipped, which is the fail-safe direction: the first genuine adapter
 * fails on the import of its own storage package, and the fix is one line here
 * WITH the reason written beside it, which is how both existing entries came to
 * be written down.
 */
const ADAPTERS = appRoots()
  .map((src) => {
    const key = `${path.relative(ROOT, src).split(path.sep).join('/')}/kg`
    const known = ADAPTER_ALLOW[key]
    return {
      root: path.join(src, 'kg'),
      label: known?.label ?? `the ${key.split('/')[0]} adapter`,
      allow: known?.allow ?? [],
    }
  })
  .filter((adapter) => existsSync(adapter.root))

/** The service subpaths an adapter may reach: `storage/*` and `log`. */
const ADAPTER_SUBPATH = /^@jojo\/service\/(storage\/[\w.-]+|log)$/

for (const adapter of ADAPTERS) {
  for (const file of walk(adapter.root)) {
    const source = readFileSync(file, 'utf8')

    if (file.endsWith('.tsx')) {
      fail(
        file,
        1,
        `is .tsx in ${adapter.label}. An adapter implements a port; it does not render.`,
      )
    }

    for (const spec of todayImportsIn(source)) {
      fail(
        file,
        lineOf(source, spec),
        `imports TODAY from '${spec}'. D26 applies to an adapter too — a driver that stamps its own timestamps breaks replay exactly like a tool would.`,
      )
    }

    for (const spec of specsIn(source)) {
      const line = lineOf(source, spec)

      if (spec.startsWith('.')) {
        const resolved = path.resolve(path.dirname(file), spec)
        if (resolved.startsWith(adapter.root + path.sep)) continue
        fail(
          file,
          line,
          `reaches outside ${adapter.label} with a relative path ('${spec}'). The service layer is ` +
            `'@jojo/service/storage/…' and nothing else: a relative path into the package sidesteps ` +
            `the exports map, and Metro resolves it without consulting 'exports' at all — which loads ` +
            `a second copy of a module the graph expects to be a singleton.`,
        )
        continue
      }

      if (spec === SELF || spec.startsWith(`${SELF}/`)) {
        if (ADAPTER_SUBPATH.test(spec)) continue
        fail(
          file,
          line,
          `imports '${spec}'. ${adapter.label} may reach '@jojo/service/storage/…' and ` +
            `'@jojo/service/log', nothing else. A Driver moves opaque rows and a primary key; if it ` +
            `learns what an application is, the boundary that made the model testable without a ` +
            `device has already failed.`,
        )
        continue
      }

      if (spec.startsWith('@/')) {
        fail(
          file,
          line,
          `imports '${spec}'. ${adapter.label} sits BELOW the app it ships in — a driver that ` +
            `reaches up into a screen cannot be handed to the conformance suite, which is the only ` +
            `thing standing between this file and a store that silently loses rows.`,
        )
        continue
      }

      if (REACT_PACKAGES.test(spec) && !adapter.allow.some((p) => p.test(spec))) {
        fail(
          file,
          line,
          `${adapter.label} imports '${spec}'. This is a storage adapter, not a component.`,
        )
      }
    }
  }
}

/* -------------------------------------------------------------------------- */

/**
 * The apps' own code, and which service layers it may reach.
 *
 * Everything above stops at `kg/`, `data/` and the two adapters, so the layer
 * rule ended exactly where the most code lives. Measured when this was added:
 * app code imported `@jojo/service/repo` from 22 web and 11 mobile modules,
 * `tools` from 17 and 2, and settings panels called `repo.revert`,
 * `restoreBackup` and `replaceAll` straight from a component — the repository's
 * write surface, reachable from any screen, with no hook in between to own the
 * error handling, the journal entry or the cache invalidation.
 *
 * The rule, by directory:
 *
 * - UI (`components`, `routes`, `screens`, `sheets` directly under an app's
 *   `src`): `core`, `react`, `log` and `agent` only. React state and
 *   writes arrive through `@jojo/service/react/*` hooks; that is the layer that
 *   exists to bind the graph to a renderer.
 * - Everything else under an app's `src` except `kg/` — `lib`, and also
 *   `navigation`, `theme`, `App.tsx`, `main.tsx` and any directory
 *   added later (plus `App.tsx` at an app's root, where React Native keeps
 *   it): the same, plus the files in APP_SEAMS — the boot, restore, backup and
 *   pairing paths that genuinely have to hold a repository, a driver or the
 *   crypto box, because they are what CREATES them for the React layer to wrap.
 *
 * `data` — the demo fixtures — was on the allowed list, for every app file, and
 * that is how the fixtures package became the apps' import path for the domain.
 * It is not a layer an app may reach by default any more. The fixtures section
 * below governs it instead, by file and by name and with tests included, so
 * this loop steps over it rather than reporting the same import twice.
 *
 * Type-only imports count. A component typed against `Repository` is a
 * component that was handed one, which is the coupling this exists to stop.
 * Tests are exempt: a test builds a repository to drive the code under test.
 * `kg/` is the adapters' section above. Nothing else is skipped: this used to
 * police only the four UI directories and `lib`, so `navigation/`, `theme/`,
 * `data/`, `App.tsx` and `main.tsx` could import any layer unseen (R38). The
 * rule is by exclusion now — a new directory is policed the day it appears.
 *
 * Two allowlists, both PER FILE AND PER LAYER: an entry grants exactly the
 * layers listed, so an allowlisted file that starts importing a new layer
 * still fails. An entry that no longer matches anything is reported, so the
 * list can only shrink.
 */
const APP_ALLOWED = new Set(['core', 'react', 'log', 'agent'])
/** The fixtures: stepped over here, and policed by name in the section below. */
const APP_FIXTURE_LAYER = 'data'
const APP_UI_DIRS = new Set(['components', 'routes', 'screens', 'sheets'])
/** Under an app's `src`, the one directory this section leaves to the adapters' rules. */
const APP_ADAPTER_DIR = 'kg'

/**
 * lib/ files that legitimately sit below the React layer. Each one constructs or
 * restores the thing a hook later wraps; a new entry needs the same kind of
 * reason written beside it.
 */
const APP_SEAMS = {
  // Boot: opens the driver and the repository the KgProvider is handed.
  'web/src/lib/boot-context.ts': ['repo', 'storage'],
  'web/src/lib/store.tsx': ['repo'],
  'mobile/src/lib/boot-state.ts': ['repo'],
  'mobile/src/lib/store.tsx': ['repo'],
  // Whole-store replacement (seed, import, restore) — below any single write hook.
  'web/src/lib/data-set.ts': ['repo'],
  'mobile/src/lib/restore-received.ts': ['repo'],
  'mobile/src/lib/restore-documents.ts': ['repo'],
  // Device-to-device handoff: the crypto box and the "handed over" stamp.
  'web/src/lib/handoff-send.ts': ['repo', 'crypto'],
  'web/src/lib/pairing-session.ts': ['crypto'],
  'mobile/src/lib/handoff-receive.ts': ['crypto'],
  // The reverse direction: the computer pulls the phone's backup and restores it;
  // the phone serves it sealed. Same crypto box, same handed-over stamp.
  'web/src/lib/handoff-pull.ts': ['repo', 'crypto'],
  'mobile/src/lib/handoff-serve.ts': ['repo', 'crypto'],
  // Type-only (`ToolName`) — the create menu names the tool it dispatches.
  'web/src/lib/create-actions.ts': ['tools'],
  // `DEADLINE_DETAIL` copy, a twin of web's components/applications/deadline.ts.
  'mobile/src/lib/deadline.ts': ['tools'],
}

/**
 * EXISTING VIOLATIONS, NOT PRECEDENT. These UI files reached below `react` before
 * this guard existed. Each should move behind a hook in `kg/react` (or a lib/
 * seam) and then come off this list; nothing new may be added to it to make the
 * gate green.
 */
const APP_UI_DEBT = {
  'web/src/components/applications/deadline.ts': ['tools'],
  'web/src/components/common/StoreRecovery.tsx': ['storage'],
  'web/src/components/common/ToolRunDialog.tsx': ['tools'],
  'web/src/components/common/tool-form.ts': ['tools'],
  'web/src/components/graph/GraphDetail.tsx': ['tools'],
  'web/src/components/layout/SpotlightSearch.tsx': ['tools'],
  'web/src/components/settings/AuditLog.tsx': ['repo'],
  'web/src/components/settings/DataPanel.tsx': ['repo'],
  'web/src/components/settings/Diagnostics.tsx': ['repo'],
  'mobile/src/components/common/AuditLog.tsx': ['repo'],
  'mobile/src/components/transfer/ReceivePanel.tsx': ['crypto'],
  'mobile/src/screens/MoreScreen.tsx': ['repo'],
}

/** Every app file this section polices, with its zone: UI directories, or everything else. */
function appFiles(src) {
  const out = []
  for (const entry of readdirSync(src)) {
    const full = path.join(src, entry)
    if (statSync(full).isDirectory()) {
      if (entry === APP_ADAPTER_DIR) continue
      const zone = APP_UI_DIRS.has(entry) ? 'ui' : 'seam'
      for (const file of walk(full)) out.push({ file, zone })
    } else if (/\.tsx?$/.test(entry)) {
      out.push({ file: full, zone: 'seam' })
    }
  }
  // React Native keeps its root component beside `src`, not in it.
  const rootApp = path.join(path.dirname(src), 'App.tsx')
  if (existsSync(rootApp)) out.push({ file: rootApp, zone: 'seam' })
  return out
}

const appGrantsUsed = new Set()
for (const { file, zone } of appRoots().flatMap(appFiles)) {
  if (isTest(file)) continue
  const rel = path.relative(ROOT, file).split(path.sep).join('/')
  const source = readFileSync(file, 'utf8')
  const grants = (zone === 'ui' ? APP_UI_DEBT : APP_SEAMS)[rel] ?? []

  for (const spec of specsIn(source)) {
    if (!spec.startsWith(`${SELF}/`)) continue
    const layer = spec.slice(SELF.length + 1).split('/')[0]
    if (APP_ALLOWED.has(layer) || layer === APP_FIXTURE_LAYER) continue
    if (grants.includes(layer)) {
      appGrantsUsed.add(`${rel}:${layer}`)
      continue
    }
    fail(
      file,
      lineOf(source, spec),
      zone === 'ui'
        ? `UI code imports '${spec}'. Components, routes, screens and sheets may reach ` +
            `${[...APP_ALLOWED].join(', ')} — state and writes go through a hook in ` +
            `'@jojo/service/react/…', which owns the error handling and the journal.`
        : `lib/ imports '${spec}' and is not an APP_SEAMS entry for '${layer}'. If this file ` +
            `really creates what a hook later wraps (boot, restore, pairing), add it to ` +
            `APP_SEAMS with the reason; otherwise reach the graph through '@jojo/service/react/…'.`,
    )
  }
}

/*
 * Stale entries are a warning, not a failure: moving a file behind a hook is
 * exactly what the debt list is asking for, and should not turn the gate red
 * for whoever did it. Delete the line the warning names.
 */
for (const [list, entries] of [
  ['APP_SEAMS', APP_SEAMS],
  ['APP_UI_DEBT', APP_UI_DEBT],
]) {
  for (const [rel, layers] of Object.entries(entries)) {
    for (const layer of layers) {
      if (!appGrantsUsed.has(`${rel}:${layer}`)) {
        console.warn(
          `check-layers: ${list} entry '${rel}' -> ${layer} no longer matches; remove it.`,
        )
      }
    }
  }
}

/* -------------------------------------------------------------------------- */

/**
 * The demo fixtures: who in the apps may import them, and what `data/` exports.
 *
 * DATA_READERS, near the top of this file, is the same rule for `kg`: one
 * module may read the fixtures. Nothing said so for the apps, and nothing said
 * what `data/` itself may export — so it exported the domain vocabulary, and
 * 195 app files imported their types and their date maths through the demo
 * dataset. `fixture-imports.mjs` carries the whole account, the two rules and
 * the list of named readers (empty: both apps load the demo through
 * `seedToGraph`, inside the package).
 *
 * EVERY file under an app's `src`, the adapters' `kg/` included and tests
 * included, plus a root `App.tsx`. The sections above skip tests because a
 * test legitimately builds a repository; a test has no more business importing
 * `Stage` from the demo data than a screen has, and it was tests as much as
 * screens that did.
 */
const fixtureFiles = new Map(
  [
    ...appRoots()
      .flatMap(appFiles)
      .map(({ file }) => file),
    ...ADAPTERS.flatMap((adapter) => walk(adapter.root)),
  ].map((file) => [path.relative(ROOT, file).split(path.sep).join('/'), file]),
)
const fixtureUse = findFixtureImports({
  files: [...fixtureFiles.keys()],
  read: (rel) => readFileSync(fixtureFiles.get(rel), 'utf8'),
})
for (const { file, module, names } of fixtureUse.offenders) {
  const full = fixtureFiles.get(file)
  const spec = module === '' ? FIXTURES : `${FIXTURES}/${module}`
  fail(
    full,
    lineOf(readFileSync(full, 'utf8'), spec),
    `imports ${names.join(', ')} from the demo fixtures ('${spec}'). App code imports the domain from ` +
      `'@jojo/service/core/…' — model.ts for types and vocabulary, dates.ts for date maths, profile.ts ` +
      `for an empty profile — and loads the demo through seedToGraph in '@jojo/service/repo/seed'. If ` +
      `this file really needs the demo rows themselves, name it, the module and the names in ` +
      `FIXTURE_READERS (scripts/fixture-imports.mjs) with the reason.`,
  )
}
/*
 * A failure, not the warning APP_SEAMS gets: a stale entry here is a standing
 * permission to import the demo rows that nothing uses.
 */
for (const { file, module, names } of fixtureUse.stale) {
  failures.push(
    `scripts/fixture-imports.mjs:1  FIXTURE_READERS still names '${file}' for ${names.join(', ')} from ` +
      `'${FIXTURES}/${module}', and that file no longer imports ${names.length === 1 ? 'it' : 'them'}. Delete the ` +
      `entry, or the names that have gone: the list can only shrink.`,
  )
}

const dataFiles = new Map(
  walk(DATA).map((file) => [path.relative(ROOT, file).split(path.sep).join('/'), file]),
)
for (const { file, spec, names } of findFixtureReexports({
  files: [...dataFiles.keys()],
  read: (rel) => readFileSync(dataFiles.get(rel), 'utf8'),
})) {
  const full = dataFiles.get(file)
  fail(
    full,
    lineOf(readFileSync(full, 'utf8'), spec),
    `re-exports ${names.join(', ')} from '${spec}'. data/ exports the demo fixtures it declares and ` +
      `nothing else: a re-export here is how both apps came to import the model, the date maths and ` +
      `the stage vocabulary through the demo dataset. Import it where it is declared.`,
  )
}

/* -------------------------------------------------------------------------- */

/*
 * No value-import cycles inside the package. The layer rule above makes a cycle
 * ACROSS layers impossible; this is the one inside a layer, which it cannot
 * see. See import-cycles.mjs for what counts as an edge. There is no allowlist:
 * the one cycle that existed (agent/queries.ts <-> agent/graph-query.ts) was
 * removed before this check landed, so any cycle is new.
 */
for (const cycle of cyclesIn([...walk(KG), ...walk(DATA)].filter((f) => !isTest(f)))) {
  fail(
    cycle[0],
    1,
    `is in a value-import cycle: ${cycle.map(relOf).join(' <-> ')}. One of these modules runs its ` +
      `top level against the other's uninitialised bindings, and which one depends on the bundler. ` +
      `Move the shared part down into its own module, or make the back edge 'import type'.`,
  )
}

if (failures.length > 0) {
  console.error(`\ncheck-layers: ${failures.length} layer violation(s)\n`)
  for (const f of failures) console.error(`  ${f}`)
  console.error('\nThe rule: imports point strictly downward, L4 -> L3 -> L2 -> L1 -> L0.')
  console.error('See docs/KG-ARCHITECTURE.md §2.\n')
  process.exit(1)
}

console.log(
  `check-layers: kg, data, the platform adapters and the apps import in one direction ` +
    `(fixtures: ${String(fixtureUse.checked)} app files read, named readers: ${
      fixtureUse.allowed.length > 0
        ? fixtureUse.allowed.map(({ file, module }) => `${file} <- data/${module}`).join(', ')
        : 'none'
    })`,
)
