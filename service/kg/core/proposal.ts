/**
 * L1 — what a pipeline is allowed to propose, and what makes a proposal stale.
 *
 * The Job Scout page runs two agent pipelines, and the difference between them
 * is not their prompt but their POWER. One is allowed to write to the graph on
 * the user's behalf once approved; the other is allowed to add rows to a review
 * list and nothing else, ever, even in a mode the user has asked to trust. That
 * distinction has to be a data structure rather than a sentence in a prompt,
 * because a prompt is a request and an allowlist is a rule — a model that
 * decides to `application.delete` cannot be talked into it if the tool was never
 * in its catalog to begin with.
 *
 * So this module holds the policy and none of the machinery. No clock, no
 * fetch, no storage: `check-platform` forbids all three here, and the reason it
 * is worth obeying rather than working around is that every rule below is then
 * testable as a pure function over plain data, which is what the tests do.
 *
 * WHAT LIVES ELSEWHERE. Turning a proposal into a real write is `tools/pipeline.ts`,
 * because only a tool may open a transaction. Driving the loop and deciding
 * WHEN to run is `react/use-pipelines.ts`, because only the app shells own a
 * timer. This file only answers: may it, and is it new.
 *
 * Two things that used to sit at the bottom of it have their own modules now,
 * because neither is that question: the cadence a pipeline runs at is
 * `pipeline-schedule.ts`, and the key two posting addresses are compared by
 * (`postingKey`, `isKnownPosting`) is `posting-url.ts`.
 */

import type { Match, PipelineKind, Proposal, ProposalStatus, SavedPosting } from './model'
import { canonicalPostingUrl } from './posting-url'
import type { GraphSnapshot } from './snapshot'
import type { JobIdentity } from './same-job'

/* ------------------------------- the two kinds ---------------------------- */

/**
 * Only `twin` may ever run unattended.
 *
 * The asymmetry is deliberate and is the user's, not an implementation limit.
 * A twin proposal edits records the user already owns — a note on their own
 * application, a keyword on their own file — and the worst unattended outcome
 * is tidying they did not ask for, which undo reverses. A scout proposal adds a
 * JOB, and a job that appears in someone's application list without them
 * choosing it is a false memory of having applied. So the scout has no auto
 * mode, and this constant is what every surface reads rather than each one
 * deciding for itself.
 */
export const AUTO_CAPABLE: { readonly [K in PipelineKind]: boolean } = {
  twin: true,
  scout: false,
}

/* ------------------------------- the allowlists --------------------------- */

/**
 * What a twin pipeline may propose.
 *
 * Everything here is additive or corrective on records the user already has:
 * write a note, file a document under the job it belongs to, tag something, add
 * a reminder, draft a snippet. There is no `*.delete` in this list and there
 * will not be one — an agent that noticed a record looked redundant and
 * proposed removing it would be right often enough to be trusted and wrong
 * exactly when it mattered.
 *
 * `application.update` is absent for the same reason in miniature: it can
 * rewrite the stage, the salary and the company in one call, and "keep the
 * graph up to date" does not require the power to restage someone's interview.
 * Notes, tags and reminders carry the value; the destructive half is not worth
 * the blast radius.
 */
export const TWIN_TOOLS = [
  /*
   * The two that make it a twin rather than a tidier.
   *
   * Everything below this pair rearranges facts the graph already holds. These
   * are the only entries that ADD one — they are how a CV in the Vault becomes
   * something the app can score a posting against, and without them the
   * pipeline named "twin" could read a document and had nowhere to put what it
   * found.
   *
   * `profile.background.delete` is deliberately absent, under the same rule as
   * every other delete here. A wrongly-read fact is jojo's mistake rather than
   * the person's, and the fix belongs in front of them — the Assistant can
   * remove one when asked, and undo takes back a bad import wholesale.
   */
  'profile.background.add',
  'profile.background.update',
  'application.note.set',
  'vault.file.note.set',
  'vault.file.update',
  'vault.link.update',
  'vault.link.save',
  'vault.snippet.create',
  'vault.snippet.update',
  'timeline.item.create',
  'timeline.item.update',
  'keyword.create',
  'keyword.attach',
  'keyword.record.set',
  'assistant.thread.file',
] as const

/**
 * What a scout pipeline may propose. Two tools, and both of them are inboxes.
 *
 * `scout.posting.save` and `scout.match.save` write to lists the user reviews;
 * neither creates an application. Promoting a posting to an application stays a
 * button the user presses, which is the guarantee the page's copy makes.
 */
export const SCOUT_TOOLS = ['scout.posting.save', 'scout.match.save'] as const

export const PIPELINE_TOOLS: { readonly [K in PipelineKind]: readonly string[] } = {
  twin: TWIN_TOOLS,
  scout: SCOUT_TOOLS,
}

/**
 * The gate, as a function, so no caller reimplements the `includes`.
 *
 * Called twice per proposal on purpose: once when the agent proposes, so an
 * out-of-scope call becomes a sentence back to the model rather than a queued
 * card, and once again at approval, so a proposal that was stored before the
 * allowlist changed cannot be applied under the old rules.
 */
export function mayPropose(kind: PipelineKind, tool: string): boolean {
  return PIPELINE_TOOLS[kind].includes(tool)
}

/** Decided one way or the other — the card stops asking. */
export function isSettled(status: ProposalStatus): boolean {
  return status !== 'pending'
}

/**
 * Still asking: the only proposals any surface may offer an answer to.
 *
 * Not the negation of `isSettled`, and the gap between them is `swept`. A
 * proposal is never deleted — clearing the queue marks the row so the scout can
 * go on deduping against jobs the person has already declined
 * (`knownPostingUrls`) — so the store keeps every suggestion
 * ever raised while the screen shows none of them.
 *
 * Reported 2026-09-12: the Job scout's queue was empty and the command
 * palette's "Approve suggestion" listed the whole history, each row refused on
 * click with "That suggestion has already been answered." Two surfaces, two
 * readings of the same store. This is the one reading.
 */
export function isAnswerable(props: { status: ProposalStatus; swept?: boolean }): boolean {
  return props.status === 'pending' && props.swept !== true
}

/**
 * The values a proposal would actually write, as one readable line.
 *
 * The card's title names the OPERATION — "Edit note · Baylor — CS" — which was
 * everything it showed until a run of the real page made the gap obvious: the
 * user was being asked to approve a note without being shown the note. A title,
 * a rationale and a tool name are three ways of describing a change and none of
 * them is the change.
 *
 * Reads the payload rather than the tool's schema, because the tool's schema is
 * L3 and this is L1 — and because what a reader wants is the values, not the
 * field names. Ids are dropped: they are the one string in a payload that means
 * nothing to the person reading it, and the title already names the record.
 */
export function proposalDetail(inputJson: string): string | null {
  const parsed = readPayload(inputJson)
  if (parsed === null) return null

  const parts: string[] = []
  for (const value of Object.values(parsed)) {
    if (typeof value === 'string') {
      const clean = value.trim().replace(/\s+/g, ' ')
      if (clean.length > 0 && !isId(clean)) parts.push(clean)
    } else if (typeof value === 'number') {
      parts.push(String(value))
    } else if (Array.isArray(value)) {
      /*
       * A bulk write, which this used to render as nothing at all.
       *
       * Every scalar tool had a preview and every array tool silently did not —
       * `proposalDetail` read only strings and numbers, so an input shaped
       * `{ background: [ … thirty facts … ] }` produced `null` and the card
       * showed a title with no values under it. That is precisely the gap the
       * note above records having closed once already, reopened by a tool whose
       * payload happened to be a list.
       *
       * It matters most for exactly this tool. The things in that array are
       * claims about the person, read by a model out of their own CV, and being
       * asked to approve them unseen is worse than being asked to approve an
       * unseen note about a job.
       */
      const rows = value.filter((v) => typeof v === 'object' && v !== null)
      if (rows.length === 0) continue
      // Three, then a count. A card is a few lines and the fourth entry never
      // changes anybody's decision — but the TOTAL does, because approving
      // seven things and approving thirty are different acts.
      const named = rows
        .map((row) => summarise(row as Record<string, unknown>))
        .filter((line): line is string => line !== null)
      if (named.length === 0) continue
      parts.push(named.slice(0, 3).join(', '))
      if (named.length > 3) parts.push(`and ${String(named.length - 3)} more`)
    }
  }
  if (parts.length === 0) return null
  const line = parts.join(' · ')
  // Not `clamp` (`text.ts`): that collapses whitespace, and a bulk row's name keeps the spacing it was written with.
  return line.length > DETAIL_MAX ? `${line.slice(0, DETAIL_MAX - 1)}…` : line
}

/** What a proposed posting is, read for the card that asks about it. */
export type PostingPreview = {
  /** The posting's address, only when it is a web page a browser can safely open. */
  href: string | null
  /** The address as written, shortened for reading: host and path, no scheme. */
  label: string
  title: string | null
  summary: string | null
}

/**
 * A scout proposal's posting, laid out for the person deciding on it.
 *
 * Reported 2026-10-10: a queued posting showed its link as plain text inside
 * `proposalDetail`'s line — a URL that could not be clicked, and that could
 * not tell anyone whether the job was worth their time either. So a posting
 * gets its own reading: the summary the scout wrote from the board, and the
 * link as something to open.
 *
 * `href` is null for anything but http and https. The address came from a model
 * reading a web page, and a `javascript:` link made clickable in the queue is
 * a click the person never meant to make.
 */
export function postingPreview(tool: string, inputJson: string): PostingPreview | null {
  if (tool !== 'scout.posting.save') return null
  const input = readPayload(inputJson)
  if (input === null) return null
  const text = (key: string) => {
    const value = input[key]
    const clean = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
    return clean === '' ? null : clean
  }
  const url = text('url')
  if (url === null) return null
  return {
    href: webAddress(url),
    // Not `bareHostname` (`url.ts`): this is a whole address, and lower-casing it would change the path a reader sees.
    label: url
      .replace(/^https?:\/\//i, '')
      .replace(/^www\./i, '')
      .replace(/\/$/, ''),
    title: text('title'),
    summary: text('summary'),
  }
}

/** The fields a reading can carry, as `PostingDraft` names them. */
const READ_FIELDS = [
  'org',
  'role',
  'roleTag',
  'location',
  'comp',
  'postingId',
  'deadline',
  'source',
] as const

/**
 * What the background read of a suggested posting found — see
 * `ProposalProps.reading`.
 *
 * `ok: false` is a read that was tried and failed, kept so the card can say why
 * and the queue does not open the same page again on every visit. `fileId` is
 * the page in the Vault, on either side: a page is kept as soon as it is read,
 * so a model that would not answer still leaves it.
 */
export type ScoutReading =
  | {
      ok: true
      fields: Partial<Record<(typeof READ_FIELDS)[number], string>>
      /** The person's own keywords the posting matched, ids and names both. */
      keywords: { id: string; name: string }[]
      missing: string[]
      fileId?: string
      /**
       * Set when this read KEPT the page, rather than reusing one already in
       * the Vault. Only such a page is this card's to take back out on
       * Discard: a reused one may be the person's own clip of that address.
       */
      created?: true
      via: 'extension' | 'reader'
      readAt: string
    }
  | { ok: false; reason: string; fileId?: string; created?: true; readAt: string }

/**
 * A stored reading, or null when there is none or it does not parse.
 *
 * Defensive the whole way down: this is JSON text from the graph, and a
 * reading that has drifted from this shape should cost the card its extra
 * line, never the queue.
 */
export function scoutReading(json: string | undefined): ScoutReading | null {
  if (json === undefined) return null
  const r = readPayload(json)
  if (r === null) return null
  const str = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined)
  const readAt = str(r['readAt']) ?? ''
  const fileId = str(r['fileId'])
  // Strictly `true`: a reading stored before this flag existed reads as
  // "not created", so its page is never deleted on the card's say-so.
  const created = fileId !== undefined && r['created'] === true ? { created: true as const } : {}
  if (r['ok'] === false) {
    return {
      ok: false,
      reason: str(r['reason']) ?? 'The posting could not be read.',
      readAt,
      ...(fileId ? { fileId } : {}),
      ...created,
    }
  }
  if (r['ok'] !== true) return null
  const rawFields =
    typeof r['fields'] === 'object' && r['fields'] !== null
      ? (r['fields'] as Record<string, unknown>)
      : {}
  const fields: Partial<Record<(typeof READ_FIELDS)[number], string>> = {}
  for (const key of READ_FIELDS) {
    const value = str(rawFields[key])
    if (value !== undefined) fields[key] = value
  }
  const keywords = Array.isArray(r['keywords'])
    ? r['keywords'].flatMap((k: unknown) => {
        if (typeof k !== 'object' || k === null) return []
        const id = str((k as Record<string, unknown>)['id'])
        const name = str((k as Record<string, unknown>)['name'])
        return id && name ? [{ id, name }] : []
      })
    : []
  const missing = Array.isArray(r['missing'])
    ? r['missing'].filter((m): m is string => typeof m === 'string')
    : []
  return {
    ok: true,
    fields,
    keywords,
    missing,
    via: r['via'] === 'reader' ? 'reader' : 'extension',
    readAt,
    ...(fileId ? { fileId } : {}),
    ...created,
  }
}

/**
 * Bare addresses — 'jobs.rice.edu/postings/29411', which is how the seeded
 * postings and plenty of pasted links are written — are read as https, the
 * Postings panel's rule. Anything that names another scheme keeps it, and is
 * refused unless it is http or https.
 */
function webAddress(url: string): string | null {
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`
  try {
    const parsed = new URL(withScheme)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null
  } catch {
    return null
  }
}

/**
 * One row of a bulk payload, in as few words as identify it.
 *
 * Prefers the field a person would recognise. `title` and `name` are what every
 * record in this app is called on screen; anything else is a fallback for a
 * shape this has not met, and an id is never it.
 */
function summarise(row: Record<string, unknown>): string | null {
  for (const key of ['title', 'name', 'text', 'role']) {
    const value = row[key]
    if (typeof value === 'string' && value.trim().length > 0) return value.trim()
  }
  const first = Object.values(row).find(
    (v) => typeof v === 'string' && v.trim().length > 0 && !isId(v.trim()),
  )
  return typeof first === 'string' ? first.trim() : null
}

/**
 * A stored payload — a proposal's `input`, a reading — as the object it should
 * be, or null for text that is not JSON or is JSON for something else.
 *
 * Here once because the same try, parse and object guard opened every reader
 * in this file. An array is refused along with the scalars: every payload read
 * here is a tool's input or a reading, both of which are objects, and a list
 * has none of the fields a reader goes on to ask for.
 */
function readPayload(json: string): Record<string, unknown> | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
  return parsed as Record<string, unknown>
}

const DETAIL_MAX = 220

/** `app:01a02da4-…` — the store's own id shape, from `core/ref.ts`. */
const isId = (value: string): boolean => /^[a-z]+:[0-9a-f-]{8,}$/i.test(value)

/* -------------------------------- dedupe ---------------------------------- */

/**
 * Every spelling of every job this person already knows about.
 *
 * Three sources, and all three are needed. Saved postings are the obvious one.
 * Applications carry a `url` too, and a scout that re-proposed a job the user
 * has already APPLIED to would be the most annoying version of this bug.
 * Proposals are the third and least obvious: two rounds in the same session
 * would otherwise each propose the same posting, because the first one's
 * suggestion has not been accepted yet and so is not a posting.
 *
 * ## Every proposal counts, whatever became of it
 *
 * This filtered on `status === 'pending'`, and that one word was the pile-up.
 * A proposal stops being pending the moment the person answers it — so the
 * round after somebody pressed Discard, the job was invisible to this function
 * and came straight back. Dismissing it again produced another discarded
 * proposal, which was equally invisible, and the queue refilled with the same
 * few jobs forever. The harder somebody tidied, the more there was to tidy.
 *
 * Read the four statuses as one question — has this person been shown this job
 * before? — and the answer is yes for all of them. `discarded` is an explicit
 * no from the user and the strongest reason of the four not to ask again.
 * `approved` is normally caught by the posting it created, but not once that
 * posting is deleted, which is the same "I have dealt with this" gesture
 * wearing different clothes. `failed` means the write broke, and re-proposing
 * it would queue a card that breaks the same way.
 *
 * Lives here rather than beside the scout's proposing host because two readers
 * need it: that host refuses a duplicate proposal, and `board.search` takes
 * the known jobs out of a board before the model ever sees them.
 */
export function knownPostingUrls(memory: GraphSnapshot): string[] {
  const urls: string[] = []
  for (const node of memory.ofType('posting')) urls.push(node.props.url)
  for (const node of memory.ofType('application')) {
    if (node.props.url) urls.push(node.props.url)
  }
  for (const node of memory.ofType('proposal')) {
    // Any status. See above: filtering to `pending` is what let a discarded
    // suggestion come back on the next round.
    if (node.props.tool !== 'scout.posting.save') continue
    // A payload that will not parse cannot name a duplicate. It is refused at
    // approval by the tool's own schema, which is where that belongs.
    const url = readPayload(node.props.input)?.['url']
    if (typeof url === 'string') urls.push(url)
  }
  return urls
}

/** A job this person already knows about, with what to call it in a refusal. */
export type KnownJob = JobIdentity & {
  label: string
  kind: 'application' | 'posting' | 'suggestion'
}

/**
 * Every job already in front of this person, from every source — for
 * recognising the same job reposted on another board.
 *
 * The same three sources as `knownPostingUrls`, for the same reasons, read for
 * WHAT the job is rather than where it lives: an application's employer, role
 * and place; a saved posting's listing; and every scout suggestion ever made,
 * whatever became of it.
 */
export function knownJobs(memory: GraphSnapshot): KnownJob[] {
  const out: KnownJob[] = []
  for (const node of memory.ofType('application')) {
    const org = memory.one(node.id, 'AT', 'organisation')?.props.name
    out.push({
      kind: 'application',
      label: [org, node.props.role].filter(Boolean).join(' — '),
      org,
      role: node.props.role,
      location: node.props.location,
      url: node.props.url,
      postingId: node.props.postingId,
    })
  }
  for (const node of memory.ofType('posting')) {
    out.push({
      kind: 'posting',
      label: node.props.title,
      org: node.props.org,
      role: node.props.title,
      location: node.props.location,
      url: node.props.url,
    })
  }
  for (const node of memory.ofType('proposal')) {
    if (node.props.tool !== 'scout.posting.save') continue
    // Its own parse rather than `readPayload`, which is stricter: that refuses
    // an array or a bare scalar, and this reads one as a suggestion with no
    // fields ("an earlier suggestion"). Only `null` and text that is not JSON
    // name nothing here, so the list this returns is what it always was.
    try {
      const input = JSON.parse(node.props.input) as Record<string, unknown>
      const text = (key: string) =>
        typeof input[key] === 'string' ? (input[key] as string) : undefined
      out.push({
        kind: 'suggestion',
        label: text('title') ?? text('url') ?? 'an earlier suggestion',
        org: text('org'),
        role: text('title'),
        location: text('location'),
        url: text('url'),
      })
    } catch {
      // See `knownPostingUrls`: a payload that will not parse names nothing.
    }
  }
  return out
}

/* --------------------------- what an approval left -------------------------- */

/**
 * The badge an approved card wears — named after where the thing WENT.
 *
 * It used to say "applied" for every proposal. For a twin pipeline's note or
 * reminder that is accurate: the change was applied to a record. For a scout
 * suggestion it is the one word guaranteed to mislead, because in a job tracker
 * "applied" means "I applied for this job". Approving a scout suggestion files
 * the job into the Matches or Postings list on the same page and creates NO
 * application — by design, see `SCOUT_TOOLS` — so a person who read "applied"
 * went to their applications, found nothing, and reported the scout broken.
 * The agent benchmark had already met the same trap ("Approve is one reading
 * away from apply"); this is the human half of it.
 */
export function approvedLabel(tool: string): string {
  if (tool === 'scout.match.save') return 'Saved to Matches'
  if (tool === 'scout.posting.save') return 'Saved to Postings'
  return 'applied'
}

/** The job an approved scout suggestion saved — the thing its card can promote. */
export type ApprovedJob = {
  readonly kind: 'match' | 'posting'
  readonly id: string
  /** Set once the job has been added to the applications. */
  readonly applicationId?: string
}

/**
 * Finds the match or posting an approved scout suggestion created, by what it
 * saved: the role for a match, the address for a posting.
 *
 * Read back from the suggestion's own stored input rather than from an id kept
 * on the proposal, because the proposal does not keep one — and adding a field
 * to the record is a schema change for the sake of a button. The input is the
 * exact payload the save ran with, so the role or URL it names is the one the
 * new row carries. Trimmed on both sides, since the save tools trim.
 *
 * When several rows match — the same job saved twice by two runs — one already
 * added to the applications wins: it is the same job, and "already tracked" is
 * the answer the card owes. A posting address that differs only by tracking
 * parameters still matches, through the same canonical form the duplicate
 * check uses.
 */
export function jobFromApproval(
  proposal: Pick<Proposal, 'tool' | 'input' | 'status'>,
  matches: readonly Pick<Match, 'id' | 'role' | 'applicationId'>[],
  postings: readonly Pick<SavedPosting, 'id' | 'url' | 'applicationId'>[],
): ApprovedJob | null {
  if (proposal.status !== 'approved') return null
  // An array is refused here where it used to be let through, and the answer
  // is the same: a list has no `role` and no `url`, so every branch below
  // already returned null for one.
  const input = readPayload(proposal.input)
  if (input === null) return null

  const pick = <T extends { id: string; applicationId?: string }>(
    candidates: readonly T[],
    kind: ApprovedJob['kind'],
  ): ApprovedJob | null => {
    const chosen = candidates.find((c) => c.applicationId) ?? candidates[0]
    if (!chosen) return null
    return chosen.applicationId
      ? { kind, id: chosen.id, applicationId: chosen.applicationId }
      : { kind, id: chosen.id }
  }

  if (proposal.tool === 'scout.match.save') {
    const role = typeof input['role'] === 'string' ? input['role'].trim() : ''
    if (!role) return null
    return pick(
      matches.filter((m) => m.role.trim() === role),
      'match',
    )
  }

  if (proposal.tool === 'scout.posting.save') {
    const url = typeof input['url'] === 'string' ? input['url'].trim() : ''
    if (!url) return null
    const exact = postings.filter((p) => p.url.trim() === url)
    if (exact.length > 0) return pick(exact, 'posting')
    const canonical = canonicalPostingUrl(url)
    return pick(
      postings.filter((p) => canonicalPostingUrl(p.url.trim()) === canonical),
      'posting',
    )
  }

  return null
}
