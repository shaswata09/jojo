/**
 * The package's exports map, read from `service/package.json` — the one place
 * it is written.
 *
 * It used to be written three times. `check-no-copies.mjs` held a literal
 * `EXPORTED` object and checked every `@jojo/service/…` specifier against
 * that, so the guard policing the map was policing its own copy of it; and
 * `web/scripts/code-graph.mjs` held a third, `SERVICE_EXPORTS`, to resolve the
 * same specifiers for the Guide's code graph. Nothing compared the three. The
 * copy that could drift with no red check anywhere was the graph's: a layer
 * added to `exports` and not to it resolves to nothing there, and every arrow
 * into that layer leaves the drawing. The note beside the map had already gone
 * the same way — it gave a count of entries that was two revisions old.
 *
 * Both readers import this now. It is a separate module from the guards
 * because they run their checks and exit at import time, and the web build
 * needs the map without running a guard.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { SERVICE } from './workspace.mjs'

/**
 * The two shapes the map uses, and the only two this understands.
 *
 * A LAYER is a star whose target names the extension: `"./core/*":
 * "./kg/core/*.ts"`. Metro does not extension-probe through an exports star,
 * so the `.ts` is part of what makes the map resolve on the phone (the
 * `//exports` note in `package.json` has the measurements). An EXACT key names
 * one file: `"./log": "./kg/log.ts"`, and the `.tsx` files under `./react/`
 * that a `.ts` star cannot reach.
 */
const LAYER_KEY = /^\.\/([\w-]+)\/\*$/
const LAYER_TARGET = /^\.\/([\w./-]+)\/\*\.ts$/
const EXACT_KEY = /^\.\/([\w./-]+)$/
const EXACT_TARGET = /^\.\/([\w./-]+\.tsx?)$/

/**
 * `{ layers, exact }` from an `exports` field.
 *
 * `layers` maps a layer to the directory its star lands in, relative to the
 * package: `{ core: 'kg/core', data: 'data', … }`. `exact` maps a subpath to
 * its file: `{ log: 'kg/log.ts', 'react/kg': 'kg/react/kg.tsx', … }`.
 *
 * Throws on an entry of any other shape rather than skipping it. A skipped
 * entry is a subpath the guard would then report as undeclared, or the graph
 * would leave unconnected, with the cause somewhere else entirely — and the
 * shapes that would land here (a conditions object, a star with no extension
 * in its target) are the ones the `//exports` note says must never be written,
 * because the four resolvers disagree about them without an error message.
 */
export function readExportsMap(exportsField) {
  if (exportsField === null || typeof exportsField !== 'object' || Array.isArray(exportsField)) {
    throw new Error('exports-map: service/package.json has no `exports` object.')
  }
  // No prototype, so a specifier spelled `…/constructor` finds no layer.
  const layers = Object.create(null)
  const exact = Object.create(null)
  for (const [key, target] of Object.entries(exportsField)) {
    const layerKey = LAYER_KEY.exec(key)
    const layerTarget = typeof target === 'string' ? LAYER_TARGET.exec(target) : null
    if (layerKey && layerTarget) {
      layers[layerKey[1]] = layerTarget[1]
      continue
    }
    const exactKey = key.includes('*') ? null : EXACT_KEY.exec(key)
    const exactTarget = typeof target === 'string' ? EXACT_TARGET.exec(target) : null
    if (exactKey && exactTarget) {
      exact[exactKey[1]] = exactTarget[1]
      continue
    }
    throw new Error(
      `exports-map: cannot read the exports entry ${JSON.stringify(key)}: ` +
        `${JSON.stringify(target)}.\n` +
        `      The map is layer stars ("./core/*": "./kg/core/*.ts") and exact keys\n` +
        `      ("./log": "./kg/log.ts"), each with a plain string target that names its\n` +
        `      extension. See the //exports note in service/package.json for why no other\n` +
        `      shape is safe across Vite, Metro and tsc.`,
    )
  }
  return { layers, exact }
}

/** The map this package declares today. */
export function serviceExports() {
  const manifest = JSON.parse(readFileSync(path.join(SERVICE, 'package.json'), 'utf8'))
  return readExportsMap(manifest.exports)
}
