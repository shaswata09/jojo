import { intlLocale } from '@jojo/service/core/intl-locale'
import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { Trans, useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Panel } from '@/components/common/Panel'
import { WEEKDAYS, buildMonth, stepMonth } from '@jojo/service/core/calendar'
import { isoOf, partsOf } from '@jojo/service/core/dates'
import { useApplications } from '@jojo/service/react/use-applications'
import { useTimeline } from '@jojo/service/react/use-timeline'
import { useDialogs } from '@/lib/dialogs-context'
import { applicationsPath, calendarPath, formatSort, vaultPath } from '@/lib/links'
import { KIND_ICON, MARK_DOT, MARK_TEXT, markOf } from '@/lib/timeline-visuals'
import type { Mark } from '@/lib/timeline-visuals'
import { TODAY as TODAY_ISO, TODAY_PARTS } from '@/lib/today'
import { cn } from '@/lib/utils'
import { useDomain } from '@/i18n/domain'

/**
 * What a day is marked with — the Calendar route's marks, off the shared rule,
 * so the two grids cannot disagree about the same date.
 *
 * This panel was the last place still reading the seed's `TimelineItem.urgency`,
 * a priority somebody typed in by hand. It painted Oct 15 — three days out —
 * overdue red while the week strip 200px below called Oct 12 amber, and it kept
 * a ticked-off reminder's red dot under a toast that said the thing was off the
 * dashboard. It then carried its own copy of the replacement rule, which is the
 * same failure one step later; `markOf` is imported now.
 *
 * Only `done` is local, and it differs from the calendar's on purpose: the dot
 * goes hollow the same way, but a finished item on a dashboard reads grey
 * rather than green — nothing here is a reward for having done it.
 */
const DAY_DOT: Record<Mark, string> = {
  ...MARK_DOT,
  done: 'border border-text-3 bg-transparent',
}

const DAY_TEXT: Record<Mark, string> = {
  ...MARK_TEXT,
  done: 'text-text-3',
}

/** An ISO date in the shape the calendar route reads it. */
const partsAsParams = (iso: string) => {
  const { y, m, d } = partsOf(iso)
  return { y, m, d }
}

/**
 * Counters and a month at a glance, stacked in one card.
 *
 * The counters were four square tiles with a vertically-centred numeral, which
 * left a large void in each and pushed the whole block to ~200px tall for four
 * numbers. Baseline-aligned figure + label costs a third of the height, and the
 * space it frees pays for something that actually carries information.
 *
 * The month is a picker rather than a read-only grid: the dots said a day held
 * something without ever saying what, so the only way to find out was to leave
 * the dashboard. Selecting a day now lists it beside the month.
 */

export function GlancePanel() {
  const { t, i18n } = useTranslation('dashboard')
  const lang = i18n.language
  // Day names come from the reader's locale rather than from the English
  // tables in `core/calendar`; the month heading from `domain.monthYearParts`.
  const dayName = (year: number, month: number, day: number) =>
    new Intl.DateTimeFormat(intlLocale(lang), { month: 'long', day: 'numeric' }).format(
      new Date(year, month - 1, day),
    )
  // From the catalog, not `Intl` directly: CLDR has no narrow weekdays for
  // Urdu and the browser answers in Latin letters (M T W…). `weekdayNarrow` is
  // CLDR's form where it exists and the language's short day name where not.
  const domain = useDomain()
  const narrowWeekdays = useMemo(
    () => WEEKDAYS.map((_, i) => domain.weekdayNarrow(i)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the language is what `domain` reads; a switch must re-run this
    [domain, lang],
  )
  const { all, stageCounts } = useApplications()
  const { all: items, forMonth, overdue } = useTimeline()
  const { open } = useDialogs()

  /*
   * The pin, sampled once per render.
   *
   * `TODAY` and `TODAY_PARTS` are live bindings — `@/lib/today` reassigns both
   * at the local midnight — so anything derived from them at MODULE scope froze
   * on the day this file was first imported. This panel had two such
   * derivations, and both were measured a day out on a session opened at 23:50
   * and read at 00:10 (fake timers, 20 minutes advanced): the month button's
   * tooltip named yesterday, and the "Done today" counter went on counting
   * yesterday's ticks while the store filed new ones under the new day.
   *
   * Locals rather than the imports directly, because an outer-scope binding is
   * not a valid `useMemo` dependency — naming them here is what lets the memos
   * below say, truthfully, which day they were computed for.
   */
  const today = TODAY_ISO
  const todayParts = TODAY_PARTS

  /*
   * The month on screen and the day selected in it start on today and are the
   * user's after that. Deliberately NOT re-derived at the turn: these are
   * cursor positions, and moving somebody's selection out from under them at
   * midnight is worse than a stale one. `goTo` reads the live parts at click
   * time, so the Today button always lands on the real today.
   */
  const [view, setView] = useState<{ year: number; month: number }>({
    year: todayParts.year,
    month: todayParts.month,
  })
  const month = useMemo(() => buildMonth(view.year, view.month, todayParts), [view, todayParts])
  const [selected, setSelected] = useState<number>(todayParts.day)

  /**
   * Paging keeps the day you were looking at, so stepping through months
   * compares like with like. Clamped to the new month's length — otherwise
   * paging off the 31st into a 30-day month selects a day that does not exist
   * and the agenda goes permanently blank. Returning to the current month
   * snaps back to today.
   */
  const goTo = useCallback((next: { year: number; month: number }) => {
    setView(next)
    setSelected((day) =>
      next.year === TODAY_PARTS.year && next.month === TODAY_PARTS.month
        ? TODAY_PARTS.day
        : Math.min(day, buildMonth(next.year, next.month).days),
    )
  }, [])

  const isCurrentMonth = view.year === todayParts.year && view.month === todayParts.month

  /** The current month and day, as the month button's tooltip spells it. */
  const monthToday = dayName(todayParts.year, todayParts.month, todayParts.day)

  /**
   * The counters, derived rather than written down — and every one of them a
   * link, because a number you cannot act on is trivia.
   *
   * They were a fixed `summary` of 37/21/4 that no longer matched anything the
   * store held, so adding an application moved every list on the page except
   * the number claiming to count them.
   *
   * Two changes worth knowing about. "Applications" is gone: the total was the
   * least useful of the four (the pipeline panel below already breaks it down)
   * and it has been swapped for *Done today*, which is the only counter here
   * that goes up as you work. And "Follow-ups due" is now *Overdue*, counting
   * every past-due dated item rather than only the chases — the panel beside it
   * groups them the same way, and two counts of the same rows that disagree is
   * the exact defect this pass exists to remove.
   *
   * The destinations are the honest ones, not the exact ones: no filter selects
   * two stages at once, so "Screens & interviews" opens the table sorted by
   * stage, where those rows sit together.
   */
  const stats = useMemo(() => {
    const countOf = (id: string) => stageCounts.find((s) => s.id === id)?.count ?? 0
    const oldestOverdue = overdue[0]
    return [
      {
        label: t('glance.stats.active'),
        value: String(all.length - countOf('closed')),
        to: applicationsPath(),
      },
      {
        label: t('glance.stats.screens'),
        value: String(countOf('screen') + countOf('interview')),
        to: applicationsPath({ view: 'table', sort: formatSort('stage', 'asc') }),
      },
      {
        label: t('glance.stats.overdue'),
        value: String(overdue.length),
        // Lands on the day the oldest one was due rather than on this month,
        // which is where you have to go to deal with it.
        to: oldestOverdue ? calendarPath(partsAsParams(oldestOverdue.date)) : calendarPath(),
        alert: overdue.length > 0,
      },
      {
        label: t('glance.stats.doneToday'),
        value: String(items.filter((i) => i.completedOn === today).length),
        to: vaultPath({ tool: 'reminders' }),
      },
    ]
  }, [all, items, stageCounts, overdue, today, t])

  const monthEvents = useMemo(() => forMonth(view.year, view.month), [forMonth, view])

  /** day -> its events, so the grid and the agenda read from one source. */
  const eventsByDay = useMemo(() => {
    const map = new Map<number, typeof monthEvents>()
    for (const e of monthEvents) {
      const day = partsOf(e.date).d
      const list = map.get(day)
      if (list) list.push(e)
      else map.set(day, [e])
    }
    return map
  }, [monthEvents])

  const eventDays = useMemo(() => {
    const map = new Map<number, Mark>()
    // `done` ranks below everything, so a day whose work is finished shows the
    // hollow marker and a day with one live item still shows that item's colour.
    const rank = { overdue: 3, soon: 2, none: 1, done: 0 } as const
    for (const e of monthEvents) {
      // Keep the most urgent marker when a day holds several events.
      const day = partsOf(e.date).d
      const mark = markOf(e)
      const current = map.get(day)
      if (!current || rank[mark] > rank[current]) map.set(day, mark)
    }
    return map
  }, [monthEvents])

  const cells = [
    ...Array.from({ length: month.startsOn }, () => null),
    ...Array.from({ length: month.days }, (_, i) => i + 1),
  ]

  const dayEvents = eventsByDay.get(selected) ?? []

  return (
    <Panel className="flex min-w-0 flex-col">
      <h2 className="sr-only">{t('glance.heading')}</h2>

      {/* Row 1 — counters, two up. Each is one link covering the figure and its
          label: two adjacent links to the same place would be two tab stops
          reading the same thing. */}
      {/* A list, not the <dl> it was: a description list cannot hold an anchor
          between the group and its <dt>/<dd>, and the figure and the label have
          to be one link or they become two tab stops saying the same thing. */}
      <ul className="grid grid-cols-2 gap-x-4 gap-y-2.5">
        {stats.map((s) => (
          <li key={s.label} className="min-w-0">
            <Link
              to={s.to}
              className="group flex items-baseline gap-1.5 rounded-sm underline-offset-4 hover:underline"
            >
              <span
                className={cn(
                  'tabular text-xl font-semibold tracking-[-0.02em]',
                  // Red is past due and nothing else, so it appears only when
                  // something actually is. A permanently red zero is decoration.
                  s.alert && 'text-danger',
                )}
              >
                {s.value}
              </span>
              <span className="min-w-0 truncate text-xs text-text-2 group-hover:text-accent">
                {s.label}
              </span>
            </Link>
          </li>
        ))}
      </ul>

      {/* Row 2 — the month and the selected day, side by side.
          A container query, not a viewport one: this card is the narrow column
          of the dashboard on large screens but full width on small ones, so its
          own width is the only thing that says whether two halves will fit.
          A `lg:` breakpoint would have split it exactly where it is narrowest. */}
      <div className="@container mt-4 border-t border-hairline pt-3.5">
        <div className="mb-2 flex items-center justify-between gap-1">
          <h3 className="min-w-0 truncate text-xs font-medium text-text-2">
            {/* In the order the language writes it, as the calendar's own
                heading does: month-then-year was hard-coded here, so ja and
                zh read '11月 2026' for '2026年11月' (finding i18n-6). The year
                stays muted wherever it falls. */}
            {domain.monthYearParts(view.month, view.year).map((part) =>
              part.isYear ? (
                <span key="year" className="text-text-3">
                  {part.text}
                </span>
              ) : (
                part.text
              ),
            )}
          </h3>

          <div className="flex shrink-0 items-center">
            <button
              type="button"
              onClick={() => goTo(stepMonth(view.year, view.month, -1))}
              aria-label={t('glance.previousMonth')}
              className="grid size-6 cursor-pointer place-items-center rounded-sm text-text-3 hover:bg-well hover:text-text-1"
            >
              <ChevronLeft className="size-3.5 rtl:-scale-x-100" strokeWidth={2} aria-hidden />
            </button>

            {/* The dot doubles as a state read: filled while you are on the
                current month, hollow once you have paged away from it. */}
            <button
              type="button"
              onClick={() => goTo({ year: TODAY_PARTS.year, month: TODAY_PARTS.month })}
              aria-label={t('glance.currentMonth')}
              aria-current={isCurrentMonth ? 'date' : undefined}
              title={t('glance.currentMonthTitle', { date: monthToday })}
              className="grid size-6 cursor-pointer place-items-center rounded-sm hover:bg-well"
            >
              <span
                aria-hidden
                className={cn(
                  'size-1.5 rounded-full border',
                  isCurrentMonth ? 'border-accent bg-accent' : 'border-text-3 bg-transparent',
                )}
              />
            </button>

            <button
              type="button"
              onClick={() => goTo(stepMonth(view.year, view.month, 1))}
              aria-label={t('glance.nextMonth')}
              className="grid size-6 cursor-pointer place-items-center rounded-sm text-text-3 hover:bg-well hover:text-text-1"
            >
              <ChevronRight className="size-3.5 rtl:-scale-x-100" strokeWidth={2} aria-hidden />
            </button>
          </div>

          <Link
            // Carries the month and day this panel is showing, now that the
            // calendar reads them from the URL — paging forward here and then
            // landing back on today was the old behaviour.
            to={calendarPath({ y: view.year, m: view.month, d: selected })}
            className="shrink-0 text-xs text-text-3 underline-offset-4 hover:text-accent hover:underline"
          >
            {t('glance.openCalendar')}
          </Link>
        </div>

        <div className="grid gap-x-4 gap-y-3 @[21rem]:grid-cols-2">
          {/* gap-x is load-bearing: without it the columns are exactly the
              width of a marker and adjacent circles butt together. */}
          <div className="grid grid-cols-7 gap-x-0.5 gap-y-1" role="presentation">
            {WEEKDAYS.map((d, i) => (
              <div key={d} className="pb-0.5 text-center text-xs text-text-3">
                {narrowWeekdays[i]}
              </div>
            ))}

            {cells.map((day, i) => {
              if (day === null) return <div key={`blank-${i}`} aria-hidden />
              const mark = eventDays.get(day)
              const isToday = day === month.today
              const isSelected = day === selected
              const count = eventsByDay.get(day)?.length ?? 0

              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => setSelected(day)}
                  aria-pressed={isSelected}
                  aria-current={isToday ? 'date' : undefined}
                  // The visible label is a bare numeral, which tells a screen
                  // reader nothing about which month or what is on the day —
                  // including the hollow dot's "everything here is ticked off".
                  aria-label={
                    count === 0
                      ? t('glance.dayNone', { date: dayName(view.year, view.month, day) })
                      : t(mark === 'done' ? 'glance.dayAllDone' : 'glance.day', {
                          date: dayName(view.year, view.month, day),
                          count,
                        })
                  }
                  // `touch-target` for WCAG 2.5.8: the cell draws at about
                  // 21.7x30 in this narrow column, and the criterion wants 24
                  // in both directions for EVERY pointer, not just a finger.
                  // The marker inside cannot grow — it is capped at 20px so it
                  // never outruns its track, see below — so the catch area is
                  // the lever, exactly as it is for the keyword chevron.
                  className="touch-target flex cursor-pointer flex-col items-center gap-0.5 rounded-sm py-0.5"
                >
                  <span
                    className={cn(
                      // Fluid, not a fixed size-6: this card is the narrow
                      // column of the dashboard, so a 24px marker in a ~25px
                      // track left no daylight between neighbouring days and
                      // today's filled circle ran into the 13th. Capped at 20px
                      // and allowed to shrink with the column, it can never
                      // outgrow its track.
                      'tabular grid aspect-square w-full max-w-5 place-items-center rounded-full text-xs transition-colors',
                      isToday
                        ? 'bg-accent font-semibold text-[color:var(--accent-fg)]'
                        : // A day is emphasised while it still holds work. Once
                          // its last item is ticked off it drops back to plain,
                          // which is the numeral half of the hollow dot below.
                          mark && mark !== 'done'
                          ? 'font-medium text-text-1'
                          : 'text-text-3',
                      // Selection is a ring, not a fill, so it can coexist with
                      // today's filled marker. Suppressed when they coincide:
                      // fill plus ring plus offset gap renders as a bullseye,
                      // and on first load they always coincide.
                      isSelected &&
                        !isToday &&
                        'ring-2 ring-accent ring-offset-2 ring-offset-panel',
                      !isSelected && !isToday && 'hover:bg-well',
                    )}
                  >
                    {day}
                  </span>
                  {/* Fixed-height rail so rows stay aligned with or without a dot. */}
                  <span aria-hidden className="flex h-1 items-center">
                    {mark ? <span className={cn('size-1 rounded-full', DAY_DOT[mark])} /> : null}
                  </span>
                </button>
              )
            })}
          </div>

          {/* The selected day. `aria-live` because the heading and the list both
              change under a click that happens somewhere else on the page. */}
          {/*
           * Never taller than the month beside it. A day with a dozen deadlines
           * used to grow this column, which grew the card, which grew the whole
           * dashboard row — the month's rows spread apart and the "Needs a
           * decision" cards stretched to match. Side by side, the list sits
           * absolutely inside its column, so the column is as tall as the month
           * and no taller; stacked, it is capped. Either way it scrolls, with
           * the bar on the card's right edge like the dashboard's other lists.
           */}
          <div
            aria-live="polite"
            className="relative min-w-0 border-t border-hairline pt-3 @[21rem]:border-s @[21rem]:border-t-0 @[21rem]:ps-4 @[21rem]:pt-0"
          >
            <div className="flex flex-col @[21rem]:absolute @[21rem]:inset-y-0 @[21rem]:start-4 @[21rem]:end-0">
              <h4 className="mb-2 shrink-0 text-xs font-medium text-text-2">
                {dayName(view.year, view.month, selected)}
                {selected === month.today ? (
                  <span className="text-text-3"> · {t('glance.today')}</span>
                ) : null}
              </h4>

              {dayEvents.length === 0 ? (
                <p className="text-xs text-text-3">
                  <Trans
                    t={t}
                    i18nKey="glance.nothingPlanned"
                    components={{
                      add: (
                        <button
                          type="button"
                          // The empty day is the moment you want to fill it, and until
                          // now this was the one dead end left on the panel: a picker
                          // that could select a day and then do nothing with it.
                          onClick={() =>
                            open('timelineItem', {
                              mode: 'event',
                              initial: { date: isoOf(view.year, view.month, selected) },
                            })
                          }
                          className="cursor-pointer text-accent underline-offset-2 hover:underline"
                        />
                      ),
                    }}
                  />
                </p>
              ) : (
                // Bleeds right by the panel's own padding, so the scrollbar rides
                // the card's edge rather than the gap beside the text.
                <ul className="-me-4 flex max-h-44 min-h-0 flex-1 flex-col gap-2.5 overflow-x-hidden overflow-y-auto pe-4 sm:-me-5 sm:pe-5 @[21rem]:max-h-none">
                  {dayEvents.map((e) => {
                    const Icon = KIND_ICON[e.kind]
                    const mark = markOf(e)
                    return (
                      <li key={e.id} className="flex gap-2">
                        <Icon
                          className={cn('mt-0.5 size-3.5 shrink-0', DAY_TEXT[mark])}
                          strokeWidth={1.8}
                          aria-hidden
                        />
                        {/* The row opens the item. It named one and left you to
                          find it on the calendar, which is two navigations to
                          correct a time. */}
                        <button
                          type="button"
                          onClick={() =>
                            open('timelineItem', {
                              mode: e.remind ? 'reminder' : 'event',
                              initial: e,
                            })
                          }
                          /* `hover:underline` as well as the colour: in dark,
                           --accent and --text-1 are the same #fafafa (see
                           index.css), so this row said nothing under the
                           pointer. The counters above it were never affected —
                           their <Link> underlines the whole group. */
                          className="min-w-0 cursor-pointer rounded-sm text-start underline-offset-2 transition-colors hover:text-accent hover:underline"
                        >
                          {/* Struck and greyed once ticked off, the same as the
                            calendar draws it — the row stays because the day
                            still held it, but it is no longer something owed. */}
                          <span
                            className={cn(
                              'block truncate text-xs text-text-1',
                              mark === 'done' && 'text-text-3 line-through decoration-1',
                            )}
                          >
                            {e.title}
                          </span>
                          <span className="block truncate text-xs text-text-3">{e.detail}</span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </div>
        </div>
      </div>
    </Panel>
  )
}
