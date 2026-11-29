/**
 * Formatting is checked where everything else is: the gate and CI.
 *
 * Prettier was configured in all three workspaces, and the READMEs described
 * `format:check` as the thing to run before committing, for months in which
 * nothing ran it. By 2026-11-29 a clean checkout failed it on 388 files, so the
 * documented pre-commit command could not pass. The tree was formatted once and
 * the check switched on; this holds the switch.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8')
const scriptsOf = (rel: string) =>
  (JSON.parse(read(rel)) as { scripts?: Record<string, string> }).scripts ?? {}

describe('the format check', () => {
  it('is run by the gate and by CI’s gate job, as the same root script', () => {
    expect(read('gate.sh')).toMatch(/^run "prettier" npm run format:check$/m)
    const ci = read('.github/workflows/ci.yml')
    const gate = ci.slice(ci.indexOf('\n  gate:'), ci.indexOf('\n  android:'))
    expect(gate).toContain('run: npm run format:check')
  })

  it('covers every workspace and the root scripts folder', () => {
    const check = scriptsOf('package.json')['format:check'] ?? ''
    for (const workspace of ['@jojo/service', 'web', 'jojo-mobile']) {
      expect(check, workspace).toContain(`npm -w ${workspace} run format:check`)
    }
    expect(check).toContain('prettier --check scripts')
    for (const rel of ['service/package.json', 'web/package.json', 'mobile/package.json']) {
      expect(scriptsOf(rel)['format:check'], rel).toBe('prettier --check .')
    }
  })

  it('has a config at the root, for the files no workspace owns', () => {
    const root = JSON.parse(read('.prettierrc.json')) as Record<string, unknown>
    const service = JSON.parse(read('service/.prettierrc.json')) as Record<string, unknown>
    // The same house style: a root script formatted by other rules would be the
    // one file in the repository with semicolons.
    expect(root).toEqual(service)
  })

  it('leaves generated files to their generators', () => {
    // Each of these is written by a script or a live test, and one is compared
    // byte for byte with what its generator writes: formatting them would be
    // undone by the next run, or read as a stale file.
    const ignored: [string, string[]][] = [
      ['service/.prettierignore', ['extract-eval.json']],
      [
        'web/.prettierignore',
        ['src/components/guide/tool-bench.json', 'src/components/guide/tool-eval.json'],
      ],
      [
        'mobile/.prettierignore',
        ['scripts/native-inventory.json', 'src/screens/guide/third-party-notices.json'],
      ],
    ]
    for (const [file, entries] of ignored) {
      const lines = read(file).split('\n')
      for (const entry of entries) expect(lines, `${file}: ${entry}`).toContain(entry)
    }
  })
})
