/**
 * Everything the Statistics page reports — counted from the store, not invented.
 *
 * This module used to hold the SHAPE of a made-up 37-application search,
 * projected onto however many records you actually had. That projection is what
 * made a single Draft application report an offer: each funnel step was floored
 * at one, so `applied = 1` filled all five rows and the page told a first-run
 * user they had already been interviewed and hired — beside an Outcomes panel
 * correctly saying "Offer 0" and a board showing one draft.
 *
 * A `Sample` chip could never fix that, because the denominator underneath it
 * was the user's real total: "Offer rate 2.7% · 1 of 1 reached an offer"
 * contradicted itself before it contradicted anything else on the page.
 *
 * So nothing here invents a count any more. The only literals left are the
 * TYPICAL benchmarks below, and every one of them reaches the screen behind the
 * word "typical" — a second figure to compare against, never the user's own.
 */

/*
 * These four came in through `@/data/seed` and `@/data/timeline` for as long as
 * this file sat in `src/data` — but the fixtures never owned any of them. Every
 * one was already a re-export of the module beside this one, so the edge went
 * core -> data -> core and only looked like a dependency on the demo dataset.
 * Spelling it at the source is what let this file move down into `core`, where
 * the layer guard bans importing anything else at all.
 */
import type { Application, Offer, Outcome, RoleTag, Stage, StageDates, TimelineItem } from './model'
import { ROLES } from './model'
import { roleVocabulary } from './model-profile'
import { daysBetween } from './dates'
import { sentOn } from './sent-on'

/**
 * A typical search, for the comparison figure beside each real one.
 *
 * Deliberately round. The old page printed a fabricated offer rate as "2.7%",
 * and a made-up number carrying a decimal place is a made-up number wearing a
 * lab coat — precision is the one thing it has not got.
 */
export const TYPICAL = {
  responseRate: 38,
  interviewRate: 11,
  offerRate: 3,
  replyDays: 18,
  /** Share of records that have left Draft. */
  sentShare: 90,
  /** Share of applications that came through a referral. */
  referralShare: 20,
  /** Share of open follow-ups that are not yet late. */
  followUpsOnTime: 90,
  /** Share of live applications touched inside `STALE_DAYS`. */
  keptMoving: 70,
} as const

/** After a fortnight with no activity, an application has gone quiet. */
const STALE_DAYS = 14

/* ------------------------------ how far it got ---------------------------- */

/**
 * The rank a record has to reach to be counted at each funnel step.
 *
 * The store keeps only the CURRENT stage, so this reads how far a record can be
 * *shown* to have got: its stage, plus the dates it carries. A closed
 * application counts as far as the stages it has dates for (the board stamps
 * each one on the way through) or its `firstReplyOn` — anything further was
 * never recorded, and guessing it back is how the old funnel came to disagree
 * with the board.
 *
 * Under-counting is the safe direction: this can never claim more than the
 * board shows, which is the whole point.
 */
export const REACH = {
  draft: 0,
  sent: 1,
  replied: 2,
  screen: 3,
  interview: 4,
  offer: 5,
} as const

/**
 * What `reachedOf` reads, spelled `| undefined` so a record as a write leaves
 * it (and `stage-dates.ts`'s narrower shape) can be asked too.
 */
export type Reachable = {
  readonly stage: Stage
  readonly outcome?: Outcome | undefined
  readonly offer?: Offer | undefined
  readonly stageDates?: StageDates | undefined
  readonly firstReplyOn?: string | undefined
  readonly submittedOn?: string | undefined
  readonly appliedOn?: string | undefined
}

export function reachedOf(a: Reachable): number {
  // `declined` and `accepted` both mean an offer existed, so a closed record
  // still counts at the end of the funnel — that is what happened to it. So
  // does a kept offer or a dated Offer stage: a board move from Offer to
  // Closed records no outcome, and without these the offer fell out of the
  // offer rate and the record banded as Withdrawn. The date counts on a
  // closed record only, for the reason the Interview and Screen dates below
  // do: a card dragged back out of Offer keeps the date it left behind, and
  // the board no longer shows that record as an offer.
  if (
    a.stage === 'offer' ||
    a.outcome === 'accepted' ||
    a.outcome === 'declined' ||
    a.offer !== undefined ||
    (a.stage === 'closed' && a.stageDates?.offer !== undefined)
  )
    return REACH.offer
  // A closed record is read the way its own panel reads it (`stagesToDate`):
  // a dated Interview or Screen is a stage it went through before it ended.
  // Open records are read by their stage alone, because a date there can be
  // left behind by a card dragged back after a mis-drop.
  const closed = a.stage === 'closed'
  if (a.stage === 'interview' || (closed && a.stageDates?.interview !== undefined))
    return REACH.interview
  if (a.stage === 'screen' || (closed && a.stageDates?.screen !== undefined)) return REACH.screen
  if (a.firstReplyOn) return REACH.replied
  if (a.stage === 'submitted' || a.stage === 'closed' || a.submittedOn || a.appliedOn)
    return REACH.sent
  return REACH.draft
}

/* --------------------------------- helpers -------------------------------- */

/** Rounded the way the funnel panel rounds, so the two can never disagree. */
const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : 0)

/** Null rather than zero: "no follow-ups at all" is not "0% on time". */
const shareOrNull = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : null)

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/* ---------------------------------- funnel -------------------------------- */

export type FunnelStep = { stage: string; count: number }

/** In order. A record counts at step `i` when it reached rank `i + 1`. */
export const FUNNEL_STEPS = ['Applied', 'Replied', 'Screening call', 'Interview', 'Offer'] as const

/**
 * Counted as nested subsets of one another, so the funnel can only ever narrow
 * — no clamping needed, and no step can round itself into existence.
 */
function funnelFor(all: readonly Application[]): FunnelStep[] {
  const reached = all.map(reachedOf)
  return FUNNEL_STEPS.map((stage, i) => ({
    stage,
    count: reached.filter((r) => r >= i + 1).length,
  }))
}

/* ---------------------------------- KPIs ---------------------------------- */

/** Which headline figure a tile is, so an app can say it in its own language. */
export type KpiId = 'response' | 'interview' | 'offer' | 'reply'

export type Kpi = {
  id: KpiId
  /** The figures the sentences are made of (`domain-text.ts` renders them). */
  facts: { count: number; of: number; typical: number; median: number | null }
  label: string
  /** '—' when the store cannot support the figure. Never a guess. */
  value: string
  note: string
  /** The same figure for a typical search, always rendered as such. */
  typical: string
}

/** Every reply whose gap can actually be measured — both dates present. */
export function replyGaps(all: readonly Application[]): number[] {
  return all
    .map((a) => {
      // One precedence for every reader; see `sent-on.ts`.
      const sent = sentOn(a)
      return sent && a.firstReplyOn ? daysBetween(sent, a.firstReplyOn) : null
    })
    .filter((n): n is number => n !== null && n >= 0)
    .sort((a, b) => a - b)
}

/**
 * The count at a funnel step, 0 for a step that is not there.
 *
 * `funnel[0].count` was written directly at four sites, and it was correct —
 * `funnelFor` maps over the five `FUNNEL_STEPS`, so all five always exist. It
 * only became a compile error when this file moved out of the web app and under
 * `noUncheckedIndexedAccess` with the rest of `kg`. Spelling the fallback once
 * beats four `?? 0`s, and 0 is the right answer anyway: every one of these is a
 * numerator or a denominator, and a step that does not exist has not been
 * reached by anybody.
 */
const countAt = (funnel: FunnelStep[], step: number) => funnel[step]?.count ?? 0

/**
 * The middle of a SORTED list of days, or null for an empty one.
 *
 * Both halves pulled out as locals so the middle two elements are read once and
 * are provably present: the empty case is handled first, and past that guard
 * `mid` and `mid - 1` are both in range. The ternary this replaced indexed the
 * array three times inside its own branches, which no checker can follow.
 *
 * Exported because the recommendation "these four have been silent longer than
 * your usual reply" needs the same number the KPI tile prints, and two
 * definitions of a median are two numbers that eventually disagree on one
 * screen.
 */
export function medianOf(sorted: readonly number[]): number | null {
  if (sorted.length === 0) return null
  const mid = Math.floor(sorted.length / 2)
  const hi = sorted[mid] ?? 0
  const lo = sorted[mid - 1] ?? hi
  return sorted.length % 2 === 1 ? hi : Math.round((lo + hi) / 2)
}

function kpisFor(all: readonly Application[], funnel: FunnelStep[]): Kpi[] {
  const sent = countAt(funnel, 0)
  const gaps = replyGaps(all)
  const median = medianOf(gaps)

  // The headline and the caption under it are now the same division, so a tile
  // can no longer read "11%" above "1 of 12".
  const rate = (id: KpiId, label: string, step: number, verb: string, typical: number): Kpi => ({
    id,
    facts: { count: countAt(funnel, step), of: sent, typical, median: null },
    label,
    value: `${pct(countAt(funnel, step), sent)}%`,
    note: `${countAt(funnel, step)} of ${sent} ${verb}`,
    typical: `${typical}% typical`,
  })

  return [
    rate('response', 'Response rate', 1, 'replied', TYPICAL.responseRate),
    rate('interview', 'Interview rate', 3, 'reached an interview', TYPICAL.interviewRate),
    rate('offer', 'Offer rate', 4, 'reached an offer', TYPICAL.offerRate),
    {
      id: 'reply',
      facts: { count: gaps.length, of: sent, typical: TYPICAL.replyDays, median },
      label: 'Median reply time',
      value: median === null ? '—' : plural(median, 'day', 'days'),
      note:
        median === null
          ? 'no reply yet with both dates recorded'
          : `across ${plural(gaps.length, 'reply', 'replies')}`,
      typical: `${TYPICAL.replyDays} days typical`,
    },
  ]
}

/* -------------------------------- outcomes -------------------------------- */

/**
 * One band of the outcomes panel — a label and how many sent applications are
 * in it.
 *
 * Named `OutcomeBand`, not `Outcome`. `Outcome` is already a type in this
 * directory: the five-value union on a record (`rejected`, `withdrawn`,
 * `accepted`, `declined`, `ghosted`) declared in `kg/core/model.ts` (and, while
 * this file sat in `src/data`, re-exported by its sibling `seed.ts`). Two
 * unrelated types under one name in one folder is a mis-import the compiler
 * cannot help with, because both are plausible in an outcomes function's
 * signature. It pairs with `OUTCOME_BANDS`
 * below, which is where the labels come from.
 */
export type OutcomeBand = { label: string; count: number }

/**
 * A partition of everything that has been SENT.
 *
 * It used to partition every record, drafts included, so that the panel's total
 * matched the board's. That is what put two offer percentages on one screen:
 * the headline read "Offer rate 11% · 1 of 9 reached an offer" and the band
 * eleven inches below it read "Offer 1 8%", because one divided by the nine
 * sent and the other by all twelve records. Both were labelled and both were
 * arithmetically right, which is exactly what made it unarguable and unusable —
 * a reader cannot tell a second measurement from a contradiction.
 *
 * Sent is the denominator that had to survive, because every other rate on the
 * page already uses it. It is also the truer reading of the word: a draft has
 * not had an outcome, it has not been anywhere. The old partition had to file
 * one under 'In progress', which claimed something was in train with an
 * employer who has never seen it.
 *
 * The bands now sum to the funnel's first step rather than to the board, and
 * 'Offer' is the same set as the funnel's last step — so the three statements
 * of that one number cross-foot instead of merely coexisting. The count the
 * board shows is still on the page: the panel heading says how many of the
 * store's records these are.
 */
export const OUTCOME_BANDS = ['In progress', 'Offer', 'Rejected', 'Withdrawn', 'No reply'] as const

/** Only what has gone out. Anything still in draft has no outcome to band. */
export function outcomesFor(all: readonly Application[]): OutcomeBand[] {
  const sent = all.filter((a) => reachedOf(a) >= REACH.sent)
  return OUTCOME_BANDS.map((label) => ({
    label,
    count: sent.filter((a) => bandOf(a) === label).length,
  }))
}

function bandOf(a: Application): (typeof OUTCOME_BANDS)[number] {
  // Offer first, or a live offer would be swept into "In progress" and the
  // panel would disagree with the funnel step beside it.
  // The same test as the funnel's last step, so the two always cross-foot.
  if (reachedOf(a) >= REACH.offer) return 'Offer'
  if (a.stage !== 'closed') return 'In progress'
  if (a.outcome === 'rejected') return 'Rejected'
  if (a.outcome === 'ghosted') return 'No reply'
  // A record closed before the app started recording outcomes reads as
  // withdrawn — the same fallback the detail page settles on.
  return 'Withdrawn'
}

/* --------------------------------- by role -------------------------------- */

export type RoleRow = {
  role: RoleTag
  applied: number
  responded: number
  interviews: number
  offers: number
}

/**
 * Only the roles something has actually been sent for. A row of zeros under a
 * role the user has never applied for is data the page invented for itself.
 *
 * Every column is the same per-record test the funnel uses, so the rows
 * cross-foot against it exactly rather than approximately.
 */
function rolesFor(all: readonly Application[]): RoleRow[] {
  const sent = all.filter((a) => reachedOf(a) >= REACH.sent)
  /*
   * The default roles first, in their usual order, then any other tag in use
   * — role tags are free text, edited in Profile. Iterating `ROLES` alone
   * dropped every application under a custom tag: two "Data Scientist"
   * interviews vanished from this table while the funnel above counted them,
   * so the rows no longer cross-footed.
   */
  return roleVocabulary(ROLES, sent)
    .filter((role) => sent.some((a) => a.roleTag === role))
    .map((role) => {
      const rows = sent.filter((a) => a.roleTag === role)
      const at = (rank: number) => rows.filter((a) => reachedOf(a) >= rank).length
      return {
        role,
        applied: rows.length,
        responded: at(REACH.replied),
        interviews: at(REACH.interview),
        offers: at(REACH.offer),
      }
    })
}

/* --------------------------------- surface -------------------------------- */

export type Stats = {
  /**
   * How many records have actually gone out. Every rate's denominator, the
   * outcome bands' included — that is the whole point of there being one.
   */
  sent: number
  funnel: FunnelStep[]
  kpis: Kpi[]
  /** Bands over the sent records only. Sums to `sent`, not to `all.length`. */
  outcomes: OutcomeBand[]
  roles: RoleRow[]
}

/** One call site, so the panels cannot drift apart. */
export function statsFor(all: readonly Application[]): Stats {
  const funnel = funnelFor(all)
  return {
    sent: countAt(funnel, 0),
    funnel,
    kpis: kpisFor(all, funnel),
    outcomes: outcomesFor(all),
    roles: rolesFor(all),
  }
}

/* ------------------------------ search health ----------------------------- */

/**
 * One axis of the radar and the suggestion that falls out of it.
 *
 * `score` is the user's, counted; `target` is the typical search, invented and
 * labelled. The gap decides the ORDER of the suggestions and nothing else — it
 * used to be printed as a red `-46` chip beside every axis, which handed a
 * person looking for something to do next a report card on a process that is
 * demoralising enough already.
 */
/** Which radar axis, so an app can say it in its own language. */
export type HealthAxisId =
  'sent' | 'replies' | 'interviews' | 'referrals' | 'followUps' | 'keptMoving'

/**
 * The counts every axis's sentences are made of — the same object on each
 * axis, since they are all one search. `advice-text.ts` renders them.
 */
export type HealthFacts = {
  readonly total: number
  readonly sent: number
  readonly drafts: number
  readonly replied: number
  readonly interviewed: number
  readonly referred: number
  /** Open follow-ups, and how many of them are late. */
  readonly open: number
  readonly late: number
  /** Sent and not closed, and how many of those have gone quiet. */
  readonly live: number
  readonly stale: number
}

export type HealthAxis = {
  id: HealthAxisId
  facts: HealthFacts
  axis: string
  /** 0–100, counted from the store. Null when there is nothing to count. */
  score: number | null
  target: number
  /** What the score is a share of, so it is never a bare number. */
  basis: string
  suggestion: string
}

/**
 * The suggestions used to be six fixed strings that never consulted anything:
 * "Three follow-ups are overdue", "One referral so far", "The teaching
 * statement is a month old", "before the UH campus visit". On a store the user
 * had just cleared, every one of them described somebody else's job search —
 * naming a record that no longer existed and a count the panel above it
 * contradicted. Each line below is either counted here or carries no count at
 * all.
 *
 * There is deliberately no "Materials" axis any more. Its old suggestion named
 * a teaching statement nobody had uploaded, and the only honest version of it —
 * the share of applications with a Vault record pointing at them — reads 0 of 9
 * on a store whose Vault is full, because files cannot be linked to an
 * application at all yet. An axis that can only say one thing is not a
 * diagnosis.
 */
export function searchHealthFor(input: {
  applications: readonly Application[]
  timeline: readonly TimelineItem[]
  /**
   * Passed in, not read from a constant. "Late" is the one axis below that
   * depends on the day it is asked on, and it was measured against the
   * fixtures' pinned October — so every open follow-up counted as late forever
   * once the calendar passed it, and the panel reported a search falling apart
   * on a store nobody had touched.
   */
  today: string
}): HealthAxis[] {
  const { applications, timeline, today } = input
  const total = applications.length
  const sent = applications.filter((a) => reachedOf(a) >= REACH.sent)
  const replied = sent.filter((a) => reachedOf(a) >= REACH.replied).length
  const interviewed = sent.filter((a) => reachedOf(a) >= REACH.interview).length
  const referred = applications.filter((a) => a.source === 'Referral').length
  const drafts = total - sent.length

  const openFollowUps = timeline.filter((i) => i.kind === 'follow-up' && !i.completedOn)
  const late = openFollowUps.filter((i) => i.date < today).length

  // Only the ones still live can go quiet — a closed application is meant to
  // sit still, and counting it as neglected would be a reproach for finishing.
  const live = sent.filter((a) => a.stage !== 'closed')
  const stale = live.filter((a) => a.daysAgo > STALE_DAYS).length

  const facts: HealthFacts = {
    total,
    sent: sent.length,
    drafts,
    replied,
    interviewed,
    referred,
    open: openFollowUps.length,
    late,
    live: live.length,
    stale,
  }

  return [
    {
      id: 'sent',
      facts,
      axis: 'Sent',
      score: shareOrNull(sent.length, total),
      target: TYPICAL.sentShare,
      basis: `${sent.length} of ${total} out of draft`,
      suggestion:
        drafts === 0
          ? 'Nothing is sitting in draft. Worth protecting the care in each one rather than adding more.'
          : `${plural(drafts, 'application is', 'applications are')} still in draft. A draft does nothing until it goes out, and the one closest to done is the cheapest to finish.`,
    },
    {
      id: 'replies',
      facts,
      axis: 'Replies',
      score: shareOrNull(replied, sent.length),
      target: TYPICAL.responseRate,
      basis: `${replied} of ${sent.length} replied`,
      /*
       * Three of these six suggestions used to be constants — the same sentence
       * whether the reply rate was 4% or 40%, which makes them advice about job
       * hunting rather than about this search. Each now leads with what the
       * count actually is and keeps the general line only as the second half,
       * where it belongs.
       */
      suggestion:
        sent.length === 0
          ? 'Nothing has gone out yet, so there is nothing to measure a reply against.'
          : replied === 0
            ? `None of the ${plural(sent.length, 'application', 'applications')} sent has had a reply. That is the step to work on before sending more — tailoring the opening paragraph to each posting moves it more than anything else.`
            : replied === sent.length
              ? 'Every application sent has had a reply. Whatever the opening paragraph is doing, keep doing it.'
              : `${replied} of ${sent.length} came back. Tailoring the opening paragraph to each posting moves this more than anything else.`,
    },
    {
      id: 'interviews',
      facts,
      axis: 'Interviews',
      score: shareOrNull(interviewed, sent.length),
      target: TYPICAL.interviewRate,
      basis: `${interviewed} of ${sent.length} reached an interview`,
      suggestion:
        replied === 0
          ? 'No reply has arrived yet, so nothing has had the chance to stall before a call.'
          : interviewed === 0
            ? `${plural(replied, 'reply has', 'replies have')} arrived and none has become a call. That gap is usually the fit not being obvious in the first paragraph.`
            : `${interviewed} of the ${plural(replied, 'reply', 'replies')} became a call. Replies that stall before one usually mean the fit is not obvious early enough.`,
    },
    {
      id: 'referrals',
      facts,
      axis: 'Referrals',
      score: shareOrNull(referred, total),
      target: TYPICAL.referralShare,
      basis: `${referred} of ${total} came through a referral`,
      suggestion:
        referred === 0
          ? 'None of these came through an introduction. A referred application is several times likelier to get a reply, so one is worth several cold sends.'
          : `${referred} of ${total} came through an introduction. It is the highest-yield thing on this list, and the one that scales worst — which is why it is worth asking before the next cold send rather than after.`,
    },
    {
      id: 'followUps',
      facts,
      axis: 'Follow-ups',
      score: shareOrNull(openFollowUps.length - late, openFollowUps.length),
      target: TYPICAL.followUpsOnTime,
      basis:
        openFollowUps.length === 0
          ? 'nothing open'
          : `${late} of ${openFollowUps.length} open follow-ups are late`,
      suggestion:
        late === 0
          ? 'Nothing is late. A chase a week or so after sending is usually the one that lands.'
          : `${plural(late, 'follow-up is', 'follow-ups are')} overdue. Clearing those usually pays off faster than applying somewhere new.`,
    },
    {
      id: 'keptMoving',
      facts,
      axis: 'Kept moving',
      score: shareOrNull(live.length - stale, live.length),
      target: TYPICAL.keptMoving,
      basis:
        live.length === 0
          ? 'nothing live'
          : `${live.length - stale} of ${live.length} touched in the last fortnight`,
      suggestion:
        stale === 0
          ? 'Nothing has gone quiet. Recording what happened as it happens is what keeps this honest.'
          : `${plural(stale, 'live application has', 'live applications have')} had no activity in a fortnight. A short nudge costs less than starting somewhere new.`,
    },
  ]
}
