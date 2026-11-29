import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { DayCell } from '@/components/calendar/DayCell'
import { MonthPicker } from '@/components/calendar/MonthPicker'
import { KIND_LEGEND } from '@/components/calendar/kind-filter'
import { ChartLegend } from '@/components/charts/ChartLegend'
import { Panel } from '@/components/common/Panel'
import { WEEKDAYS, stepMonth } from '@jojo/service/core/calendar'
import type { CalendarMonth } from '@jojo/service/core/calendar'
import { isoOf } from '@jojo/service/core/dates'
import type { TimelineItem } from '@jojo/service/core/model'
import { markOf } from '@/lib/timeline-visuals'
import type { Mark } from '@/lib/timeline-visuals'
import { TODAY_PARTS } from '@/lib/today'
import { cn } from '@/lib/utils'
import { useDomain } from '@/i18n/domain'

export function MonthGrid({
  month,
  monthItems,
  eventsFor,
  selected,
  dotsOnly,
  tall,
  isCurrentMonth,
  onGoTo,
  onSelectDay,
  onAdd,
  onOpen,
  kinds,
}: {
  month: CalendarMonth
  /** Everything in the month the legend leaves on, for the date key under the grid. */
  monthItems: TimelineItem[]
  /** Day of the month → what is on it, already sorted. */
  eventsFor: Map<number, TimelineItem[]>
  selected: number
  dotsOnly: boolean
  tall: boolean
  isCurrentMonth: boolean
  onGoTo: (next: { year: number; month: number }) => void
  onSelectDay: (day: number) => void
  onAdd: (iso: string) => void
  onOpen: (item: TimelineItem) => void
  /** The event-type switches, from `useSeriesToggle` in the route. */
  kinds: {
    hidden: ReadonlySet<string>
    isHidden: (key: string) => boolean
    toggle: (key: string) => void
    showAll: () => void
  }
}) {
  /**
   * Today, as the Today button's tooltip spells it.
   *
   * Recomposed from `TODAY_PARTS` rather than imported from `TODAY` so the
   * marker sits on the same day as the grid, which pages by `{year, month}`.
   *
   * IN THE RENDER, not at module scope, and that is the fix rather than the
   * style. `TODAY_PARTS` is reassigned at the local midnight (`@/lib/today`),
   * and a module-level const derived from it was sampled once when this file
   * was first imported — measured with fake timers from 23:50, twenty minutes
   * later the pin had moved to the 13th and this tooltip still read "12 Oct"
   * beside a grid whose today marker had moved. One `isoOf` per render is not a
   * cost worth freezing a date for.
   */
  const { t } = useTranslation('calendar')
  const domain = useDomain()
  // Beside a day number: «5 ноября», not «5 ноябрь».
  const monthOfDay = domain.monthOfDay(month.month)
  const todayISO = isoOf(TODAY_PARTS.year, TODAY_PARTS.month, TODAY_PARTS.day)

  // Leading blanks so the 1st lands on its weekday, the days, then enough
  // trailing blanks to finish the week. Both ends render as real (empty) cells:
  // October 2026 starts on a Thursday and ends on a Saturday, and with nothing
  // drawn in those slots the grid lost its top-left and bottom-right corners —
  // MON/TUE/WED headed thin air and the frame read as a rendering fault.
  const trailing = (7 - ((month.startsOn + month.days) % 7)) % 7
  const cells = [
    ...Array.from({ length: month.startsOn }, () => null),
    ...Array.from({ length: month.days }, (_, i) => i + 1),
    ...Array.from({ length: trailing }, () => null),
  ]

  /**
   * The date key under the grid, built from what the grid actually draws.
   *
   * It explains the cell colours and nothing else. Filtered by presence rather
   * than listed unconditionally: a key promising an overdue colour in a month
   * that has nothing overdue is the same invented data the empty-state law
   * bans, one step removed. `monthItems` arrives already filtered by the type
   * legend, so a colour that only a hidden type carried leaves the key too.
   */
  const marksPresent = new Set(monthItems.map(markOf))
  const markKey = [
    {
      key: 'overdue',
      swatch: 'border-danger-border bg-danger-soft',
      label: t('grid.marks.overdue'),
      struck: false,
    },
    {
      key: 'soon',
      swatch: 'border-warning-border bg-warning-soft',
      label: t('grid.marks.soon'),
      struck: false,
    },
    {
      key: 'done',
      swatch: 'border-hairline-strong bg-transparent',
      label: t('grid.marks.done'),
      struck: true,
    },
  ].filter((entry) => marksPresent.has(entry.key as Mark))

  return (
    <Panel className="min-w-0">
      <div className="mb-3 flex items-center gap-3">
        <h2 className="text-base font-medium">
          {/* In the order the language writes it — '2026年11月' puts the year
              first — with the year muted wherever it falls. */}
          {domain.monthYearParts(month.month, month.year).map((part) =>
            part.isYear ? (
              <span key="year" className="text-text-3">
                {part.text}
              </span>
            ) : (
              part.text
            ),
          )}
        </h2>
        <MonthPicker year={month.year} month={month.month} onPick={onGoTo} />

        <div className="ms-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onGoTo(stepMonth(month.year, month.month, -1))}
            aria-label={t('grid.previousMonth')}
            className="grid size-7 cursor-pointer place-items-center rounded-full border border-hairline bg-well text-text-2 transition-colors hover:border-hairline-strong hover:text-text-1"
          >
            <ChevronLeft className="size-4 rtl:-scale-x-100" strokeWidth={1.8} />
          </button>

          {/* A word, not a 6px dot between two arrows. The dot carried
              its whole meaning in a tooltip, and the one state it did
              show — filled or hollow — was indistinguishable from a
              decorative separator.

              It is not disabled on the current month: from October 20 it
              still walks you back to October 12, which is the more common
              reason to press it. Recessed instead, so "already here"
              reads as a pressed control rather than a dead one. */}
          <button
            type="button"
            onClick={() => onGoTo({ year: TODAY_PARTS.year, month: TODAY_PARTS.month })}
            aria-current={isCurrentMonth ? 'date' : undefined}
            title={
              isCurrentMonth
                ? t('grid.backTo', { date: domain.shortDate(todayISO) })
                : t('grid.goTo', {
                    month: domain.month(TODAY_PARTS.month),
                    year: TODAY_PARTS.year,
                  })
            }
            className={cn(
              'h-7 cursor-pointer rounded-full border px-2.5 text-xs transition-colors',
              isCurrentMonth
                ? 'border-accent-border bg-accent-soft text-accent'
                : 'border-hairline bg-well text-text-2 hover:border-hairline-strong hover:text-text-1',
            )}
          >
            {t('grid.today')}
          </button>

          <button
            type="button"
            onClick={() => onGoTo(stepMonth(month.year, month.month, 1))}
            aria-label={t('grid.nextMonth')}
            className="grid size-7 cursor-pointer place-items-center rounded-full border border-hairline bg-well text-text-2 transition-colors hover:border-hairline-strong hover:text-text-1"
          >
            <ChevronRight className="size-4 rtl:-scale-x-100" strokeWidth={1.8} />
          </button>
        </div>
      </div>

      {/* Two versions, because the long one described a room the reader
          is not in below `lg`: there is no grid "beside" anything when
          the panels are stacked, no pointer to drag with, and no keyboard
          to fall back to. */}
      <p className="mb-3 text-xs text-text-3 lg:hidden">{t('grid.hintTouch')}</p>
      <p className="mb-3 hidden text-xs text-text-3 lg:block">{t('grid.hintPointer')}</p>

      <div className="grid grid-cols-7 gap-1" role="presentation">
        {WEEKDAYS.map((english, i) => {
          const label = domain.weekdayShort(i)
          return (
            <div key={english} className="pb-1 text-center text-xs text-text-3 uppercase">
              {/* CLDR's one-glyph form when narrow: a first letter is
                  ambiguous in Arabic and Hindi, where days share it. */}
              <span className="sm:hidden">{domain.weekdayNarrow(i)}</span>
              <span className="hidden sm:inline">{label}</span>
            </div>
          )
        })}

        {cells.map((day, i) => {
          // Outline only, no fill: it completes the frame without
          // offering itself as a day you could drop something on.
          if (day === null)
            return (
              <div key={`blank-${i}`} aria-hidden className="rounded-md border border-hairline" />
            )

          const iso = isoOf(month.year, month.month, day)
          return (
            <DayCell
              key={day}
              day={day}
              iso={iso}
              label={t('grid.dayLabel', { month: monthOfDay, day })}
              items={eventsFor.get(day) ?? []}
              isToday={day === month.today}
              isSelected={day === selected}
              dotsOnly={dotsOnly}
              tall={tall}
              onSelect={() => onSelectDay(day)}
              onAdd={() => onAdd(iso)}
              onOpen={onOpen}
            />
          )
        })}
      </div>

      {/* Two rows with two jobs, each named, because they look alike and do
          not behave alike. The first filters the grid: every event type is
          a switch, as in the charts' legends. The second is only a key to
          the cell colours and does nothing when pressed — so it is plain
          text, and it goes (with nothing else) when the month has none of
          its marks. */}
      <div className="mt-4 space-y-2 border-t border-hairline pt-3.5">
        <div
          role="group"
          aria-label={t('grid.eventTypes')}
          className="flex flex-wrap items-center gap-x-2 gap-y-1"
        >
          <span className="w-24 shrink-0 text-xs text-text-3">{t('grid.eventTypes')}</span>
          <ChartLegend items={KIND_LEGEND} isHidden={kinds.isHidden} onToggle={kinds.toggle} />
          {kinds.hidden.size > 0 ? (
            <button
              type="button"
              onClick={kinds.showAll}
              className="cursor-pointer rounded-sm px-1 py-0.5 text-xs text-accent hover:underline hover:decoration-1 hover:underline-offset-2"
            >
              {t('grid.showAll')}
            </button>
          ) : null}
        </div>

        {markKey.length > 0 ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="w-24 shrink-0 text-xs text-text-3">{t('grid.dateColours')}</span>
            <ul className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1">
              {markKey.map((entry) => (
                <li key={entry.key} className="flex items-center gap-1.5 text-xs text-text-2">
                  <span
                    aria-hidden
                    className={cn('size-2.5 shrink-0 rounded-[2px] border', entry.swatch)}
                  />
                  <span className={cn(entry.struck && 'line-through decoration-1')}>
                    {entry.label}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </Panel>
  )
}
