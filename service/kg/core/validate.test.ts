/**
 * The trust boundary. Everything read off disk passes through here once.
 *
 * The assertions that matter most are the negative ones: a rejection has to
 * come back as a counted diagnostic naming the record, never as a throw and
 * never as a silent skip. Local-first means a dropped node is lost work with no
 * server backup and no undo.
 */

import { describe, expect, it } from 'vitest'
import type { NodePropsByType, NodeType, StoredEdge, StoredNode } from './model'
import { NODE_TYPES } from './model'
import { edgeId, newNodeId } from './ref'
import {
  NODE_PROP_SCHEMAS,
  checkInvariants,
  lossOf,
  validateEdge,
  validateNode,
  validateRows,
} from './validate'

const AT = Date.UTC(2026, 9, 12)
const NOW = '2026-10-12T09:14:22.311Z'

function node<T extends NodeType>(type: T, props: NodePropsByType[T]): StoredNode<T> {
  return { id: newNodeId(type, AT), type, props, createdAt: NOW, updatedAt: NOW } as StoredNode<T>
}

const application = (slug: string) =>
  node('application', {
    slug,
    role: 'Statistics',
    note: '',
    roleTag: 'Assistant Professor',
    stage: 'draft',
    lastAction: 'Draft created',
    lastActionAt: NOW,
  })

const organisation = (slug: string) => node('organisation', { slug, name: slug })

const keyword = (slug: string) => node('keyword', { slug, name: slug, tone: 'teal' })

const match = (fit: number) => node('match', { slug: 'rice', role: 'Statistics', detail: '', fit })

const timelineItem = (startMins: number) =>
  node('timelineItem', {
    slug: 'rice-interview',
    title: 'Interview',
    date: '2026-10-20',
    startMins,
    kind: 'interview',
    urgency: 'amber',
    remind: false,
  })

const background = (year: number) =>
  node('background', { slug: 'phd', kind: 'education', title: 'PhD, Statistics', year })

/** The one message a refusal carries, or null when the row was accepted. */
const refusal = (parsed: ReturnType<typeof validateNode> | ReturnType<typeof validateEdge>) =>
  parsed.ok ? null : parsed.diagnostics.map((d) => d.message).join(' / ')

const edge = (from: StoredNode, rel: StoredEdge['rel'], to: StoredNode): StoredEdge => ({
  id: edgeId(from.id, rel, to.id),
  rel,
  from: from.id,
  to: to.id,
  props: {},
  createdAt: NOW,
})

describe('NODE_PROP_SCHEMAS', () => {
  // A type with no schema is a type whose records cannot be read back, which is
  // discovered on the second launch rather than in review.
  it('covers every node type', () => {
    for (const type of NODE_TYPES) expect(NODE_PROP_SCHEMAS[type].meta.kind).toBe('object')
  })

  /**
   * D25, enforced rather than remembered.
   *
   * `daysAgo` was stored and zeroed on every edit, and has only ever been right
   * because a reload wiped it — on disk it starts lying on the second launch.
   * `linked` needed four write sites to stay honest. Both are one careless
   * `s.boolean()` away from coming back, and neither would fail a single other
   * test: they would simply be wrong, quietly, from the second launch onward.
   */
  it('has no derived value anywhere in props', () => {
    const derived = ['daysAgo', 'allDay', 'linked', 'degree', 'displayName', 'applicationId']
    for (const type of NODE_TYPES) {
      const fields = Object.keys(NODE_PROP_SCHEMAS[type].meta.fields ?? {})
      expect({ type, derived: fields.filter((f) => derived.includes(f)) }).toEqual({
        type,
        derived: [],
      })
    }
  })

  it('requires a non-blank slug everywhere it appears', () => {
    for (const type of NODE_TYPES) {
      if (type === 'profile') continue
      expect(NODE_PROP_SCHEMAS[type].meta.fields?.['slug']).toEqual({
        kind: 'string',
        label: 'Slug',
        min: 1,
      })
    }
  })
})

describe('validateNode', () => {
  it('accepts a well-formed record unchanged', () => {
    const value = application('rice')
    expect(validateNode(value)).toEqual({ ok: true, value })
  })

  it('reports rather than throws on every malformed shape', () => {
    for (const row of [null, 42, 'rice', [], {}]) {
      const parsed = validateNode(row)
      expect(parsed.ok).toBe(false)
    }
  })

  it('names the record it skipped whenever it can', () => {
    const broken = { ...application('rice'), props: { slug: '' } }
    const parsed = validateNode(broken)
    expect(parsed.ok === false && parsed.diagnostics[0]?.id).toBe(broken.id)
    expect(parsed.ok === false && parsed.diagnostics[0]?.store).toBe('nodes')
  })

  /**
   * The id and the `type` field are two spellings of one fact — 'app:0192…'
   * already says application. A row where they disagree was written by a bug,
   * and catching it here is cheaper than catching it three layers up where the
   * projection hands an application's props to a keyword's renderer.
   */
  it('rejects a record whose id and type disagree', () => {
    const value = { ...application('rice'), type: 'keyword' }
    const parsed = validateNode(value)
    expect(parsed.ok === false && parsed.diagnostics[0]?.message).toContain('its id says')
  })

  it('rejects a bare id, which is never a valid key', () => {
    const value = { ...application('rice'), id: 'rice' }
    expect(validateNode(value).ok).toBe(false)
  })

  /**
   * The envelope's timestamps used to get a non-empty-string check while
   * `lastActionAt` one field away went through `s.instant`, so a hand-edited or
   * truncated backup carrying `updatedAt: 'undefined'` crossed the trust
   * boundary untouched and rendered as the literal 'undefined NaN' in the
   * thread list — a corrupt record found by screenshot rather than by a counted
   * diagnostic.
   */
  it('rejects a timestamp that is a string but not a time', () => {
    for (const at of ['undefined', '5', 'Mar 5 2026', '2026-02-31T00:00:00.000Z']) {
      const parsed = validateNode({ ...application('rice'), updatedAt: at })
      expect(parsed.ok === false && parsed.diagnostics[0]?.message).toBe(
        'Its timestamps are not times.',
      )
    }
    expect(validateNode({ ...application('rice'), createdAt: 'x' }).ok).toBe(false)
  })

  /**
   * Each envelope refusal under its own sentence. `ok === false` alone lets any
   * one of them be deleted, because the next guard down refuses the same row
   * for a different and wrong reason — and the sentence is what Diagnostics
   * shows the person.
   */
  it('says which part of the envelope is wrong', () => {
    const good = application('rice')
    expect(refusal(validateNode(null))).toBe('Not a record.')
    expect(refusal(validateNode([good]))).toBe('Not a record.')
    expect(refusal(validateNode({ ...good, id: undefined }))).toBe('Has no id.')
    expect(refusal(validateNode({ ...good, id: 7 }))).toBe('Has no id.')
    expect(refusal(validateNode({ ...good, id: 'rice' }))).toBe('Its id is not a jojo id.')
    expect(refusal(validateNode({ ...good, createdAt: undefined }))).toBe(
      'Is missing its timestamps.',
    )
    expect(refusal(validateNode({ ...good, updatedAt: 1760260462311 }))).toBe(
      'Is missing its timestamps.',
    )
  })

  // A type this build has never heard of, under an id that is perfectly good:
  // the id's prefix is trusted for nothing until the field agrees with it.
  it('rejects a type it does not know, naming the type and the record', () => {
    const good = application('rice')
    const parsed = validateNode({ ...good, type: 'widget' })
    expect(parsed).toEqual({
      ok: false,
      diagnostics: [{ store: 'nodes', id: good.id, message: "Unknown record type 'widget'." }],
    })

    const untyped: Record<string, unknown> = { ...good }
    delete untyped['type']
    expect(refusal(validateNode(untyped))).toContain('Unknown record type')
    expect(refusal(validateNode({ ...good, type: 'constructor' }))).toContain('Unknown record type')
  })

  /**
   * The ceiling of a bounded number, through the records that rely on it.
   *
   * A fit of 150 renders as a bar wider than its track, a start of 5000 minutes
   * is a time on no clock, and both arrive the same way: a restore, a
   * hand-edited file, a model's tool call. The floor and the whole-number rule
   * had tests; the ceiling had none, so it could be lifted with nothing red.
   */
  it('rejects a number above the most its field allows, and accepts the most', () => {
    expect(validateNode(match(100)).ok).toBe(true)
    expect(refusal(validateNode(match(101)))).toBe(
      'Could not be read — fit: Needs to be at most 100.',
    )

    expect(validateNode(timelineItem(1439)).ok).toBe(true)
    expect(refusal(validateNode(timelineItem(1440)))).toBe(
      'Could not be read — startMins: Needs to be at most 1439.',
    )

    expect(validateNode(background(2100)).ok).toBe(true)
    expect(refusal(validateNode(background(2101)))).toBe(
      'Could not be read — year: Needs to be at most 2100.',
    )
  })
})

describe('validateEdge', () => {
  it('accepts a well-typed edge and defaults absent props to {}', () => {
    const app = application('rice')
    const org = organisation('rice')
    const value = edge(app, 'AT', org)
    expect(validateEdge(value)).toEqual({ ok: true, value })

    const noProps: Record<string, unknown> = { ...value }
    delete noProps['props']
    const parsed = validateEdge(noProps)
    expect(parsed.ok && parsed.value.props).toEqual({})
  })

  it('rejects an id that disagrees with its own ends', () => {
    const value = { ...edge(application('rice'), 'AT', organisation('rice')), id: 'a|AT|b' }
    expect(validateEdge(value).ok).toBe(false)
  })

  /**
   * EDGE_SCHEMA is checked here rather than in a later pass because
   * type-prefixed ids make it a pure question: the key carries both endpoint
   * types. An edge the schema forbids has no projection that will ever read it,
   * so keeping it would mean a row that exists, exports, and renders nowhere.
   */
  it('rejects an edge the schema forbids', () => {
    const parsed = validateEdge(edge(keyword('read'), 'AT', organisation('rice')))
    expect(parsed.ok === false && parsed.diagnostics[0]?.message).toBe(
      'A keyword cannot is at a organisation.',
    )
  })

  // Same envelope, same hole: an edge's one timestamp was a non-empty-string
  // check too, and it is the field the journal dates every change by.
  it('rejects a timestamp that is a string but not a time', () => {
    const value = { ...edge(application('rice'), 'AT', organisation('rice')), createdAt: '5' }
    const parsed = validateEdge(value)
    expect(parsed.ok === false && parsed.diagnostics[0]?.message).toBe(
      'Its timestamp is not a time.',
    )
  })

  /**
   * Every refusal a link row can meet, each under its own sentence.
   *
   * A link is a record too: a `TAGS` row is the only thing that says a keyword
   * is on an application. Three of these refusals had a test; the other six
   * could be deleted with the suite green, and the one that matters most turns
   * a skipped link into a thrown read — `EDGE_SCHEMA[rel]` on a relation this
   * build has never heard of is `undefined`, and the next line reads `.from`.
   */
  const app = application('rice')
  const org = organisation('rice')
  const link = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    ...edge(app, 'AT', org),
    ...over,
  })
  const without = (key: string): Record<string, unknown> => {
    const row = link()
    delete row[key]
    return row
  }
  const linkId = String(link()['id'])

  it('refuses a row that is not a record at all, without throwing', () => {
    for (const row of [null, undefined, 42, 'app|AT|org', [], [link()]]) {
      expect(validateEdge(row)).toEqual({
        ok: false,
        diagnostics: [{ store: 'edges', id: null, message: 'Not a record.' }],
      })
    }
  })

  it('refuses a link with no id of its own', () => {
    for (const row of [{}, without('id'), link({ id: 7 }), link({ id: '' })]) {
      expect(validateEdge(row)).toEqual({
        ok: false,
        diagnostics: [{ store: 'edges', id: null, message: 'Has no id.' }],
      })
    }
  })

  it('refuses a link missing an end or its relation, naming the link', () => {
    for (const row of [without('from'), without('to'), without('rel'), link({ to: 7 })]) {
      expect(validateEdge(row)).toEqual({
        ok: false,
        diagnostics: [{ store: 'edges', id: linkId, message: 'Does not name two records.' }],
      })
    }
  })

  /**
   * Written by a newer jojo, or by hand. Its id is built the way every id is,
   * so nothing but the relation's own name says it is not a link this build
   * can read — and it has to come back skipped and counted, like any other.
   */
  it('refuses a relation it does not know, however consistent the rest of the row', () => {
    for (const rel of ['ENDORSES', 'at', 'constructor', '__proto__']) {
      const id = `${app.id}|${rel}|${org.id}`
      expect(validateEdge(link({ rel, id }))).toEqual({
        ok: false,
        diagnostics: [{ store: 'edges', id, message: 'Does not name two records.' }],
      })
    }
  })

  it('refuses an end that is not a jojo id', () => {
    for (const ends of [{ from: 'not-an-id' }, { to: 'rice' }, { from: 'app:1', to: 'org:2' }]) {
      const row = link(ends)
      const id = `${String(row['from'])}|AT|${String(row['to'])}`
      expect(validateEdge({ ...row, id })).toEqual({
        ok: false,
        diagnostics: [
          { store: 'edges', id, message: 'Points at something that is not a jojo id.' },
        ],
      })
    }
  })

  it('refuses a link with no timestamp', () => {
    for (const row of [without('createdAt'), link({ createdAt: 1760260462311 })]) {
      expect(validateEdge(row)).toEqual({
        ok: false,
        diagnostics: [{ store: 'edges', id: linkId, message: 'Is missing its timestamp.' }],
      })
    }
  })

  it('refuses details that are not a set of values', () => {
    for (const props of ['x', 7, null, ['x']]) {
      expect(validateEdge(link({ props }))).toEqual({
        ok: false,
        diagnostics: [{ store: 'edges', id: linkId, message: 'Its details could not be read.' }],
      })
    }
    expect(validateEdge(link({ props: { weight: 2 } }))).toMatchObject({
      ok: true,
      value: { props: { weight: 2 } },
    })
  })
})

describe('validateRows', () => {
  it('keeps what it can and reports every record it could not', () => {
    const app = application('rice')
    const org = organisation('rice')
    const rows = validateRows([app, org, { id: 'nonsense' }], [edge(app, 'AT', org)])

    expect(rows.nodes).toHaveLength(2)
    expect(rows.edges).toHaveLength(1)
    expect(rows.skipped).toHaveLength(1)
  })

  // The graph spelling of `addEdge`'s both-ends guard in `lib/graph/build.ts`:
  // an edge with a missing end would
  // render as a line running off into empty space, which reads as the layout
  // having broken rather than as a record having gone.
  it('drops an edge whose end did not survive, and says so', () => {
    const app = application('rice')
    const org = organisation('rice')
    const rows = validateRows([app], [edge(app, 'AT', org)])

    expect(rows.edges).toHaveLength(0)
    expect(rows.skipped[0]?.message).toBe('Joins a record that is not there.')
  })

  it('reports a duplicate id instead of quietly keeping one', () => {
    const app = application('rice')
    const rows = validateRows([app, { ...app, props: { ...app.props, slug: 'rice-2' } }], [])
    expect(rows.nodes).toHaveLength(1)
    expect(rows.skipped[0]?.message).toContain('Appeared twice')
  })

  /**
   * WHICH of the two it keeps, which the count above cannot see.
   *
   * A duplicate primary key cannot come out of IndexedDB, so this only fires on
   * an import or a merge — and there the two rows are the same record at two
   * moments, so "last one wins" is "the newer file wins", which is what a
   * restore means. First-one-wins is the same diagnostic over the wrong record:
   * the count is right, the content is silently a month old, and nothing on
   * screen says so. Asserting the count alone left that free to flip.
   */
  it('keeps the LATER of two rows sharing an id, not the first', () => {
    const app = application('rice')
    const rows = validateRows(
      [
        { ...app, props: { ...app.props, note: 'the copy on disk' } },
        { ...app, props: { ...app.props, note: 'the one being imported' } },
      ],
      [],
    )

    expect(rows.nodes).toHaveLength(1)
    expect(rows.nodes[0]?.props).toMatchObject({ note: 'the one being imported' })
  })

  /**
   * R-1(d) on the EDGE side, which the node side's coverage does not reach.
   *
   * The two loops report independently, and an edge is a record too: a `TAGS`
   * row is the only thing that says a keyword is on an application, so a
   * malformed one dropped without a diagnostic is a tag that vanishes with
   * nothing in Diagnostics, nothing counted, and nothing offered to export. The
   * rejection is the loud half of "never drop silently"; without it the boot
   * reads clean while the graph is missing a relationship.
   */
  it('counts a malformed edge row, rather than dropping it quietly', () => {
    const app = application('rice')
    const org = organisation('rice')
    const good = edge(app, 'AT', org)
    const rows = validateRows([app, org], [good, { ...good, id: 'not-an-edge-id' }])

    expect(rows.edges).toHaveLength(1)
    expect(rows.skipped).toEqual([
      { store: 'edges', id: 'not-an-edge-id', message: 'Its id disagrees with its ends.' },
    ])
  })

  /**
   * One link this build cannot read must cost that link and nothing else.
   *
   * Boot hydrate and restore both come through here with everything the person
   * has. A throw on the unreadable row is the whole store failing to open over
   * a relation a newer version added.
   */
  it('skips a link whose relation it does not know and keeps the rest', () => {
    const app = application('rice')
    const org = organisation('rice')
    const good = edge(app, 'AT', org)
    const id = `${app.id}|ENDORSES|${org.id}`
    const rows = validateRows([app, org], [good, { ...good, rel: 'ENDORSES', id }])

    expect(rows.nodes).toHaveLength(2)
    expect(rows.edges).toEqual([good])
    expect(rows.skipped).toEqual([{ store: 'edges', id, message: 'Does not name two records.' }])
  })

  /**
   * A link's id is a function of its ends, so the same link listed twice — a
   * merged or hand-edited backup — is one link. It is restored once and counted
   * as no loss: handing the store the same row twice is a count of links that
   * do not exist, and `lossOf` is written around this collapse being silent.
   */
  it('keeps a link listed twice once, and counts nothing as lost', () => {
    const app = application('rice')
    const org = organisation('rice')
    const good = edge(app, 'AT', org)
    const other = edge(keyword('read'), 'TAGS', app)
    const nodes = [app, org]
    const links = [good, { ...good }, other, good]
    const rows = validateRows(nodes, links)

    expect(rows.edges).toEqual([good])
    expect(rows.skipped).toEqual([
      { store: 'edges', id: other.id, message: 'Joins a record that is not there.' },
    ])
    expect(lossOf(nodes, links, rows)).toEqual({ records: 0, links: 1, changed: 0 })
    expect(lossOf(nodes, [good, good], validateRows(nodes, [good, good]))).toEqual({
      records: 0,
      links: 0,
      changed: 0,
    })
  })
})

describe('checkInvariants', () => {
  it('is silent on a consistent store', () => {
    const app = application('rice')
    const org = organisation('rice')
    expect(checkInvariants([app, org], [edge(app, 'AT', org)])).toEqual([])
  })

  it('catches two records of one type sharing a slug', () => {
    const problems = checkInvariants([application('rice'), application('rice')], [])
    expect(problems[0]?.message).toContain("share 'rice'")
  })

  // The same slug under two types is fine and has to stay fine: six seeded
  // records answer to 'stripe', which is the whole reason ids carry their type.
  it('allows one slug across two types', () => {
    expect(checkInvariants([application('stripe'), organisation('stripe')], [])).toEqual([])
  })

  /**
   * `fromCardinality: 'one'` is what preserves the old `applicationId?: string`
   * semantics. The invariant used to live nowhere at all — it was implied by the
   * field being a scalar — so nothing stopped a second write leaving a record
   * pointing at two things at once.
   */
  it('catches a second outgoing edge on a one-target relation', () => {
    const app = application('rice')
    const first = organisation('rice')
    const second = organisation('baylor')
    const problems = checkInvariants(
      [app, first, second],
      [edge(app, 'AT', first), edge(app, 'AT', second)],
    )
    expect(problems[0]?.message).toContain('allows one target')
  })

  it('leaves a many relation alone', () => {
    const app = application('rice')
    const read = keyword('read')
    const research = keyword('research')
    const problems = checkInvariants(
      [app, read, research],
      [edge(read, 'TAGS', app), edge(research, 'TAGS', app)],
    )
    expect(problems).toEqual([])
  })

  /**
   * The question the check exists for: did something write a link to an id
   * that was never minted? It is reported once, as that, and the link is not
   * also held against its relation's one-target rule.
   */
  it('reports a link to a record that is not in the store', () => {
    const app = application('rice')
    const org = organisation('rice')
    const gone = organisation('baylor')
    const dangling = edge(app, 'AT', gone)
    expect(checkInvariants([app, org], [dangling, edge(app, 'AT', org)])).toEqual([
      { store: 'edges', id: dangling.id, message: 'Joins a record that is not there.' },
    ])
    expect(checkInvariants([org], [edge(app, 'AT', org)])).toHaveLength(1)
  })
})
