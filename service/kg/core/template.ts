/**
 * L1 — the snippet template engine: what a blank looks like, and what fills it.
 *
 * Extracted first from the web's `DraftDialog.tsx`, where it sat above the
 * dialog's own state and markup, into `web/src/components/draft/template.ts`.
 * Nothing in it renders — it is a rule about what this app is willing to guess
 * on the user's behalf, which is a policy decision and not a presentation one,
 * and the comment on `fillsFor` is the argument for it.
 *
 * WHY IT IS IN CORE NOW. That web module said where it should end up — here —
 * and the reason it gave came true first: a second front end fills the same
 * tokens from the same records. The phone's `DraftSheet.tsx` carried the same
 * four declarations inline, and the two had already drifted in the two places
 * a copy can: the phone filled `[PORTAL]` from `new URL().host`, so one
 * application drafted `jobs.rice.edu` on the web and `www.jobs.rice.edu` on
 * the phone, and it spelled "when it went in" as `submittedOn ?? appliedOn`
 * inline — the spelling `sent-on.ts` exists to have removed. Both now come
 * from one place: `hostOf` (`url.ts`) and `sentOn`.
 *
 * The concrete thing a module (rather than a component) buys: `BLANK` is a
 * regex that decides which bracketed text in someone's own writing counts as a
 * token to overwrite. It had no test while reaching it meant mounting a dialog.
 * The boundary cases that matter — "[see attached]" must NOT be treated as a
 * blank, "[YOUR NAME]" must — are assertable.
 *
 * Pure and clock-free: every date it writes comes off a record.
 */

import { shortDate } from './dates'
import type { Application, TimelineItem } from './model'
import { sentOn } from './sent-on'
import { hostOf } from './url'

/**
 * A blank in a snippet: `[NAME]`, `[YOUR NAME]`, `[LOCAL CONTEXT]`.
 *
 * Upper case with an optional space is the convention every seeded snippet
 * already follows, and it is narrow enough that a bracketed aside someone types
 * into their own draft — "[see attached]" — is not mistaken for one.
 */
export const BLANK = /\[[A-Z][A-Z0-9 '/-]*\]/g

/**
 * What the records actually know, keyed by the token that asks for it.
 *
 * Everything absent from this map stays on the page as a visible blank. That is
 * the whole design: `[NAME]` is never filled, because the store holds no
 * recruiter's name and a *plausible* one — inferred from a note, or borrowed
 * from a nearby contact link — is exactly the kind of thing that gets sent by
 * accident and addresses a search chair as the wrong person. A blank is
 * impossible to send without noticing. A confident guess is not.
 */
export function fillsFor(app?: Application, item?: TimelineItem): Record<string, string> {
  const fills: Record<string, string> = {}
  if (app) {
    fills['ROLE'] = app.role
    fills['POSITION'] = app.role
    fills['ORG'] = app.org
    fills['EMPLOYER'] = app.org
    fills['COMPANY'] = app.org
    fills['INSTITUTION'] = app.org

    // The one precedence for "when it went in", shared with Statistics and the
    // agent, which used to disagree with each other (R25).
    const sent = sentOn(app)
    if (sent) fills['DATE'] = shortDate(sent)

    // `hostOf`, and not `new URL().host`: the host a person reads, without
    // `www.` and without a port, and nothing at all when the stored string is
    // not an address — a guess here ends up in an email.
    const portal = app.url === undefined ? undefined : hostOf(app.url)
    if (portal) fills['PORTAL'] = portal
  }

  // One token, two questions. In a chase — "I submitted it on [DATE]" — it is
  // the day the application went in. In a thank-you it is the day you met, and
  // for that the item is the record that knows, not the application. Getting
  // this backwards produces a wrong date rather than a missing one, which is
  // the worse failure, so the kind decides and the application only fills in
  // for the chase.
  if (item && (item.kind === 'interview' || item.kind === 'visit' || item.kind === 'call')) {
    fills['DATE'] = shortDate(item.date)
  }

  return fills
}

export const applyFills = (body: string, fills: Record<string, string>) =>
  body.replace(BLANK, (token) => fills[token.slice(1, -1)] ?? token)

/** Every blank still in the text, in the order they first appear. */
export function blanksIn(text: string) {
  const found = text.match(BLANK) ?? []
  return { count: found.length, names: [...new Set(found)] }
}
