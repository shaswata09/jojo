/**
 * `support.ts`: the facts more than one tool module needs, held to the copies
 * they replaced.
 *
 * ## What a record is called, and by whom
 *
 * The rule was three copies that had drifted: the agent's `labelOf`, the tools'
 * `nameOf`, and a private `nameOf` in `agent/pipelines.ts`. They are callers of
 * one implementation in `support.ts` now, and this file pins the two things a
 * merge like that can silently lose — that the callers still say what they
 * said, and that the one place they disagreed on purpose still does. The
 * agent's two callers are held from their own side, in `queries.test.ts` and
 * `pipelines.test.ts`: a tools test may not import the agent layer.
 *
 * Built on a bare snapshot rather than through the tools, because two of the
 * cases are records no tool would write: an application whose employer edge is
 * gone, and a name that is only spaces.
 *
 * ## The two text rules
 *
 * `cleared` was written out in three tool modules and `clamp` in three more,
 * each with its own limit. The cases at the bottom compare `clamp` with the
 * expression it replaced, spelled out here as it was, at each caller's limit —
 * the lengths either side of the limit being where a shared helper would differ
 * from the copies if it differed at all.
 */

import { describe, expect, it } from 'vitest'
import type { NodeId, StoredEdge, StoredNode } from '../core/model'
import { edgeId } from '../core/ref'
import { MutableSnapshot } from '../core/snapshot'
import { titleFor } from './assistant'
import { clamp, cleared, displayOf, givenName, nameOf, recordLabel } from './support'

const AT = '2026-08-25T09:00:00.000Z'

const node = (id: string, type: string, props: Record<string, unknown>): StoredNode =>
  ({ id, type, props, createdAt: AT, updatedAt: AT }) as unknown as StoredNode

const edge = (from: string, rel: 'AT', to: string): StoredEdge =>
  ({
    id: edgeId(from as NodeId, rel, to as NodeId),
    rel,
    from,
    to,
    props: {},
    createdAt: AT,
  }) as StoredEdge

const APP = 'app:1' as NodeId
const LONE = 'app:2' as NodeId
const BLANK = 'app:3' as NodeId
const ORG = 'org:1' as NodeId
const FILE = 'file:1' as NodeId
const PERSON = 'person:1' as NodeId
const STICKY = 'sticky:1' as NodeId
const SPACES = 'kw:1' as NodeId

function world() {
  const m = new MutableSnapshot()
  m.reset(
    [
      node(ORG, 'organisation', { slug: 'rice', name: 'Rice' }),
      node(APP, 'application', { slug: 'rice-ap', role: 'Assistant professor' }),
      // No AT edge: what an application looks like once its employer is gone.
      node(LONE, 'application', { slug: 'lone', role: 'Lecturer' }),
      // Promoted from a URL that named no job.
      node(BLANK, 'application', { slug: 'blank', role: '' }),
      node(FILE, 'file', { slug: 'cv', name: 'CV.pdf' }),
      node(PERSON, 'person', { slug: 'ada', name: 'Ada', role: 'Referee' }),
      node(STICKY, 'stickyNote', { slug: 'buy-stamps', text: 'Buy stamps' }),
      node(SPACES, 'keyword', { slug: 'kw-spaces', name: '   ' }),
    ],
    [edge(APP, 'AT', ORG), edge(BLANK, 'AT', ORG)],
  )
  return m
}

const at = (m: MutableSnapshot, id: NodeId) => m.node(id) as StoredNode

describe('what a person is shown', () => {
  it('names an application employer first, in every function a toast or a card calls', () => {
    const m = world()
    expect(displayOf(m, APP)).toBe('Rice — Assistant professor')
    expect(givenName(m, APP)).toBe('Rice — Assistant professor')
    expect(nameOf(m, APP)).toBe('Rice — Assistant professor')
  })

  it('never leaves a separator with nothing on one side of it', () => {
    const m = world()
    expect(displayOf(m, BLANK)).toBe('Rice')
    expect(displayOf(m, LONE)).toBe('Lecturer')
    expect(nameOf(m, LONE)).toBe('Lecturer')
  })

  it('takes name, title or role, whichever the record has', () => {
    const m = world()
    expect(nameOf(m, FILE)).toBe('CV.pdf')
    expect(nameOf(m, PERSON)).toBe('Ada')
    expect(nameOf(m, ORG)).toBe('Rice')
  })

  it('falls back to the slug in a toast and to nothing on a card', () => {
    // `givenName` is what a proposal card asks: it says the verb alone rather
    // than naming a record by its plumbing.
    const m = world()
    expect(nameOf(m, STICKY)).toBe('buy-stamps')
    expect(givenName(m, STICKY)).toBe('')
  })

  it('does not call a record by a run of spaces', () => {
    const m = world()
    expect(nameOf(m, SPACES)).toBe('kw-spaces')
    expect(givenName(m, SPACES)).toBe('')
  })

  it('says nothing for an id that is not in the store', () => {
    const m = world()
    expect(nameOf(m, 'kw:gone' as NodeId)).toBe('')
    expect(givenName(m, 'kw:gone' as NodeId)).toBe('')
    expect(displayOf(m, FILE)).toBe('')
  })
})

describe('what a model reads', () => {
  it('labels an application role first, which is not the order a person is shown', () => {
    // Deliberate, and pinned from both sides: `queries.test.ts` asserts this
    // order on a seeded record, and the case above asserts the other.
    const m = world()
    expect(recordLabel(at(m, APP), m)).toBe('Assistant professor — Rice')
    expect(displayOf(m, APP)).toBe('Rice — Assistant professor')
  })

  it('is never empty: the slug, then the id, stand in for a name', () => {
    const m = world()
    expect(recordLabel(at(m, STICKY), m)).toBe('buy-stamps')
    expect(recordLabel(at(m, BLANK), m)).toBe('blank — Rice')
    expect(recordLabel(node('profile:1', 'profile', { fullName: 'A' }), m)).toBe('profile:1')
  })
})

describe('a blank field is cleared, not stored', () => {
  it('turns blank into absent and leaves absent alone', () => {
    expect(cleared(undefined)).toBeUndefined()
    expect(cleared('')).toBeUndefined()
    expect(cleared('   ')).toBeUndefined()
    expect(cleared('  Houston  ')).toBe('Houston')
  })
})

describe('one line, at most so long', () => {
  /** The expression `titleFor`, `trimTitle` and `gist` each spelled out. */
  const spelledOut = (text: string, max: number, fallback: string) => {
    const clean = text.trim().replace(/\s+/g, ' ')
    if (clean.length === 0) return fallback
    return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
  }

  it('answers as the three copies did, at each of their limits', () => {
    const texts = ['', '   ', 'short', '  two\n\nlines\tand a tab  ']
    for (const [max, fallback] of [
      [60, 'New conversation'],
      [120, 'Suggested change'],
      [48, ''],
    ] as const) {
      for (const length of [max - 1, max, max + 1, max * 2]) texts.push('x'.repeat(length))
      for (const text of texts)
        expect(clamp(text, max, fallback)).toBe(spelledOut(text, max, fallback))
    }
  })

  it('never runs past the limit, ellipsis included', () => {
    expect(clamp('x'.repeat(61), 60)).toHaveLength(60)
    expect(clamp('x'.repeat(61), 60).endsWith('…')).toBe(true)
    expect(clamp('x'.repeat(60), 60)).toBe('x'.repeat(60))
  })

  it('is what names a conversation', () => {
    expect(titleFor('  ')).toBe('New conversation')
    expect(titleFor(' draft  my\nletter ')).toBe('draft my letter')
    expect(titleFor('y'.repeat(200))).toBe(`${'y'.repeat(59)}…`)
  })
})
