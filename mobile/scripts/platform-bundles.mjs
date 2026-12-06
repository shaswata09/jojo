#!/usr/bin/env node
/**
 * Proves, from the bundles the release builds ship, that the two phone apps
 * share one logic layer and differ only where a platform file says so (Q365).
 *
 * Builds the JavaScript bundle for Android and for iOS the way `gradle
 * assembleRelease` and Xcode's "Bundle React Native code" do (`--dev false`),
 * with a source map, and reads from the map which of this repository's modules
 * went into each. Then:
 *
 * 1. NOTHING OF ONE PHONE IN THE OTHER. No `*.android.*` file of ours is in the
 *    iOS bundle, and no `*.ios.*` file is in the Android one. A feature that
 *    does not apply to a phone — Android's exact times — is a platform file,
 *    so it is not switched off on the other phone: it was never built into it.
 *
 * 2. A PLATFORM FILE REPLACES ITS BASE. Where `x.android.tsx` exists, the
 *    Android bundle has it and NOT `x.tsx`; likewise for iOS. A bundle with
 *    both means an import named the platform file directly, and the other
 *    phone's file is one typo away.
 *
 * 3. THE REST IS THE SAME CODE. Every other module of ours — the service
 *    layer, the shared logic, the screens — is in both bundles or in neither.
 *    That is what "one logic layer" means, measured rather than promised; a
 *    module only one phone reaches is a fork nobody decided to make.
 *
 * 4. IT FOUND SOMETHING. Platform files are found on disk as well as in the
 *    bundles, so one Metro never chose is reported; the reminder ports must be
 *    in their bundles, and the shared set must be the size of an app.
 *
 * What it does not see: a shared module that branches on `Platform.OS` is the
 * same module in both bundles. `src/lib/platform-files.test.ts` keeps that out
 * of the modules that must not do it.
 *
 * Run by `gate.sh` and CI's gate job: `npm -w jojo-mobile run check:platforms`.
 * About twenty seconds a bundle on a laptop.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const mobile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const repo = path.resolve(mobile, '..')
const PLATFORMS = ['android', 'ios']
/** Our code: the app and the shared service layer, never a dependency. */
const OURS = /^(mobile\/(src|index\.ts|App\.tsx)|service\/)/
const SUFFIX = /\.(android|ios)(\.[jt]sx?)$/
/**
 * Files that must be found, and the least shared code that must be, so the
 * check cannot pass by comparing two empty sets — a source map that changed
 * its path format, say.
 */
const MUST_SHIP = {
  android: ['mobile/src/lib/reminder-device.android.ts'],
  ios: ['mobile/src/lib/reminder-device.ios.ts'],
}
const MIN_SHARED = 500

/** Every platform file on disk under `mobile/src` and `service`, repo-relative. */
function onDisk(dir) {
  return readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules') return []
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return onDisk(full)
    return SUFFIX.test(name) && !/\.test\.[jt]sx?$/.test(name)
      ? [path.relative(repo, full).split(path.sep).join('/')]
      : []
  })
}

function bundle(platform, dir) {
  const out = path.join(dir, `${platform}.js`)
  const map = path.join(dir, `${platform}.map`)
  execFileSync(
    'npx',
    [
      'react-native',
      'bundle',
      '--platform',
      platform,
      '--dev',
      'false',
      '--minify',
      'false',
      // Relative to Metro's server root, the repository (metro.config.js).
      '--entry-file',
      'mobile/index.ts',
      '--bundle-output',
      out,
      '--sourcemap-output',
      map,
    ],
    { cwd: mobile, stdio: ['ignore', 'ignore', 'inherit'] },
  )
  const sources = JSON.parse(readFileSync(map, 'utf8')).sources
  return new Set(
    sources
      .filter((s) => s.startsWith(repo + path.sep))
      .map((s) => path.relative(repo, s).split(path.sep).join('/'))
      .filter((s) => OURS.test(s)),
  )
}

const dir = mkdtempSync(path.join(tmpdir(), 'jojo-platform-bundles-'))
const failures = []
try {
  const built = Object.fromEntries(PLATFORMS.map((p) => [p, bundle(p, dir)]))

  // Every platform file of ours, on disk or in either bundle.
  const disk = [...onDisk(path.join(mobile, 'src')), ...onDisk(path.join(repo, 'service'))]
  const platformFiles = new Set([
    ...disk,
    ...PLATFORMS.flatMap((p) => [...built[p]].filter((s) => SUFFIX.test(s))),
  ])
  // The service layer is shared by the web app too, which has no platform
  // extensions: a platform file there would be silently ignored by Vite.
  for (const file of disk) {
    if (file.startsWith('service/'))
      failures.push(`platform file in the shared service layer: ${file}`)
  }
  for (const p of PLATFORMS) {
    for (const file of MUST_SHIP[p]) {
      if (!built[p].has(file)) failures.push(`${p} bundle is missing ${file}`)
    }
  }
  const bases = new Set()
  for (const file of platformFiles) {
    const [, own] = SUFFIX.exec(file)
    for (const ext of ['.ts', '.tsx', '.js', '.jsx']) bases.add(file.replace(SUFFIX, ext))
    for (const other of PLATFORMS.filter((p) => p !== own)) {
      if (built[other].has(file)) failures.push(`${other} bundle contains ${own}-only ${file}`)
    }
    for (const ext of ['.ts', '.tsx']) {
      const base = file.replace(SUFFIX, ext)
      if (built[own].has(base)) {
        failures.push(`${own} bundle contains both ${file} and the base it replaces, ${base}`)
      }
      // The base is in the phone's bundle and its platform file is not: the
      // file exists and Metro never chose it.
      if (built[own].has(base) === false && !built[own].has(file)) {
        const reached = PLATFORMS.some((p) => built[p].has(base))
        if (reached) failures.push(`${own} bundle reaches ${base} but not its own ${file}`)
      }
    }
  }

  // The shared remainder must be the same set on both phones.
  const shared = (p) => new Set([...built[p]].filter((s) => !platformFiles.has(s) && !bases.has(s)))
  const [a, b] = PLATFORMS.map(shared)
  if (a.size < MIN_SHARED)
    failures.push(`only ${a.size} shared modules found; expected over ${MIN_SHARED}`)
  for (const s of a) if (!b.has(s)) failures.push(`only ${PLATFORMS[0]} reaches ${s}`)
  for (const s of b) if (!a.has(s)) failures.push(`only ${PLATFORMS[1]} reaches ${s}`)

  console.log(`shared modules in both bundles: ${a.size}`)
  for (const p of PLATFORMS) {
    const own = [...built[p]].filter((s) => SUFFIX.exec(s)?.[1] === p).sort()
    const fallbacks = [...built[p]].filter((s) => bases.has(s)).sort()
    console.log(`${p} only: ${own.length ? own.join(', ') : '(none)'}`)
    if (fallbacks.length)
      console.log(`${p} base files (no ${p} file of their own): ${fallbacks.join(', ')}`)
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}

if (failures.length) {
  console.error(`\nplatform bundles: ${failures.length} problem(s)`)
  for (const f of failures) console.error(`  - ${f}`)
  process.exit(1)
}
console.log('platform bundles: OK')
