/**
 * The proposing host, tested against a fake `ToolHost`.
 *
 * A fake rather than a real runtime because the claim under test is about what
 * the wrapper FORWARDS — which tool it calls, with which arguments, and what it
 * hands back to the model. A real runtime would answer that question too, and
 * bury it: the assertion would be on a graph, one layer past the thing that is
 * actually being checked. `tools.test.ts` owns the graph half.
 */

import { describe, expect, it, vi } from 'vitest'
import { MutableSnapshot } from '../core/snapshot'
import { edgeId } from '../core/ref'
import { SCOUT_TOOLS, TWIN_TOOLS } from '../core/proposal'
import type { ToolHost } from './execute'
import type { Pipeline } from '../core/model'
import {
  PIPELINE_PROMPTS,
  pipelinePrompt,
  proposalTitle,
  proposingHost,
  roundPrompt,
  toolsForKind,
} from './pipelines'

type Call = { name: string; input: unknown }

function fakeHost(overrides: Partial<ToolHost> = {}) {
  const calls: Call[] = []
  const host: ToolHost = {
    memory: () => new MutableSnapshot(),
    today: () => '2026-08-25',
    check: (_name, input) => ({ ok: true, value: input }),
    run: (name, input) => {
      calls.push({ name, input })
      return { ok: true, output: 'proposal-1', announcement: { title: 'Suggested' }, undo: null }
    },
    ...overrides,
  }
  return { host, calls }
}

const sink = {
  pipelineId: 'pipeline-1' as never,
  kind: 'twin' as const,
  rationale: () => 'because',
}

describe('what each pipeline is offered', () => {
  it('gives a twin every read and its own writes, and none of the scout’s', () => {
    const tools = toolsForKind('twin')
    expect(tools).toContain('memory.overview')
    expect(tools).toContain('graph.query')
    for (const t of TWIN_TOOLS) expect(tools).toContain(t)
    for (const t of SCOUT_TOOLS) expect(tools).not.toContain(t)
  })

  it('gives a scout the reads it needs to dedupe, and two writes', () => {
    const tools = toolsForKind('scout')
    expect(tools).toContain('memory.search')
    for (const t of SCOUT_TOOLS) expect(tools).toContain(t)
    for (const t of TWIN_TOOLS) expect(tools).not.toContain(t)
  })

  it('never offers either of them a way to delete something', () => {
    for (const kind of ['twin', 'scout'] as const) {
      expect(toolsForKind(kind).some((t) => t.endsWith('.delete'))).toBe(false)
    }
  })

  it('tells both of them, in prose, that their calls do not take effect', () => {
    for (const prompt of Object.values(PIPELINE_PROMPTS)) {
      expect(prompt).toContain('queued')
      expect(prompt).toContain('Never invent a fact')
    }
  })
})

describe('the proposing host', () => {
  it('turns an allowed write into a raised proposal and nothing else', () => {
    const { host, calls } = fakeHost()
    const result = proposingHost(host, sink).run('application.note.set' as never, {
      id: 'application-1',
      note: 'Deadline is a Friday.',
    })

    expect(calls).toHaveLength(1)
    expect(calls[0]?.name).toBe('pipeline.proposal.raise')
    const input = calls[0]?.input as Record<string, unknown>
    expect(input['tool']).toBe('application.note.set')
    expect(input['kind']).toBe('twin')
    expect(input['pipelineId']).toBe('pipeline-1')
    expect(input['rationale']).toBe('because')
    expect(JSON.parse(String(input['input']))).toEqual({
      id: 'application-1',
      note: 'Deadline is a Friday.',
    })
    expect(result.ok).toBe(true)
  })

  /*
   * The dishonesty this design exists to avoid. A wrapper that answered "Done
   * (id: file-3)" would hand the model an id for a record that does not exist,
   * and `renderOutcome` appends exactly that id to what the model reads next.
   */
  it('hands the model no id and says the change has not happened', () => {
    const { host } = fakeHost()
    const result = proposingHost(host, sink).run('application.note.set' as never, { id: 'a' })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.output).toBeNull()
    expect(result.announcement.title).toBe('Queued for approval')
    expect(result.announcement.description).toContain('Nothing has changed yet')
    expect(result.undo).toBeNull()
  })

  it('refuses a tool outside its kind without calling anything', () => {
    const { host, calls } = fakeHost()
    const result = proposingHost(host, sink).run('application.delete' as never, { id: 'a' })

    expect(result.ok).toBe(false)
    expect(calls).toHaveLength(0)
    if (!result.ok) expect(result.errors[0]?.message).toContain('not available to this pipeline')
  })

  it('refuses a scout everything but its own inbox', () => {
    const { host, calls } = fakeHost()
    const scout = proposingHost(host, { ...sink, kind: 'scout' })
    expect(scout.run('application.note.set' as never, { id: 'a' }).ok).toBe(false)
    expect(scout.run('scout.posting.save' as never, { url: 'https://x.test/1' }).ok).toBe(true)
    expect(calls).toHaveLength(1)
  })

  /*
   * Checked at proposal time, not at approval time. The user should not press
   * Approve on a card whose arguments were never going to parse.
   */
  it('rejects arguments the real tool would reject, before queueing them', () => {
    const { host, calls } = fakeHost({
      check: () => ({ ok: false, issues: [{ path: 'note', message: 'Cannot be blank' }] }),
    })
    const result = proposingHost(host, sink).run('application.note.set' as never, { id: 'a' })

    expect(result.ok).toBe(false)
    expect(calls).toHaveLength(0)
    if (!result.ok) expect(result.errors[0]?.message).toBe('note: Cannot be blank')
  })

  /*
   * Found by running the whole thing: the scout reported "nothing here can open
   * a web page" on a machine where the extension was installed and answering,
   * because this wrapper rebuilt the host and left `scan` behind. Every
   * capability on `ToolHost` is optional, so it typechecked perfectly.
   */
  it('forwards every capability the real host has, not just the ones it knows', () => {
    const scan = async () => ({ ok: true as const, rows: [] })
    const convert = async () => ({ ok: true as const, markdown: '' })
    const { host } = fakeHost({ scan, convert })
    const wrapped = proposingHost(host, sink)
    expect(wrapped.scan).toBe(scan)
    expect(wrapped.convert).toBe(convert)
  })

  it('leaves an absent capability absent rather than undefined', () => {
    const { host } = fakeHost()
    expect('scan' in proposingHost(host, sink)).toBe(false)
  })

  it('passes reads straight through so the agent sees the real graph', () => {
    const memory = new MutableSnapshot()
    const { host } = fakeHost({ memory: () => memory })
    expect(proposingHost(host, sink).memory()).toBe(memory)
  })

  it('reads the rationale at call time, not at wrap time', () => {
    const { host, calls } = fakeHost()
    const rationale = vi.fn(() => 'the latest note')
    const wrapped = proposingHost(host, { ...sink, rationale })

    wrapped.run('application.note.set' as never, { id: 'a' })
    expect(rationale).toHaveBeenCalledTimes(1)
    expect((calls[0]?.input as Record<string, unknown> | undefined)?.['rationale']).toBe(
      'the latest note',
    )
  })

  it('reports a failure to raise rather than swallowing it', () => {
    const { host } = fakeHost({
      run: () => ({ ok: false, errors: [{ message: 'That pipeline is gone.' }] }),
    })
    expect(proposingHost(host, sink).run('application.note.set' as never, { id: 'a' }).ok).toBe(
      false,
    )
  })
})

describe('refusing a job the person has already seen', () => {
  const at = '2026-01-01T00:00:00.000Z'
  const withPosting = (url: string) => {
    const m = new MutableSnapshot()
    m.putNode({
      id: 'posting:1' as never,
      type: 'posting',
      props: { slug: 'p', title: 'A job', url, savedOn: '2026-01-01', size: '—' },
      createdAt: at,
      updatedAt: at,
    })
    return m
  }

  const scoutOn = (memory: MutableSnapshot) => {
    const calls: Call[] = []
    const host: ToolHost = {
      memory: () => memory,
      today: () => '2026-08-25',
      check: (_n, input) => ({ ok: true, value: input }),
      run: (name, input) => {
        calls.push({ name, input })
        return { ok: true, output: 'p', announcement: { title: 'Suggested' }, undo: null }
      },
    }
    return { wrapped: proposingHost(host, { ...sink, kind: 'scout' }), calls }
  }

  /*
   * The case the canonicaliser exists for, and the reason this is not left to
   * the prompt: the same LinkedIn job reached from a search, an alert email and
   * a shared link is three different URLs, and telling them apart is not
   * something a small local model does reliably.
   */
  it('recognises a saved posting under a different spelling of its link', () => {
    const { wrapped, calls } = scoutOn(
      withPosting('https://www.linkedin.com/jobs/view/4021234567/'),
    )
    const result = wrapped.run('scout.posting.save' as never, {
      url: 'https://www.linkedin.com/jobs/search/?currentJobId=4021234567&keywords=x',
    })
    expect(result.ok).toBe(false)
    expect(calls).toHaveLength(0)
    if (!result.ok) expect(result.errors[0]?.message).toContain('already saved')
  })

  it('still proposes a job it has not seen', () => {
    const { wrapped, calls } = scoutOn(
      withPosting('https://www.linkedin.com/jobs/view/4021234567/'),
    )
    expect(
      wrapped.run('scout.posting.save' as never, { url: 'https://example.test/jobs/9' }).ok,
    ).toBe(true)
    expect(calls).toHaveLength(1)
  })

  it('refuses one it has already proposed but nobody has answered yet', () => {
    const m = new MutableSnapshot()
    m.putNode({
      id: 'proposal:1' as never,
      type: 'proposal',
      props: {
        slug: 'x',
        kind: 'scout',
        tool: 'scout.posting.save',
        input: JSON.stringify({ url: 'https://example.test/jobs/9' }),
        title: 'Save posting',
        rationale: '',
        status: 'pending',
        proposedAt: at,
      },
      createdAt: at,
      updatedAt: at,
    })
    const { wrapped } = scoutOn(m)
    expect(
      wrapped.run('scout.posting.save' as never, { url: 'https://example.test/jobs/9' }).ok,
    ).toBe(false)
  })

  /*
   * REPRODUCTION of the pile-up. A proposal the person has already answered is
   * not `pending`, so neither `knownPostingUrls` nor `knownRoles` counts it — and
   * the very next round proposes the identical job again.
   */
  it.each(['discarded', 'failed', 'approved'] as const)(
    'does not re-propose a posting whose suggestion is already %s',
    (status) => {
      const m = new MutableSnapshot()
      m.putNode({
        id: 'proposal:1' as never,
        type: 'proposal',
        props: {
          slug: 'x',
          kind: 'scout',
          tool: 'scout.posting.save',
          input: JSON.stringify({ url: 'https://example.test/jobs/9' }),
          title: 'Save posting',
          rationale: '',
          status,
          proposedAt: at,
        },
        createdAt: at,
        updatedAt: at,
      })
      const { wrapped, calls } = scoutOn(m)
      const result = wrapped.run('scout.posting.save' as never, {
        url: 'https://example.test/jobs/9',
      })
      expect(result.ok).toBe(false)
      expect(calls).toHaveLength(0)
    },
  )

  /*
   * Reported 2026-11-06: one Kansas State opening is listed on HigherEdJobs,
   * CRA and AcademicCareers, each under its own address, and the address check
   * let all three through. The listing's employer, role and place are what
   * recognise it.
   */
  describe('the same job on another board', () => {
    const cra = {
      url: 'https://careercenter.cra.org/job/assistant-professor-manhattan-kansas-2507',
      title: 'Assistant Professor',
      org: 'Kansas State University',
      location: 'Manhattan, Kansas',
    }
    const hej = {
      url: 'https://www.higheredjobs.com/faculty/details.cfm?JobCode=179593001',
      title: 'Tenure-Track Assistant Professor--Computer Science',
      org: 'Kansas State University',
      location: 'Manhattan, KS',
    }
    const proposalOf = (input: object, status: 'pending' | 'approved' = 'pending') => {
      const m = new MutableSnapshot()
      m.putNode({
        id: 'proposal:9' as never,
        type: 'proposal',
        props: {
          slug: 'z',
          kind: 'scout',
          tool: 'scout.posting.save',
          input: JSON.stringify(input),
          title: 'Save posting',
          rationale: '',
          status,
          proposedAt: at,
        },
        createdAt: at,
        updatedAt: at,
      })
      return m
    }

    it('is refused when another board’s listing of it was already suggested', () => {
      const { wrapped, calls } = scoutOn(proposalOf(cra))
      const result = wrapped.run('scout.posting.save' as never, hej)
      expect(result.ok).toBe(false)
      expect(calls).toHaveLength(0)
      if (!result.ok)
        expect(result.errors[0]?.message).toContain('already suggested from another board')
    })

    it('is refused when it is already an application', () => {
      const m = new MutableSnapshot()
      m.putNode({
        id: 'org:1' as never,
        type: 'organisation',
        props: { slug: 'ksu', name: 'Kansas State University' },
        createdAt: at,
        updatedAt: at,
      })
      m.putNode({
        id: 'app:1' as never,
        type: 'application',
        props: {
          slug: 'ksu',
          role: 'Assistant Professor',
          roleTag: 'Assistant Professor',
          stage: 'draft',
          note: '',
          lastAction: '',
          lastActionAt: at,
          location: 'Manhattan, Kansas',
        } as never,
        createdAt: at,
        updatedAt: at,
      })
      m.putEdge({
        id: edgeId('app:1' as never, 'AT', 'org:1' as never),
        from: 'app:1' as never,
        rel: 'AT',
        to: 'org:1' as never,
        createdAt: at,
      } as never)
      const { wrapped } = scoutOn(m)
      const result = wrapped.run('scout.posting.save' as never, hej)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.errors[0]?.message).toContain('already an application')
    })

    it('still proposes a different search at the same employer', () => {
      const { wrapped } = scoutOn(proposalOf(cra))
      expect(
        wrapped.run('scout.posting.save' as never, {
          ...hej,
          title: 'Associate Professor of Statistics',
        }).ok,
      ).toBe(true)
    })
  })

  it.each(['discarded', 'failed', 'approved'] as const)(
    'does not re-propose a match whose suggestion is already %s',
    (status) => {
      const m = new MutableSnapshot()
      m.putNode({
        id: 'proposal:2' as never,
        type: 'proposal',
        props: {
          slug: 'y',
          kind: 'scout',
          tool: 'scout.match.save',
          input: JSON.stringify({ role: 'Research Scientist' }),
          title: 'Suggest match',
          rationale: '',
          status,
          proposedAt: at,
        },
        createdAt: at,
        updatedAt: at,
      })
      const { wrapped, calls } = scoutOn(m)
      const result = wrapped.run('scout.match.save' as never, { role: 'Research Scientist' })
      expect(result.ok).toBe(false)
      expect(calls).toHaveLength(0)
    },
  )

  /*
   * THE PROPERTY THE WHOLE THING RESTS ON.
   *
   * "Clear all" marks rows `swept` rather than deleting them, and this is why.
   * If clearing removed the record, the round after the person emptied the
   * queue would refill it with the jobs they had just turned down — a button
   * that makes more work than it saves. The card is gone from the screen
   * (`use-pipelines` filters these out); the memory is not.
   */
  it('still refuses a job whose suggestion was cleared off the queue', () => {
    const m = new MutableSnapshot()
    m.putNode({
      id: 'proposal:1' as never,
      type: 'proposal',
      props: {
        slug: 'x',
        kind: 'scout',
        tool: 'scout.posting.save',
        input: JSON.stringify({ url: 'https://example.test/jobs/9' }),
        title: 'Save posting',
        rationale: '',
        status: 'discarded',
        swept: true,
        proposedAt: at,
      },
      createdAt: at,
      updatedAt: at,
    })
    const { wrapped, calls } = scoutOn(m)
    expect(
      wrapped.run('scout.posting.save' as never, { url: 'https://example.test/jobs/9' }).ok,
    ).toBe(false)
    expect(calls).toHaveLength(0)
  })

  it('refuses one the person has already applied to', () => {
    const m = new MutableSnapshot()
    m.putNode({
      id: 'app:1' as never,
      type: 'application',
      props: {
        slug: 'a',
        role: 'CS',
        note: '',
        roleTag: 'Assistant Professor',
        stage: 'draft',
        lastAction: '',
        lastActionAt: at,
        url: 'https://example.test/jobs/9',
      } as never,
      createdAt: at,
      updatedAt: at,
    })
    const { wrapped } = scoutOn(m)
    expect(
      wrapped.run('scout.posting.save' as never, { url: 'https://example.test/jobs/9' }).ok,
    ).toBe(false)
  })

  it('does not dedupe a twin’s writes, which are not jobs', () => {
    const { host, calls } = fakeHost()
    expect(
      proposingHost(host, sink).run('application.note.set' as never, { id: 'a', note: 'x' }).ok,
    ).toBe(true)
    expect(calls).toHaveLength(1)
  })
})

describe('naming a proposal', () => {
  const memory = new MutableSnapshot()

  /*
   * The bug this branch was written against, found by running the real page:
   * an application's employer is an `AT` EDGE, not a prop, so reading
   * `props.org` produced "Edit note · CS" — a role with no employer, which on a
   * page listing eight applications names none of them.
   */
  it('names an application by its employer as well as its role', () => {
    const withOrg = new MutableSnapshot()
    withOrg.putNode({
      id: 'org:1' as never,
      type: 'organisation',
      props: { slug: 'baylor', name: 'Baylor' },
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    })
    withOrg.putNode({
      id: 'app:1' as never,
      type: 'application',
      props: {
        slug: 'baylor-cs',
        role: 'CS',
        stage: 'draft',
        note: '',
        roleTag: 'Assistant Professor',
      } as never,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    })
    withOrg.putEdge({
      // The id is derived, not invented: the edge indexes key on it.
      id: edgeId('app:1' as never, 'AT', 'org:1' as never),
      rel: 'AT',
      from: 'app:1' as never,
      to: 'org:1' as never,
      props: {},
      createdAt: '2026-01-01T00:00:00.000Z',
    })
    expect(proposalTitle(withOrg, 'application.note.set', { id: 'app:1' })).toBe(
      'Edit note · Baylor — CS',
    )
  })

  it('falls back to the catalog’s verb when the input names nothing', () => {
    expect(proposalTitle(memory, 'application.note.set', {})).toBe('Edit note')
  })

  it('says the verb alone for a record that has only a slug to its name', () => {
    /*
     * The card's subject comes from the tools layer's naming rule now, and that
     * rule's general form ends in the slug — right for a toast that must name
     * something, wrong for a card, which would read "… · buy-stamps". The card
     * asks for the name a person gave and takes nothing in its place.
     */
    const withSticky = new MutableSnapshot()
    withSticky.putNode({
      id: 'sticky:1' as never,
      type: 'stickyNote',
      props: { slug: 'buy-stamps', text: 'Buy stamps', tone: 'amber' } as never,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    })
    const verb = proposalTitle(withSticky, 'sticky.note.update', {})
    expect(verb).not.toContain('·')
    expect(proposalTitle(withSticky, 'sticky.note.update', { id: 'sticky:1' })).toBe(verb)
  })

  it('uses what a create calls itself', () => {
    expect(proposalTitle(memory, 'timeline.item.create', { title: 'Follow up with Rice' })).toBe(
      'Add to the timeline · Follow up with Rice',
    )
  })

  it('does not crash on an input that is not an object', () => {
    expect(proposalTitle(memory, 'application.note.set', null)).toBeTruthy()
    expect(proposalTitle(memory, 'unknown.tool', {})).toBe('unknown.tool')
  })
})

/*
 * What ONE round is told: the kind's standing instructions plus this
 * pipeline's own words. It was `promptFor`, a private function in the hook file
 * (`react/use-pipelines.ts`), reachable only through a whole round; it is
 * `roundPrompt` here now, so each sentence it adds can be held on its own.
 */
describe('what one round is told (roundPrompt)', () => {
  const at = '2026-01-01T00:00:00.000Z'
  const scout: Pipeline = {
    id: 'pipeline:s',
    name: 'Rust jobs in Berlin',
    source: '—',
    schedule: 'daily',
    filter: '—',
    enabled: true,
    kind: 'scout',
  }
  const twin: Pipeline = { ...scout, id: 'pipeline:t', name: 'Me', kind: 'twin' }
  const empty = () => new MutableSnapshot()

  /** A profile holding only the two switches `sectorRule` reads. */
  const withSectors = (includeAcademia: boolean, includeIndustry: boolean) => {
    const m = new MutableSnapshot()
    m.putNode({
      id: 'profile:me' as never,
      type: 'profile',
      props: { slug: 'me', includeAcademia, includeIndustry } as never,
      createdAt: at,
      updatedAt: at,
    })
    return m
  }

  /** A CV in the Vault that nothing has been read from yet. */
  const withUnreadCv = () => {
    const m = new MutableSnapshot()
    m.putNode({
      id: 'file:cv' as never,
      type: 'file',
      props: {
        slug: 'cv',
        name: 'CV.pdf',
        kind: 'pdf',
        bucket: 'Applications',
        size: '90 KB',
      } as never,
      createdAt: at,
      updatedAt: at,
    })
    return m
  }

  it('opens with the kind’s standing instructions and names the search', () => {
    expect(roundPrompt(scout, 'scout', empty())).toBe(
      `${PIPELINE_PROMPTS.scout} The saved search is called “Rust jobs in Berlin”.`,
    )
  })

  it('quotes what the person typed as their filter, and leaves a blank one out', () => {
    const told = roundPrompt({ ...scout, filter: 'remote, Rust' }, 'scout', empty())
    expect(told).toContain('The person described what matters to them as: “remote, Rust”.')
    expect(roundPrompt(scout, 'scout', empty())).not.toContain('described what matters')
  })

  it('lists the boards that may be read, as addresses, and leaves a forbidden one out', () => {
    const told = roundPrompt(
      { ...scout, source: 'cra.org/ads, linkedin.com/jobs' },
      'scout',
      empty(),
    )
    expect(told.endsWith('The boards to read, one at a time: https://cra.org/ads.')).toBe(true)
    expect(told).not.toContain('linkedin')
  })

  it('tells a search whose every board is forbidden to work from the records', () => {
    const told = roundPrompt({ ...scout, source: 'linkedin.com/jobs' }, 'scout', empty())
    expect(told).toContain(
      'None of the boards this search names may be read automatically, so do not call board.search',
    )
    expect(told).not.toContain('The boards to read')
  })

  it('says a source that is prose is not an address, quoting it', () => {
    const told = roundPrompt({ ...scout, source: 'the usual places' }, 'scout', empty())
    expect(told).toContain(
      'They described where to look as “the usual places”, which is not an address you can open',
    )
  })

  it('appends the profile’s sector rule to a scout round, ahead of the boards', () => {
    const told = roundPrompt({ ...scout, source: 'cra.org/ads' }, 'scout', withSectors(true, false))
    const rule = told.indexOf('Only academic postings are wanted')
    expect(rule).toBeGreaterThan(-1)
    expect(rule).toBeLessThan(told.indexOf('The boards to read'))
    // Both switches on is no preference, and says nothing.
    expect(roundPrompt(scout, 'scout', withSectors(true, true))).toBe(
      roundPrompt(scout, 'scout', empty()),
    )
  })

  it('gives a twin neither the sector rule nor a board list', () => {
    const told = roundPrompt({ ...twin, source: 'cra.org/ads' }, 'twin', withSectors(true, false))
    expect(told).not.toContain('Only academic postings')
    expect(told).not.toContain('The boards to read')
  })

  it('tells an auto twin its writes land, and tells a scout the same thing either way', () => {
    expect(
      roundPrompt(twin, 'twin', empty(), { auto: true }).startsWith(pipelinePrompt('twin', true)),
    ).toBe(true)
    expect(roundPrompt(twin, 'twin', empty()).startsWith(PIPELINE_PROMPTS.twin)).toBe(true)
    expect(roundPrompt(scout, 'scout', empty(), { auto: true })).toBe(
      roundPrompt(scout, 'scout', empty()),
    )
  })

  it('hands a twin the gaps it computed, counting only a document that can be opened', () => {
    const read = 'Read “CV.pdf” with vault.file.read'
    // Absent `hasDocument` means the record is believed, and this one has no bytes on it.
    expect(roundPrompt(twin, 'twin', withUnreadCv())).not.toContain(read)
    expect(roundPrompt(twin, 'twin', withUnreadCv(), { hasDocument: () => false })).not.toContain(
      read,
    )
    const seen: string[] = []
    const told = roundPrompt(twin, 'twin', withUnreadCv(), {
      hasDocument: (fileId) => {
        seen.push(fileId)
        return true
      },
    })
    expect(told).toContain(read)
    // Asked by id, which is what the web's blob index is keyed on.
    expect(seen).toEqual(['file:cv'])
  })
})
