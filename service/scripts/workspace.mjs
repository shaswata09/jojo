/**
 * Where the guards look: the package, the repository, the apps, and the files
 * under a directory.
 *
 * One copy, because the point of `appRoots()` is that every guard sees the SAME
 * apps. It used to be the same eight lines in `check-layers.mjs`,
 * `check-platform.mjs` and `check-no-copies.mjs`, two of them with a comment
 * pointing at the third for the reason — and `walk()` beside it was three
 * copies that had already drifted apart (one skipped `node_modules`, two did
 * not). A change to how an app is discovered made in one guard and not the
 * others is the condition the discovery was written to end: an app that one
 * rule governs and another has never read, under three green lines.
 *
 * Nothing here runs a check or exits, so a test can import it — unlike the
 * guards themselves, which do both at import time.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * The package root, not an app root. The guards used to live in `web/scripts/`
 * and resolve to `web/`, which is why mobile's copy of `src/kg` was never read
 * by them: 18 layer and 5 platform violations sat there unreported for as long
 * as the copy existed. There is one tree now, it is this one, and both apps
 * reach the guards through `npm -w @jojo/service run lint`.
 */
export const SERVICE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/**
 * The repository root, because the guards no longer stop at the package edge:
 * the platform adapters (`mobile/src/kg`, `web/src/kg`) and every app file
 * that imports the package are outside it.
 */
export const ROOT = path.resolve(SERVICE, '..')

/**
 * Every app in the workspace, read from `package.json` rather than named here.
 *
 * This used to be the literal `[web/src, mobile/src]`, and so did the adapter
 * lists in `check-layers.mjs` and `check-platform.mjs`. That is the one shape
 * the guards cannot afford: a third app added to the workspace would have been
 * governed by NOTHING — not the copy rule, not the layer rule, not the platform
 * rule — while all three still printed a reassuring green line. The fork
 * `check-no-copies.mjs` exists to prevent grew for four months under exactly
 * that condition, and a third platform is the point of `@jojo/service` existing
 * at all, so the condition was scheduled to recur on the day the reason for it
 * arrived.
 *
 * Discovery rather than a third literal, because a literal has to be remembered
 * at precisely the moment nobody is thinking about lint. `service` is excluded —
 * it is what the apps are compared AGAINST — and a workspace with no `src/` is
 * skipped, so a future tooling or docs package is not a failure.
 */
export function appRoots() {
  const manifest = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  const names = Array.isArray(manifest.workspaces) ? manifest.workspaces : []
  return names
    .filter((name) => name !== 'service')
    .map((name) => path.join(ROOT, ...name.split('/'), 'src'))
    .filter((dir) => existsSync(dir))
}

/**
 * Every `.ts` and `.tsx` file under a directory, at any depth.
 *
 * `node_modules` is skipped: `check-no-copies.mjs` walks the whole of
 * `service/`, which has one, and no tree any guard reads keeps source there.
 *
 * A directory that does not exist THROWS, on purpose. The copy in
 * `check-no-copies.mjs` returned an empty list instead, and every one of its
 * callers already checks `existsSync` first where absence is allowed, so that
 * tolerance was never used. Keeping it here would have handed it to the layer
 * and platform guards, whose walks are over directories that must be there —
 * `kg`, `data`, a named adapter — and a guard that reads nothing prints the
 * same green line as one that read everything. A caller for whom a missing
 * directory is fine says so with its own `existsSync`.
 */
export function walk(dir) {
  const out = []
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules') continue
    const full = path.join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else if (/\.tsx?$/.test(full)) out.push(full)
  }
  return out
}
