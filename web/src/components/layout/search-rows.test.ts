/**
 * A record found in search opens on its own tab, with itself lit.
 *
 * The palette's Vault and scout rows were built inside `SpotlightSearch`,
 * which cannot be mounted here (D20); a review sent every document's row to
 * the Links tab and nothing failed. The builders are `vaultResults` and
 * `scoutResults` now, run below on one record of each kind, and each row's
 * address is read back as the router will read it.
 */

import { describe, expect, it } from 'vitest'
import type {
  Match,
  Person,
  Pipeline,
  SavedPosting,
  Snippet,
  VaultFile,
  VaultLink,
} from '@jojo/service/core/model'
import { scoutPath, vaultPath } from '@/lib/links'
import { scoutResults, vaultResults } from './search-rows'

const vault = {
  links: [
    { id: 'link-1', title: 'CRA board', url: 'https://cra.org/jobs', category: 'Job board' },
  ] as unknown as VaultLink[],
  files: [
    { id: 'file-1', name: 'CV.pdf', kind: 'pdf', bucket: 'Applications', size: '184 KB' },
  ] as unknown as VaultFile[],
  snippets: [
    { id: 'snip-1', title: 'Why this department', tag: 'Cover letter', body: 'Two paragraphs.' },
  ] as unknown as Snippet[],
  people: [
    { id: 'person-1', name: 'Dr Okafor', role: 'Referee', affiliation: 'Rice' },
  ] as unknown as Person[],
}

const scout = {
  pipelines: [
    { id: 'pipe-1', name: 'CRA weekly', source: 'CRA', filter: 'ml', schedule: 'weekly' },
  ] as unknown as Pipeline[],
  matches: [{ id: 'match-1', role: 'Assistant Professor', detail: 'Rice' }] as unknown as Match[],
  postings: [
    { id: 'post-1', title: 'Lecturer', url: 'https://jobs.rice.edu/1', org: 'Rice' },
  ] as unknown as SavedPosting[],
}

const label = (key: string) => `[${key}]`

/** Where an address lands: the route and the two params the Vault and scout read. */
const landing = (to: string) => {
  const url = new URL(to, 'https://jojo.local')
  return {
    path: url.pathname,
    tool: url.searchParams.get('tool'),
    focus: url.searchParams.get('focus'),
  }
}

describe('the Vault rows in search', () => {
  const rows = vaultResults(vault, label)
  const byId = new Map(rows.map((row) => [row.id, row]))

  it('opens each record on its own tab, with that record lit', () => {
    const expected = [
      ['vl-link-1', 'links', 'link-1'],
      ['vf-file-1', 'files', 'file-1'],
      ['vs-snip-1', 'snippets', 'snip-1'],
      ['vp-person-1', 'people', 'person-1'],
    ] as const
    expect(rows).toHaveLength(expected.length)
    for (const [rowId, tool, focus] of expected) {
      const row = byId.get(rowId)
      expect(row, rowId).toBeDefined()
      expect(landing(row?.to ?? ''), rowId).toEqual({ path: '/vault', tool, focus })
      expect(row?.to).toBe(vaultPath({ tool, focus }))
    }
  })

  it('names the tab a row opens on in the row itself', () => {
    expect(byId.get('vl-link-1')?.detail).toBe('[links] · https://cra.org/jobs')
    expect(byId.get('vf-file-1')?.detail).toBe('[files] · Applications · 184 KB')
    expect(byId.get('vs-snip-1')?.detail).toBe('[snippets] · Cover letter')
    expect(byId.get('vp-person-1')?.detail).toBe('[people] · Referee · Rice')
  })

  it('finds a snippet by its body, capped at four hundred characters', () => {
    const long = vaultResults(
      { ...vault, snippets: [{ ...vault.snippets[0]!, body: 'x'.repeat(1000) }] },
      label,
    )
    expect(long.find((row) => row.id === 'vs-snip-1')?.keywords).toHaveLength(400)
  })
})

describe('the scout rows in search', () => {
  const rows = scoutResults(scout, label)
  const byId = new Map(rows.map((row) => [row.id, row]))

  it('opens each record on the scout with that record lit', () => {
    const expected = [
      ['sp-pipe-1', 'pipeline', 'pipe-1'],
      ['sm-match-1', 'match', 'match-1'],
      ['sv-post-1', 'posting', 'post-1'],
    ] as const
    expect(rows).toHaveLength(expected.length)
    for (const [rowId, kind, id] of expected) {
      const row = byId.get(rowId)
      expect(row, rowId).toBeDefined()
      expect(landing(row?.to ?? ''), rowId).toEqual({
        path: '/scout',
        tool: null,
        focus: `${kind}:${id}`,
      })
      expect(row?.to).toBe(scoutPath({ focus: { kind, id } }))
    }
  })

  it('heads the pipeline and match rows with their panel’s name', () => {
    expect(byId.get('sp-pipe-1')?.detail).toBe('[scout:pipelines.title] · CRA')
    expect(byId.get('sm-match-1')?.detail).toBe('[scout:matches.title] · Rice')
    expect(byId.get('sv-post-1')?.detail).toBe('Rice · https://jobs.rice.edu/1')
  })
})
