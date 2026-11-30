/**
 * A smoke run that cannot open the app must fail, not pass (Q358).
 *
 * `web/scripts/smoke.mjs` is the only check that opens the built web app. The
 * dangerous way for it to break is quietly: a machine with no Chrome, or a
 * gate pointed at a build that is not there, reporting green having looked at
 * nothing. `gate.sh` promises that nothing is skipped silently, so both cases
 * are run here, for real, as child processes — a missing browser and a missing
 * build each exit 1 and say why.
 *
 * Here rather than beside the script's other tests in `web/src/lib`: it needs
 * `node:child_process` and the web app's type-check has no Node types.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const SCRIPT = path.join(ROOT, 'web', 'scripts', 'smoke.mjs')

const run = (env: Record<string, string>) =>
  spawnSync(process.execPath, [SCRIPT], { env: { ...process.env, ...env }, encoding: 'utf8' })

describe('a smoke run that cannot open the app', () => {
  it('fails when there is no browser, instead of passing without having looked', () => {
    const dist = mkdtempSync(path.join(tmpdir(), 'jojo-smoke-test-'))
    try {
      writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>jojo</title>')
      const ran = run({ JOJO_DIST: dist, JOJO_CHROME: path.join(dist, 'no-such-chrome') })
      expect(ran.status).toBe(1)
      expect(ran.stderr).toContain('NOT opened')
      expect(ran.stdout).not.toContain('smoke: the built app boots')
    } finally {
      rmSync(dist, { recursive: true, force: true })
    }
  })

  it('fails when there is no build to open', () => {
    const empty = mkdtempSync(path.join(tmpdir(), 'jojo-smoke-test-'))
    try {
      const ran = run({ JOJO_DIST: empty })
      expect(ran.status).toBe(1)
      expect(ran.stderr).toContain('no build at')
    } finally {
      rmSync(empty, { recursive: true, force: true })
    }
  })
})
