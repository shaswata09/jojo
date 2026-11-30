/**
 * ⌘Z undoes and ⇧⌘Z redoes — the half of the shortcut `KgProvider` owns.
 *
 * The adapter decides which keystroke is which direction and when to ignore
 * it (`web/src/lib/host.test.ts`); the wording of the toast is
 * `undoShortcutToast`, tested with the rest of `undo.ts`. Between them was one
 * line in a file with JSX in it that no test imports (D20): the direction
 * could be wired to the other half of the runtime — ⌘Z redoing, ⇧⌘Z undoing —
 * and the toast still said "Undone" over a redo, with the whole suite green.
 *
 * Run against a real repository and tool runtime, because what the line gets
 * wrong is which way the graph moves, and a fake runtime would only be asked
 * which of its two methods was called.
 */

import { describe, expect, it } from 'vitest'
import { domainText, englishT } from '../core/domain-text'
import { MutableSnapshot } from '../core/snapshot'
import { createRepository } from '../repo/repository'
import { createToolRuntime } from '../tools/runtime'
import type { UndoDirection } from './host'
import type { ToastOptions } from './toast'
import { undoRequestWith } from './undo-request'

type Options = Parameters<typeof createRepository>[0]

const nullDriver = (): Options['driver'] => ({
  open: async () => ({ ok: true, value: { version: 1, from: 0, migrated: [], crossTab: false } }),
  readAll: async () => ({ ok: true, value: { nodes: [], edges: [], meta: [], ops: [] } }),
  commit: async () => ({ ok: true, value: undefined }),
  replace: async () => ({ ok: true, value: undefined }),
  seedIfPristine: async () => ({ ok: true, value: true }),
  destroy: async () => ({ ok: true, value: undefined }),
  onRemoteCommit: () => () => {},
  onBlocking: () => () => {},
  close: () => {},
})

const START = Date.parse('2026-10-12T15:00:00.000Z')
const TEXT = domainText(englishT)

function harness() {
  let tick = 0
  const now = () => new Date(START + tick++ * 1000).toISOString()
  const repo = createRepository({
    driver: nullDriver(),
    snapshot: new MutableSnapshot(),
    meta: {
      schemaVersion: 1,
      createdAt: new Date(START).toISOString(),
      lastOpenedAt: new Date(START).toISOString(),
      dataSet: 'empty',
      seededAt: null,
      handoverAt: null,
    },
    now,
  })
  const runtime = createToolRuntime({ repo, now })
  const said: ToastOptions[] = []
  return {
    repo,
    runtime,
    said,
    /** Exactly what `KgProvider` hands `host.onUndoRequest`, with the toast recorded. */
    request: (direction: UndoDirection) =>
      undoRequestWith(runtime, (options) => void said.push(options), TEXT, direction),
    /** The employers of the applications on file, which is what one write here changes. */
    applications: () =>
      repo
        .getSnapshot()
        .ofType('application')
        .map((a) => repo.getSnapshot().one(a.id, 'AT', 'organisation')?.props.name),
    add: (org: string) =>
      runtime.runOrThrow('application.create', {
        org,
        role: 'Assistant professor',
        roleTag: 'Assistant Professor',
        stage: 'draft',
      }),
  }
}

describe('what the undo shortcut does to the graph', () => {
  it('takes the last write back on undo, and says Undone', () => {
    const h = harness()
    h.add('Rice')
    h.add('Baylor')

    h.request('undo')

    expect(h.applications()).toEqual(['Rice'])
    expect(h.said).toHaveLength(1)
    expect(h.said[0]?.title).toBe('Undone')
  })

  it('puts it back on redo, and says Redone', () => {
    const h = harness()
    h.add('Rice')
    h.add('Baylor')
    h.request('undo')

    h.request('redo')

    expect(h.applications()).toEqual(['Rice', 'Baylor'])
    expect(h.said).toHaveLength(2)
    expect(h.said[1]?.title).toBe('Redone')
  })

  it('walks back one write per undo and forward one per redo', () => {
    const h = harness()
    h.add('Rice')
    h.add('Baylor')

    h.request('undo')
    h.request('undo')
    expect(h.applications()).toEqual([])

    h.request('redo')
    expect(h.applications()).toEqual(['Rice'])
    expect(h.said.map((s) => s.title)).toEqual(['Undone', 'Undone', 'Redone'])
  })

  /*
   * The two refusals. With the directions crossed these are the cases that
   * give it away at once: a redo with nothing undone would take a write back,
   * and an undo with something to undo would report there was nothing.
   */
  it('changes nothing on a redo when nothing has been undone, and says so', () => {
    const h = harness()
    h.add('Rice')

    h.request('redo')

    expect(h.applications()).toEqual(['Rice'])
    expect(h.said).toEqual([{ title: 'Nothing to redo.' }])
  })

  it('changes nothing on an undo with no write to take back, and says so', () => {
    const h = harness()

    h.request('undo')

    expect(h.applications()).toEqual([])
    expect(h.said).toEqual([{ title: 'Nothing to undo.' }])
  })

  it('answers every request with one toast, so a shortcut never does nothing in silence', () => {
    const h = harness()
    h.add('Rice')
    const directions: UndoDirection[] = ['redo', 'undo', 'undo', 'redo', 'redo']

    for (const direction of directions) h.request(direction)

    expect(h.said.map((s) => s.title)).toEqual([
      'Nothing to redo.',
      'Undone',
      'Nothing to undo.',
      'Redone',
      'Nothing to redo.',
    ])
  })
})
