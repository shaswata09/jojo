/**
 * Q366, Q367 — every row of the change log has its own Undo, which takes back
 * that change alone and never adds a row.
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
import type { LogRow } from '../repo/journal-log'
import { createRepository } from '../repo/repository'
import { createToolRuntime } from '../tools/runtime'
import { pressLogRow } from './journal-log'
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
  const pressWhere = (which: (row: LogRow) => boolean) => {
    const row = log().find(which)
    if (row === undefined) throw new Error('no such row')
    if (row.revertId === null) throw new Error(`no button on that row: ${row.blocked}`)
    pressLogRow(repo, (o) => void said.push(o), TEXT, row)
  }
  return {
    repo,
    runtime,
    said,
    log,
    /** Presses the button on the row about this employer being added. */
    press: (org: string) => pressWhere((r) => r.entry.label.startsWith(`${org} — `)),
    pressNote: () => pressWhere((r) => r.entry.tool === 'application.note.set'),
    pressLabel: (label: string) => pressWhere((r) => r.entry.label === label),
    /** Each row's employer, struck out (`-`) when it stands undone. */
    rows: () => log().map(({ entry, undone }) => (undone ? '-' : '') + entry.label.split(' — ')[0]),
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
    file: (): NodeId =>
      (
        runtime.runOrThrow('vault.file.add', {
          files: [{ name: 'posting.pdf', kind: 'pdf', bucket: 'To read', size: '1 KB' }],
        }) as NodeId[]
      )[0]!,
    /** A background write: journalled trimmed, off the undo ring. */
    reading: (fileId: NodeId, text: string) =>
      runtime.runOrThrow('fit.reading.set', {
        fileId,
        requirements: [{ text, essential: true }],
        model: 'm',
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

    w.press('Tulane')
    expect(w.apps()).toEqual(['Baylor', 'Rice'])
    expect(w.rows()).toEqual(['-Tulane', 'Baylor', 'Rice'])

    w.press('Baylor')
    w.press('Rice')
    expect(w.apps()).toEqual([])
    expect(w.rows()).toEqual(['-Tulane', '-Baylor', '-Rice'])
  })

  it('takes back a change in the middle and leaves what was done since (Q367)', () => {
    const w = world()
    w.add('Rice')
    const id = w.add('Baylor')
    w.runtime.runOrThrow('application.note.set', { id, note: 'first' })
    w.runtime.runOrThrow('application.flag.set', { id, flagged: true })
    w.add('Tulane')

    w.pressNote()
    const props = () => w.repo.getSnapshot().node(id, 'application')?.props
    expect(props()?.note ?? '').toBe('')
    expect(props()?.flagged).toBe(true)
    expect(w.apps()).toEqual(['Baylor', 'Rice', 'Tulane'])

    w.press('Rice')
    expect(w.apps()).toEqual(['Baylor', 'Tulane'])
    // Each of them comes back on its own, in any order.
    w.pressNote()
    expect(props()?.note).toBe('first')
    w.press('Rice')
    expect(w.apps()).toEqual(['Baylor', 'Rice', 'Tulane'])
  })

  it('names the change it took back, not the undo', () => {
    const w = world()
    w.add('Rice')
    w.press('Rice')
    w.press('Rice')
    w.press('Rice')
    expect(w.said.map((s) => s.title)).toEqual(['Undone', 'Redone', 'Undone'])
    expect(new Set(w.said.map((s) => s.description))).toEqual(new Set(['Rice — AP added']))
  })

  it('goes back up with Redo, and the list stays the same length however often', () => {
    const w = world()
    w.add('Rice')
    w.add('Baylor')
    for (let i = 0; i < 5; i += 1) {
      w.press('Rice')
      expect(w.apps()).toEqual(['Baylor'])
      w.press('Baylor')
      expect(w.apps()).toEqual([])
      w.press('Rice')
      expect(w.apps()).toEqual(['Rice'])
      w.press('Baylor')
      expect(w.apps()).toEqual(['Baylor', 'Rice'])
    }
    expect(w.rows()).toEqual(['Baylor', 'Rice'])
  })

  it('still offers Redo on a row after something new has been done', () => {
    const w = world()
    w.add('Rice')
    w.press('Rice')
    w.add('Baylor')
    w.press('Rice')
    expect(w.apps()).toEqual(['Baylor', 'Rice'])
    expect(w.rows()).toEqual(['Baylor', 'Rice'])
  })

  it('has no button on a background write, and one on every change around it', () => {
    const w = world()
    w.add('Rice')
    const file = w.file()
    w.reading(file, 'PhD')
    expect(w.log().map((r) => r.blocked)).toEqual(['trimmed', null, null])
  })

  it('has no button where there is nothing left to take back', () => {
    const w = world()
    const id = w.add('Rice')
    w.runtime.runOrThrow('application.delete', { id })
    expect(w.log().map((r) => r.blocked)).toEqual([null, 'changed'])
  })

  it('stops at a write that replaced the whole store', () => {
    const w = world()
    w.add('Rice')
    w.runtime.runOrThrow('memory.clear', {})
    w.add('Baylor')
    expect(w.log().map((r) => r.blocked)).toEqual([null, 'whole-store', 'old-store'])
  })

  it('follows ⌘Z and ⇧⌘Z, which move the same changes', () => {
    const w = world()
    w.add('Rice')
    w.add('Baylor')
    w.runtime.undo()
    expect(w.rows()).toEqual(['-Baylor', 'Rice'])
    w.press('Rice')
    expect(w.apps()).toEqual([])
    w.runtime.redo()
    expect(w.rows()).toEqual(['-Baylor', 'Rice'])
  })

  it('changes nothing when the row moved on after it was drawn', () => {
    const w = world()
    w.add('Rice')
    const drawn = w.log()[0]!
    w.runtime.undo()
    // Drawn as Undo; pressing it now would have been a Redo.
    pressLogRow(w.repo, (o) => void w.said.push(o), TEXT, drawn)
    expect(w.apps()).toEqual([])
    expect(w.said[0]?.title).toMatch(/changed since/)
  })
})

/*
 * "For example Queue cleared should have undo by its side so that all such
 * deleted data can be reverted back in the queue" (Q367).
 */
describe('Undo beside "Queue cleared"', () => {
  function queue() {
    const w = world()
    const run = w.runtime.runOrThrow
    const pipelineId = run('scout.pipeline.create', {
      name: 'Boards',
      source: 'https://cra.org',
      schedule: 'daily',
      filter: '—',
      kind: 'scout',
    })
    const cards = ['one', 'two', 'three'].map((label) =>
      run('pipeline.proposal.raise', {
        pipelineId,
        kind: 'scout',
        tool: 'scout.posting.save',
        input: JSON.stringify({ label, url: `https://cra.org/job/${label}` }),
        title: label,
        rationale: 'because',
      }),
    )
    const page = w.file()
    run('pipeline.proposal.reading.set', {
      id: cards[0]!,
      reading: JSON.stringify({
        ok: true,
        fields: {},
        keywords: [],
        missing: [],
        fileId: page,
        created: true,
        via: 'reader',
        readAt: '2026-10-12',
      }),
    })
    const waiting = () =>
      w.repo
        .getSnapshot()
        .ofType('proposal')
        .filter((p) => p.props.status === 'pending' && p.props.swept !== true)
        .map((p) => p.id)
    return { ...w, cards, page, waiting }
  }

  it('brings every suggestion back, with the page kept to read it', () => {
    const w = queue()
    w.runtime.runOrThrow('pipeline.proposal.clear', {})
    expect(w.waiting()).toEqual([])
    expect(w.repo.getSnapshot().node(w.page)).toBeUndefined()
    // One change, not one more row per page.
    expect(w.log()[0]?.entry.label).toBe('Queue cleared')
    // Further down by now, as in the report.
    w.add('Rice')
    w.add('Baylor')

    w.pressLabel('Queue cleared')
    expect(w.waiting()).toEqual(w.cards)
    expect(w.repo.getSnapshot().node(w.page)).toBeDefined()
    expect(w.apps()).toEqual(['Baylor', 'Rice'])
  })

  it('still does after a reload', () => {
    const w = queue()
    w.runtime.runOrThrow('pipeline.proposal.clear', {})
    for (let i = 0; i < 20; i += 1) w.add(`Employer ${String(i)}`)
    w.reload()
    w.pressLabel('Queue cleared')
    expect(w.waiting()).toEqual(w.cards)
    expect(w.repo.getSnapshot().node(w.page)).toBeDefined()
  })

  it('leaves alone a page an application has a use for', () => {
    const w = queue()
    const app = w.add('Rice')
    w.runtime.runOrThrow('vault.file.update', { id: w.page, applicationIds: [app] })
    w.runtime.runOrThrow('pipeline.proposal.clear', {})
    expect(w.repo.getSnapshot().node(w.page)).toBeDefined()
  })

  it('does the same for one suggestion discarded', () => {
    const w = queue()
    w.runtime.runOrThrow('pipeline.proposal.discard', { id: w.cards[0]! })
    expect(w.repo.getSnapshot().node(w.page)).toBeUndefined()
    w.pressLabel('Discarded')
    expect(w.waiting()).toEqual(w.cards)
    expect(w.repo.getSnapshot().node(w.page)).toBeDefined()
  })
})

describe('after a reload', () => {
  it('goes on from where it was, in both directions', () => {
    const w = world()
    w.add('Rice')
    w.add('Baylor')
    w.add('Tulane')
    w.press('Tulane')
    w.reload()

    expect(w.rows()).toEqual(['-Tulane', 'Baylor', 'Rice'])
    w.press('Rice')
    expect(w.apps()).toEqual(['Baylor'])
    w.press('Tulane')
    w.press('Rice')
    expect(w.apps()).toEqual(['Baylor', 'Rice', 'Tulane'])
  })

  it('leaves the change undone when ⌘Z is pressed next', () => {
    const w = world()
    w.add('Rice')
    w.reload()
    w.press('Rice')
    // The undo used to land on the undo ring, so this put Rice back.
    w.runtime.undo()
    expect(w.apps()).toEqual([])
    w.runtime.redo()
    expect(w.apps()).toEqual(['Rice'])
  })

  it('still reaches a change under sixty background writes and sixty undos', () => {
    const w = world()
    w.add('Rice')
    const file = w.file()
    for (let i = 0; i < 30; i += 1) {
      w.press('Rice')
      w.press('Rice')
      w.reading(file, `PhD ${String(i)}`)
      w.reading(file, `MSc ${String(i)}`)
    }
    w.reload()
    w.press('Rice')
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
