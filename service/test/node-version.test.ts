/**
 * Which Node this repository runs on is stated in one file, `.nvmrc` at the
 * repo root, and everything else either reads it or gives a floor it clears.
 *
 * WHY THIS FILE EXISTS.
 *
 * It was stated four ways. The root `package.json` said `>=22`, web's said
 * `>=22.22.0`, `web/.nvmrc` said 24, and CI set the literal `22` in five jobs
 * under a comment saying it matched the root. So a developer following the
 * `.nvmrc` ran 24 while the gate and the deploy ran 22; the file sat in `web/`,
 * where `nvm use` at the root — the only place `npm install` and `./gate.sh`
 * work — does not look; and the README's way round that was `nvm use -C web`,
 * a flag nvm does not have. Nothing fails when prose and a pipeline disagree,
 * so the agreement is read off the files here.
 *
 * Text, not a YAML parse, for the reason `ci.requests.test.ts` gives: the
 * repository declares no YAML parser, and a `with:` key is one line.
 */
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8')

/** Comments stripped, so a version that is only described in prose does not count. */
const CI = read('.github/workflows/ci.yml')
  .split('\n')
  .filter((line) => !/^\s*#/.test(line))
  .join('\n')

const WORKSPACES = (JSON.parse(read('package.json')) as { workspaces: string[] }).workspaces

describe('the Node version', () => {
  it('is named by .nvmrc at the repo root, and no workspace keeps a second one', () => {
    expect(read('.nvmrc').trim()).toMatch(/^\d+(\.\d+){0,2}$/)
    for (const workspace of WORKSPACES) {
      expect(existsSync(path.join(ROOT, workspace, '.nvmrc')), workspace).toBe(false)
    }
  })

  it('is read from that file by every setup-node step in CI, with no version of its own', () => {
    const steps = CI.split(/\n(?= {6}- )/).filter((step) => /uses: actions\/setup-node@/.test(step))
    expect(steps.length).toBeGreaterThan(1)
    for (const step of steps) {
      expect(step).toMatch(/^ {10}node-version-file: \.nvmrc$/m)
      expect(step).not.toMatch(/node-version:/)
    }
  })

  it('clears the floor every package.json declares', () => {
    const [major = 0, minor, patch] = read('.nvmrc').trim().split('.').map(Number)
    const floors: string[] = []
    for (const rel of ['package.json', ...WORKSPACES.map((w) => `${w}/package.json`)]) {
      const node = (JSON.parse(read(rel)) as { engines?: { node?: string } }).engines?.node
      if (node === undefined) continue
      floors.push(node)
      // Every floor here is a plain `>=`; a range of another shape needs reading, not guessing.
      const floor = /^>=(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(node)
      expect(floor, `${rel}: ${node}`).not.toBeNull()
      const [fMajor = 0, fMinor = 0, fPatch = 0] = (floor ?? []).slice(1).map((n) => Number(n ?? 0))
      // A bare major in `.nvmrc` means the newest release of that line, to nvm
      // and to setup-node alike, so only a stated minor or patch can fall short.
      expect(major, `${rel}: ${node}`).toBeGreaterThanOrEqual(fMajor)
      if (major === fMajor && minor !== undefined) {
        expect(minor, `${rel}: ${node}`).toBeGreaterThanOrEqual(fMinor)
        if (minor === fMinor && patch !== undefined) expect(patch).toBeGreaterThanOrEqual(fPatch)
      }
    }
    expect(floors.length).toBeGreaterThan(0)
  })

  it('is switched to in the README with a command nvm has, reading the root file', () => {
    const readme = read('README.md')
    // `nvm use` and `nvm install` take a version or nothing; neither has a -C.
    expect(readme).not.toMatch(/nvm (use|install) -/)
    expect(readme).not.toContain('web/.nvmrc')
    expect(readme).toMatch(/^nvm (use|install)\s+# reads \.nvmrc at the repo root/m)
  })
})
