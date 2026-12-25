/**
 * Q366 — Undo in the change log takes changes back, one after another, and
 * never adds a row.
 *
 * It used to revert the newest journal ROW. A revert writes a row, so the
 * second press undid the first: "Undo …", "Redo …", "Undo …" filled the list
 * and nothing but the last change was ever reachable. Run against a real
 * repository and tool runtime, through the function both apps' buttons call.
 */

import { describe, expect, it } from 'vitest'
import { domainText, englishT } from '../core/domain-text'
import type { NodeId } from '../core/model'
import { MutableSnapshot } from '../core/snapshot'
import { readJournalRows, trimJournal } from '../repo/journal'
import type { JournalEntry } from '../repo/journal'
import { journalLog, withoutSupersededReverts } from '../repo/journal-log'
import { createRepository } from '../repo/repository'
import { createToolRuntime } from '../tools/runtime'
import { stepLogWith } from './journal-log'
import type { ToastOptions } from './toast'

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

function world() {
  let tick = 0
  const now = () => new Date(START + tick++ * 1000).toISOString()
  const stamp = new Date(START).toISOString()
  const meta = {
    schemaVersion: 1,
    createdAt: stamp,
    lastOpenedAt: stamp,
    dataSet: 'user' as const,
    seededAt: null,
    handoverAt: null,
  }
  const repo = createRepository({
    driver: nullDriver(),
    snapshot: new MutableSnapshot(),
    meta,
    now,
  })
  const runtime = createToolRuntime({ repo, now })
  const said: ToastOptions[] = []
  const log = () => journalLog(repo.audit, repo.canRevert)
  return {
    repo,
    runtime,
    said,
    log,
    undo: () => stepLogWith(repo, (o) => void said.push(o), TEXT, 'undo'),
    redo: () => stepLogWith(repo, (o) => void said.push(o), TEXT, 'redo'),
    /** Each row's employer, struck out (`-`) when it stands undone. */
    rows: () =>
      log().rows.map(({ entry, undone }) => (undone ? '-' : '') + entry.label.split(' — ')[0]),
    apps: () =>
      repo
        .getSnapshot()
        .ofType('application')
        .map((a) => repo.getSnapshot().one(a.id, 'AT', 'organisation')?.props.name)
        .toSorted(),
    add: (org: string): NodeId =>
      runtime.runOrThrow('application.create', {
        org,
        role: 'AP',
        roleTag: 'Faculty',
        stage: 'draft',
      }),
    /** What a reload does: the rings go, the journal is pruned and read back off disk. */
    reload: () => {
      const oldestFirst = [...repo.audit].reverse()
      const stored = JSON.parse(JSON.stringify(oldestFirst)) as unknown[]
      const audit = trimJournal(withoutSupersededReverts(readJournalRows(stored)))
      const graph = repo.getSnapshot()
      repo.rehydrate({ nodes: [...graph.nodes()], edges: [...graph.edges()] }, meta, audit)
    },
  }
}

describe('Undo in the change log', () => {
  it('takes back one change after another and adds no row', () => {
    const w = world()
    w.add('Rice')
    w.add('Baylor')
    w.add('Tulane')

    w.undo()
    expect(w.apps()).toEqual(['Baylor', 'Rice'])
    expect(w.rows()).toEqual(['-Tulane', 'Baylor', 'Rice'])

    w.undo()
    expect(w.apps()).toEqual(['Rice'])
    w.undo()
    expect(w.apps()).toEqual([])
    expect(w.rows()).toEqual(['-Tulane', '-Baylor', '-Rice'])
    expect(w.log().blocked).toBe('nothing')
  })

  it('names the change it took back, not the undo', () => {
    const w = world()
    w.add('Rice')
    w.undo()
    w.redo()
    w.undo()
    expect(w.said.map((s) => s.title)).toEqual(['Undone', 'Redone', 'Undone'])
    expect(new Set(w.said.map((s) => s.description))).toEqual(new Set(['Rice — AP added']))
  })

  it('goes back up with Redo, and the list stays the same length however often', () => {
    const w = world()
    w.add('Rice')
    w.add('Baylor')
    for (let i = 0; i < 5; i += 1) {
      w.undo()
      w.undo()
      expect(w.apps()).toEqual([])
      w.redo()
      expect(w.apps()).toEqual(['Rice'])
      w.redo()
      expect(w.apps()).toEqual(['Baylor', 'Rice'])
    }
    expect(w.rows()).toEqual(['Baylor', 'Rice'])
    expect(w.log().redo).toBeNull()
  })

  it('offers no Redo once something new has been done', () => {
    const w = world()
    w.add('Rice')
    w.undo()
    w.add('Baylor')
    expect(w.log().redo).toBeNull()
    expect(w.rows()).toEqual(['Baylor', '-Rice'])
    w.undo()
    expect(w.apps()).toEqual([])
  })

  it('steps past a background write instead of stopping at it', () => {
    const w = world()
    w.add('Rice')
    const [file] = w.runtime.runOrThrow('vault.file.add', {
      files: [{ name: 'posting.pdf', kind: 'pdf', bucket: 'To read', size: '1 KB' }],
    }) as NodeId[]
    w.runtime.runOrThrow('fit.reading.set', {
      fileId: file!,
      requirements: [{ text: 'PhD', essential: true }],
      model: 'm',
    })
    expect(w.repo.audit[0]?.trimmed).toBe(true)

    w.undo()
    expect(w.repo.getSnapshot().node(file!)).toBeUndefined()
    // And the background row above it does not take the Redo away.
    expect(w.log().redo).not.toBeNull()
    w.undo()
    expect(w.apps()).toEqual([])
  })

  it('steps past a change with nothing left to take back', () => {
    const w = world()
    w.add('Rice')
    const id = w.add('Baylor')
    w.runtime.runOrThrow('application.delete', { id })
    // Baylor's creation is undone by hand: gone already, so reverting it is a no-op.
    const [, created] = w.repo.audit
    expect(w.repo.canRevert(created!.id)).toBe(false)
    const audit = w.repo.audit.slice(1)
    expect(journalLog(audit, w.repo.canRevert).undo?.change.label).toMatch(/^Rice/)
  })

  it('stops at a write that replaced the whole store', () => {
    const w = world()
    w.add('Rice')
    w.runtime.runOrThrow('memory.clear', {})
    expect(w.log().undo).toBeNull()
    expect(w.log().blocked).toBe('whole-store')
  })

  it('follows ⌘Z and ⇧⌘Z, which move the same changes', () => {
    const w = world()
    w.add('Rice')
    w.add('Baylor')
    w.runtime.undo()
    expect(w.rows()).toEqual(['-Baylor', 'Rice'])
    w.undo()
    expect(w.apps()).toEqual([])
    w.runtime.redo()
    expect(w.rows()).toEqual(['-Baylor', 'Rice'])
  })
})

describe('after a reload', () => {
  it('goes on from where it was, in both directions', () => {
    const w = world()
    w.add('Rice')
    w.add('Baylor')
    w.add('Tulane')
    w.undo()
    w.reload()

    expect(w.rows()).toEqual(['-Tulane', 'Baylor', 'Rice'])
    w.undo()
    expect(w.apps()).toEqual(['Rice'])
    w.redo()
    w.redo()
    expect(w.apps()).toEqual(['Baylor', 'Rice', 'Tulane'])
  })

  it('leaves the change undone when ⌘Z is pressed next', () => {
    const w = world()
    w.add('Rice')
    w.reload()
    w.undo()
    // The undo used to land on the undo ring, so this put Rice back.
    w.runtime.undo()
    expect(w.apps()).toEqual([])
    w.runtime.redo()
    expect(w.apps()).toEqual(['Rice'])
  })

  it('still reaches a change under ten background writes and ten undos', () => {
    const w = world()
    w.add('Rice')
    const [file] = w.runtime.runOrThrow('vault.file.add', {
      files: [{ name: 'posting.pdf', kind: 'pdf', bucket: 'To read', size: '1 KB' }],
    }) as NodeId[]
    for (let i = 0; i < 10; i += 1) {
      w.undo()
      w.redo()
      w.runtime.runOrThrow('fit.reading.set', {
        fileId: file!,
        requirements: [{ text: `PhD ${String(i)}`, essential: true }],
        model: 'm',
      })
    }
    w.reload()
    w.undo()
    w.undo()
    expect(w.apps()).toEqual([])
  })
})

describe('withoutSupersededReverts', () => {
  const entry = (id: string, reverts?: JournalEntry['reverts']): JournalEntry => ({
    id,
    at: '2026-10-12T15:00:00.000Z',
    tool: 'application.create',
    input: null,
    label: id,
    calls: [],
    nodes: [],
    edges: [],
    ...(reverts ? { reverts } : {}),
  })
  const revert = (id: string, of: string, undone: boolean) =>
    entry(id, { id: of, of: 'a', undone, root: 'a' })

  it('keeps every change and the last word on each', () => {
    const rows = [entry('a'), revert('u1', 'a', true), revert('r1', 'u1', false), entry('b')]
    const kept = withoutSupersededReverts([...rows, revert('u2', 'r1', true)])
    expect(kept.map((e) => e.id)).toEqual(['a', 'b', 'u2'])
  })

  it('keeps one that still holds claims, and a chain with no root to follow', () => {
    const holding = { ...revert('u1', 'a', true), held: { nodes: [], edges: [] } }
    const legacy = entry('u0', { id: 'a', of: 'a', undone: true })
    const rows = [entry('a'), legacy, holding, revert('r1', 'u1', false)]
    expect(withoutSupersededReverts(rows)).toEqual(rows)
  })
})
