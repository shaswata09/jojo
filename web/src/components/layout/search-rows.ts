/**
 * The search palette's rows for the Vault's and the scout's records, and where
 * each one leads.
 *
 * Every result goes to the record itself — the same `focus` the graph and the
 * reminders badge link with, which every Vault tab and the scout scroll to and
 * light. These were built inside `SpotlightSearch`, which a test cannot mount
 * (D20): with a document's row sent to the Links tab the suite stayed green,
 * and choosing a document in search opened Links with nothing highlighted.
 * `search-rows.test.ts` runs both builders and reads each row's address back.
 */
import { ExternalLink, FileText, Link2, Radar, Radio, TextQuote, Users } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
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

/** One palette row. */
export type Result = {
  id: string
  label: string
  detail?: string
  icon: LucideIcon
  to: string
  /** Extra text matched against but not displayed. */
  keywords?: string
}

/**
 * The Vault's records, each to its own row. Matched on what the phone's search
 * matches them on (a link's URL, a file's bucket, a snippet's body), so the two
 * find the same things. `tab` names a Vault tab in the language on screen.
 */
export function vaultResults(
  vault: {
    links: readonly VaultLink[]
    files: readonly VaultFile[]
    snippets: readonly Snippet[]
    people: readonly Person[]
  },
  tab: (tool: string) => string,
): Result[] {
  const { links, files, snippets, people } = vault
  return [
    ...links.map((l) => ({
      id: `vl-${l.id}`,
      label: l.title,
      detail: `${tab('links')} · ${l.url}`,
      icon: Link2,
      to: vaultPath({ tool: 'links', focus: l.id }),
      keywords: `${l.category} ${l.note ?? ''}`,
    })),
    ...files.map((f) => ({
      id: `vf-${f.id}`,
      label: f.name,
      detail: `${tab('files')} · ${f.bucket} · ${f.size}`,
      icon: FileText,
      to: vaultPath({ tool: 'files', focus: f.id }),
      keywords: `${f.kind} ${f.note ?? ''}`,
    })),
    ...snippets.map((s) => ({
      id: `vs-${s.id}`,
      label: s.title,
      detail: `${tab('snippets')} · ${s.tag}`,
      icon: TextQuote,
      to: vaultPath({ tool: 'snippets', focus: s.id }),
      // The body, capped: a snippet is found by a phrase in it, and a
      // ten-paragraph statement is not worth matching every keystroke against.
      keywords: s.body.slice(0, 400),
    })),
    ...people.map((p) => ({
      id: `vp-${p.id}`,
      label: p.name,
      detail: [tab('people'), p.role, p.affiliation].filter(Boolean).join(' · '),
      icon: Users,
      to: vaultPath({ tool: 'people', focus: p.id }),
      keywords: `${p.email ?? ''} ${p.note ?? ''}`,
    })),
  ]
}

/**
 * The scout's records. Matches and saved postings were already linkable
 * (`ScoutFocus`); a pipeline is now too, by its row's `data-focus-id`. `t`
 * reads any namespace's key ('scout:…').
 */
export function scoutResults(
  scout: {
    pipelines: readonly Pipeline[]
    matches: readonly Match[]
    postings: readonly SavedPosting[]
  },
  t: (key: string) => string,
): Result[] {
  const { pipelines, matches, postings } = scout
  return [
    ...pipelines.map((p) => ({
      id: `sp-${p.id}`,
      label: p.name,
      detail: `${t('scout:pipelines.title')} · ${p.source}`,
      icon: Radio,
      to: scoutPath({ focus: { kind: 'pipeline', id: p.id } }),
      keywords: `${p.filter} ${p.schedule}`,
    })),
    ...matches.map((m) => ({
      id: `sm-${m.id}`,
      label: m.role,
      detail: `${t('scout:matches.title')} · ${m.detail}`,
      icon: Radar,
      to: scoutPath({ focus: { kind: 'match', id: m.id } }),
    })),
    ...postings.map((p) => ({
      id: `sv-${p.id}`,
      label: p.title,
      detail: [p.org, p.location, p.url].filter(Boolean).join(' · '),
      icon: ExternalLink,
      to: scoutPath({ focus: { kind: 'posting', id: p.id } }),
      keywords: p.summary?.slice(0, 400) ?? '',
    })),
  ]
}
