/**
 * The guards' shared eyes: which apps exist, and which files a directory holds.
 *
 * WHY THIS FILE EXISTS.
 *
 * `appRoots()` was the same eight lines in `check-layers.mjs`,
 * `check-platform.mjs` and `check-no-copies.mjs`, and `walk()` was three copies
 * that had already drifted — one skipped `node_modules` and forgave a missing
 * directory, two did neither. The reason the apps are discovered at all is
 * that a hand-kept list let a whole app go unread by every guard; three copies
 * of the discovery is the same hazard one level up. `scripts/workspace.mjs` is
 * the one copy, and the last test here is what keeps a guard from growing its
 * own again.
 *
 * In `service/test/` for the reason `import-specifiers.test.ts` is: the guards
 * exit at import time, so what they share lives in a module with nothing to
 * run, and reading the disk needs this package's one project with a Node host.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// Loaded by URL: `.mjs` has no declarations and this project does not set `allowJs`.
const { SERVICE, ROOT, appRoots, walk } = (await import(
  new URL('../scripts/workspace.mjs', import.meta.url).href
)) as {
  SERVICE: string
  ROOT: string
  appRoots: () => string[]
  walk: (dir: string) => string[]
}

describe('appRoots', () => {
  it('is every workspace with a src/ except the service itself', () => {
    const manifest = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
      workspaces: string[]
    }
    expect(manifest.workspaces).toContain('service')
    const roots = appRoots().map((dir) => path.relative(ROOT, dir).split(path.sep).join('/'))
    expect(roots).toContain('web/src')
    expect(roots).toContain('mobile/src')
    expect(roots).not.toContain('service/src')
    expect(roots.length).toBeLessThanOrEqual(manifest.workspaces.length - 1)
    expect(path.basename(SERVICE)).toBe('service')
  })
})

describe('walk', () => {
  const tree = (files: string[]) => {
    const base = mkdtempSync(path.join(tmpdir(), 'jojo-workspace-'))
    for (const file of files) {
      mkdirSync(path.dirname(path.join(base, file)), { recursive: true })
      writeFileSync(path.join(base, file), 'export {}\n')
    }
    return base
  }

  it('lists .ts and .tsx at any depth and nothing else, skipping node_modules', () => {
    const base = tree([
      'a.ts',
      'deep/er/b.tsx',
      'notes.md',
      'script.mjs',
      'node_modules/pkg/index.ts',
      'deep/node_modules/pkg/index.ts',
    ])
    try {
      const found = walk(base).map((file) => path.relative(base, file).split(path.sep).join('/'))
      expect(found.sort()).toEqual(['a.ts', 'deep/er/b.tsx'])
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  it('throws on a directory that is not there, so a guard cannot pass by reading nothing', () => {
    const base = tree(['a.ts'])
    try {
      expect(() => walk(path.join(base, 'gone'))).toThrow(/ENOENT/)
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })
})

describe('the three guards', () => {
  it('import the discovery and the walk, and define neither themselves', () => {
    for (const guard of ['check-layers.mjs', 'check-platform.mjs', 'check-no-copies.mjs']) {
      const source = readFileSync(path.join(SERVICE, 'scripts', guard), 'utf8')
      expect(source, guard).toMatch(
        /import \{ SERVICE, ROOT, appRoots, walk \} from '\.\/workspace\.mjs'/,
      )
      expect(source, guard).not.toMatch(/function (appRoots|walk)\s*\(/)
      expect(source, guard).not.toMatch(/const (SERVICE|ROOT) = /)
    }
  })
})
