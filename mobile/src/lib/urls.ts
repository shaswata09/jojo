/**
 * The three things this app does to a URL, told apart.
 *
 * Four screens had grown a `hostOf` and two of them meant different things by
 * it — one stripped the scheme off a stored string, the other parsed the URL
 * and read `.hostname` — so the same posting rendered as
 * `jobs.rice.edu/postings/29411` in the Vault and `jobs.rice.edu` on the
 * record. Both readings are wanted; they just needed different names.
 *
 * THE RULES ARE NOT WRITTEN HERE ANY MORE. This file was a second copy of the
 * web's URL module and the two had drifted — `hostOrNothing` read `.host`, so
 * the phone's draft filled `[PORTAL]` with `www.jobs.rice.edu` where the web's
 * wrote `jobs.rice.edu`. The vocabulary is `@jojo/service/core/url` now, one
 * copy for both apps, and what is left here is the phone's own spelling of it:
 * the names its screens already import, `hrefOf` (which only the phone needs),
 * and the fallback the phone's `hostOf` promises its callers.
 *
 * Still leans on `new URL` throwing on garbage, through core — see
 * `polyfills.ts` for why that has to be arranged on this platform.
 */

import {
  hostOf as sharedHostOf,
  isOpenableUrl,
  normalizeUrl,
  openHref,
  pathLabel,
} from '@jojo/service/core/url'

/*
 * Three of the shared rules, under the names this app's screens import. Each is
 * documented where it is written (`service/kg/core/url.ts`):
 *
 * - `normalizeUrl` takes what people actually paste: a missing scheme is filled
 *   in rather than rejected.
 * - `openHref` is the address to open, or `undefined` — the AFFORDANCE behind
 *   the open button beside a URL field in `components/ui/Field.tsx`.
 * - `isOpenableUrl` is its strict twin, the VALIDATOR a sheet asks before it
 *   stores a link.
 */
export { isOpenableUrl, normalizeUrl, openHref }

/**
 * Something the OS can open.
 *
 * The seeded postings carry no scheme at all, and handing one of those to
 * `Linking.openURL` opens nothing.
 *
 * Phone-only, and not `normalizeUrl`: that one is for a field and answers ''
 * for nothing typed, and this is handed a stored string on its way to
 * `Linking`, untrimmed and unjudged.
 */
export const hrefOf = (url: string) => (/^https?:\/\//i.test(url) ? url : `https://${url}`)

/**
 * The stored string with its scheme and trailing slash trimmed —
 * `jobs.rice.edu/postings/29411`.
 *
 * For a list row, where the path is part of what identifies the thing you
 * saved. Never parses, so a half-typed URL survives it unchanged. The web calls
 * the same function `pathLabel`; `displayUrl` is the name this app's screens
 * already use.
 */
export const displayUrl = pathLabel

/**
 * Just the host — `stripe.com`.
 *
 * For a link that should read as a destination rather than as 180 characters
 * of tracking parameters. A URL typed by hand may not parse at all, in which
 * case the raw string is still the honest thing to show — which is the one
 * thing this adds to the shared `hostOf`: that one answers `undefined` and
 * leaves the fallback to its caller, and the caller here is every screen that
 * imports this, all wanting the same one (the web writes `hostOf(url) ?? url`
 * at each site instead).
 */
export function hostOf(url: string) {
  return sharedHostOf(url) ?? url
}

/**
 * The same, but `undefined` rather than a fallback when there is nothing to
 * parse — for a place that should say a host only when it genuinely knows one,
 * because a guess there ends up in an email.
 *
 * The shared host rule and nothing else: no `www.`, no port. It read
 * `new URL().host` and kept both, which is how the draft sheet's `[PORTAL]`
 * came to disagree with the web's; the sheet now fills its blanks through
 * `core/template.ts`, which asks the same `hostOf` directly.
 */
export function hostOrNothing(url?: string): string | undefined {
  return url ? sharedHostOf(url) : undefined
}
