import { intlLocale } from '@jojo/service/core/intl-locale'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { RotateCcw, RotateCw } from 'lucide-react'
import { Panel, PanelTitle } from '@/components/common/Panel'
import { Button } from '@/components/ui/button'
import { useJournalLog } from '@jojo/service/react/journal-log'
import { useKg } from '@jojo/service/react/kg-context'
import type { JournalEntry } from '@jojo/service/repo/journal'
import type { LogRow } from '@jojo/service/repo/journal-log'

/**
 * Every change this store has recorded, newest first, and a way back through them.
 *
 * The rows are not a debugging luxury: the journal is persisted (capped at 200,
 * pruned on open), so this is the answer the first time someone says a record
 * changed by itself. Before it existed the honest answer was "there is no way to
 * know" — the store was a reducer, and what it had done was gone the moment it
 * had done it.
 *
 * Every row has its own Undo (Q367): pressing it takes back that one change and
 * leaves what was done since, marks the row undone, and turns the button into
 * Redo. Neither adds a row. What a row offers, and why some offer nothing, is
 * `journalLog` in `service/kg/repo/journal-log.ts`, shared with the phone.
 */

/** How many rows before the list gets a "show everything" of its own. */
const FIRST_PAGE = 8

const touchedBy = (entry: JournalEntry, t: TFunction<'settings'>): string => {
  const records = entry.nodes.length
  const links = entry.edges.length
  // An entry that changed nothing is still recorded — "you pressed save and
  // nothing happened" is worth being able to see — so it needs a word too.
  if (records === 0 && links === 0) return t('audit.noChange')
  if (links === 0) return t('audit.records', { count: records })
  if (records === 0) return t('audit.connections', { count: links })
  return t('audit.both', {
    records: t('audit.records', { count: records }),
    connections: t('audit.connections', { count: links }),
  })
}

/** In the language jojo is showing, not the browser's. */
const time = (instant: string, locale: string): string => {
  const parsed = new Date(instant)
  return Number.isNaN(parsed.getTime()) ? instant : parsed.toLocaleString(intlLocale(locale))
}

/** The button on one row, or nothing where there is nothing to say either. */
function RowButton({ row, onPress }: { row: LogRow; onPress: () => void }) {
  const { t } = useTranslation('settings')
  const { text } = useKg()
  const { undone, blocked } = row
  // A save that changed nothing, and rows about a store that has been replaced.
  if (blocked === 'nothing' || blocked === 'old-store') return null
  const why =
    blocked === null
      ? undefined
      : blocked === 'whole-store'
        ? t('audit.undoTitle.wholeStore')
        : blocked === 'trimmed'
          ? t('audit.undoTitle.trimmed')
          : text.undo.refused(undone ? 'redo' : 'undo', 'changed')
  const Icon = undone ? RotateCw : RotateCcw
  return (
    <Button
      variant={undone ? 'ghost' : 'outline'}
      size="sm"
      className="shrink-0"
      onClick={onPress}
      disabled={blocked !== null}
      title={why}
      aria-describedby={`audit-${row.entry.id}`}
    >
      <Icon className="size-3.5" strokeWidth={1.8} aria-hidden />
      {undone ? t('audit.redo') : t('shared.undo')}
    </Button>
  )
}

export function AuditLog() {
  const { t, i18n } = useTranslation('settings')
  const { text } = useKg()
  const { rows, press } = useJournalLog()
  const [all, setAll] = useState(false)
  const shown = all ? rows : rows.slice(0, FIRST_PAGE)

  return (
    <Panel focusId="audit">
      <PanelTitle hint={t('audit.kept', { count: rows.length })}>{t('audit.title')}</PanelTitle>

      {rows.length === 0 ? (
        <p className="text-sm text-text-2">{t('audit.empty')}</p>
      ) : (
        <>
          <div className="divide-y divide-hairline">
            {shown.map((row) => {
              const { entry, undone } = row
              return (
                <div key={entry.id} className="flex items-start justify-between gap-4 py-2">
                  <div className="min-w-0">
                    <div
                      id={`audit-${entry.id}`}
                      className={
                        undone
                          ? 'truncate text-sm text-text-3 line-through'
                          : 'truncate text-sm text-text-1'
                      }
                    >
                      {entry.label}
                    </div>
                    <div className="mt-0.5 text-xs text-text-3">
                      {undone ? (
                        <span className="font-medium text-text-2">{text.undo.done('undo')} · </span>
                      ) : null}
                      {time(entry.at, i18n.language)} · {touchedBy(entry, t)} ·{' '}
                      <span className="font-mono">{entry.tool}</span>
                    </div>
                  </div>
                  <RowButton row={row} onPress={() => press(row)} />
                </div>
              )
            })}
          </div>

          {rows.length > FIRST_PAGE ? (
            <Button variant="ghost" size="sm" className="mt-2" onClick={() => setAll(!all)}>
              {all ? t('audit.showFewer') : t('audit.showAll', { total: rows.length })}
            </Button>
          ) : null}

          <p className="mt-3 text-xs text-text-3">{t('audit.footer')}</p>
        </>
      )}
    </Panel>
  )
}
