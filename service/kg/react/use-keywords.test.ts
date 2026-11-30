/**
 * `recordKey`, and the fact whose loss silently erased people's keywords.
 *
 * A card spells an application's key `refKey('app', a.id)` — a wrapper from
 * before ids carried their own type prefix — so what arrives is
 * `'app:app:0192…'`. `recordKey` unwraps it. The consequence, and the whole
 * point of this file, is that the wrapped and bare spellings name the **same
 * node**.
 *
 * That was forgotten. `mobile/src/sheets/ApplicationSheet.tsx` wrote the
 * record's keywords with the wrapped key and then called
 * `removeRecord(record.id)` with the bare one, on the belief that the two were
 * different keys and the bare one was a stale duplicate inflating a filter
 * count. They are one node, so the sweep cleared the keywords the line above
 * had just written, and **every edit of an application dropped all of them** —
 * with a "Changes saved" toast on top. Web had fixed its copy in
 * `use-application-writes.ts`; the phone kept the dead line for two releases.
 *
 * `recordKey` had no test of any kind when that was found. This is it: the
 * identity is asserted directly, so anyone who reasons their way back to "these
 * must be two different records" meets a failing test instead of a data-loss
 * bug that reports success.
 */

import { describe, expect, it } from 'vitest'
import type { NodePropsByType, NodeType, StoredEdge, StoredNode } from '../core/model'
import { edgeId, newNodeId } from '../core/ref'
import { MutableSnapshot } from '../core/snapshot'
import { createRepository } from '../repo/repository'
import { createToolRuntime } from '../tools/runtime'
import {
  carriesAny,
  countsWithinOf,
  labelsOn,
  recordKey,
  sameTagging,
  tagIndexOf,
  toggleOnWith,
} from './use-keywords'
import { removalOf } from './use-vault'

/** What `web/src/lib/ids.ts` and `mobile/src/lib/ids.ts` both produce. */
const refKey = (kind: string, id: string) => `${kind}:${id}`

const APP = 'app:0192f3a2-1c4d-7000-8000-000000000001'

describe('recordKey', () => {
  it('resolves the wrapped and the bare spelling to the SAME node', () => {
    // The identity the erasure denied. If these ever differ, a set-then-sweep
    // pair like the one in ApplicationSheet becomes correct again — and it is
    // not, because ids carry their own type prefix now.
    expect(recordKey(refKey('app', APP))).toBe(APP)
    expect(recordKey(APP)).toBe(APP)
    expect(recordKey(refKey('app', APP))).toBe(recordKey(APP))
  })

  it('unwraps every kind a card spells, not just applications', () => {
    const file = 'file:0192f3a2-1c4d-7000-8000-000000000002'
    expect(recordKey(refKey('file', file))).toBe(file)
    expect(recordKey(refKey('anything-at-all', file))).toBe(file)
  })

  it('returns undefined rather than a wrong node for something that is not a key', () => {
    /*
     * `undefined` is the only safe answer: a caller that received a plausible
     * but wrong NodeId would write to a record the user never named. Both
     * halves are read before the guard for a typing reason the source explains.
     */
    expect(recordKey('stripe')).toBeUndefined()
    expect(recordKey('')).toBeUndefined()
    expect(recordKey('app:')).toBeUndefined()
    expect(recordKey('app:not-an-id')).toBeUndefined()
  })

  it('is idempotent, so unwrapping twice cannot reach a different node', () => {
    // Call sites vary in how many wrappers they have already stripped.
    const once = recordKey(refKey('app', APP))!
    expect(recordKey(once)).toBe(once)
  })
})

/*
 * The tagging index, and the identity it lends `useKeywords`' helpers.
 *
 * The helpers used to depend on `graph`, a new object on every commit, so the
 * labels context changed on every commit and twenty consumers re-rendered for
 * a sticky note. The index keeps its identity exactly while the tags are the
 * same, which is what has to hold in both directions: a stale index after a
 * re-tag would show the wrong chips, and that is worse than the re-render.
 */
describe('tagIndexOf and sameTagging', () => {
  const NOW = '2026-11-14T09:00:00.000Z'
  let clock = Date.UTC(2026, 10, 14)
  const node = <T extends NodeType>(type: T, props: NodePropsByType[T]): StoredNode<T> => {
    clock += 1
    return {
      id: newNodeId(type, clock),
      type,
      props,
      createdAt: NOW,
      updatedAt: NOW,
    } as StoredNode<T>
  }
  const tag = (from: StoredNode, to: StoredNode): StoredEdge => ({
    id: edgeId(from.id, 'TAGS', to.id),
    rel: 'TAGS',
    from: from.id,
    to: to.id,
    props: {},
    createdAt: NOW,
  })
  const keyword = (name: string) => node('keyword', { slug: name, name, tone: 'teal' })
  const note = () => node('stickyNote', { text: 'call Rice' } as NodePropsByType['stickyNote'])

  const referral = keyword('referral')
  const remote = keyword('remote')
  const rice = node('organisation', { slug: 'rice', name: 'Rice' })
  const baylor = node('organisation', { slug: 'baylor', name: 'Baylor' })

  it('answers who carries what', () => {
    const g = MutableSnapshot.from(
      [referral, remote, rice, baylor],
      [tag(referral, rice), tag(remote, rice)],
    )
    const index = tagIndexOf(g)
    expect([...(index.onRecord.get(rice.id) ?? [])].sort()).toEqual([referral.id, remote.id].sort())
    expect(index.onRecord.get(baylor.id)).toBeUndefined()
    expect(index.count.get(referral.id)).toBe(1)
  })

  it('keeps the held index across a commit that touched no tag', () => {
    const g = MutableSnapshot.from([referral, rice], [tag(referral, rice)])
    const held = tagIndexOf(g)
    g.putNode(note())
    expect(sameTagging(held, tagIndexOf(g))).toBe(held)
  })

  it('lets a re-tag through, even one that keeps every count the same', () => {
    const g = MutableSnapshot.from([referral, rice, baylor], [tag(referral, rice)])
    const held = tagIndexOf(g)
    g.removeEdge(edgeId(referral.id, 'TAGS', rice.id))
    g.putEdge(tag(referral, baylor))
    const next = sameTagging(held, tagIndexOf(g))
    expect(next).not.toBe(held)
    expect(next.onRecord.get(baylor.id)?.has(referral.id)).toBe(true)
    expect(next.onRecord.get(rice.id)).toBeUndefined()
  })

  it('tells a tag moved between keywords from the same tag left alone', () => {
    const g = MutableSnapshot.from([referral, remote, rice], [tag(referral, rice)])
    const held = tagIndexOf(g)
    g.removeEdge(edgeId(referral.id, 'TAGS', rice.id))
    g.putEdge(tag(remote, rice))
    expect(sameTagging(held, tagIndexOf(g))).not.toBe(held)
  })
})

/*
 * The one shape every delete returns — `removeLabel` here and every `remove*`
 * in `use-vault.ts`. Most of them returned only `{ restore }`, so a refused
 * delete still toasted "deleted" with an Undo that did nothing.
 */
describe('removalOf', () => {
  it('carries the refusal, and an undo that does nothing, when the tool said no', () => {
    const removal = removalOf({
      ok: false,
      errors: [{ path: 'id', message: 'No such keyword.' }],
    } as never)
    expect(removal.ok).toBe(false)
    expect(removal.refusal).toBe('No such keyword.')
    expect(() => removal.restore()).not.toThrow()
  })

  it("hands back the tool's own undo when it ran", () => {
    let undone = false
    const undo = () => {
      undone = true
      return 'undone' as const
    }
    const removal = removalOf({ ok: true, undo } as never)
    expect(removal.ok).toBe(true)
    expect(removal.refusal).toBeUndefined()
    removal.restore()
    expect(undone).toBe(true)
  })
})

/*
 * The rest of `useKeywords`, run rather than read.
 *
 * Everything below was a body inside one of the hook's `useCallback`s, and the
 * hook is never mounted (D20) — so clicking a chip could attach a keyword that
 * was already on, or detach one that was not, and nothing here would have
 * said so. The toggle is run against a real repository and tool runtime,
 * because what it gets wrong is a write; the three readers are run over an
 * index built from the same graph.
 */
describe('toggling a keyword on a record', () => {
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
    const application = runtime.runOrThrow('application.create', {
      org: 'Rice',
      role: 'Assistant professor',
      roleTag: 'Assistant Professor',
      stage: 'draft',
    })
    const keyword = runtime.runOrThrow('keyword.create', { name: 'referral' })
    return {
      repo,
      runtime,
      application,
      keyword,
      /** Exactly what the hook's `toggleOn` does with a key and a keyword. */
      toggle: (key: string, labelId: string) =>
        toggleOnWith(repo.getSnapshot(), runtime.run, key, labelId),
      /** The records this keyword is on, read off the graph's own edges. */
      tagged: (labelId: string) =>
        repo
          .getSnapshot()
          .out(labelId, 'TAGS')
          .map((e) => e.to),
    }
  }

  it('puts the keyword on a record that does not carry it', () => {
    const h = harness()
    expect(h.tagged(h.keyword)).toEqual([])

    const result = h.toggle(h.application, h.keyword)

    expect(result?.ok).toBe(true)
    expect(h.tagged(h.keyword)).toEqual([h.application])
  })

  it('takes it off a record that does, and puts it back on a third click', () => {
    const h = harness()
    h.toggle(h.application, h.keyword)

    const result = h.toggle(h.application, h.keyword)
    expect(result?.ok).toBe(true)
    expect(h.tagged(h.keyword)).toEqual([])

    h.toggle(h.application, h.keyword)
    expect(h.tagged(h.keyword)).toEqual([h.application])
  })

  it('reads the wrapped key a card spells as the same record', () => {
    const h = harness()
    h.toggle(refKey('app', h.application), h.keyword)
    expect(h.tagged(h.keyword)).toEqual([h.application])

    // On already, under either spelling — so this one takes it off.
    h.toggle(h.application, h.keyword)
    expect(h.tagged(h.keyword)).toEqual([])
  })

  it('decides per keyword, not per record', () => {
    const h = harness()
    const remote = h.runtime.runOrThrow('keyword.create', { name: 'remote' })
    h.toggle(h.application, h.keyword)

    // `remote` is not on the record, whatever else is.
    h.toggle(h.application, remote)

    expect(h.tagged(h.keyword)).toEqual([h.application])
    expect(h.tagged(remote)).toEqual([h.application])
  })

  it('decides per record too: a keyword on one application is still off the next', () => {
    const h = harness()
    const baylor = h.runtime.runOrThrow('application.create', {
      org: 'Baylor',
      role: 'Assistant professor',
      roleTag: 'Assistant Professor',
      stage: 'draft',
    })
    h.toggle(h.application, h.keyword)

    h.toggle(baylor, h.keyword)

    expect([...h.tagged(h.keyword)].sort()).toEqual([h.application, baylor].sort())
  })

  it('writes nothing for something that is not a record key', () => {
    const h = harness()
    const before = h.repo.undoable.length

    expect(h.toggle('stripe', h.keyword)).toBeUndefined()
    expect(h.repo.undoable).toHaveLength(before)
    expect(h.tagged(h.keyword)).toEqual([])
  })
})

describe('reading keywords off the tagging index', () => {
  const NOW = '2026-11-14T09:00:00.000Z'
  let clock = Date.UTC(2026, 10, 15)
  const node = <T extends NodeType>(type: T, props: NodePropsByType[T]): StoredNode<T> => {
    clock += 1
    return {
      id: newNodeId(type, clock),
      type,
      props,
      createdAt: NOW,
      updatedAt: NOW,
    } as StoredNode<T>
  }
  const tag = (from: StoredNode, to: StoredNode): StoredEdge => ({
    id: edgeId(from.id, 'TAGS', to.id),
    rel: 'TAGS',
    from: from.id,
    to: to.id,
    props: {},
    createdAt: NOW,
  })
  const keyword = (name: string) => node('keyword', { slug: name, name, tone: 'teal' })
  const org = (name: string) => node('organisation', { slug: name, name })

  const referral = keyword('referral')
  const remote = keyword('remote')
  const tenure = keyword('tenure')
  const rice = org('rice')
  const baylor = org('baylor')
  const tamu = org('tamu')

  // rice carries referral and remote; baylor carries remote; tamu carries nothing.
  const tags = tagIndexOf(
    MutableSnapshot.from(
      [referral, remote, tenure, rice, baylor, tamu],
      [tag(remote, rice), tag(referral, rice), tag(remote, baylor)],
    ),
  )

  /** The keyword list as the projection hands it over: its own order, not attach order. */
  const labels = [referral, remote, tenure].map((k) => ({
    id: k.id,
    name: k.props.name,
    tone: k.props.tone,
  }))

  it('lists a record’s keywords in the keyword list’s order, not the order attached', () => {
    // Attached remote first; shown referral first, so a chip does not move on a re-tag.
    expect(labelsOn(tags, labels, rice.id).map((l) => l.name)).toEqual(['referral', 'remote'])
    expect(labelsOn(tags, [...labels].reverse(), rice.id).map((l) => l.name)).toEqual([
      'remote',
      'referral',
    ])
    expect(labelsOn(tags, labels, refKey('org', baylor.id)).map((l) => l.name)).toEqual(['remote'])
  })

  it('answers no keywords with an array of the caller’s own', () => {
    // A record with none, and something that is not a record at all.
    const none = labelsOn(tags, labels, tamu.id)
    expect(none).toEqual([])
    expect(labelsOn(tags, labels, 'stripe')).toEqual([])
    // Callers sort and splice what they get back: one shared empty array would
    // hand the first caller's keywords to every record that has none.
    none.push(labels[0]!)
    expect(labelsOn(tags, labels, tamu.id)).toEqual([])
    expect(labelsOn(tags, labels, 'stripe')).toEqual([])
  })

  it('counts each keyword once per record, among the records it was given', () => {
    const counts = countsWithinOf(tags, [rice.id, baylor.id, tamu.id])
    expect(counts.get(remote.id)).toBe(2)
    expect(counts.get(referral.id)).toBe(1)
    // A keyword on none of them is absent, not zero: the caller reads `?? 0`.
    expect(counts.has(tenure.id)).toBe(false)
    expect(counts.size).toBe(2)
  })

  it('counts nothing outside the pool, and skips what is not a record key', () => {
    const counts = countsWithinOf(tags, [refKey('org', baylor.id), 'stripe', ''])
    expect([...counts]).toEqual([[remote.id, 1]])
    expect(countsWithinOf(tags, []).size).toBe(0)
  })

  it('says a record carries a selection when it has any one of the selected keywords', () => {
    expect(carriesAny(tags, rice.id, new Set([tenure.id, referral.id]))).toBe(true)
    expect(carriesAny(tags, refKey('org', baylor.id), new Set([remote.id]))).toBe(true)
  })

  it('says it does not when it has none of them, or is not a record', () => {
    expect(carriesAny(tags, baylor.id, new Set([referral.id, tenure.id]))).toBe(false)
    expect(carriesAny(tags, tamu.id, new Set([referral.id, remote.id]))).toBe(false)
    expect(carriesAny(tags, rice.id, new Set())).toBe(false)
    expect(carriesAny(tags, 'stripe', new Set([remote.id]))).toBe(false)
  })
})
