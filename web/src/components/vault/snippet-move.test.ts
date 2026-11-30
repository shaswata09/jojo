/**
 * Undo after moving a snippet puts it back where it came from.
 *
 * The move and its Undo were written inside `SnippetsTool`, which cannot be
 * mounted here (D20). A review made the Undo write the tag the snippet had
 * just been moved to, and nothing failed. Both are `moveSnippet` now, run below
 * against the real `vault.snippet.update` on a real repository, with the toast
 * and the editor's refile recorded.
 */

import { describe, expect, it } from 'vitest'
import { MutableSnapshot } from '@jojo/service/core/snapshot'
import type { NodeId, SnippetTag } from '@jojo/service/core/model'
import { createRepository } from '@jojo/service/repo/repository'
import { createToolRuntime } from '@jojo/service/tools/runtime'
import { announceRefusal } from '@/components/common/write-result'
import { moveSnippet } from './snippet-move'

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

  const made = runtime.run('vault.snippet.create', {
    title: 'Why this department',
    tag: 'Cover letter',
    body: 'Two paragraphs written by hand.',
  })
  if (!made.ok) throw new Error('create failed')
  const id = made.output as string

  const undos: (() => void)[] = []
  const refiled: SnippetTag[] = []
  const refusals: unknown[] = []
  const tagOf = () => repo.getSnapshot().node(id as NodeId, 'snippet')?.props.tag

  return {
    runtime,
    id,
    undos,
    refiled,
    refusals,
    tagOf,
    /** `moveSnippet` with what `SnippetsTool` hands it, the write as the tool it runs. */
    move: (from: SnippetTag, next: SnippetTag) =>
      moveSnippet(
        {
          update: (snippetId, patch) =>
            runtime.run('vault.snippet.update', { id: snippetId, tag: patch.tag }),
          refused: (result) => announceRefusal(result, (toast) => void refusals.push(toast)),
          refile: (tag) => void refiled.push(tag),
          say: (undo) => void undos.push(undo),
        },
        { id, tag: from },
        next,
      ),
  }
}

describe('moving a snippet to another filing', () => {
  it('files it under the tag that was picked', () => {
    const h = harness()
    h.move('Cover letter', 'Email')
    expect(h.tagOf()).toBe('Email')
    expect(h.undos).toHaveLength(1)
    expect(h.refusals).toEqual([])
  })

  it('files it back under the tag it came from when Undo is pressed', () => {
    const h = harness()
    h.move('Cover letter', 'Email')
    expect(h.tagOf()).toBe('Email')

    h.undos[0]?.()

    expect(h.tagOf()).toBe('Cover letter')
  })

  it('moves the open editor with the move, and back with its Undo', () => {
    const h = harness()
    h.move('Cover letter', 'Email')
    expect(h.refiled).toEqual(['Email'])
    h.undos[0]?.()
    expect(h.refiled).toEqual(['Email', 'Cover letter'])
  })

  it('says the refusal, and offers no Undo, when the move is refused', () => {
    const h = harness()
    expect(h.runtime.run('vault.snippet.delete', { id: h.id }).ok).toBe(true)

    h.move('Cover letter', 'Email')

    expect(h.undos).toEqual([])
    expect(h.refiled).toEqual([])
    expect(h.refusals).toHaveLength(1)
  })

  it('says the refusal, and leaves the editor where it is, when the Undo is refused', () => {
    const h = harness()
    h.move('Cover letter', 'Email')
    expect(h.runtime.run('vault.snippet.delete', { id: h.id }).ok).toBe(true)

    h.undos[0]?.()

    expect(h.refiled).toEqual(['Email'])
    expect(h.refusals).toHaveLength(1)
  })
})
