import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'
import { LABEL_TONE_VALUES } from '@jojo/service/core/model'
import { Button, IconButton } from '@/components/ui/Button'
import { Chip } from '@/components/ui/Chip'
import { ConfirmSheet } from '@/components/ui/ConfirmSheet'
import { TextField } from '@/components/ui/Field'
import { Sheet } from '@/components/ui/Sheet'
import { Divider, Panel, PanelTitle } from '@/components/ui/Surface'
import { Txt } from '@/components/ui/Text'
import { useDomain } from '@/i18n/domain'
import { useLabels } from '@/lib/labels-context'
import { useToast } from '@/lib/toast-context'
import { useColors } from '@/theme/theme-context'
import { radius, space } from '@/theme/tokens'

/*
 * The names come from the model now, not from here.
 *
 * This code said `teal: 'Teal'` and the web app said `teal: 'Blue'` — the same
 * stored colour with a different name on each screen, which is the kind of
 * disagreement nobody notices until they are looking at both. `TONE_LABEL` in
 * `core/model.ts` is beside the union it names, so the palette is described
 * once and spoken the same way in both apps — through `domain.tone`, in the
 * language on screen.
 */

/**
 * The keyword list itself — rename, recolour, delete.
 *
 * Keywords are the user's own system and are shared by applications, reminders
 * and everything in the Vault, so they are managed once here rather than per
 * screen. Deleting one takes it off every record; `restore` puts all of that
 * back, which is why this is an undo rather than a confirmation.
 */
export function KeywordManager() {
  const { t } = useTranslation('screens')
  const domain = useDomain()
  const c = useColors()
  const { labels, addLabel, renameLabel, removeLabel, setTone, countFor } = useLabels()
  const { toast } = useToast()
  const [editing, setEditing] = useState<(typeof labels)[number] | null>(null)
  const [draftName, setDraftName] = useState('')
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')

  /*
   * Asked BEFORE, with the count, rather than reported after with an undo.
   *
   * Deleting a keyword takes it off every record it was on, and the count was
   * only shown afterwards in a toast that scrolls away. Web has asked first,
   * with the number, since it was written — and this is a heavier action than
   * the ones on this screen that already confirm.
   */
  const [deleting, setDeleting] = useState<{ id: string; name: string; used: number } | null>(null)

  const onDelete = (id: string, name: string) => {
    setDeleting({ id, name, used: countFor(id) })
  }

  const confirmDelete = () => {
    const target = deleting
    if (target === null) return
    setDeleting(null)
    const { restore } = removeLabel(target.id)
    toast({
      title: t('settings.keywords.deletedTitle', { name: target.name }),
      description:
        target.used > 0 ? t('settings.keywords.takenOff', { count: target.used }) : undefined,
      tone: 'danger',
      action: { label: t('shared.undo'), onPress: restore },
    })
  }

  return (
    <Panel focusId="settings.keywords">
      <PanelTitle
        hint={t('settings.keywords.hint')}
        right={
          <Button
            label={t('applications.new')}
            icon="plus"
            variant="outline"
            onPress={() => setAdding(true)}
          />
        }
      >
        {t('settings.keywords.title')}
      </PanelTitle>

      {labels.map((l, i) => (
        <View key={l.id}>
          {i > 0 ? <Divider /> : null}
          <View style={styles.keywordRow}>
            <Chip tone={l.tone} ink={l.ink} shape="capsule">
              {l.name}
            </Chip>
            <Txt size="xs" tone="muted" style={{ flex: 1 }}>
              {t('settings.keywords.usedOn', { count: countFor(l.id) })}
            </Txt>
            <IconButton
              icon="edit-2"
              label={t('settings.keywords.rename', { name: l.name })}
              onPress={() => {
                setDraftName(l.name)
                setEditing(l)
              }}
            />
            <IconButton
              icon="trash-2"
              tone="danger"
              label={t('jobScout.pipelines.delete', { name: l.name })}
              onPress={() => onDelete(l.id, l.name)}
            />
          </View>
        </View>
      ))}

      <Sheet
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={
          editing
            ? t('settings.keywords.editTitle', { name: editing.name })
            : t('settings.keywords.editGeneric')
        }
        description={t('settings.keywords.editDescription')}
        footer={
          <>
            <Button
              label={t('shared.cancel')}
              variant="ghost"
              size="md"
              onPress={() => setEditing(null)}
            />
            <Button
              label={t('profile.save')}
              size="md"
              onPress={() => {
                if (!editing) return
                // Refused rather than merged when the name is taken: two chips
                // reading the same word are indistinguishable, and merging would
                // quietly rewrite every record carrying either one.
                const ok = renameLabel(editing.id, draftName)
                if (!ok) {
                  toast({
                    title: t('settings.keywords.taken'),
                    description: t('settings.keywords.takenDescription'),
                    tone: 'danger',
                  })
                  return
                }
                setEditing(null)
              }}
            />
          </>
        }
      >
        <View style={{ gap: space[3.5], paddingBottom: space[2] }}>
          <TextField
            focusId={null}
            label={t('jobScout.editor.name')}
            value={draftName}
            onChangeText={setDraftName}
          />
          <View>
            <Txt size="xs" tone="secondary" style={{ marginBottom: space[2] }}>
              {t('settings.keywords.colour')}
            </Txt>
            {/*
              The VOCABULARY, not the rotation.

              This read `NEW_LABEL_TONES` from the deleted `@/data/labels` — the
              array that decides which colour the NEXT auto-created keyword gets.
              The two arrays hold the same five tones in different orders, so the
              misuse was invisible: a picker offering all five is right by
              accident as long as the rotation happens to be complete, and stops
              being right the day somebody shortens the rotation to three.
              `LABEL_TONE_VALUES` is what `s.enum` validates a tone against in
              `core/validate.ts`, so this offers exactly what will save.

              Visible consequence, and the only one in this step: the swatches
              reorder from teal-green-amber-red-grey to teal-amber-red-green-grey.
            */}
            <View style={styles.tones}>
              {LABEL_TONE_VALUES.map((tone) => (
                <Pressable
                  key={tone}
                  accessibilityRole="radio"
                  /*
                   * `checked` as well as `selected` — the same fix `ui/Segment`
                   * carries, and for the same reason. Android reads a radio's
                   * state from `accessibilityState.checked`, so with only
                   * `selected` TalkBack announces every tone, the chosen one
                   * included, as "not checked". iOS uses `selected`, so both go.
                   */
                  accessibilityState={{
                    selected: editing?.tone === tone,
                    checked: editing?.tone === tone,
                  }}
                  accessibilityLabel={domain.tone(tone)}
                  onPress={() => editing && setTone(editing.id, tone)}
                  style={[
                    styles.toneOption,
                    {
                      borderColor: editing?.tone === tone ? c.accent : c.hairline,
                    },
                  ]}
                >
                  <Chip tone={tone} shape="capsule" size="sm">
                    {domain.tone(tone)}
                  </Chip>
                </Pressable>
              ))}
            </View>
          </View>
        </View>
      </Sheet>

      <Sheet
        open={adding}
        onClose={() => setAdding(false)}
        title={t('settings.keywords.newTitle')}
        description={t('settings.keywords.newDescription')}
        footer={
          <>
            <Button
              label={t('shared.cancel')}
              variant="ghost"
              size="md"
              onPress={() => setAdding(false)}
            />
            <Button
              label={t('profile.add')}
              size="md"
              onPress={() => {
                const name = newName.trim()
                if (!name) return
                addLabel(name)
                setNewName('')
                setAdding(false)
                toast({ title: t('settings.keywords.added', { name }) })
              }}
            />
          </>
        }
      >
        <View style={{ paddingBottom: space[2] }}>
          <TextField
            focusId={null}
            label={t('jobScout.editor.name')}
            value={newName}
            autoFocus
            placeholder={t('settings.keywords.placeholder')}
            onChangeText={setNewName}
          />
        </View>
      </Sheet>

      {/* Named, and counted. "Delete Rust?" is a different question from
          "Delete Rust — it is on 14 records?", and only the second one can be
          answered. */}
      <ConfirmSheet
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={
          deleting === null ? '' : t('settings.keywords.confirmTitle', { name: deleting.name })
        }
        description={
          deleting === null
            ? ''
            : deleting.used > 0
              ? t('settings.keywords.confirmUsed', { count: deleting.used })
              : t('settings.keywords.confirmUnused')
        }
        confirmLabel={t('shared.delete')}
        tone="danger"
        onConfirm={confirmDelete}
      />
    </Panel>
  )
}

const styles = StyleSheet.create({
  keywordRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    paddingVertical: space[2],
  },
  tones: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  toneOption: { borderWidth: 1.5, borderRadius: radius.full, padding: 3 },
})
