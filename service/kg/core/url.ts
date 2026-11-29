/**
 * L1 — the one vocabulary for reading an address somebody typed, pasted or
 * stored, and for writing it back out so a reader recognises it.
 *
 * WHY THIS IS IN CORE. It was written three times and the copies had drifted.
 * The web app kept it in a feature folder (`components/vault/links/url.ts`),
 * the phone kept its own (`mobile/src/lib/urls.ts`), and core spelled the two
 * primitives underneath — "the host, lower-cased, without `www.`" and "add a
 * scheme if there is none" — inline at four call sites each, because core may
 * not import an app module. Measured on one saved posting,
 * `https://www.jobs.rice.edu/postings/1/`: the web's draft dialog filled
 * `[PORTAL]` with `jobs.rice.edu` and the phone's draft sheet with
 * `www.jobs.rice.edu`, from two functions that both claimed to be "the host".
 * Five functions were called `hostOf`, with three different answers for a
 * string that does not parse (`undefined`, the input, and the word 'posting').
 *
 * So the rules live here, below both apps, and each is written once:
 *
 * - `withScheme` / `normalizeUrl` — what "no scheme" means.
 * - `bareHostname` / `bareHost` — what "the same site" means when a host is
 *   COMPARED or used as a key (pacing, duplicate keys, moved boards).
 * - `hostOf` — the host as a person READS it. `undefined` when there is none,
 *   so the fallback is the caller's decision.
 * - `pathLabel` — the address with its path, for a row that names a page.
 * - `openHref` / `isOpenableUrl` — what a button may navigate to, and what a
 *   form may store.
 *
 * All of the reading is deliberately forgiving: the fields this feeds are the
 * only way a link gets into the app, and one that rejected the most common form
 * of paste would read as broken.
 *
 * NOT here, on purpose: `capture.ts`'s `exactHost` (the host exactly as the
 * page served it, `www.` kept — an in-app browser bar and "Captured from …"
 * say where a page really came from), `proposal.ts`'s address check (its scheme
 * test has no `//` so it can see `javascript:` and refuse it), and the
 * transcriptions under `web/extension`, which cannot import this package and
 * are held to it by behavioural tests instead.
 *
 * Leans on `new URL` THROWING on garbage, as `parse-posting.ts` does — see
 * `types/portable-globals.d.ts` for the members this layer may read and the
 * polyfill the phone installs to make the throw true there.
 */

/** `scheme://` at the front — the only thing that counts as "has a scheme". */
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i

/**
 * The address with a scheme in front, added only when it has none.
 *
 * Trimmed first: this reads what people type, and a pasted address arrives with
 * a space on the end more often than not. An empty string stays a bare scheme
 * (`https://`), which no parser accepts — `normalizeUrl` is the spelling for a
 * field that may be empty.
 *
 * `https` unless the caller knows better. The one caller that does is the
 * model-server endpoint field (`provider.ts`), where what is typed without a
 * scheme is `gpu.example.com:8000/v1` and such a server speaks plain http.
 */
export function withScheme(raw: string, fallback: 'https' | 'http' = 'https'): string {
  const trimmed = raw.trim()
  return HAS_SCHEME.test(trimmed) ? trimmed : `${fallback}://${trimmed}`
}

/**
 * Takes what people actually paste.
 *
 * 'jobs.rice.edu/postings' is a URL to everyone except `new URL`, so a missing
 * scheme is filled in rather than rejected — refusing the most common form of
 * paste would make the field feel broken. Nothing typed stays nothing.
 */
export function normalizeUrl(raw: string) {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  return withScheme(trimmed)
}

/**
 * One site, one spelling: lower-case, without a leading `www.`.
 *
 * For a hostname already in hand (`new URL(x).hostname`). This is the rule for
 * COMPARING hosts and keying by them — `www.higheredjobs.com` and
 * `HigherEdJobs.com` are one board to pace, one employer site, one duplicate
 * key. Only the one leading label goes; `www2.` and `jobs.` are different
 * hosts and stay.
 */
export const bareHostname = (hostname: string): string =>
  hostname.toLowerCase().replace(/^www\./, '')

/**
 * The same, read off an absolute URL — or null when the string is not one.
 *
 * Strict on purpose: no scheme is filled in, so 'nonsense' is null rather than
 * a host called `nonsense`. A caller holding something a person typed puts it
 * through `withScheme` first, or wants `hostOf`.
 *
 * Null means "did not parse" and nothing more. An address that parses and has
 * no host (`mailto:…`) answers '' as `new URL` does: `robots.ts`'s `paceHost`
 * is this function, the extension carries a transcription of it
 * (`web/extension/worker/crawl-rules.js`), and the two have to agree on every
 * input rather than on the ones somebody thought to test.
 */
export function bareHost(url: string): string | null {
  try {
    return bareHostname(new URL(url).hostname)
  } catch {
    return null
  }
}

/**
 * The URL as a URL, or null. A host with no dot in it ('notes', 'localhost') is
 * refused too: `new URL` accepts those happily and a link to one goes nowhere.
 */
export function parseUrl(raw: string) {
  try {
    const url = new URL(raw)
    if (!/^https?:$/.test(url.protocol) || !url.hostname.includes('.')) return null
    return url
  } catch {
    return null
  }
}

/**
 * The host alone — 'jobs.rice.edu' — or `undefined` when the string is not an
 * address at all.
 *
 * The ONE reading of "the host of this link" a person is shown, on both apps:
 * the application's posting link, a scout row, the `[PORTAL]` blank in a draft
 * (`template.ts`).
 *
 * `undefined` rather than the input, because the callers that show a URL want
 * to fall back to the raw string and the one that fills a `[PORTAL]`
 * placeholder in a draft must not: a blank there is visible and a half-parsed
 * one is not. Making the fallback the caller's decision is what stopped this
 * being copied a fourth time.
 *
 * Normalised first, so a posting saved the way it was typed
 * ('jobs.rice.edu/postings/29411', no scheme) resolves rather than throwing.
 */
export function hostOf(url: string): string | undefined {
  const parsed = parseUrl(normalizeUrl(url))
  return parsed ? bareHostname(parsed.hostname) : undefined
}

/**
 * The address minus the noise — scheme and trailing slash gone, path kept.
 *
 * The vault's links list shows this rather than `hostOf` because a link row's
 * subject IS the page: five rows on one host are five different documents, and
 * a list that rendered all five as 'jobs.rice.edu' would be a list of one thing
 * repeated. Everywhere else the host is the whole point, which is why this is a
 * second function and not a flag on the first.
 *
 * Never parses, so a half-typed URL survives it unchanged.
 */
export function pathLabel(url: string) {
  return url.replace(/^https?:\/\//, '').replace(/\/$/, '')
}

/**
 * A scheme that carries no `//` — `mailto:`, `tel:`, `javascript:`, `data:`.
 *
 * `.` is deliberately absent from the scheme characters, so a host with a port
 * and no scheme (`jobs.rice.edu:8080/x`) is not mistaken for one of these and
 * still normalises. Anything WITH `//` after the colon falls through to
 * `parseUrl`, which refuses the non-http schemes itself.
 */
const OPAQUE_SCHEME = /^[a-z][a-z0-9+-]*:(?!\/\/)/i

/**
 * The address to open, or `undefined` when the field holds nothing openable.
 *
 * Feeds the open button beside a URL field (`common/Field.tsx` on the web,
 * `components/ui/Field.tsx` on the phone), and every piece of it is
 * load-bearing there. `normalizeUrl` is why a link typed the way people type
 * them — `github.com/you`, no scheme — still offers to open. `parseUrl` is why
 * `javascript:alert(1)` and a bare `notes` do not: a button that navigates has
 * to refuse anything that is not http.
 *
 * `OPAQUE_SCHEME` is the case neither of those catches. `normalizeUrl` only
 * looks for `scheme://`, so it would turn `mailto:you@dept.edu` into
 * `https://mailto:you@dept.edu` — which parses perfectly, as username `mailto`
 * on host `dept.edu`, and offers to send someone to a university they never
 * mentioned.
 *
 * Deliberately the forgiving twin of `isOpenableUrl` below rather than a second
 * spelling of it. That one is a VALIDATOR: it refuses a scheme-less string so
 * a form can say "that is not a full URL" and mean it. This one is an
 * AFFORDANCE, and someone who typed `github.com/you` plainly meant a place — so
 * it normalises first and offers to go there.
 */
export function openHref(raw: string): string | undefined {
  const trimmed = raw.trim()
  if (OPAQUE_SCHEME.test(trimmed)) return undefined
  return parseUrl(normalizeUrl(trimmed))?.toString()
}

/**
 * A URL a browser can actually open, for validation.
 *
 * `new URL` alone is not the test: 'javascript:alert(1)' parses perfectly and
 * would end up behind the posting link on the application's own page.
 *
 * Strict where `openHref` is forgiving — no scheme is filled in — because this
 * decides what gets STORED, and it was written out three times saying so: in
 * the web's application form, on the phone, and nowhere shared.
 */
export function isOpenableUrl(value: string) {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

/** A stray '%' is not an escape sequence, and `decodeURIComponent` throws on it. */
function safeDecode(segment: string) {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/**
 * A title good enough to save without stopping to type one.
 *
 * The last path segment names most postings — '…/postings/statistics-tt' — so it
 * leads, with the host behind it for context. A bare host keeps just the host.
 * The guess is often clumsy, which is what row-level Edit is for.
 */
export function titleFromUrl(url: URL) {
  const host = bareHostname(url.hostname)
  const slug = url.pathname.split('/').filter(Boolean).pop()
  if (!slug) return host

  const words = safeDecode(slug)
    .replace(/\.[a-z0-9]{1,5}$/i, '')
    .replace(/[-_+]+/g, ' ')
    .trim()

  return words ? `${host} — ${words}` : host
}
