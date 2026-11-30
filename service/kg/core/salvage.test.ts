/**
 * Field-level salvage on the restore path, and the schema for the five location
 * props it salvages.
 *
 * Both halves exist because of one arithmetic fact about `validateRows`: a node
 * fails as a WHOLE. Declaring `bytes` buys a real trust boundary — without it
 * `bytes: "banana"` reaches `sizeLabel` — and costs the record, its name, its
 * note and every incident edge when a value is wrong. On the hydrate path that
 * is correct: a value that wrong means the database is corrupt, and this app
 * refuses to paper over that. On the restore path it is not, because the source
 * is a JSON file on a user's disk that they may have synced, copied, restored
 * from a different moment, or opened in an editor.
 */

import { describe, expect, it } from 'vitest'
import { validateRows } from './validate'
import { withoutSalvageable } from './validate-salvage'

const fileRow = (props: Record<string, unknown>) => ({
  id: 'file:0199aaaa-0000-7000-8000-000000000001',
  type: 'file',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  props: {
    slug: 'cv-rice',
    name: 'CV Rice.pdf',
    kind: 'pdf',
    bucket: 'Applications',
    size: '184 KB',
    savedOn: '2026-01-01',
    ...props,
  },
})

describe('the five location props', () => {
  it('are accepted when well formed', () => {
    const out = validateRows(
      [
        fileRow({
          path: 'Documents/CV Rice.pdf',
          bytes: 188_416,
          mtime: 1_700_000,
          hash: 'sha256:ab',
        }),
      ],
      [],
    )
    expect(out.skipped).toEqual([])
    expect(out.nodes).toHaveLength(1)
    expect(out.nodes[0]?.props).toMatchObject({ path: 'Documents/CV Rice.pdf', bytes: 188_416 })
  })

  /** Their absence is a complete, valid record — every file that predates the folder. */
  it('are all optional', () => {
    const out = validateRows([fileRow({})], [])
    expect(out.skipped).toEqual([])
    expect(out.nodes[0]?.props).not.toHaveProperty('path')
  })

  // The reason to declare them at all: without the schema this reaches
  // `sizeLabel` and renders as `NaN KB` on the row.
  it('reject a wrong type at the trust boundary', () => {
    const out = validateRows([fileRow({ bytes: 'banana' })], [])
    expect(out.nodes).toEqual([])
    expect(out.skipped).toHaveLength(1)
  })

  it('reject a negative byte count', () => {
    expect(validateRows([fileRow({ bytes: -1 })], []).nodes).toEqual([])
  })

  /*
   * `uri` is the fifth, and until the mobile fork was deleted it was the only
   * one of the five that either app actually wrote — declared on the phone's
   * copy of `model.ts`, accepted by its `vault.file.add`, and checked by
   * nothing. `s.object` passes unknown keys through by design, so the value
   * below round-tripped intact all the way to `openDocument(file.uri)` in
   * `screens/vault/FileViewer.tsx`. The next two cases are the falsification of
   * that: without the declaration in `validate.ts` the first one keeps the row.
   */
  it('accept a well-formed uri', () => {
    const out = validateRows([fileRow({ uri: 'file:///data/user/0/dev.jojo/files/CV.pdf' })], [])
    expect(out.skipped).toEqual([])
    expect(out.nodes[0]?.props).toMatchObject({
      uri: 'file:///data/user/0/dev.jojo/files/CV.pdf',
    })
  })

  it('reject a uri that is not a string', () => {
    const out = validateRows([fileRow({ uri: 99 })], [])
    expect(out.nodes).toEqual([])
    expect(out.skipped).toHaveLength(1)
  })
})

describe('salvage', () => {
  /**
   * The whole point. One bad digit in a field describing a document sitting in
   * the same folder must not cost the application record it belongs to.
   */
  it('keeps the record and drops only the link', () => {
    const out = validateRows([fileRow({ path: 'Documents/CV.pdf', bytes: 'banana' })], [], {
      salvage: true,
    })
    expect(out.nodes).toHaveLength(1)
    expect(out.nodes[0]?.props).toMatchObject({ name: 'CV Rice.pdf', size: '184 KB' })
    expect(out.nodes[0]?.props).not.toHaveProperty('bytes')
    expect(out.nodes[0]?.props).not.toHaveProperty('path')
  })

  /** A loss, reported in its own words rather than folded in with dropped records. */
  it('reports the salvage rather than doing it silently', () => {
    const out = validateRows([fileRow({ bytes: 'banana' })], [], { salvage: true })
    expect(out.skipped).toHaveLength(1)
    // Names both of the file's salvageable groups, because a person reading a
    // restore summary is being told what they lost — and the note's formatting
    // joined the document link in that list when notes gained formatting.
    expect(out.skipped[0]?.message).toBe(
      'Came back without its document link or its note formatting.',
    )
    expect(out.skipped[0]?.id).toBe('file:0199aaaa-0000-7000-8000-000000000001')
  })

  /**
   * Off by default, and the default is what the hydrate path uses. A value this
   * wrong coming out of IndexedDB means the database is corrupt, and the corrupt
   * arm exists to say so — quietly repairing it there would hide the one signal
   * that tells a user to export what can still be read.
   */
  it('does nothing unless asked', () => {
    expect(validateRows([fileRow({ bytes: 'banana' })], []).nodes).toEqual([])
  })

  /** A stale `uri` in a restored backup costs an Open button, never the record. */
  it('drops a bad uri and keeps the file', () => {
    const out = validateRows([fileRow({ uri: 99 })], [], { salvage: true })
    expect(out.nodes).toHaveLength(1)
    expect(out.nodes[0]?.props).toMatchObject({ name: 'CV Rice.pdf' })
    expect(out.nodes[0]?.props).not.toHaveProperty('uri')
  })

  /** Salvage is scoped to the five location props, not "retry without whatever failed". */
  it('will not rescue a record broken anywhere else', () => {
    const broken = fileRow({ path: 'Documents/CV.pdf' })
    broken.props.kind = 'not-a-kind'
    const out = validateRows([broken], [], { salvage: true })
    expect(out.nodes).toEqual([])
    expect(out.skipped[0]?.message).not.toBe('Came back without its document link.')
  })

  /**
   * The consequence that makes salvage worth its complexity: `validateRows`
   * filters edges against surviving nodes, so losing this file would silently
   * take its keyword links with it.
   */
  it('keeps the edges that would have gone with the record', () => {
    const kw = {
      id: 'kw:0199bbbb-0000-7000-8000-000000000002',
      type: 'keyword',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      props: { slug: 'referral', name: 'Referral', tone: 'teal' },
    }
    const edge = {
      id: `${kw.id}|TAGS|file:0199aaaa-0000-7000-8000-000000000001`,
      rel: 'TAGS',
      from: kw.id,
      to: 'file:0199aaaa-0000-7000-8000-000000000001',
      createdAt: '2026-01-01T00:00:00.000Z',
      props: {},
    }
    const rows = [fileRow({ bytes: 'banana' }), kw]

    expect(validateRows(rows, [edge]).edges).toEqual([])
    expect(validateRows(rows, [edge], { salvage: true }).edges).toHaveLength(1)
  })
})

/**
 * A person's referee briefs and an application's confirmation reference —
 * both declared, so a backup cannot hand the UI a shape it never wrote.
 */
describe('briefs and the confirmation reference', () => {
  const personRow = (props: Record<string, unknown>) => ({
    id: 'person:0199aaaa-0000-7000-8000-000000000009',
    type: 'person',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    props: { slug: 'ngozi-okafor', name: 'Prof. Ngozi Okafor', ...props },
  })

  it('accepts well-formed briefs', () => {
    const briefs = [
      { applicationId: 'application:1', highlights: ['teaching'], note: 'Due 15 Oct' },
    ]
    const out = validateRows([personRow({ briefs })], [])
    expect(out.skipped).toEqual([])
    expect(out.nodes[0]?.props).toMatchObject({ briefs })
  })

  it('drops malformed briefs on restore and keeps the person', () => {
    const out = validateRows(
      [personRow({ briefs: [{ applicationId: 'application:1', highlights: 'teaching' }] })],
      [],
      {
        salvage: true,
      },
    )
    expect(out.nodes).toHaveLength(1)
    expect(out.nodes[0]?.props).toMatchObject({ name: 'Prof. Ngozi Okafor' })
    expect(out.nodes[0]?.props).not.toHaveProperty('briefs')
    expect(out.skipped[0]?.message).toBe(
      'Came back without the highlights and notes kept for their applications.',
    )
  })

  it('refuses a brief past the bounds the tool enforces', () => {
    const out = validateRows(
      [personRow({ briefs: [{ applicationId: 'application:1', note: 'n'.repeat(5_000) }] })],
      [],
    )
    expect(out.nodes).toEqual([])
  })
})

/*
 * A snippet's text is the record — often a letter or a CV a model tailored for
 * one posting — and the formatting laid over it is not worth losing it for. The
 * same trade as an application's note, one type up.
 */
describe('a snippet’s body formatting', () => {
  const snippetRow = (props: Record<string, unknown>) => ({
    id: 'snippet:0199aaaa-0000-7000-8000-00000000000a',
    type: 'snippet',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    props: {
      slug: 'letter-rice',
      title: 'Letter for Rice',
      tag: 'Cover letter',
      body: 'Dear committee,',
      ...props,
    },
  })
  const malformed = [{ start: 'zero', end: 4, bold: true }]

  it('is dropped on restore and the snippet kept, with a word to say so', () => {
    const out = validateRows([snippetRow({ bodyFormat: malformed })], [], { salvage: true })
    expect(out.nodes).toHaveLength(1)
    expect(out.nodes[0]?.props).toMatchObject({ title: 'Letter for Rice', body: 'Dear committee,' })
    expect(out.nodes[0]?.props).not.toHaveProperty('bodyFormat')
    expect(out.skipped).toHaveLength(1)
    expect(out.skipped[0]?.id).toBe('snippet:0199aaaa-0000-7000-8000-00000000000a')
    expect(out.skipped[0]?.message).toBe('Came back without its text formatting.')
  })

  /* The hydrate path still refuses it: out of IndexedDB this means corruption. */
  it('still fails the record outside a restore', () => {
    expect(validateRows([snippetRow({ bodyFormat: malformed })], []).nodes).toEqual([])
  })
})

/*
 * The question the retry asks first: is there anything this row is allowed to
 * lose? `null` is "no", and it has to be the answer for every row that is not
 * shaped like a record at all — this runs on rows that have ALREADY failed to
 * read, so a throw here turns one bad row into a restore that does not finish.
 */
describe('what a row may lose', () => {
  it('is nothing for a row with no props or no type to go by', () => {
    for (const row of [null, 'file', 7, [], {}, { type: 'file' }, { type: 'file', props: 'x' }]) {
      expect(withoutSalvageable(row)).toBeNull()
    }
    expect(withoutSalvageable({ type: 7, props: { bytes: 'banana' } })).toBeNull()
    expect(withoutSalvageable({ props: { bytes: 'banana' } })).toBeNull()
  })

  it('is nothing for a type with no droppable prop, or a row holding none of them', () => {
    const organisation = { type: 'organisation', props: { slug: 'rice', name: 7, bytes: 1 } }
    expect(withoutSalvageable(organisation)).toBeNull()
    expect(withoutSalvageable({ ...organisation, type: 'widget' })).toBeNull()
    expect(withoutSalvageable(fileRow({}))).toBeNull()
  })

  it('is the row without those props, and with everything else as it was', () => {
    const row = fileRow({ path: 'Documents/CV.pdf', bytes: 'banana', futureField: 7 })
    const stripped = withoutSalvageable(row)
    expect(stripped?.type).toBe('file')
    expect(stripped?.row).toEqual(fileRow({ futureField: 7 }))
    // The row handed in is the person's file as read; it is not edited in place.
    expect(row.props).toHaveProperty('bytes', 'banana')
  })

  it('leaves a row that cannot be read at all as one counted loss, without throwing', () => {
    const rows = [
      { ...fileRow({}), props: 'x' },
      { ...fileRow({}), props: null },
      { ...fileRow({}), type: 7 },
    ]
    const out = validateRows(rows, [], { salvage: true })
    expect(out.nodes).toEqual([])
    expect(out.skipped.map((d) => d.store)).toEqual(['nodes', 'nodes', 'nodes'])
  })
})

/*
 * Re-addressing gives the later of two records sharing a slug the next free
 * one. The profile has no slug — it is the one type without an address — so it
 * has nothing to share and must come through the same pass untouched, however
 * many of them a merged file holds.
 */
describe('re-addressing on restore', () => {
  const at = { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }
  const profileRow = (n: number) => ({
    id: `profile:0199aaaa-0000-7000-8000-00000000001${String(n)}`,
    type: 'profile',
    ...at,
    props: {
      text: {
        fullName: 'Ada Lovelace',
        position: '',
        location: '',
        email: '',
        website: '',
        scholar: '',
        github: '',
        linkedin: '',
        targetRoles: '',
        regions: '',
      },
      matchTerms: [],
      roles: [],
      includeAcademia: true,
      includeIndustry: false,
    },
  })
  const keywordRow = (n: number, slug: string) => ({
    id: `kw:0199aaaa-0000-7000-8000-00000000002${String(n)}`,
    type: 'keyword',
    ...at,
    props: { slug, name: 'Remote', tone: 'teal' },
  })

  it('leaves a profile record exactly as it was, beside records that are moved', () => {
    const rows = [profileRow(1), keywordRow(1, 'remote'), profileRow(2), keywordRow(2, 'remote')]
    const out = validateRows(rows, [], { salvage: true })

    expect(out.nodes).toEqual([
      rows[0],
      rows[1],
      rows[2],
      { ...keywordRow(2, 'remote'), props: { ...keywordRow(2, 'remote').props, slug: 'remote-2' } },
    ])
    expect(out.skipped).toEqual([
      {
        store: 'nodes',
        id: keywordRow(2, 'remote').id,
        message: "Shared the address 'remote' with another keyword; it is now 'remote-2'.",
      },
    ])
  })

  // Free against every slug of the type in the file, not only those seen so far.
  it('skips an address a later record of the type already holds', () => {
    const rows = [keywordRow(1, 'remote'), keywordRow(2, 'remote'), keywordRow(3, 'remote-2')]
    const out = validateRows(rows, [], { salvage: true })
    expect(out.nodes.map((n) => (n.type === 'keyword' ? n.props.slug : null))).toEqual([
      'remote',
      'remote-3',
      'remote-2',
    ])
  })

  it('moves nothing outside a restore', () => {
    const rows = [keywordRow(1, 'remote'), keywordRow(2, 'remote')]
    const out = validateRows(rows, [])
    expect(out.nodes).toEqual(rows)
    expect(out.skipped).toEqual([])
  })
})
