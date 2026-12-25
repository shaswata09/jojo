import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { i18next } from '@/i18n/i18n'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Divider, Panel, PanelTitle } from '@/components/ui/Surface'
import { Txt } from '@/components/ui/Text'
import { useJournalLog } from '@jojo/service/react/journal-log'
import { useKg } from '@jojo/service/react/kg-context'
import type { JournalEntry } from '@jojo/service/repo/journal'
import { s } from '@/theme/styles'
import { space } from '@/theme/tokens'

/**
 * Every change this store has recorded, newest first, and a way back through them.
 *
 * Not a debugging luxury. The journal is on the device now and pruned on open,
 * so this is the answer the first time someone says a record changed by itself.
 * Before the graph store landed here the honest answer was "there is no way to
 * know" — the store was a reducer, and what it had done was gone the moment it
 * had done it.
 *
 * Every row has its own Undo (Q367): it takes back that one change and leaves
 * what was done since, marks the row undone, and becomes Redo. Neither adds a
 * row. What a row offers is `journalLog` in `service/kg/repo/journal-log.ts`,
 * shared with the web. A row with nothing to press shows no button. The line
 * over the list says why, once — except where a later change wrote over it,
 * which that line does not cover, so the row says it.
 */

/** How many rows before the list gets a "show everything" of its own. */
const FIRST_PAGE = 8

const touchedBy = (entry: JournalEntry): string => {
  const records = entry.nodes.length
  const links = entry.edges.length
  const parts: string[] = []
  if (records > 0) parts.push(i18next.t('components:audit.records', { count: records }))
  if (links > 0) parts.push(i18next.t('components:audit.links', { count: links }))
  return parts.join(' · ')
}

/** 'HH:MM', local. The date is almost always today and would be noise on every row. */
const timeOf = (iso: string) => {
  const d = new Date(iso)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function AuditLog() {
  const { t } = useTranslation('components')
  const { text } = useKg()
  const { rows, press } = useJournalLog()
  const [all, setAll] = useState(false)
  const shown = all ? rows : rows.slice(0, FIRST_PAGE)

  return (
    <Panel focusId="settings.audit">
      <PanelTitle hint={rows.length > 0 ? t('audit.recorded', { count: rows.length }) : undefined}>
        {t('audit.title')}
      </PanelTitle>

      {rows.length === 0 ? (
        <EmptyState
          icon="clock"
          title={t('audit.empty.title')}
          description={t('audit.empty.description')}
          compact
        />
      ) : (
        <>
          <Txt size="xs" tone="muted" style={{ marginBottom: space[3] }}>
            {t('audit.explain')}
          </Txt>

          {shown.map((row, i) => {
            const { entry, undone } = row
            return (
              <View key={entry.id}>
                {i > 0 ? <Divider /> : null}
                <View style={[s.row, { paddingVertical: space[2.5] }]}>
                  <View style={s.fill}>
                    <Txt
                      size="sm"
                      tone={undone ? 'muted' : 'primary'}
                      style={undone && styles.undone}
                      numberOfLines={2}
                    >
                      {entry.label}
                    </Txt>
                    <Txt size="xs" tone="muted" style={{ marginTop: 2 }}>
                      {/* The tool's own name, because it is what the journal and the
                          architecture document call it — someone who has read either
                          should find the same word here. */}
                      {undone ? `${text.undo.done('undo')} · ` : ''}
                      {timeOf(entry.at)} · {entry.tool}
                      {touchedBy(entry) ? ` · ${touchedBy(entry)}` : ''}
                    </Txt>
                    {row.blocked === 'changed' ? (
                      <Txt size="xs" tone="muted" style={{ marginTop: 2 }}>
                        {text.undo.refused(undone ? 'redo' : 'undo', 'changed')}
                      </Txt>
                    ) : null}
                  </View>
                  {row.revertId === null ? null : (
                    <Button
                      label={undone ? t('audit.redo') : text.undo.action()}
                      hint={entry.label}
                      icon={undone ? 'rotate-cw' : 'rotate-ccw'}
                      variant={undone ? 'ghost' : 'outline'}
                      onPress={() => press(row)}
                    />
                  )}
                </View>
              </View>
            )
          })}

          {!all && rows.length > FIRST_PAGE ? (
            <Button
              label={t('audit.showAll', { count: rows.length })}
              variant="ghost"
              onPress={() => setAll(true)}
              style={{ alignSelf: 'flex-start', marginTop: space[2] }}
            />
          ) : null}
        </>
      )}
    </Panel>
  )
}

const styles = StyleSheet.create({
  undone: { textDecorationLine: 'line-through' },
})
