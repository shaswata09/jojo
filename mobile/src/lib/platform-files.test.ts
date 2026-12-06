/**
 * The rules for a platform file (Q365), checked over every one in `src`.
 *
 * Metro builds `x.android.ts` into the Android app and `x.ios.ts` into the iOS
 * app in place of `x.ts`; TypeScript and these tests only ever see `x.ts`. So a
 * platform file is held here to what the type checker cannot see:
 *
 * - it has a base file, which is what a phone without its own file — and every
 *   test — gets;
 * - it exports exactly the names its base exports, so swapping one for the
 *   other cannot leave an import empty on one phone;
 * - nothing imports it by its platform name, which would build it into the
 *   other phone's app too.
 *
 * `scripts/platform-bundles.mjs` checks the same promise in the bundles
 * themselves, in the gate and CI.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SUFFIX = /\.(android|ios)\.(tsx?)$/

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    return statSync(full).isDirectory() ? walk(full) : [full]
  })
}

const files = walk(SRC).filter((f) => /\.tsx?$/.test(f) && !f.endsWith('.test.ts'))
const platformFiles = files.filter((f) => SUFFIX.test(f))
const exportsOf = (file: string) =>
  [
    ...readFileSync(file, 'utf8').matchAll(
      /^export (?:async )?(?:const|let|function|class|type|interface) (\w+)/gm,
    ),
  ]
    .map((m) => m[1])
    .sort()

describe('platform files', () => {
  it('exist, and the reminder ports are among them', () => {
    const names = platformFiles.map((f) => path.relative(SRC, f))
    expect(names).toContain(path.join('lib', 'reminder-device.android.ts'))
    expect(names).toContain(path.join('lib', 'reminder-device.ios.ts'))
  })

  it.each(platformFiles.map((f) => [path.relative(SRC, f), f]))(
    '%s has a base file exporting the same names',
    (_, file) => {
      const base = [file.replace(SUFFIX, '.ts'), file.replace(SUFFIX, '.tsx')].find((b) =>
        files.includes(b),
      )
      expect(base, 'no base file beside it').toBeDefined()
      expect(exportsOf(file)).toEqual(exportsOf(base!))
    },
  )

  it('are never imported by their platform name', () => {
    // `platform-conformance.ts` names them in type-only imports, which no
    // bundle sees; it is the one exception.
    const offenders = files.filter(
      (f) =>
        !f.endsWith(path.join('lib', 'platform-conformance.ts')) &&
        /from ['"][^'"]+\.(android|ios)['"]/.test(readFileSync(f, 'utf8')),
    )
    expect(offenders.map((f) => path.relative(SRC, f))).toEqual([])
  })

  it('are each held to the types of their base in platform-conformance.ts', () => {
    const conformance = readFileSync(path.join(SRC, 'lib', 'platform-conformance.ts'), 'utf8')
    expect(conformance).not.toMatch(/^import (?!type )/m)
    for (const file of platformFiles) {
      const specifier =
        '@/' +
        path
          .relative(SRC, file)
          .replace(/\.tsx?$/, '')
          .split(path.sep)
          .join('/')
      expect(conformance, `${specifier} is not in platform-conformance.ts`).toContain(
        `from '${specifier}'`,
      )
    }
  })
})

/**
 * The modules both phones run for reminders decide the same on both: none of
 * them may ask which phone it is on. A difference belongs in a platform file,
 * where the bundles show it (`scripts/platform-bundles.mjs`); a `Platform.OS`
 * branch here would be in both apps and invisible to every check.
 */
describe('the shared reminder logic', () => {
  const SHARED = [
    'lib/reminder-notifications.ts',
    'lib/reminder-status.ts',
    'lib/reminder-store.ts',
    'lib/reminder-device.ts',
    'lib/notification-launch.ts',
    'components/reminders/ReminderScheduler.tsx',
    'components/settings/RemindersPanel.tsx',
    'components/settings/ExactTimesRow.tsx',
  ]
  it.each(SHARED)('%s does not ask which phone it is on', (rel) => {
    const source = readFileSync(path.join(SRC, rel), 'utf8')
    expect(source).not.toMatch(/\bPlatform\b/)
  })
})
