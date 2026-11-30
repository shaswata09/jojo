/**
 * The eight mappings that decide which fields of a Vault record reach the store.
 *
 * `useVault()` takes drafts and patches; the tools take schemas. Between each
 * pair sits a function that names every field by hand, and a field that is not
 * named there is dropped without a word — the write still returns `ok`. A
 * review took `applicationIds` out of the file mapping and nothing failed: a
 * document uploaded on an application's page landed in the Vault unfiled,
 * while two tests that read `use-vault.ts` as text went on passing, because
 * they match other lines. `uri` was lost the same way, twice, on a phone.
 *
 * So each test below holds a mapping's output keys against a value the
 * compiler forces to be complete — `Required<…>` of the draft or record type —
 * the way `use-applications.test.ts` does. Add a field to a record and the
 * test fails until the mapping names it or the list of deliberate omissions
 * says why not.
 *
 * No component is mounted (D20); this is why the mappings are module-level
 * functions rather than bodies inside the `useCallback`s.
 */

import { describe, expect, it } from 'vitest'
import { filedUnder } from '../core/filed-under'
import type { Person, Snippet, VaultFile, VaultLink } from '../core/model'
import { MutableSnapshot } from '../core/snapshot'
import { createRepository } from '../repo/repository'
import { createToolRuntime } from '../tools/runtime'
import { createProjections } from './projections'
import {
  fileAddInput,
  fileUpdateInput,
  linkSaveInput,
  linkUpdateInput,
  personCreateInput,
  personUpdateInput,
  snippetCreateInput,
  snippetUpdateInput,
} from './use-vault'

/**
 * Every field a draft can carry. `applicationId` is the draft types' tripwire
 * (`never`), not a field, so it is the one key left out.
 */
type Full<F extends (draft: never) => unknown> = Required<Omit<Parameters<F>[0], 'applicationId'>>

const APP = 'application:0192f3a2-1c4d-7000-8000-000000000001'
const OTHER = 'application:0192f3a2-1c4d-7000-8000-000000000002'

/** The keys of a mapping's output against the keys it was given, named in the failure. */
function expectForwarded(
  input: object,
  given: object,
  { not = [], renamed = {} }: { not?: readonly string[]; renamed?: Record<string, string> } = {},
) {
  const expected = Object.keys(given)
    .filter((k) => !not.includes(k))
    .map((k) => renamed[k] ?? k)
  expect(Object.keys(input).sort()).toEqual(expected.sort())
  for (const key of Object.keys(given)) {
    if (not.includes(key)) continue
    expect((input as Record<string, unknown>)[renamed[key] ?? key], key).toEqual(
      (given as Record<string, unknown>)[key],
    )
  }
}

const FULL_LINK_DRAFT: Full<typeof linkSaveInput> = {
  title: 'Rice posting',
  url: 'https://jobs.rice.edu/postings/4012',
  category: 'Posting',
  note: 'Closes in November.',
  savedOn: '2026-10-01',
  applicationIds: [APP, OTHER],
}

const FULL_LINK: Required<VaultLink> = { ...FULL_LINK_DRAFT, id: 'link:0192-rice' }

describe('linkSaveInput', () => {
  it('forwards EVERY field of a link draft', () => {
    expectForwarded(linkSaveInput(FULL_LINK_DRAFT), FULL_LINK_DRAFT)
  })

  it('leaves an absent optional field absent rather than writing undefined', () => {
    const input = linkSaveInput({ title: 'T', url: 'https://x.test', category: 'Guide' })
    expect(Object.keys(input).sort()).toEqual(['category', 'title', 'url'])
  })
})

describe('linkUpdateInput', () => {
  it('forwards EVERY field of a full patch, with the id', () => {
    expectForwarded(linkUpdateInput(FULL_LINK.id, FULL_LINK), FULL_LINK)
  })

  it('sends only what the patch names', () => {
    expect(linkUpdateInput('link:1', { title: 'Renamed' })).toEqual({
      id: 'link:1',
      title: 'Renamed',
    })
  })

  it('clears the note and the filing when they are present and empty', () => {
    // Present-and-undefined is how a restored before-image spells a clear; a
    // schema drops an explicit `undefined`, so each becomes the tool's own
    // spelling. The cast is because `exactOptionalPropertyTypes` refuses it at
    // compile time while writers still produce it at run time.
    const emptied = { note: undefined, applicationIds: undefined } as unknown as Partial<VaultLink>
    expect(linkUpdateInput('link:1', emptied)).toStrictEqual({
      id: 'link:1',
      note: '',
      applicationIds: null,
    })
  })
})

const FULL_FILE_DRAFT: Full<typeof fileAddInput> = {
  name: 'Rice-CV.pdf',
  kind: 'pdf',
  bucket: 'Applications',
  size: '184 KB',
  savedOn: '2026-10-02',
  note: 'The two-page one.',
  uri: 'file:///documents/file-0192.pdf',
  sourceUrl: 'https://jobs.rice.edu/postings/4012',
  capturedAt: '2026-10-02T09:00:00.000Z',
  applicationIds: [APP, OTHER],
}

const FULL_FILE: Required<VaultFile> = { ...FULL_FILE_DRAFT, id: 'file:0192-cv' }

/**
 * What `updateFile` does NOT forward, and why: a capture's provenance is
 * written once, with the record, and `vault.file.update` declares neither.
 */
const FILE_NOT_ON_UPDATE = ['sourceUrl', 'capturedAt']

describe('fileAddInput', () => {
  it('is a list of one, because vault.file.add is the bulk tool', () => {
    expect(fileAddInput(FULL_FILE_DRAFT).files).toHaveLength(1)
  })

  it('forwards EVERY field of a file draft', () => {
    expectForwarded(fileAddInput(FULL_FILE_DRAFT).files[0]!, FULL_FILE_DRAFT)
  })

  it('carries the applications a file is filed under', () => {
    // The field a review removed with every test green.
    expect(fileAddInput(FULL_FILE_DRAFT).files[0]?.applicationIds).toEqual([APP, OTHER])
  })

  it('carries where the bytes are, and where a capture came from', () => {
    const [file] = fileAddInput(FULL_FILE_DRAFT).files
    expect(file?.uri).toBe('file:///documents/file-0192.pdf')
    expect(file?.sourceUrl).toBe('https://jobs.rice.edu/postings/4012')
    expect(file?.capturedAt).toBe('2026-10-02T09:00:00.000Z')
  })

  it('leaves an absent optional field absent rather than writing undefined', () => {
    const { files } = fileAddInput({ name: 'a.pdf', kind: 'pdf', bucket: 'Admin', size: '1 KB' })
    expect(Object.keys(files[0]!).sort()).toEqual(['bucket', 'kind', 'name', 'size'])
  })
})

describe('fileUpdateInput', () => {
  it('forwards EVERY field of a full patch, with the id', () => {
    expectForwarded(fileUpdateInput(FULL_FILE.id, FULL_FILE), FULL_FILE, {
      not: FILE_NOT_ON_UPDATE,
    })
  })

  it('carries the location, the one field a capture can only write afterwards', () => {
    expect(fileUpdateInput('file:1', { uri: 'file:///documents/file-1.html' })).toEqual({
      id: 'file:1',
      uri: 'file:///documents/file-1.html',
    })
  })

  it('sends the note’s formatting only from a caller that has it', () => {
    expect(fileUpdateInput('file:1', { note: 'Read' }, '0-4:b::')).toEqual({
      id: 'file:1',
      note: 'Read',
      noteFormat: '0-4:b::',
    })
    // An empty string is "clear it", and is not the same as leaving it out.
    expect(fileUpdateInput('file:1', {}, '')).toStrictEqual({ id: 'file:1', noteFormat: '' })
    expect(Object.hasOwn(fileUpdateInput('file:1', { note: 'Read' }), 'noteFormat')).toBe(false)
  })

  it('clears the note and the filing when they are present and empty', () => {
    const emptied = { note: undefined, applicationIds: undefined } as unknown as Partial<VaultFile>
    expect(fileUpdateInput('file:1', emptied)).toStrictEqual({
      id: 'file:1',
      note: '',
      applicationIds: null,
    })
  })
})

const FULL_SNIPPET_DRAFT: Full<typeof snippetCreateInput> = {
  title: 'Why Rice',
  tag: 'Cover letter',
  body: 'Because of the statistics group.',
  format: '0-7:b::',
  applicationIds: [APP],
  tailored: {
    source: 'snippet:0192-base',
    kind: 'cover-letter',
    model: 'gemma',
    at: '2026-10-03T09:00:00.000Z',
  },
}

const { format: _snippetFormat, ...SNIPPET_RECORD } = FULL_SNIPPET_DRAFT
const FULL_SNIPPET: Required<Snippet> = { ...SNIPPET_RECORD, id: 'snippet:0192-why' }

/**
 * What neither snippet mapping forwards, and why: `tailored` is provenance a
 * model's rewrite is stamped with by the tailoring tool. A hand-made snippet
 * claiming it would turn up on an application's tailoring card as a model's.
 */
const SNIPPET_NOT_FORWARDED = ['tailored']

describe('snippetCreateInput', () => {
  it('forwards EVERY field of a snippet draft', () => {
    expectForwarded(snippetCreateInput(FULL_SNIPPET_DRAFT), FULL_SNIPPET_DRAFT, {
      not: SNIPPET_NOT_FORWARDED,
    })
  })

  it('leaves the formatting and the filing out when the draft has none', () => {
    const input = snippetCreateInput({ title: 'Bio', tag: 'Bio', body: 'x' })
    expect(Object.keys(input).sort()).toEqual(['body', 'tag', 'title'])
  })
})

describe('snippetUpdateInput', () => {
  it('forwards EVERY field of a full patch, with the id and the formatting', () => {
    const input = snippetUpdateInput(FULL_SNIPPET.id, FULL_SNIPPET, '0-3:i::')
    expectForwarded(
      input,
      { ...FULL_SNIPPET, format: '0-3:i::' },
      {
        not: SNIPPET_NOT_FORWARDED,
      },
    )
  })

  it('keeps the stored formatting by leaving it out, for a rename or a filing', () => {
    expect(snippetUpdateInput('snippet:1', { title: 'Renamed' })).toEqual({
      id: 'snippet:1',
      title: 'Renamed',
    })
    expect(snippetUpdateInput('snippet:1', {}, '')).toStrictEqual({ id: 'snippet:1', format: '' })
  })

  it('unfiles a snippet when the filing is present and empty', () => {
    const emptied = { applicationIds: undefined } as unknown as Partial<Snippet>
    expect(snippetUpdateInput('snippet:1', emptied)).toStrictEqual({
      id: 'snippet:1',
      applicationIds: null,
    })
  })
})

const FULL_PERSON_DRAFT: Full<typeof personCreateInput> = {
  name: 'Ada Lovelace',
  role: 'Chair',
  affiliation: 'Rice University',
  email: 'ada@rice.example',
  phone: '+1 713 555 0100',
  note: 'Met at JSM.',
  format: '0-3:b::',
  applicationIds: [APP],
  briefs: [{ applicationId: APP, highlights: ['the survey paper'], note: 'Mention teaching.' }],
  roles: { [APP]: 'recommender', [OTHER]: 'contact' },
}

const { format: _personFormat, ...PERSON_RECORD } = FULL_PERSON_DRAFT
const FULL_PERSON: Required<Person> = { ...PERSON_RECORD, id: 'person:0192-ada' }

/**
 * What `addPerson` does NOT forward, and why: a brief is what you want a
 * referee to say about an application, written in the person's editor after
 * they exist — `vault.person.create` declares no `briefs`.
 */
const PERSON_NOT_ON_CREATE = ['briefs']

/**
 * What `updatePerson` does NOT forward, and why: what someone is on one
 * application is changed one application at a time, through `filePerson`
 * (`vault.person.file`), so an edit of their details cannot rewrite it.
 */
const PERSON_NOT_ON_UPDATE = ['roles']

describe('personCreateInput', () => {
  it('forwards EVERY field of a person draft', () => {
    const input = personCreateInput(FULL_PERSON_DRAFT)
    const { roles: _roles, ...plain } = FULL_PERSON_DRAFT
    const { roles, ...rest } = input
    expectForwarded(rest, plain, { not: PERSON_NOT_ON_CREATE, renamed: { format: 'noteFormat' } })
    expect(roles).toBeDefined()
  })

  it('turns the roles map into one entry per application, each with its role', () => {
    expect(personCreateInput(FULL_PERSON_DRAFT).roles).toEqual([
      { applicationId: APP, role: 'recommender' },
      { applicationId: OTHER, role: 'contact' },
    ])
  })

  it('sends the note’s formatting under the name the tool reads', () => {
    const input = personCreateInput({ name: 'Ada', note: 'Met', format: '0-3:b::' })
    expect(input).toEqual({ name: 'Ada', note: 'Met', noteFormat: '0-3:b::' })
  })

  it('leaves the roles out, rather than sending an empty list, when the draft has none', () => {
    expect(personCreateInput({ name: 'Ada' })).toStrictEqual({ name: 'Ada' })
  })
})

describe('personUpdateInput', () => {
  it('forwards EVERY field of a full patch, with the id and the formatting', () => {
    const patch = { ...FULL_PERSON, format: '0-3:b::' }
    expectForwarded(personUpdateInput(FULL_PERSON.id, patch), patch, {
      not: PERSON_NOT_ON_UPDATE,
      renamed: { format: 'noteFormat' },
    })
  })

  it('sends an empty list of briefs, which is every brief cleared', () => {
    expect(personUpdateInput('person:1', { briefs: [] })).toStrictEqual({
      id: 'person:1',
      briefs: [],
    })
    expect(Object.hasOwn(personUpdateInput('person:1', { name: 'Ada' }), 'briefs')).toBe(false)
  })

  it('unfiles a person from everything when the filing is present and empty', () => {
    const emptied = { applicationIds: undefined } as unknown as Partial<Person>
    expect(personUpdateInput('person:1', emptied)).toStrictEqual({
      id: 'person:1',
      applicationIds: null,
    })
  })
})

/*
 * The journey the review broke, end to end: the mapping's output handed to the
 * real tool, and the record read back the way the application's page reads it.
 * The key tests above say every field leaves the mapping; these say the ones a
 * page depends on arrive.
 */
describe('a record added from an application’s page', () => {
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
  const projections = createProjections('2026-10-12')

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
    const application = (org: string) =>
      runtime.runOrThrow('application.create', {
        org,
        role: 'Assistant professor',
        roleTag: 'Assistant Professor',
        stage: 'draft',
      })
    return { repo, runtime, rice: application('Rice'), baylor: application('Baylor') }
  }

  it('files a document under the application it was added from', () => {
    const h = harness()
    const { applicationIds: _a, ...unfiled } = FULL_FILE_DRAFT

    h.runtime.runOrThrow('vault.file.add', fileAddInput({ ...unfiled, applicationIds: [h.rice] }))

    const files = projections.files(h.repo.getSnapshot())
    expect(filedUnder(files, h.rice).map((f) => f.name)).toEqual(['Rice-CV.pdf'])
    expect(filedUnder(files, h.baylor)).toEqual([])
    // And the rest of the draft with it, read back as the record.
    expect(files[0]).toMatchObject({ ...unfiled, applicationIds: [h.rice] })
  })

  it('files a link and a snippet the same way', () => {
    const h = harness()
    const { applicationIds: _l, ...link } = FULL_LINK_DRAFT
    const { applicationIds: _s, tailored: _t, ...snippet } = FULL_SNIPPET_DRAFT

    h.runtime.runOrThrow('vault.link.save', linkSaveInput({ ...link, applicationIds: [h.rice] }))
    h.runtime.runOrThrow(
      'vault.snippet.create',
      snippetCreateInput({ ...snippet, applicationIds: [h.rice] }),
    )

    const graph = h.repo.getSnapshot()
    expect(filedUnder(projections.links(graph), h.rice).map((l) => l.title)).toEqual([
      'Rice posting',
    ])
    expect(filedUnder(projections.snippets(graph), h.rice).map((s) => s.title)).toEqual([
      'Why Rice',
    ])
  })

  it('names a person on each application with the role they have on it', () => {
    const h = harness()

    h.runtime.runOrThrow(
      'vault.person.create',
      personCreateInput({
        name: 'Ada Lovelace',
        roles: { [h.rice]: 'recommender', [h.baylor]: 'contact' },
      }),
    )

    const [ada] = projections.people(h.repo.getSnapshot())
    expect(ada?.roles).toEqual({ [h.rice]: 'recommender', [h.baylor]: 'contact' })
    // A role files the person under that application too.
    expect([...(ada?.applicationIds ?? [])].sort()).toEqual([h.rice, h.baylor].sort())
  })

  it('moves a file to another application through an update, and off every one with a clear', () => {
    const h = harness()
    const [id] = h.runtime.runOrThrow(
      'vault.file.add',
      fileAddInput({ name: 'a.pdf', kind: 'pdf', bucket: 'Admin', size: '1 KB' }),
    )
    const filed = () => projections.files(h.repo.getSnapshot())[0]?.applicationIds

    h.runtime.runOrThrow('vault.file.update', fileUpdateInput(id!, { applicationIds: [h.baylor] }))
    expect(filed()).toEqual([h.baylor])

    const emptied = { applicationIds: undefined } as unknown as Partial<VaultFile>
    h.runtime.runOrThrow('vault.file.update', fileUpdateInput(id!, emptied))
    expect(filed()).toEqual([])
  })
})
