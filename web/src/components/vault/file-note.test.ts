/**
 * Saving a document's note saves its formatting too, marks added and marks
 * removed alike.
 *
 * The write is `saveFileNote`, lifted out of `FileViewer`, which cannot be
 * mounted here (D20). A review dropped the formatting argument from that call
 * and nothing failed. Below it runs against the real `vault.file.update` on a
 * real repository, through the same two helpers `useVault().updateFile` builds
 * its input with, and the formatting is read back off the stored record.
 */

import { describe, expect, it } from 'vitest'
import { MutableSnapshot } from '@jojo/service/core/snapshot'
import type { NodeId } from '@jojo/service/core/model'
import { encodeFormat } from '@jojo/service/core/note-format'
import { asText, present } from '@jojo/service/react/patch'
import { createRepository } from '@jojo/service/repo/repository'
import { createToolRuntime } from '@jojo/service/tools/runtime'
import { saveFileNote } from './file-note'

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

  const added = runtime.run('vault.file.add', {
    files: [{ name: 'CV.pdf', kind: 'pdf', bucket: 'Applications', size: '184 KB' }],
  })
  if (!added.ok) throw new Error('add failed')
  const id = (added.output as string[])[0] ?? ''

  /** `useVault().updateFile`, for the two fields the notes drawer writes. */
  const updateFile = (fileId: string, patch: { note?: string }, noteFormat?: string) =>
    runtime.run('vault.file.update', {
      id: fileId,
      ...asText('note', patch, 'note'),
      ...present('noteFormat', noteFormat),
    })

  const stored = () => repo.getSnapshot().node(id as NodeId, 'file')?.props

  return { id, updateFile, stored }
}

/** "Bring this", with "this" in bold. */
const BOLD_THIS = encodeFormat([{ start: 6, end: 10, bold: true }])

describe('saving a document note', () => {
  it('stores the marks that were added with the text', () => {
    const h = harness()
    expect(saveFileNote(h.updateFile, h.id, 'Bring this', BOLD_THIS).ok).toBe(true)
    expect(h.stored()?.note).toBe('Bring this')
    expect(encodeFormat(h.stored()?.noteFormat)).toBe(BOLD_THIS)
  })

  it('removes the stored marks when the note is saved with none', () => {
    const h = harness()
    saveFileNote(h.updateFile, h.id, 'Bring this', BOLD_THIS)
    expect(encodeFormat(h.stored()?.noteFormat)).toBe(BOLD_THIS)

    // The same text with the bold taken off: `encodeFormat` gives undefined.
    expect(saveFileNote(h.updateFile, h.id, 'Bring this', undefined).ok).toBe(true)

    expect(h.stored()?.note).toBe('Bring this')
    expect(encodeFormat(h.stored()?.noteFormat)).toBeUndefined()
  })

  it('always sends a formatting argument, an empty one for a plain note', () => {
    const calls: unknown[][] = []
    const record = (...args: unknown[]) => void calls.push(args)
    saveFileNote(record, 'f1', 'Plain', undefined)
    saveFileNote(record, 'f1', 'Bring this', BOLD_THIS)
    expect(calls).toEqual([
      ['f1', { note: 'Plain' }, ''],
      ['f1', { note: 'Bring this' }, BOLD_THIS],
    ])
  })

  it('clears the note and its marks when the text is emptied', () => {
    const h = harness()
    saveFileNote(h.updateFile, h.id, 'Bring this', BOLD_THIS)
    expect(saveFileNote(h.updateFile, h.id, '', undefined).ok).toBe(true)
    expect(h.stored()?.note).toBeUndefined()
    expect(encodeFormat(h.stored()?.noteFormat)).toBeUndefined()
  })
})
