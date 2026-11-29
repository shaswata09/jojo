/**
 * L1 — which posting an address names: one spelling per job, and one key to
 * compare two addresses by.
 *
 * WHY THIS IS ITS OWN MODULE. Everything here lived in two files that were
 * about something else. `canonicalPostingUrl`, the per-board rewriters and
 * `postingIdentity` sat at the bottom of `capture.ts`, whose subject is what a
 * captured page may contain, and shared nothing with it — not a constant, not
 * a helper. `postingKey` and `isKnownPosting` sat in `proposal.ts`, whose
 * subject is what a pipeline may propose. Their callers came for neither file's
 * subject: the duplicate check, the board reader, the posting lookup, the
 * scout's reading queue and both apps' posting agents all imported the capture
 * rules or the pipeline allowlists to ask "is this the same job".
 *
 * So the question has one home. It imports only the address vocabulary in
 * `url.ts`, and neither of the files it came from — which is what lets
 * `proposal.ts` and `board.ts` depend on it without depending on the capture
 * policy.
 *
 * WHAT STAYED BEHIND. `exactHost` is in `capture.ts`: it names where a page's
 * bytes came from, which is provenance rather than identity. `knownPostingUrls`
 * and `knownJobs` are in `proposal.ts`: they read the graph for the jobs a
 * person already has, and nothing here reads a store.
 */

import { bareHostname, withScheme } from './url'

/**
 * Whether a host IS a board's domain, or sits under it.
 *
 * A bare `endsWith` is not that test, and the difference is a real
 * host rather than a hypothetical one: `careers.unilever.co` ends with
 * `lever.co`, `jobs.clever.co` does too, and `evergreenhouse.io` ends with
 * `greenhouse.io`. Any of them with a path shaped like the board's was read as
 * that board — canonicalised onto the board's own URL shape, deduplicated
 * against real postings there, and filed under the wrong employer.
 *
 * The dot is the whole fix: a domain matches itself, or something one label
 * below it, and nothing that merely ends with the same letters.
 */
export const onBoard = (host: string, domain: string): boolean =>
  host === domain || host.endsWith(`.${domain}`)

/**
 * The address of a posting, rewritten to the one that opens without a login.
 *
 * Measured against LinkedIn: `/jobs/view/<id>` and `/jobs/view/<slug>-<id>` both
 * return the full description to a signed-OUT browser — the "See more" clamp is
 * CSS, and the whole body is in the DOM. But the two shapes people actually have
 * in hand redirect to the login wall: `/comm/jobs/view/<id>` is what a job-alert
 * email contains, and `?currentJobId=<id>` is what the LinkedIn app's share
 * sheet produces. Same posting, same id, three URLs, and only one of them works.
 *
 * So this is not a nicety. Without it the common case for the commonest job site
 * is "jojo showed me a login page", and with it the same paste captures cleanly
 * with no sign-in at all.
 *
 * Deliberately per-board, never generic. A blanket "strip tracking params" rule
 * would eventually drop a query parameter that IS the posting — the four boards
 * below all put identity in the PATH, but plenty of smaller ones use `?id=`, so
 * anything not recognised here is returned untouched rather than tidied.
 *
 * The other four were added when the scout started reading search-results pages,
 * and that is the context that makes them necessary rather than tidy: a results
 * page attaches its own tracking to every row it lists, so the same Greenhouse
 * job reached from a search and from a saved link differed only by `?gh_src=`
 * and read as two different jobs. Dedupe is only as good as this function, and
 * `isKnownPosting` is what the scout's "never propose one twice" promise rests
 * on — so a board this does not understand is a board the scout will nag about.
 */
export function canonicalPostingUrl(url: string): string {
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase()

    if (onBoard(host, 'linkedin.com')) return linkedIn(parsed)
    if (onBoard(host, 'greenhouse.io')) return greenhouse(parsed)
    if (onBoard(host, 'lever.co')) return lever(parsed)
    if (onBoard(host, 'ashbyhq.com')) return ashby(parsed)
    if (onBoard(host, 'myworkdayjobs.com')) return workday(parsed, host)
    if (onBoard(host, 'academicjobsonline.org')) return academicJobsOnline(parsed)
    if (onBoard(host, 'higheredjobs.com')) return higherEdJobs(parsed, host)
    if (onBoard(host, 'indeed.com')) return indeed(parsed, host)

    return url
  } catch {
    return url
  }
}

function linkedIn(parsed: URL): string {
  const fromQuery = parsed.searchParams.get('currentJobId')
  if (fromQuery !== null && /^\d+$/.test(fromQuery)) {
    return `https://www.linkedin.com/jobs/view/${fromQuery}/`
  }

  // `/comm/jobs/view/<id>` and `/jobs/view/<slug>-<id>` alike: take the digits
  // off the end of the view segment, which is the id in every spelling.
  const match = /\/jobs\/view\/(?:[^/?#]*?-)?(\d+)/.exec(parsed.pathname)
  if (match !== null) return `https://www.linkedin.com/jobs/view/${match[1]!}/`

  return parsed.href
}

/**
 * Two live hostnames for one board, and both are in circulation.
 *
 * `boards.greenhouse.io` is the old one and still resolves; `job-boards.` is
 * what the embed writes today. Folding to one is most of the value here — the
 * `?gh_src=` a search result carries is the other half.
 */
function greenhouse(parsed: URL): string {
  /*
   * The embed form, `/embed/job_app?for=<board>&token=<job>`. Its identity is in
   * the QUERY, and this used to test `?for=` against the pathname — which never
   * contains a `?` — so the embed spelling never folded onto the job it is.
   */
  if (/^\/embed\/job_app\/?$/.test(parsed.pathname)) {
    const board = parsed.searchParams.get('for')
    const token = parsed.searchParams.get('token')
    if (board !== null && /^[\w-]+$/.test(board) && token !== null && /^\d+$/.test(token)) {
      return `https://job-boards.greenhouse.io/${board}/jobs/${token}`
    }
    return parsed.href
  }
  const match = /^\/([^/?#]+)\/jobs\/(\d+)/.exec(parsed.pathname)
  if (match === null) return parsed.href
  return `https://job-boards.greenhouse.io/${match[1]!}/jobs/${match[2]!}`
}

/** `/apply` is the same job with the form open, not a second job. */
function lever(parsed: URL): string {
  const match = /^\/([^/?#]+)\/([0-9a-f-]{16,})/i.exec(parsed.pathname)
  if (match === null) return parsed.href
  return `https://jobs.lever.co/${match[1]!}/${match[2]!.toLowerCase()}`
}

/** `/application` is Ashby's spelling of the same thing. */
function ashby(parsed: URL): string {
  const match = /^\/([^/?#]+)\/([0-9a-f-]{16,})/i.exec(parsed.pathname)
  if (match === null) return parsed.href
  return `https://jobs.ashbyhq.com/${match[1]!}/${match[2]!.toLowerCase()}`
}

/**
 * Workday puts the requisition id on the end of the last path segment, and the
 * rest of the path is the tenant's own site structure — which changes between
 * `/job/<location>/<slug>_<REQ>` and `/details/<slug>_<REQ>` for one posting.
 *
 * The req is unique within a tenant, and the tenant is the hostname, so host
 * plus req is the whole identity and everything between them is decoration.
 */
function workday(parsed: URL, host: string): string {
  const match = /_((?:R|JR|REQ)[-_]?\d{3,})(?:\/|$)/i.exec(parsed.pathname)
  if (match === null) return parsed.href
  return `https://${host}/${match[1]!.toUpperCase()}`
}

/**
 * AcademicJobsOnline lists an "Apply" link beside every posting —
 * `/ajo/jobs/32236/apply` — and the scout reads both off one results page. The
 * number is the job; anything after it is the same job with a form open.
 */
function academicJobsOnline(parsed: URL): string {
  const match = /^\/ajo\/jobs\/(\d+)/.exec(parsed.pathname)
  if (match === null) return parsed.href
  return `https://academicjobsonline.org/ajo/jobs/${match[1]!}`
}

/**
 * HigherEdJobs names a job by `JobCode` and repeats its title in a `Title`
 * parameter that changes whenever the employer edits the advert. The code is
 * the identity; the section in the path (`/faculty/`, `/admin/`) is kept, since
 * that is the address the board itself serves.
 */
function higherEdJobs(parsed: URL, host: string): string {
  const code = parsed.searchParams.get('JobCode')
  if (code === null || !/^\d+$/.test(code) || !/details\.cfm$/i.test(parsed.pathname))
    return parsed.href
  return `https://${host}${parsed.pathname}?JobCode=${code}`
}

/**
 * Indeed names a job by `jk` on `/viewjob`, and by `vjk` on a search page —
 * `/jobs?q=…&vjk=<id>` is the results list with that job open beside it. Both
 * fold to the `/viewjob` address, which is the one that opens the job alone.
 * The regional host (`ca.indeed.com`) is kept: it is the board that served it.
 */
function indeed(parsed: URL, host: string): string {
  const viewing = /^\/viewjob\/?$/i.test(parsed.pathname) ? parsed.searchParams.get('jk') : null
  const id = viewing ?? parsed.searchParams.get('vjk')
  if (id === null || !/^[0-9a-f]{8,32}$/i.test(id)) return parsed.href
  return `https://${host}/viewjob?jk=${id.toLowerCase()}`
}

/**
 * Query parameters put there by whatever the link was copied FROM, never by the
 * posting.
 *
 * Which way to be wrong decides this list. Drop a parameter that IDENTIFIES a
 * posting and every job on that board becomes the same job — the bug this list
 * replaced. Keep a tracking parameter by mistake and one warning is missed,
 * which is the direction a warning nobody asked for should fail in. So a name
 * goes in only when it identifies nothing anywhere: `utm_*` and the click ids,
 * the referral fields, and `gh_src`, which is the one a Greenhouse search
 * result adds to a link the ad itself does not have.
 *
 * NOT `vjk`, which was here and merged jobs: on Indeed's `/jobs?q=…&vjk=<id>`
 * search page `vjk` is the job open in the side pane — the posting's own key —
 * so every job viewed from one search folded to one identity. `indeed` below
 * rewrites that shape to `/viewjob?jk=<id>` instead.
 */
const TRACKING = new Set([
  'gh_src',
  'src',
  'source',
  'ref',
  'referer',
  'referrer',
  'from',
  'trk',
  'trackingid',
  'refid',
  'tk',
  'gclid',
  'fbclid',
  'msclkid',
  'igshid',
  'mc_cid',
  'mc_eid',
  'mkt_tok',
  '_hsenc',
  '_hsmi',
])

const isTracking = (name: string): boolean => {
  const key = name.toLowerCase()
  return key.startsWith('utm_') || TRACKING.has(key)
}

/**
 * A URL reduced to what identifies the posting: host without `www.`, path
 * without its trailing slash, and the query minus its tracking. The scheme
 * goes, and the fragment too unless it is a route (see `addressKey`).
 * `undefined` for anything that is not a usable address.
 *
 * THE ONE ANSWER to "are these the same posting", and it lives here because
 * three places were answering it differently. The duplicate warning compared
 * host and path; the capture filing (`web/src/lib/file-capture.ts`) compared
 * origin and path; the posting lookup (`core/posting-source.ts`) compared the
 * whole query, tracking included. So one board could warn about a job you had
 * never saved, file its page under a different application, and then fail to
 * find that page from the application it did belong to.
 *
 * THE QUERY IS KEPT, and that is the whole of this function's history. It used
 * to be dropped, on the reasoning that a query is what a copied link picks up —
 * true of `?utm_campaign=`, and false of the boards that put the job id there.
 * Measured 2026-09-11: every HigherEdJobs posting is
 * `/faculty/details.cfm?JobCode=…`, so all of them reduced to one key and the
 * form warned "you already saved this posting" about every job on the site.
 * Indeed (`/viewjob?jk=`), Taleo (`jobdetail.ftl?job=`) and a Greenhouse board
 * embedded in a company's own page (`/jobs/search?gh_jid=`) all failed the same
 * way. `core/posting-source.ts` had already learned this and says so.
 *
 * `canonicalPostingUrl` above runs first, so the boards with a known shape —
 * LinkedIn, Greenhouse, Lever, Ashby, Workday — fold to one spelling before
 * anything here compares them, and this is left with the boards nobody has
 * taught it. A scheme is added to a bare `board.test/jobs/1`, because the field
 * an application carries is one somebody typed.
 */
export function postingIdentity(raw: string): string | undefined {
  return addressKey(raw, true)
}

/** Analytics parameters, which never name a page of a listing either. */
const ANALYTICS = new Set([
  'gclid',
  'fbclid',
  'msclkid',
  'igshid',
  'mc_cid',
  'mc_eid',
  '_hsenc',
  '_hsmi',
])

/**
 * The same reduction for a page of a board's LISTING (`core/board.ts`'s
 * `pageKey`), which is a different question in two ways.
 *
 * No posting canonicalisation: a LinkedIn search page carrying `currentJobId`
 * is a list, and folding it to that one job would make every page of the search
 * the same page. And only analytics parameters go, not `TRACKING`: `from`,
 * `src` and `ref` identify nothing on a posting, but `?from=20` is how some
 * boards say "page two", and dropping it ended a read after page one.
 */
export function pageIdentity(raw: string): string | undefined {
  return addressKey(raw, false)
}

function addressKey(raw: string, posting: boolean): string | undefined {
  const text = raw.trim()
  if (!text) return undefined
  const absolute = withScheme(text)
  try {
    const canonical = posting ? canonicalPostingUrl(absolute) : absolute
    const url = new URL(canonical)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
    const host = bareHostname(url.hostname)
    const path = url.pathname.replace(/\/+$/, '')
    // Read off `search` rather than `searchParams`: this layer compiles for
    // React Native, where its `URL` carries only `get` and `has` (D26's
    // platform floor), and a key needs every parameter rather than named ones.
    //
    // Sorted, so the same posting reached with its parameters in another order
    // is the same key. Names are folded and values are not: `JobCode` and
    // `jobcode` are one parameter, and two different ids are two postings.
    const identifying = url.search
      .replace(/^\?/, '')
      .split('&')
      .filter((pair) => pair !== '')
      .map((pair) => {
        const at = pair.indexOf('=')
        return at === -1
          ? ([pair, ''] as const)
          : ([pair.slice(0, at), pair.slice(at + 1)] as const)
      })
      .filter(([name]) =>
        posting
          ? !isTracking(name)
          : !name.toLowerCase().startsWith('utm_') && !ANALYTICS.has(name.toLowerCase()),
      )
      .map(([name, value]) => `${name.toLowerCase()}=${value}`)
      .sort()
    /*
     * The fragment, kept only where it is the ADDRESS. On most sites `#apply`
     * is a scroll position and two links differing by it are one posting; on a
     * hash-routed board `#/job/123` and `#/job/456` are two jobs that used to
     * collapse into one key, so the second was reported as already saved.
     * `#/` and `#!` are the router spellings; a fragment on an empty path is
     * the only thing telling two addresses apart at all. Read from the TEXT,
     * because `hash` is not among the URL members this layer may use.
     */
    const hashAt = canonical.indexOf('#')
    const fragment = hashAt === -1 ? '' : canonical.slice(hashAt)
    const routed = /^#[/!]./.test(fragment) || (path === '' && fragment.length > 1) ? fragment : ''
    const base =
      identifying.length === 0 ? `${host}${path}` : `${host}${path}?${identifying.join('&')}`
    return `${base}${routed}`
  } catch {
    return undefined
  }
}

/**
 * The key two postings are "the same job" under.
 *
 * Canonicalising first is what makes this worth having: the same LinkedIn job
 * reached from a search, from an alert email and from a shared link is three
 * URLs with the same id buried in them, and `canonicalPostingUrl` already knows
 * how to dig it out — it was written for the capture feature and this is the
 * second caller that needed it, which is the usual sign a helper was put in the
 * right place.
 *
 * It IS `postingIdentity` now, which is the repo's one answer to "same posting
 * URL". This used to be its own reduction — keeping the scheme, `www.` and every
 * `utm_*` — so the scout's "never propose one twice" disagreed with the
 * duplicate warning and the capture filing about the same pair of links: an
 * `http://www.` spelling of a job already saved under `https://` came back as a
 * new proposal. Anything that is not an address compares as its folded text, so
 * a pipeline proposing a bare slug twice still only asks once.
 */
export function postingKey(url: string): string {
  const text = url.trim()
  return postingIdentity(text) ?? (text.split('#')[0] ?? text).toLowerCase()
}

/**
 * Has this job been seen before, under any of its spellings?
 *
 * Takes the known URLs rather than a snapshot so it stays pure and so the
 * caller decides what "known" means — which it must, because the answer differs
 * by surface: the scout dedupes against postings AND applications AND its own
 * pending proposals, and a test dedupes against a two-element array.
 */
export function isKnownPosting(known: Iterable<string>, url: string): boolean {
  const key = postingKey(url)
  for (const candidate of known) {
    if (postingKey(candidate) === key) return true
  }
  return false
}
