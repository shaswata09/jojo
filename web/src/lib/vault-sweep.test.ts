/**
 * The seam `vault-sweep.ts` was cut along (structure review, web-8).
 *
 * What the sweep DECIDES is tested in `vault-blobs-sweep.test.ts`, through the
 * re-exports, and is not repeated here. This file holds the two things the cut
 * was for and nothing else could notice going back:
 *
 *   1. the planner loads with no document store behind it. It used to share a
 *      module with the store's singletons, so every test of a pure function
 *      stood a fake store up first. Nothing is mocked here, and this file runs
 *      where there is no IndexedDB at all — a module that opened or listed
 *      anything on import, or kept an index of its own, would not get this far;
 *   2. the retention window is declared once. It was `30 * 24 * 60 * 60_000` in
 *      this app and again on the phone, each comment pointing at the other.
 */

import { describe, expect, it } from 'vitest'
import { blobPath } from '@jojo/service/core/blob-path'
import { TRASH_RETENTION_MS as SHARED } from '@jojo/service/core/trash-retention'
import { trashPath } from '@jojo/service/storage/file-store'
import { TRASH_RETENTION_MS, planSweep } from './vault-sweep'

/** The declaring files in both apps, raw: a comment naming the constant is not a declaration. */
const sources = {
  ...(import.meta.glob(['./vault-sweep.ts', './vault-blobs.ts'], {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>),
  ...(import.meta.glob('../../../mobile/src/lib/documents.ts', {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>),
}

describe('the sweep planner stands apart from the document store', () => {
  it('plans a sweep with no store mocked and no IndexedDB', () => {
    expect(typeof indexedDB).toBe('undefined')
    const copy = trashPath(blobPath('gone', 'cv.pdf'), 1)
    const plan = planSweep({
      facts: {
        hydrated: true,
        isLive: () => false,
        hasDocument: () => false,
        heldBySession: () => false,
      },
      documents: [],
      trash: [{ path: copy, mtime: 0, trashedAt: 0 }],
      now: TRASH_RETENTION_MS,
    })
    expect(plan).toEqual({ restore: [], purge: [copy], reclaim: [] })
  })

  it('holds no module-level state', () => {
    // Comments out first: the file's own header names what it must not hold.
    const [source] = Object.entries(sources)
      .filter(([file]) => file.endsWith('/vault-sweep.ts'))
      .map(([, text]) => text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/[^\n]*/gm, ''))
    expect(source).toBeDefined()
    expect(source).toMatch(/export function planSweep\(/)
    expect(source).not.toMatch(/^(?:export\s+)?let\s/m)
    expect(source).not.toMatch(/^(?:export\s+)?const\s+\w+\s*=\s*new\s/m)
    // The store's module, the bus and React are what the cut left behind.
    expect(source).not.toMatch(/from '(?:@\/lib\/vault-blobs|\.\/vault-blobs|react)'/)
    expect(source).not.toMatch(/createIdbFileStore|BroadcastChannel/)
  })
})

describe('the trash retention window has one declaration', () => {
  it('is the shared core constant, 30 days', () => {
    expect(TRASH_RETENTION_MS).toBe(SHARED)
    expect(SHARED).toBe(30 * 24 * 60 * 60_000)
  })

  it('is declared by neither app', () => {
    const files = Object.keys(sources)
    expect(files.some((f) => f.endsWith('/vault-sweep.ts'))).toBe(true)
    expect(files.some((f) => f.endsWith('/vault-blobs.ts'))).toBe(true)
    expect(files.some((f) => f.endsWith('mobile/src/lib/documents.ts'))).toBe(true)
    const declaring = Object.entries(sources)
      .filter(([, text]) => /\bconst\s+TRASH_RETENTION_MS\b/.test(text))
      .map(([file]) => file)
    expect(declaring).toEqual([])
  })
})
