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

/**
 * Every change this store has recorded, newest first, and a way back through them.
 *
 * The rows are not a debugging luxury: the journal is persisted (capped at 200,
 * pruned on open), so this is the answer the first time someone says a record
 * changed by itself. Before it existed the honest answer was "there is no way to
 * know" — the store was a reducer, and what it had done was gone the moment it
 * had done it.
 *
 * Undo is on one row: the newest change that still stands. Pressing it marks the
 * row undone and moves the button down one, and Redo appears on the row just
 * taken back. Neither adds a row. Which rows those are, and why, is `journalLog`
 * in `service/kg/repo/journal-log.ts`, shared with the phone.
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

export function AuditLog() {
  const { t, i18n } = useTranslation('settings')
  const { text } = useKg()
  const { rows, undo, redo, blocked, step } = useJournalLog()
  const [all, setAll] = useState(false)

  // The first page grows to keep the Undo button on it: the rows it has already
  // taken back stay above it.
  const undoAt = undo === null ? -1 : rows.findIndex(({ entry }) => entry.id === undo.change.id)
  const page = Math.max(FIRST_PAGE, undoAt + 1)
  const shown = all ? rows : rows.slice(0, page)
  // With nothing left to undo the button stays, off, on the newest change that
  // stands, so its reason has somewhere to be read.
  const undoRow = undo?.change.id ?? rows.find(({ undone }) => !undone)?.entry.id
  const undoTitle =
    blocked === null
      ? t('audit.undoTitle.can')
      : blocked === 'whole-store'
        ? t('audit.undoTitle.wholeStore')
        : t('audit.undoTitle.trimmed')

  return (
    <Panel focusId="audit">
      <PanelTitle hint={t('audit.kept', { count: rows.length })}>{t('audit.title')}</PanelTitle>

      {rows.length === 0 ? (
        <p className="text-sm text-text-2">{t('audit.empty')}</p>
      ) : (
        <>
          <div className="divide-y divide-hairline">
            {shown.map(({ entry, undone }) => (
              <div key={entry.id} className="flex items-start justify-between gap-4 py-2">
                <div className="min-w-0">
                  <div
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
                {entry.id === undoRow ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    onClick={() => step('undo')}
                    disabled={undo === null}
                    title={undoTitle}
                  >
                    <RotateCcw className="size-3.5" strokeWidth={1.8} aria-hidden />
                    {t('shared.undo')}
                  </Button>
                ) : entry.id === redo?.change.id ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="shrink-0"
                    onClick={() => step('redo')}
                  >
                    <RotateCw className="size-3.5" strokeWidth={1.8} aria-hidden />
                    {t('audit.redo')}
                  </Button>
                ) : null}
              </div>
            ))}
          </div>

          {rows.length > page ? (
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
