/**
 * The gate builds the web bundle with the build script, not with a copy of it.
 *
 * WHY THIS FILE EXISTS.
 *
 * `gate.sh` must not run `npm run build` as it stands: that wipes `web/dist/`,
 * and on a working tree somebody may be serving it. So it re-listed the build
 * script's steps by hand, with `--outDir` pointed at a scratch directory — and
 * a step added to the script in `web/package.json` was then a step the gate
 * did not run until someone remembered to copy it, while CI, which runs the
 * script, did. The prose had drifted the same way: `ci.yml` still said the
 * gate "deliberately skips" the build.
 *
 * The output directory is a parameter of the real script now (`JOJO_DIST`),
 * so the gate runs `build:bundle` itself. These hold the three things that
 * makes true: the gate names the script and none of its steps, CI's `build`
 * is the type-check and then that same script, and every step that writes the
 * bundle reads the variable — one that did not would write into `dist/` from
 * a gate run, which is the thing the scratch directory is for.
 *
 * Read as text, like `ci.requests.test.ts`: a shell script and a workflow have
 * no test runner of their own.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8')

/** Comment lines dropped, so a step that is only described does not count as run. */
const uncommented = (text: string) =>
  text
    .split('\n')
    .filter((line) => !/^\s*#/.test(line))
    .join('\n')

const SCRIPTS = (JSON.parse(read('web/package.json')) as { scripts: Record<string, string> })
  .scripts

/** A script's commands with every `npm run <name>` replaced by what it runs. */
function steps(name: string): string[] {
  return (SCRIPTS[name] ?? '').split(' && ').flatMap((command) => {
    const inner = /^npm run ([\w:-]+)$/.exec(command)?.[1]
    return inner !== undefined && SCRIPTS[inner] !== undefined ? steps(inner) : [command]
  })
}

describe('the web build, in the gate and in CI', () => {
  it('is one script: gate.sh runs build:bundle into a scratch directory and lists none of its steps', () => {
    const gate = uncommented(read('gate.sh'))
    expect(gate).toContain('env JOJO_DIST="$out" npm -w web run build:bundle')
    expect(gate).toMatch(/^out=\$\(mktemp -d\)$/m)
    // Every step of the bundle, by the word that names it. None may be spelled out in the gate.
    const bundle = steps('build:bundle')
    expect(bundle).toContain('vite build')
    expect(bundle.length).toBeGreaterThan(3)
    for (const step of bundle) {
      const word = /(?:scripts\/)?([\w-]+)(?:\.mjs)?$/.exec(step.replace(/ --.*$/, ''))?.[1] ?? step
      const spelled = step === 'vite build' ? 'vite build' : word
      expect(gate, `gate.sh spells out "${spelled}"`).not.toContain(spelled)
    }
  })

  it('is what CI runs behind a type-check: build is tsc -b and then build:bundle', () => {
    expect(SCRIPTS['build']).toBe('tsc -b && npm run build:bundle')
    expect(steps('build:bundle')).not.toContain('tsc -b')
    expect(uncommented(read('.github/workflows/ci.yml'))).toContain('run: npm -w web run build')
  })

  it('writes where JOJO_DIST says in every step that writes the bundle', () => {
    expect(read('web/vite.config.ts')).toMatch(/^\s+outDir: process\.env\.JOJO_DIST \?\? 'dist',$/m)
    const writers: string[] = []
    for (const step of steps('build:bundle')) {
      const file = /^node (scripts\/[\w-]+\.mjs)\b/.exec(step)?.[1]
      if (file === undefined) continue
      const source = read(`web/${file}`)
      // A script that names the build directory is one that reads or writes it.
      if (!/['"]dist['"]/.test(source)) continue
      writers.push(file)
      expect(source, file).toContain('process.env.JOJO_DIST')
    }
    expect(writers).toEqual(['scripts/spa-fallback.mjs', 'scripts/make-sw.mjs'])
  })
})
