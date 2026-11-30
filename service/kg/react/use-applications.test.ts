/**
 * The two mappings that decide which fields of an application reach the store.
 *
 * `add()` takes an `ApplicationDraft` and `application.create` takes a schema;
 * `update()` takes a `Partial<Application>` and `application.update` takes
 * another. Between each pair sits a function that names every field by hand,
 * and a field that is not named there is dropped without a word — the write
 * still returns `ok`. `postingId` went that way: the form had it, the writer
 * trimmed it, the tool's schema accepted it, and the store never saw it, so
 * the duplicate check's "same posting ID" rule had nothing on the far side to
 * match (measured 2026-09-12: the model caught the duplicate the ID should
 * have). `use-profile.ts` lost `roles` the same way a release earlier.
 *
 * So both tests below hold the mapping's output keys against a value the
 * compiler forces to be complete — `Required<…>` of the record type. Add a
 * field to `Application` and each of these fails until the mapping names it,
 * which is the only way a mapping written out by hand stays honest.
 *
 * No component is mounted (D20); this is why both mappings are module-level
 * functions rather than bodies inside the `useCallback`s.
 */

import { describe, expect, it } from 'vitest'
import { filedUnder } from '../core/filed-under'
import type { Application, StoredEdge, StoredNode } from '../core/model'
import { MutableSnapshot } from '../core/snapshot'
import { createRepository } from '../repo/repository'
import type { Repository } from '../repo/repository'
import { createToolRuntime } from '../tools/runtime'
import { nothingToRestore } from './patch'
import { createProjections } from './projections'
import type { ApplicationDraft } from './use-applications'
import { applicationCreateInput, applicationUpdateInput, derivedOf } from './use-applications'
import { restoreOf } from './use-vault'

const TODAY = '2026-09-12'

/**
 * Every field a draft can carry, each with a value distinguishable from the
 * others, so a mapping that forwarded the WRONG field is caught as well as one
 * that forwarded no field. `Required<>` is what makes the compiler refuse an
 * incomplete sample.
 */
const FULL_DRAFT: Required<ApplicationDraft> = {
  org: 'Rice University',
  role: 'Assistant Professor, Statistics',
  roleTag: 'Assistant Professor',
  stage: 'submitted',
  note: 'Deadline is soft.',
  // The edit dialog's formatting over `note`, encoded (Q268).
  noteFormat: '0-8:b::',
  flagged: true,
  lastAction: 'Submitted the packet',
  daysAgo: 3,
  source: 'Job board',
  location: 'Houston, TX',
  comp: '$120k',
  url: 'https://jobs.rice.edu/postings/4012',
  postingId: 'JobCode 179545452',
  confirmationRef: 'APP-2026-0042',
  appliedOn: '2026-09-01',
  submittedOn: '2026-09-02',
  firstReplyOn: '2026-09-05',
  outcome: 'rejected',
  offer: { respondBy: '2026-10-01', comp: '$120k base', note: 'Verbal so far.' },
  deadline: '2026-10-15',
  keywords: ['keyword:0192-ml'],
}

/** The record half of the draft — what the update's patch is shaped like. */
const { deadline: _deadline, keywords: _keywords, ...DRAFT_RECORD } = FULL_DRAFT

/**
 * The same record as the store would read it back.
 *
 * `stageDates` is here and not in the draft above: a record being created has
 * no history, and the dates are stamped as it moves. `update` still has to
 * carry them, because correcting one is an update.
 */
const FULL_APP: Required<Application> = {
  ...DRAFT_RECORD,
  id: 'app:0192-rice',
  slug: 'rice',
  stageDates: { screen: '2026-09-14', interview: '2026-09-20' },
}

/**
 * What `add()` does NOT forward, and why:
 *  - `daysAgo` is derived from `lastActionAt`, which `application.create`
 *    stamps as `ctx.now`; a count of days on a draft is not a write.
 */
const NOT_ON_CREATE = ['daysAgo']

/**
 * What `update()` does NOT forward under its own name, and why:
 *  - `slug` is minted once from the employer name and never rewritten.
 *  - `daysAgo` is derived, but a restore hands one back — it goes through as
 *    `lastActionAt`, checked separately below.
 */
const NOT_ON_UPDATE = ['slug', 'daysAgo']

describe('applicationCreateInput', () => {
  it('forwards EVERY field of a draft, not the ones somebody remembered', () => {
    const input = applicationCreateInput(FULL_DRAFT)
    const expected = Object.keys(FULL_DRAFT).filter((k) => !NOT_ON_CREATE.includes(k))
    // Sorted set comparison, so the failure message names the missing field.
    expect(Object.keys(input).sort()).toEqual(expected.sort())
    for (const key of expected) {
      expect((input as Record<string, unknown>)[key], key).toEqual(
        (FULL_DRAFT as Record<string, unknown>)[key],
      )
    }
  })

  it('carries the posting ID, the field the duplicate check compares first', () => {
    expect(applicationCreateInput(FULL_DRAFT).postingId).toBe('JobCode 179545452')
  })

  it('leaves an absent optional field absent rather than writing undefined', () => {
    const { postingId: _p, url: _u, offer: _o, ...without } = FULL_DRAFT
    const input = applicationCreateInput(without)
    expect(Object.hasOwn(input, 'postingId')).toBe(false)
    expect(Object.hasOwn(input, 'url')).toBe(false)
    expect(Object.hasOwn(input, 'offer')).toBe(false)
  })
})

describe('applicationUpdateInput', () => {
  it('forwards EVERY field of a full patch, plus the id', () => {
    const input = applicationUpdateInput(FULL_APP.id, FULL_APP, TODAY)
    const expected = Object.keys(FULL_APP)
      .filter((k) => !NOT_ON_UPDATE.includes(k))
      .concat('lastActionAt')
    expect(Object.keys(input).sort()).toEqual([...new Set(expected)].sort())
    for (const key of expected) {
      if (key === 'lastActionAt') continue
      expect((input as Record<string, unknown>)[key], key).toEqual(
        (FULL_APP as Record<string, unknown>)[key],
      )
    }
  })

  it('carries the form’s deadline and keywords into the same call', () => {
    // One call is one journal entry is one Undo, and it routes the deadline
    // through the tool's `syncDeadline` — the copy that re-titles on a rename.
    const input = applicationUpdateInput('x', { org: 'Rice' }, TODAY, {
      deadline: '2026-10-15',
      keywords: ['keyword:0192-ml'],
    })
    expect(input).toEqual({
      id: 'x',
      org: 'Rice',
      deadline: '2026-10-15',
      keywords: ['keyword:0192-ml'],
    })
    // `null` deletes the deadline and must reach the tool as `null`.
    expect(applicationUpdateInput('x', {}, TODAY, { deadline: null })).toEqual({
      id: 'x',
      deadline: null,
    })
    // Absent leaves both alone.
    expect(applicationUpdateInput('x', {}, TODAY, {})).toEqual({ id: 'x' })
  })

  it('turns a restored daysAgo into the instant it describes', () => {
    const input = applicationUpdateInput('x', { daysAgo: 3 }, TODAY)
    expect(input.lastActionAt).toBe(new Date(Date.parse('2026-09-09T12:00:00')).toISOString())
    expect(Object.hasOwn(input, 'daysAgo')).toBe(false)
  })

  it('clears a text field that is present and blank, and leaves an absent one alone', () => {
    // Present-and-undefined is how a form hands back an emptied input: it
    // becomes '' so the tool's `cleared()` deletes the key. The cast is because
    // `exactOptionalPropertyTypes` refuses the spelling at compile time while
    // the writers still produce it at run time — which is the case `asText`
    // exists for.
    const emptied = { postingId: undefined } as unknown as Partial<Application>
    expect(applicationUpdateInput('x', emptied, TODAY)).toEqual({ id: 'x', postingId: '' })
    expect(applicationUpdateInput('x', { url: '' }, TODAY)).toEqual({ id: 'x', url: '' })
    // Absent means "leave it alone" — no key at all.
    expect(applicationUpdateInput('x', { org: 'Rice' }, TODAY)).toEqual({ id: 'x', org: 'Rice' })
  })

  /*
   * The other spelling of a clear. A date, the source, an offer: none of these
   * is text, so there is no blank string to send — the tools read `null`.
   * `core/model-application.ts` names `{ submittedOn: undefined }` as how a
   * person takes a date back off, and a schema drops an explicit `undefined`
   * before the tool sees it. Forwarded as it came, the save reports success
   * and the date stays.
   */
  const NULLABLE = [
    'source',
    'flagged',
    'appliedOn',
    'submittedOn',
    'firstReplyOn',
    'stageDates',
    'outcome',
    'offer',
  ] as const

  it.each(NULLABLE)('clears %s with an explicit null when it is present and empty', (field) => {
    const emptied = { [field]: undefined } as unknown as Partial<Application>
    const input: Record<string, unknown> = applicationUpdateInput('x', emptied, TODAY)
    // Key and value both: `toEqual` alone reads `undefined` as a missing key.
    expect(Object.keys(input).sort()).toEqual([field, 'id'].sort())
    expect(input[field]).toBeNull()
  })

  it('clears several nullable fields in one write, beside the ones it sets', () => {
    const patch = {
      org: 'Rice',
      appliedOn: undefined,
      submittedOn: undefined,
      source: undefined,
      firstReplyOn: '2026-09-05',
    } as unknown as Partial<Application>
    const input = applicationUpdateInput('x', patch, TODAY)
    expect(input).toStrictEqual({
      id: 'x',
      org: 'Rice',
      source: null,
      appliedOn: null,
      submittedOn: null,
      firstReplyOn: '2026-09-05',
    })
  })

  it('writes an unflagged application as false, which is not a clear', () => {
    expect(applicationUpdateInput('x', { flagged: false }, TODAY)).toStrictEqual({
      id: 'x',
      flagged: false,
    })
  })
})

describe('the derivations every hook instance shares (review 3)', () => {
  const app = (id: string, stage: Application['stage'], daysAgo: number) =>
    ({
      id,
      slug: id,
      org: id,
      role: 'R',
      stage,
      note: '',
      lastAction: '',
      daysAgo,
      source: 'Referral',
    }) as Application

  it('builds byId, the counts and the sort once per list, whoever asks', () => {
    const all = [app('a', 'draft', 3), app('b', 'offer', 1)]
    const one = derivedOf(all)
    const two = derivedOf(all)
    expect(two).toBe(one)
    expect(two.byId).toBe(one.byId)
    expect(one.byId.get('b')?.stage).toBe('offer')
    expect(two.recent.map((a) => a.id)).toEqual(['b', 'a'])
    expect(two.recent).toBe(one.recent)
    expect(one.stageCounts.find((s) => s.id === 'draft')?.count).toBe(1)
    expect(one.sourceCounts.find((s) => s.source === 'Referral')?.count).toBe(2)
    // A new list (the next commit) is a new derivation.
    expect(derivedOf([...all]).byId).not.toBe(one.byId)
  })
})

/*
 * `useApplications().remove` hands back `{ restore }`, and `restore` is what the
 * "Application deleted · Undo" toast presses in both apps. Which function that
 * is — the tool's own undo, or the one that does nothing — was decided by an
 * expression inside the hook's `useCallback`, where nothing ran it: with `ok`
 * negated every delete lost its Undo and the suite stayed green. The decision
 * is `restoreOf` now, and these delete through the real tool and press it.
 */
describe('the Undo a delete hands back', () => {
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
    return { repo, runtime: createToolRuntime({ repo, now }) }
  }

  function graphOf(repo: Repository) {
    const m = repo.getSnapshot()
    const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1)
    return {
      nodes: [...(m.nodes() as StoredNode[])].sort(byId),
      edges: [...(m.edges() as StoredEdge[])].sort(byId),
    }
  }

  /** An application with a deadline and a keyword of its own, and a link and a reminder filed under it. */
  function rice(h: ReturnType<typeof harness>) {
    const keyword = h.runtime.runOrThrow('keyword.create', { name: 'referral' })
    const id = h.runtime.runOrThrow('application.create', {
      org: 'Rice',
      role: 'Assistant professor',
      roleTag: 'Assistant Professor',
      stage: 'draft',
      deadline: '2026-11-01',
      keywords: [keyword],
    })
    h.runtime.runOrThrow('vault.link.save', {
      title: 'Rice posting',
      url: 'https://jobs.rice.edu/postings/4012',
      category: 'Guide',
      applicationIds: [id],
    })
    h.runtime.runOrThrow('timeline.item.create', {
      title: 'Chase the chair',
      date: '2026-10-20',
      kind: 'follow-up',
      remind: true,
      applicationIds: [id],
    })
    return id
  }

  /** What the application's own page shows for it, by title. */
  const pageOf = (repo: Repository, id: string) => {
    const graph = repo.getSnapshot()
    return {
      application: projections.application(graph, id)?.org,
      links: filedUnder(projections.links(graph), id).map((l) => l.title),
      timeline: filedUnder(projections.timeline(graph), id)
        .map((i) => i.title)
        .sort(),
    }
  }

  it('puts the application back, with everything that was filed under it', () => {
    const h = harness()
    const id = rice(h)
    const before = graphOf(h.repo)
    const page = pageOf(h.repo, id)
    expect(page.application).toBe('Rice')
    expect(page.links).toEqual(['Rice posting'])
    // The reminder, and the deadline the form made for the application.
    expect(page.timeline).toHaveLength(2)

    const restore = restoreOf(h.runtime.run('application.delete', { id }))

    // Gone, and its page with it: the link survives in the Vault, unfiled.
    expect(pageOf(h.repo, id)).toEqual({ application: undefined, links: [], timeline: [] })
    expect(projections.links(h.repo.getSnapshot()).map((l) => l.title)).toEqual(['Rice posting'])

    restore()

    expect(pageOf(h.repo, id)).toEqual(page)
    // Not only the record: its employer, its deadline, its keyword and every
    // edge that filed something under it.
    expect(graphOf(h.repo)).toEqual(before)
  })

  it('hands back an Undo that does nothing when the delete was refused', () => {
    const h = harness()
    const id = rice(h)
    restoreOf(h.runtime.run('application.delete', { id }))
    const after = graphOf(h.repo)

    // Gone already — removed in another tab, or by the assistant.
    const refused = h.runtime.run('application.delete', { id })
    expect(refused.ok).toBe(false)
    const restore = restoreOf(refused)

    // The shared no-op, so a caller's effect does not see a new function each time.
    expect(restore).toBe(nothingToRestore)
    restore()
    expect(graphOf(h.repo)).toEqual(after)
  })

  it('hands back the same nothing when the tool ran and left nothing to take back', () => {
    // `undo: null` is a tool declared `undoable: false`.
    expect(restoreOf({ ok: true, undo: null } as never)).toBe(nothingToRestore)
  })
})
