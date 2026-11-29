/**
 * Reading a number out of what somebody typed about money.
 *
 * ## Why parse rather than ask
 *
 * `comp` is free text — `$112k + $15k startup`, `£45,000`, `60/hr` — and nothing
 * ever read it, so the one screen that could have ranked two offers could not
 * compare them, and Statistics charted everything about a search except what it
 * paid. The obvious fix is a numeric field beside the text; the better one is
 * this, because a numeric field only helps records entered AFTER it exists. A
 * parser makes every offer already in the store comparable on the day it ships,
 * and costs the user nothing.
 *
 * ## The text stays the truth
 *
 * Nothing here is written back. `comp` is still exactly what the user typed and
 * still what every detail screen shows; this is a reading OF it, recomputed on
 * demand and shown beside it so a wrong parse is visible rather than silently
 * ranked. That is the whole reason `parseComp` returns the matched substring —
 * a figure a reader cannot trace back to the words it came from is a figure they
 * have to trust.
 *
 * ## What it deliberately does not do
 *
 * It takes the FIRST amount and ignores the rest. `$112k + $15k startup` is
 * 112,000, not 127,000: the startup package is one-off, the equity line is not
 * salary, and a parser that added everything it saw would rank a generous
 * signing bonus above a better job. Summing is a judgement about what somebody
 * values, and the app does not get to make it.
 *
 * ## A number is not an amount
 *
 * Every money signal in the pattern is optional, so the pattern alone returns
 * the first bare integer in the text and a posting that mentions a headcount, a
 * holiday allowance or a start year before the salary read the wrong number as
 * pay. An amount now has to carry a signal — a currency symbol, an ISO code, a
 * `k`/`m` multiplier, a thousands separator, or a period touching the digits —
 * and the first SIGNALLED amount wins. Text with no signal anywhere is read
 * only when it holds exactly one number, because that is `60000` typed into the
 * comp field and there is nothing there to choose wrongly between.
 */

/** How often the amount is paid, when the text says. `fortnight` is every two
 *  weeks — "biweekly" — which is how a lot of US payroll quotes a cheque. */
export type CompPeriod = 'year' | 'month' | 'fortnight' | 'week' | 'day' | 'hour'

export type ParsedComp = {
  /** The number as written, before any annualising. */
  amount: number
  /** '$', '£', '€', '¥', '₹' or a three-letter code, when one was written. A
   *  dollar with a country prefix (`A$`, `C$`, `R$`) is its code, never '$'. */
  currency?: string
  period: CompPeriod
  /** Whether the period was stated or assumed. See `annualised`. */
  periodStated: boolean
  /** Exactly the characters this was read from, so a reader can check it. */
  matched: string
}

/*
 * `円` is the yen written after the figures (`400万円`), the usual Japanese
 * order, and reads as the same unit as `¥`.
 */
const SYMBOLS: Record<string, string> = {
  $: '$',
  '£': '£',
  '€': '€',
  '¥': '¥',
  '₹': '₹',
  円: '¥',
}

/*
 * A dollar with a country prefix glued to it. Each one used to read as a bare
 * `$` — the prefix fell through both the symbol group and the three-letter
 * `before` group — so an Australian, Canadian or Brazilian offer was ranked
 * against a US one with no conversion, which `comparable()` exists to refuse.
 * Each maps to its ISO code, so `C$95,000` and `CAD 95,000` read as one unit.
 */
const PREFIXED_DOLLAR: Record<string, string> = {
  us: 'USD',
  a: 'AUD',
  au: 'AUD',
  c: 'CAD',
  ca: 'CAD',
  nz: 'NZD',
  hk: 'HKD',
  s: 'SGD',
  sg: 'SGD',
  r: 'BRL',
  mx: 'MXN',
}

/*
 * Real currency codes only. Everyday three-letter words that happen to be
 * codes too (`try`, `all`, `top`, `php`) are left out on purpose: a code is a
 * money signal, so `5 PHP devs` would otherwise read as five pesos.
 */
const CODES = new Set([
  'usd',
  'gbp',
  'eur',
  'cad',
  'aud',
  'nzd',
  'chf',
  'sek',
  'nok',
  'dkk',
  'pln',
  'czk',
  'jpy',
  'cny',
  'krw',
  'inr',
  'hkd',
  'sgd',
  'brl',
  'mxn',
  'zar',
  'ils',
  'aed',
  'myr',
  'twd',
])

/*
 * The period words, English first and then the ones the app's other languages
 * write on an offer. Without them `3.500 € pro Monat`, `2 500 € par mois` and
 * `R$ 8.000/mês` read as YEARLY figures — twelve times too low, and ranked.
 * French `an` is only read after `par`/`/`, because on its own it is the
 * English article. The CJK words (`月給` a monthly wage, `年収` a yearly income,
 * `時給` an hourly one) are the label written BEFORE the figure, which
 * `nearestPeriod` finds; `/月` and `/年` touch it.
 */
const PERIODS: { pattern: RegExp; period: CompPeriod }[] = [
  {
    pattern:
      /\b(?:per\s+)?(?:hour|hr|hourly)\b|\/\s*(?:hour|hr|h|std|heure|hora)\b|\bpro\s+stunde\b|\bpar\s+heure\b|\bpor\s+hora\b|\bstündlich|時給|\/\s*時間?/i,
    period: 'hour',
  },
  {
    pattern:
      /\b(?:per\s+)?(?:day|daily)\b|\/\s*(?:day|tag|jour|d[ií]a)\b|\bpro\s+tag\b|\bpar\s+jour\b|日給|\/\s*日/i,
    period: 'day',
  },
  {
    pattern:
      /\b(?:bi-?weekly|fortnightly|per\s+fortnight|every\s+(?:two|2)\s+weeks)\b|\/\s*fortnight\b/i,
    period: 'fortnight',
  },
  {
    pattern:
      /(?<!bi-?)\b(?:per\s+)?(?:week|wk|weekly)\b|\/\s*(?:week|wk|woche|semaine|semana)\b|\bpro\s+woche\b|\bpar\s+semaine\b|\bpor\s+semana\b|\bwöchentlich|週給|\/\s*週/i,
    period: 'week',
  },
  {
    pattern:
      /\b(?:per\s+)?(?:month|mo|monthly|pcm)\b|\/\s*(?:month|mo|monat|mois|mes|mês)(?![a-z])|\b(?:pro|im)\s+monat\b|\bmonatlich\b|\bpar\s+mois\b|\bmensuel(?:le)?\b|\b(?:al|por|cada)\s+mes\b|\bpor\s+mês|\bmensual\b|\bmensal\b|月給|月収|月額|月薪|\/\s*月/i,
    period: 'month',
  },
  {
    pattern:
      /\b(?:per\s+)?(?:year|yr|annum|annually|pa)\b|\/\s*(?:year|yr|jahr|an|año|ano)(?![a-z])|\b(?:pro|im)\s+jahr\b|\bjährlich|\bpar\s+an\b|\bannuel(?:le)?\b|\b(?:al|por)\s+año|\b(?:por|ao)\s+ano\b|\banual\b|年収|年俸|年薪|\/\s*年/i,
    period: 'year',
  },
]

/*
 * What a multiplier after the digits is worth. `k`/`m` as before, and the ones
 * the other locales write: the Indian lakh (1,00,000) and crore (1,00,00,000),
 * `LPA` — lakh per annum, the usual way an Indian offer is quoted — and the
 * Japanese/Chinese 万 (ten thousand) and 億 (a hundred million). Before these
 * `₹12 LPA` read as twelve rupees a year and `¥400万` as four hundred yen.
 * A bare `L` counts only glued to the digits (`₹12L`), because a spaced `L` is
 * as likely to be a litre or a level.
 */
const MULTIPLIER = String.raw`k\b|m\b|lpa\b|lakhs?\b|lacs?\b|crores?\b|cr\b|(?<=\d)l\b|万|億`

function multiplierOf(suffix: string | undefined): number {
  if (suffix === undefined) return 1
  const s = suffix.toLowerCase()
  if (s === 'k') return 1_000
  if (s === 'm') return 1_000_000
  if (s === '万') return 10_000
  if (s === '億') return 100_000_000
  if (s.startsWith('cr')) return 10_000_000
  return 100_000 // lakh, lac, L, LPA
}

/**
 * `112k`, `112,000`, `112 000`, `112.500`, `112.5k`.
 *
 * The thousands separator is allowed to be a comma, a space, a point or
 * nothing. The point is the only one that has to be decided rather than
 * declared, because it is also a decimal point: it separates thousands when
 * exactly three digits follow it and no `k`/`m` multiplier does, so `€112.500`
 * is a European hundred and twelve thousand five hundred while `112.5k` is
 * still a fraction of a thousand and `$60.50/hr` still has its cents. Before
 * that rule the point always won and a `€65.000` offer read as sixty-five euros
 * a year — a thousandth of the figure, ranked below every other offer on the
 * comparison screen and shown beside the text it contradicted.
 */
/*
 * Two more shapes, both of which read as a small fraction of the real figure:
 *
 * - Indian lakh grouping, `12,00,000` — pairs of digits above the thousands.
 *   The grouped alternative needs three digits after every comma, so it failed
 *   and the bare-number branch took `12`: twelve rupees a year. `(?:,\d{2})+,\d{3}`
 *   is that shape and nothing else, and it is tried after the western one so
 *   `112,000` keeps its reading.
 * - A decimal tail after a grouped amount, `€1.200,50`. The `,50` was left
 *   between the digits and `monthly`, so the period word no longer touched the
 *   amount, `nearestPeriod` then took `monthly` as the label of the number `50`,
 *   and a monthly stipend read as €1,200 a YEAR. `cents` consumes the tail so
 *   the period touches again; `readAmount` keeps it only when its separator is
 *   not the grouping one.
 */
/*
 * And the Swiss apostrophe, `CHF 120'000` (or the typographic `’`): it ended
 * the number, so a Zurich salary read as CHF 120 a year.
 */
const AMOUNT = new RegExp(
  String.raw`(?<currency>(?<![a-z])(?:us|au|a|ca|c|nz|hk|sg|s|r|mx)\$|[$£€¥₹])?\s*(?<before>[a-z]{3})?\s*(?<digits>\d{1,3}(?:[,\s.'’]\d{3})+|\d{1,2}(?:,\d{2})+,\d{3}|\d+(?:\.\d+)?)(?<cents>[.,]\d{1,2}(?!\d))?\s*(?<k>${MULTIPLIER})?\s*(?<code>[a-z]{3}\b)?`,
  'i',
)

/** `112,500`, `112 000`, `112.500`, `12,00,000`, `120'000` — the grouped form,
 *  where the separator is standing between thousands rather than in front of
 *  cents. */
const GROUPED = /^(?:\d{1,3}(?:[,\s.'’]\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})$/

/**
 * The upper end of a range straight after an amount: ` – $30`, `-30`,
 * `-$3,500`, ` to 140k`. Its own currency, separators and multiplier are
 * allowed, and nothing else — a comma ends it.
 */
const RANGE_END = new RegExp(
  String.raw`^\s*(?:-|–|—|to\b)\s*(?:(?:us|au|a|ca|c|nz|hk|sg|s|r|mx)?\$|[£€¥₹])?\s*(?<end>\d+(?:[,.\s'’]\d{3})*(?:\.\d+)?)\s*(?<k>${MULTIPLIER})?`,
  'i',
)

/**
 * A currency written AFTER the figures: `120.000,50 €`, or the `EUR` in
 * `60000-70000 EUR` that closes a range. A symbol counts only when no digit
 * follows it, or the `$` of the next amount (`Team of 12 $112k`) would label
 * the headcount. A code counts only when it is a real one (`CODES`).
 */
const CURRENCY_AFTER = /^\s*(?:(?<symbol>[$£€¥₹円])(?!\s*\d)|(?<code>[a-z]{3})\b)/i

function currencyAfter(text: string | undefined): { currency: string; length: number } | undefined {
  if (text === undefined) return undefined
  const m = CURRENCY_AFTER.exec(text)
  const symbol = m?.groups?.['symbol']
  const code = m?.groups?.['code']?.toLowerCase()
  if (m === null || (symbol === undefined && (code === undefined || !CODES.has(code))))
    return undefined
  const currency = symbol !== undefined ? SYMBOLS[symbol] : code?.toUpperCase()
  return currency === undefined ? undefined : { currency, length: m[0].length }
}

/** The same pattern across the whole text rather than stopping at the first
 *  hit. See `parseComp`: the first hit is not the first AMOUNT. */
const AMOUNT_SCAN = new RegExp(AMOUNT.source, 'gi')

/**
 * A period stated immediately after the digits.
 *
 * Anchored, and the anchor is the point. `PERIODS` is tested against the whole
 * text to LABEL an amount, which is fair once we know which number is the pay;
 * as evidence that a bare number IS pay, only the touching words count. `/hr`
 * against the 60 in `60/hr` says that 60 is a rate. `per annum` at the end of a
 * paragraph says nothing at all about the 12 in "team of 12" at the start of it.
 */
const PERIOD_AFTER = PERIODS.map((p) => new RegExp(`^\\s*(?:${p.pattern.source})`, 'i'))

/**
 * The period word closest to the amount, when none of them touches it.
 *
 * The fallback for a package written as prose — "£55,000, reviewed annually",
 * "$60, paid hourly" — where the word that labels the pay is near the money but
 * not against it.
 *
 * A period word that labels a DIFFERENT NUMBER is skipped, and that is the
 * whole difficulty. "£55,000 - £65,000, 35 hour week" is the commonest UK
 * salary format, and the nearest period word in it is the `hour` belonging to
 * the working week: taking it read a £55,000 salary as an hourly rate and
 * marked it STATED, which is the original defect with the range left in. A
 * period word preceded by digits is that number's own label, and the word after
 * one — the `week` in "35 hour week" — is part of the same phrase. Neither says
 * anything about the pay, so when both are skipped nothing is left and the
 * answer is an honest "a year, assumed".
 */
function nearestPeriod(
  source: string,
  at: number,
): { pattern: RegExp; period: CompPeriod } | undefined {
  type Hit = { entry: { pattern: RegExp; period: CompPeriod }; from: number; to: number }
  const hits: Hit[] = []
  for (const entry of PERIODS) {
    // A fresh global copy: `lastIndex` on a shared regex would make this depend
    // on what was scanned before it.
    for (const m of source.matchAll(new RegExp(entry.pattern.source, 'gi'))) {
      hits.push({ entry, from: m.index, to: m.index + m[0].length })
    }
  }
  hits.sort((a, b) => a.from - b.from)

  /** Somebody else's label: "35 hour", "4 day", "40 hrs". */
  const labelsANumber = (h: Hit) => /\d[\s-]*$/.test(source.slice(Math.max(0, h.from - 6), h.from))

  const usable: Hit[] = []
  let lastSkipped = -1
  for (const h of hits) {
    // Part of a phrase whose first word was somebody else's label — the `week`
    // in "35 hour week". Whitespace and a hyphen only; a comma or a full stop
    // ends the phrase.
    const trailing = lastSkipped >= 0 && /^[\s-]*$/.test(source.slice(lastSkipped, h.from))
    if (labelsANumber(h) || trailing) {
      lastSkipped = h.to
      continue
    }
    usable.push(h)
  }

  let best: { entry: Hit['entry']; distance: number } | undefined
  for (const h of usable) {
    const distance = Math.abs(h.from - at)
    if (best === undefined || distance < best.distance) best = { entry: h.entry, distance }
  }
  return best?.entry
}

/**
 * One candidate, and whether anything about it says the digits are MONEY.
 *
 * Every money signal in `AMOUNT` is optional — currency, code, multiplier and
 * separator are all `?` — so the pattern by itself matches any run of digits and
 * `parseComp` returned the first integer in the text. Measured against
 * posting-shaped text: `25 days holiday, salary £45,000` read as 25, `Team of 12
 * engineers. $112k base.` as 12, `2026 start date, $180,000 per annum` as 2026
 * and `Office 402, EUR 65.000 per year` as 402. A holiday count, a headcount, a
 * start year and a room number, each of them ranked as pay on the comparison
 * screen this module exists to feed.
 */
type Reading = { comp: ParsedComp; signalled: boolean }

function readAmount(hit: RegExpExecArray, source: string): Reading | undefined {
  const groups = hit.groups
  if (!groups) return undefined

  // Bracket access throughout: named groups arrive through an index signature,
  // so `noUncheckedIndexedAccess` types every one of them as possibly absent —
  // which they are, since all but `digits` are optional in the pattern.
  const raw = groups['digits']
  if (raw === undefined) return undefined

  const suffix = groups['k']?.toLowerCase()
  const separated = GROUPED.test(raw)
  /*
   * A point is a thousands separator only in the grouped form and only when no
   * multiplier follows it. Both halves of that are load-bearing: stripping
   * every point turned `$60.50/hr` into $6050 an hour, and stripping none read
   * `€65.000` as sixty-five euros. `112.500k` keeps its point for the same
   * reason `112.5k` does — the writer already said which thousands they meant.
   */
  const grouped = suffix === undefined && separated
  const whole = Number(raw.replace(grouped ? /[,\s.'’]/g : /[,\s'’]/g, ''))
  /*
   * A decimal tail counts only after the GROUPED form and only when its
   * separator differs from the grouping one: `€1.200,50` and `$1,200.50` are
   * cents, while `1,200,50` is not a decimal anything and keeps its old reading.
   */
  const cents = groups['cents']
  /*
   * And a decimal COMMA after a short ungrouped figure: `€15,50 per hour`,
   * `EUR 22,75/hour`. European hourly and daily pay is almost never grouped, so
   * the grouped-only rule read those as 15 and 22. Exactly two digits, no
   * multiplier, at most three digits before — `€3,500` is the grouped form and
   * never reaches here, and `2,50k` keeps its old reading.
   */
  const commaCents =
    cents !== undefined &&
    !separated &&
    suffix === undefined &&
    /^\d{1,3}$/.test(raw) &&
    /^,\d{2}$/.test(cents)
  const tail =
    cents !== undefined && ((grouped && !raw.includes(cents.charAt(0))) || commaCents)
      ? Number(`0.${cents.slice(1)}`)
      : 0
  const base = whole + tail
  if (!Number.isFinite(base) || base <= 0) return undefined

  const symbol = groups['currency']
  /*
   * The ISO code, which may come BEFORE the digits — `EUR 112,500` is at least
   * as common in European postings as `112,500 EUR`, and the pattern only
   * looked after them. A prefixed code was dropped, and `comparable()` reads a
   * missing currency as "same as anything", so a euro offer sat straight
   * against a dollar one on the comparison screen with nothing to say they were
   * different units.
   *
   * Whichever side holds a REAL code, not whichever side matched. Both groups
   * are `[a-z]{3}`, so both catch ordinary words: `per` in "95,000 per year"
   * fills the trailing group and `for` in "for 112,500" fills the leading one.
   * Preferring one position over the other let `per` shadow a perfectly good
   * `GBP` written first. `CODES` is the arbiter, and a word that is not a
   * currency simply leaves the field empty, as it did before.
   */
  const candidates = [groups['code'], groups['before']].map((g) => g?.toLowerCase())
  const code = candidates.find((c) => c !== undefined && CODES.has(c))

  /*
   * What follows the amount, for the "touching" period test — and two things
   * the match itself can hide it behind:
   *
   * - A trailing three-letter word that is not a currency. The pattern's
   *   `code` group takes any such word, so in `£3,000 pcm` it took `pcm`, the
   *   text after the match was empty, and a monthly figure read as yearly.
   *   The word is given back to the text after the amount.
   * - The upper half of a range. In `$25 – $30 per hour` the period follows
   *   the SECOND number, and `nearestPeriod` rightly skips a period word that
   *   labels a different number — so the range lost its period and $25 an hour
   *   was ranked as $25 a year. A period touching the end of the range belongs
   *   to both ends of it.
   */
  const trailing = groups['code']
  const giveBack =
    trailing !== undefined && !CODES.has(trailing.toLowerCase()) ? trailing.length : 0
  const rawAfter = source.slice(hit.index + hit[0].length - giveBack)
  const range = RANGE_END.exec(rawAfter)
  const rawAfterRange = range ? rawAfter.slice(range[0].length) : undefined
  /*
   * A multiplier written once, after the top of the range: `$120-140k`,
   * `£45-50k`, `₹12-15 LPA`. It belongs to both ends. Without this the low end
   * read as $120 a year — a thousandth of the offer, ranked below a $95,000 one
   * — while the unmarked `120-140k` skipped its bare low end and read as the
   * TOP of the range, so one band format came out as its bottom over a
   * thousand and the other as its top.
   *
   * Borrowed only when the low end has no multiplier and no grouping of its
   * own (`$95,000-110k` already said what it meant) and is not larger than the
   * top's digits — `50000-60k` is somebody's typo, and multiplying 50,000 by a
   * thousand would be a worse one. When it is borrowed, `matched` runs to the
   * end of the range, so the text a reader is shown contains the `k` that the
   * figure depends on.
   */
  const rangeSuffix = range?.groups?.['k']
  const rangeTop = Number((range?.groups?.['end'] ?? '').replace(/[,\s'’]/g, ''))
  const borrowed =
    suffix === undefined &&
    !separated &&
    cents === undefined &&
    rangeSuffix !== undefined &&
    Number.isFinite(rangeTop) &&
    base <= rangeTop
  const multiplierText = borrowed ? rangeSuffix : suffix
  const amount = base * multiplierOf(multiplierText)
  /*
   * A currency written after the figures, or after the end of the range, is
   * the whole range's — the same as a touching period. Without it `60000-70000
   * EUR` passed over the unmarked 60000 and read the range as its TOP end,
   * while `EUR 60000-70000` read it as its bottom, and the comparison screen
   * set the top of one range against the bottom of another. The currency is
   * stepped over for the period test, so `120.000 € per year` keeps its year.
   */
  const trailingCurrency =
    symbol === undefined && code === undefined
      ? (currencyAfter(rawAfter) ?? (range ? currencyAfter(rawAfterRange) : undefined))
      : undefined
  const skip = (text: string | undefined) => {
    const c = currencyAfter(text)
    return text === undefined || c === undefined ? text : text.slice(c.length)
  }
  const after = skip(rawAfter) ?? rawAfter
  const afterRange = skip(rawAfterRange)
  const currency = symbol
    ? (SYMBOLS[symbol] ?? PREFIXED_DOLLAR[symbol.slice(0, -1).toLowerCase()])
    : code
      ? code.toUpperCase()
      : trailingCurrency?.currency
  const touchingIn = (text: string | undefined) =>
    text === undefined ? -1 : PERIOD_AFTER.findIndex((p) => p.test(text))
  const signalled =
    symbol !== undefined ||
    code !== undefined ||
    trailingCurrency !== undefined ||
    suffix !== undefined ||
    borrowed ||
    separated ||
    touchingIn(after) !== -1 ||
    touchingIn(afterRange) !== -1

  /*
   * The period that TOUCHES the amount wins, and only then the nearest one.
   *
   * This used to be `PERIODS.find(p => p.pattern.test(source))` — the first
   * ENTRY whose pattern appears anywhere in the text. `PERIODS` is declared
   * hour → day → week → month → year, so any shorter period word anywhere in
   * the package beat the real one, and always upward: `£55,000 per annum,
   * 35 hour week` read as £55,000 an HOUR, `$120,000/year (approx $57.69/hour)`
   * the same, and `$95,000/yr, 4 day week` as a daily rate. On the comparison
   * screen an annual salary then stood against its hourly reading — off by a
   * factor of two thousand — and `periodStated` said it was certain.
   *
   * `PERIOD_AFTER` is the same set anchored to the start of what follows the
   * digits, which is exactly "the word attached to this number".
   */
  const direct = touchingIn(after)
  const touching = direct !== -1 ? direct : touchingIn(afterRange)
  /*
   * `LPA` is "lakh per annum": the multiplier states the period itself, and
   * nothing after it has to.
   */
  const perAnnum = multiplierText?.toLowerCase() === 'lpa'
  const stated = perAnnum
    ? PERIODS.find((p) => p.period === 'year')
    : touching === -1
      ? nearestPeriod(source, hit.index)
      : PERIODS[touching]

  return {
    signalled,
    comp: {
      amount,
      ...(currency === undefined ? {} : { currency }),
      /*
       * A year when nothing says otherwise, and `periodStated` is how the caller
       * knows the difference. Salaries are quoted annually far more often than
       * not, so assuming a year is right almost always — but a $60 that meant an
       * hourly rate would be ranked below a $45,000, and the flag is what lets a
       * comparison mark the guess rather than bury it.
       */
      period: stated?.period ?? 'year',
      periodStated: stated !== undefined,
      matched: borrowed
        ? source
            .slice(hit.index, hit.index + hit[0].length - giveBack + (range?.[0].length ?? 0))
            .trim()
        : hit[0].trim(),
    },
  }
}

/**
 * The first amount in the text, or `undefined` when there is none to find.
 *
 * First AMOUNT, not first number: a candidate that carries no money signal at
 * all is passed over while a later signalled one is read, which is what keeps
 * `Team of 12 engineers. $112k base.` at 112,000 rather than 12. See `Reading`
 * for the four texts that measured it.
 *
 * `undefined` rather than zero, and every caller has to handle it: an offer
 * whose package was described in words has not been read, and a comparison that
 * showed it as nothing would rank a real job last.
 */
export function parseComp(text: string): ParsedComp | undefined {
  const source = text.trim()
  if (!source) return undefined

  // `AMOUNT_SCAN` carries `g`, so it carries `lastIndex`, and the loop below
  // returns out of the middle of a scan. Without this reset the next call to a
  // module-level regex starts halfway through a different string.
  AMOUNT_SCAN.lastIndex = 0

  let bare: ParsedComp | undefined
  let bareCount = 0
  for (let hit = AMOUNT_SCAN.exec(source); hit !== null; hit = AMOUNT_SCAN.exec(source)) {
    const reading = readAmount(hit, source)
    if (reading === undefined) continue
    if (reading.signalled) return reading.comp
    bareCount += 1
    if (bareCount === 1) bare = reading.comp
  }

  /*
   * Nothing in the text said money. One bare number is still read: `60000` is
   * what somebody types straight into the comp field, there is nothing for the
   * choice to get wrong, and `matched` shows the reader exactly which
   * characters were taken. Several bare numbers is a different thing — picking
   * one of them is a guess no reader can audit, and this module refuses rather
   * than guesses, the same way it refuses `competitive`.
   */
  return bareCount === 1 ? bare : undefined
}

/** Hours, days and so on in a working year. Stated here so a caller can say so. */
export const PER_YEAR: Record<CompPeriod, number> = {
  year: 1,
  month: 12,
  fortnight: 26,
  week: 52,
  day: 260,
  hour: 2080,
}

/**
 * The amount as a yearly figure, for putting two offers on one axis.
 *
 * The multipliers above are conventions, not facts — 2080 hours is 40 a week
 * for 52 weeks with no holiday — so anything annualised from a stated
 * non-yearly period is a derived number and a comparison has to label it.
 */
export const annualised = (parsed: ParsedComp): number => parsed.amount * PER_YEAR[parsed.period]

/**
 * Whether two parsed amounts can honestly be put side by side.
 *
 * Currencies are NOT converted. There is no exchange rate in this app and there
 * should not be one: a rate needs a network call and a date, and a comparison
 * that quietly used last Tuesday's is worse than one that admits it cannot
 * compare. Two offers in different currencies are shown with both figures and
 * no ranking.
 *
 * Strict equality, an unmarked amount included. A missing currency used to
 * match ANY currency, which is not transitive: `95,000` matched both `$112k`
 * and `£90k` while those two did not match each other, and both comparison
 * screens check every offer against the FIRST one only — so `['95,000',
 * '$112k', '£90k']` was ranked, with the dollar figure marked best over the
 * pound one. As an equivalence relation, "every offer comparable with the
 * first" means "every pair comparable", which is what those screens assume.
 */
export function comparable(a: ParsedComp, b: ParsedComp): boolean {
  return unitOf(a.currency) === unitOf(b.currency)
}

/*
 * A symbol that names exactly one currency is that currency's code, so
 * `€60.000` and `55.000 EUR` are one unit — the reading `PREFIXED_DOLLAR`
 * already gives `C$` and `CAD`. Bare `$` and `¥` stay as they are: each names
 * several currencies (USD, CAD, AUD…; JPY, CNY), and reading them as one would
 * rank a yuan offer against a yen one. `currency` itself keeps the symbol as
 * written; only the comparison canonicalises.
 */
const ONE_CURRENCY_SYMBOL: Readonly<Record<string, string>> = { '€': 'EUR', '£': 'GBP', '₹': 'INR' }
const unitOf = (currency: string | undefined) =>
  currency === undefined ? undefined : (ONE_CURRENCY_SYMBOL[currency] ?? currency)

/**
 * Whether a set of offers can be ranked at all: at least two, and every
 * currency the same — all naming one, or none naming any. Prefer this to
 * pairwise checks at a call site; it is the one rule both screens need.
 */
export function rankable(parsed: readonly ParsedComp[]): boolean {
  if (parsed.length < 2) return false
  const first = parsed[0]
  return first !== undefined && parsed.every((p) => comparable(p, first))
}
