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
 * Undo takes back the newest change that still stands and marks its row; the
 * next press takes back the one before it. Redo returns the last one. Neither
 * adds a row. Which change a press reaches is `journalLog` in
 * `service/kg/repo/journal-log.ts`, shared with the web.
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
  const { rows, undo, redo, blocked, step } = useJournalLog()
  const [all, setAll] = useState(false)

  // The first page grows to show the change Undo reaches: the rows it has
  // already taken back stay above it.
  const undoAt = undo === null ? -1 : rows.findIndex(({ entry }) => entry.id === undo.change.id)
  const page = Math.max(FIRST_PAGE, undoAt + 1)
  const shown = all ? rows : rows.slice(0, page)
  /** Why Undo is off, by case: the whole-store sentence is wrong for a trimmed row. */
  const blocker =
    blocked === null
      ? undefined
      : blocked === 'whole-store'
        ? t('audit.cannotUndo')
        : blocked === 'nothing'
          ? text.undo.refused('undo', 'nothing')
          : t('audit.cannotUndoTrimmed')
  /** Two buttons, or a reason under one, leave the explanation no width beside them. */
  const stacked = blocker !== undefined || redo !== null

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
          {/* Stacked while the button is off. Its reason is a full sentence
              drawn under it, and beside the explanation that sentence's width
              became the button's: the explanation, `flex: 1` with a zero basis,
              was squeezed to nothing and wrapped a letter a line — an empty
              panel a screen tall above a full-width button (seen on an Android
              AVD, 2026-11-17, with a trimmed row on top, which every assistant
              chat leaves there). */}
          <View style={[stacked ? styles.stacked : s.row, { marginBottom: space[3] }]}>
            <Txt size="xs" tone="muted" style={stacked ? undefined : s.fill}>
              {t('audit.explain')}
            </Txt>
            <Button
              label={t('audit.undoLast')}
              icon="rotate-ccw"
              variant="outline"
              onPress={() => step('undo')}
              disabled={undo === null}
              blocker={blocker}
            />
            {redo === null ? null : (
              <Button
                label={t('audit.redo')}
                icon="rotate-cw"
                variant="ghost"
                onPress={() => step('redo')}
              />
            )}
          </View>

          {shown.map(({ entry, undone }, i) => (
            <View key={entry.id}>
              {i > 0 ? <Divider /> : null}
              <View style={{ paddingVertical: space[2.5] }}>
                <View style={s.row}>
                  <Txt
                    size="sm"
                    tone={undone ? 'muted' : 'primary'}
                    style={[s.fill, undone && styles.undone]}
                    numberOfLines={2}
                  >
                    {entry.label}
                  </Txt>
                  <Txt size="xs" tone="muted" mono>
                    {timeOf(entry.at)}
                  </Txt>
                </View>
                <Txt size="xs" tone="muted" style={{ marginTop: 2 }}>
                  {/* The tool's own name, because it is what the journal and the
                      architecture document call it — someone who has read either
                      should find the same word here. */}
                  {undone ? `${text.undo.done('undo')} · ` : ''}
                  {entry.tool}
                  {touchedBy(entry) ? ` · ${touchedBy(entry)}` : ''}
                </Txt>
              </View>
            </View>
          ))}

          {!all && rows.length > page ? (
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
  stacked: { gap: space[2] },
  undone: { textDecorationLine: 'line-through' },
})
