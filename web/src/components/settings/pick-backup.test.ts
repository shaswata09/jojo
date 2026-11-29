import { describe, expect, it, vi } from 'vitest'
import { buildBackup } from '@jojo/service/core/backup'
import { readPickedBackup } from './pick-backup'

/**
 * The defect this is written against: `await file.text()` with no `catch`.
 *
 * A `File` from an `<input>` is a reference to bytes on disk, and reading one
 * whose bytes have moved rejects with `NotReadableError`. The panel calls the
 * handler as `void onPickBackup(...)`, so that rejection went to the global
 * `unhandledrejection` listener and the user saw nothing happen at all — on the
 * one screen where "nothing happened" and "your backup was refused" have to be
 * told apart.
 */

/** A `File` for a function that only ever reads it. */
const chosen = (text: () => Promise<string>): FileList => [{ text }] as unknown as FileList

const goodBackup = () =>
  JSON.stringify(
    buildBackup({
      exportedAt: '2026-08-22T10:00:00.000Z',
      nodes: [],
      edges: [],
      documents: [],
    }),
  )

describe('reading a chosen backup', () => {
  it('stages a plan for a file it wrote itself', async () => {
    const picked = await readPickedBackup(chosen(() => Promise.resolve(goodBackup())))
    expect(picked.kind).toBe('plan')
    if (picked.kind !== 'plan') return
    expect(picked.plan.exportedAt).toBe('2026-08-22T10:00:00.000Z')
  })

  it('streams a real File rather than reading it as one string', async () => {
    // The path a large backup takes: `file.text()` cannot hold a file past
    // V8's string limit, so a real File is read through `stream()`.
    const file = new File(
      [
        JSON.stringify(
          buildBackup({
            exportedAt: '2026-08-22T10:00:00.000Z',
            nodes: [],
            edges: [],
            documents: [{ path: 'Documents/file:a__CV.pdf', data: new Uint8Array([1, 2, 3]) }],
          }),
        ),
      ],
      'backup.json',
    )
    const text = vi.spyOn(file, 'text')
    const picked = await readPickedBackup([file] as unknown as FileList)
    expect(text).not.toHaveBeenCalled()
    expect(picked).toMatchObject({
      kind: 'plan',
      plan: { documents: [{ data: new Uint8Array([1, 2, 3]) }] },
    })
  })

  it('says nothing when the picker was cancelled', async () => {
    expect((await readPickedBackup(null)).kind).toBe('none')
    expect((await readPickedBackup([] as unknown as FileList)).kind).toBe('none')
  })

  it('refuses a file that is not a backup, in the validator words', async () => {
    const picked = await readPickedBackup(chosen(() => Promise.resolve('{"hello":1}')))
    expect(picked.kind).toBe('refused')
    if (picked.kind !== 'refused') return
    expect(picked.description).toContain('not written by jojo')
    expect(picked.description).toContain('Nothing has been changed')
  })

  it('says plainly that a non-JSON file is not a backup, and keeps the parser for the log', async () => {
    // A zip, a PDF, a half-written file: JSON.parse's message reached the
    // toast verbatim ("Unexpected token 'P', \"PK…\" is not valid JSON").
    for (const picked of [
      await readPickedBackup(chosen(() => Promise.resolve('PK\u0003\u0004 not json'))),
      await readPickedBackup([new File(['{"truncated": '], 'backup.json')] as unknown as FileList),
    ]) {
      expect(picked.kind).toBe('refused')
      if (picked.kind !== 'refused') return
      expect(picked.description).toBe("That file isn't a jojo backup. Nothing has been changed.")
      expect(picked.description).not.toMatch(/JSON|token|position/i)
      expect(picked.parseError).toBeInstanceOf(Error)
      expect(picked.parseError?.message).not.toBe('')
    }
  })

  it('logs nothing for a JSON file the validator refused', async () => {
    const picked = await readPickedBackup(chosen(() => Promise.resolve('{"hello":1}')))
    expect(picked.kind === 'refused' && picked.parseError).toBeFalsy()
  })

  it('resolves rather than rejecting when the bytes will not read', async () => {
    // The reproduction. Chrome throws exactly this after a file is moved,
    // renamed or unplugged between the picker and the read.
    const gone = new Error('The requested file could not be read')
    gone.name = 'NotReadableError'

    // No `rejects` matcher here on purpose: an `await` that throws is the
    // failure, and this has to be the assertion that catches it.
    const picked = await readPickedBackup(chosen(() => Promise.reject(gone)))

    expect(picked.kind).toBe('unreadable')
    if (picked.kind !== 'unreadable') return
    // Carried out whole, because `reportError` is what puts it in the crash log
    // and a stringified message there is a bug nobody can chase.
    expect(picked.thrown).toBe(gone)
    expect(picked.title).not.toBe('')
    expect(picked.description).toContain('Nothing has been changed')
  })

  it('does not blame the file when the disk is what failed', async () => {
    // Two different actions: replace the file, versus go and find it. Copy that
    // called this "cannot be restored" would send someone hunting for another
    // backup they do not have.
    const unreadable = await readPickedBackup(chosen(() => Promise.reject(new Error('nope'))))
    const refused = await readPickedBackup(chosen(() => Promise.resolve('not json at all')))
    if (unreadable.kind !== 'unreadable' || refused.kind !== 'refused') {
      throw new Error('the two failures did not come back as two failures')
    }
    expect(unreadable.title).not.toBe(refused.title)
  })
})
