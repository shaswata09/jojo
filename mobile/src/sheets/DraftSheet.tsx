import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, TextInput, View } from 'react-native'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { MenuSheet } from '@/components/ui/Menu'
import { Sheet } from '@/components/ui/Sheet'
import { Txt } from '@/components/ui/Text'
import { applyFills, blanksIn, fillsFor } from '@jojo/service/core/template'
import { displayName } from '@jojo/service/core/model'
import { TODAY } from '@/lib/today'
import type { Snippet } from '@jojo/service/core/model'
import { useApplications, useTimeline, useVault } from '@/lib/store-context'
import { useToast } from '@/lib/toast-context'
import { useCopy } from '@/lib/use-copy'
import { useColors } from '@/theme/theme-context'
import { fonts, radius, space, type } from '@/theme/tokens'

/*
 * The template engine — what counts as a blank, and what the records are
 * allowed to fill it with — is `kg/core/template.ts`, the same one the web's
 * draft dialog runs. This file carried its own copy of those four declarations
 * and the copy had drifted: it filled `[PORTAL]` from `new URL().host`, so an
 * application drafted `www.jobs.rice.edu` here and `jobs.rice.edu` on the web.
 */

export type DraftSheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The reminder this message answers — its date and application seed the draft. */
  itemId?: string
  /** Stands in when there is no reminder, or overrides the one the item carries. */
  applicationId?: string
}

/**
 * Write the email, with no model connected.
 *
 * Every "Draft…" button in the app used to point at an assistant that needs a
 * local server nobody has started, so all of them shipped disabled. This is the
 * honest version of the same journey: the user's own saved snippets are the
 * templates, the application and the reminder fill in what they genuinely know,
 * and everything they do not know stays on the page as a blank to be typed
 * over. Nothing is generated and nothing is sent — the draft leaves through the
 * clipboard, and "Mark sent" only ticks the reminder off.
 *
 * Plain text rather than the web's rich-text editor: what this produces is
 * pasted into a mail client, and a `contenteditable` full of `<span>` markup is
 * a liability there rather than a feature.
 */
export function DraftSheet({ open, onOpenChange, itemId, applicationId }: DraftSheetProps) {
  const { t } = useTranslation('sheets')
  const c = useColors()
  const { get, update } = useTimeline()
  const { byId } = useApplications()
  const { snippets, addSnippet } = useVault()
  const { toast } = useToast()

  const item = itemId ? get(itemId) : undefined
  // The caller's application wins over the item's, so a Draft button that knows
  // which record it sits on is not overruled by a reminder filed elsewhere.
  //
  // A reminder can be about several jobs now, and a draft email is addressed to
  // one. The first is taken rather than none: `fillsFor` uses it for the
  // employer's name and the greeting, and refusing to fill anything in because
  // the reminder covers two jobs helps nobody. A Draft opened from an
  // application passes its own id and never reaches this.
  const appId = applicationId ?? item?.applicationIds[0]
  const app = appId ? byId.get(appId) : undefined

  const emailSnippets = useMemo(() => snippets.filter((s) => s.tag === 'Email'), [snippets])
  const fills = useMemo(() => fillsFor(app, item), [app, item])

  const [chosenId, setChosenId] = useState<string | null>(null)
  const [text, setText] = useState('')
  /** Edited since the last template load — see `load` for what it protects. */
  const [dirty, setDirty] = useState(false)
  /** Pressed "start from a blank draft" with no snippets to start from. */
  const [started, setStarted] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const { copy, isCopied } = useCopy()

  const blanks = useMemo(() => blanksIn(text), [text])
  const empty = text.trim().length === 0

  /**
   * Loads a template, substituting what the records know.
   *
   * Swapping templates over work in progress is the one destructive thing here,
   * and the draft is not stored anywhere it could be recovered from — so it
   * goes on an undo toast rather than a confirmation.
   */
  const load = (snippet?: Snippet) => {
    const previous = { text, chosenId }
    setChosenId(snippet?.id ?? null)
    setText(snippet ? applyFills(snippet.body, fills) : '')
    setDirty(false)
    setStarted(true)

    if (!dirty || empty) return
    toast({
      title: t('draft.toast.replaced'),
      description: snippet
        ? t('draft.toast.loaded', { title: snippet.title })
        : t('draft.toast.blank'),
      action: {
        label: t('common.undo'),
        onPress: () => {
          setText(previous.text)
          setChosenId(previous.chosenId)
          setDirty(true)
        },
      },
    })
  }

  const saveAsSnippet = () => {
    // Named after the template it came from and the employer it was aimed at,
    // because a vault full of "Draft" is a vault you cannot search.
    const base = emailSnippets.find((s) => s.id === chosenId)?.title ?? t('draft.defaultTitle')
    const title = app ? t('draft.titleForOrg', { title: base, org: app.org }) : base
    const saved = addSnippet({
      title,
      tag: 'Email',
      body: text,
      applicationIds: app ? [app.id] : [],
    })
    toast({
      title: t('draft.toast.saved'),
      description: t('draft.toast.savedDescription', { title: saved.title }),
    })
  }

  const markSent = () => {
    if (!item) return
    const before = item.completedOn ?? null
    update(item.id, { completedOn: TODAY })
    onOpenChange(false)
    toast({
      // Nothing was sent from here, and the copy says only what happened: the
      // reminder is ticked off, the same as ticking its box in the list.
      title: t('draft.toast.sent'),
      description: t('draft.toast.sentDescription', { title: item.title }),
      action: { label: t('common.undo'), onPress: () => update(item.id, { completedOn: before }) },
    })
  }

  const nothingToStartFrom = emailSnippets.length === 0 && !started

  return (
    <Sheet
      open={open}
      onClose={() => onOpenChange(false)}
      size="tall"
      title={t('draft.title')}
      description={
        app
          ? item
            ? t('draft.description.forItem', { name: displayName(app), item: item.title })
            : t('draft.description.forApp', { name: displayName(app) })
          : t('draft.description.unlinked')
      }
      footer={
        <>
          <Button
            label={t('draft.saveAsSnippet')}
            variant="ghost"
            size="md"
            blocker={empty ? t('draft.writeFirst') : undefined}
            onPress={saveAsSnippet}
          />
          <Button
            label={isCopied() ? t('draft.copied') : t('draft.copy')}
            icon={isCopied() ? 'check' : 'copy'}
            variant="outline"
            size="md"
            disabled={empty}
            onPress={() => copy(text)}
          />
          <Button
            label={t('draft.markSent')}
            icon="send"
            size="md"
            blocker={
              !item
                ? t('draft.openFromReminder')
                : item.completedOn
                  ? t('draft.alreadyTicked')
                  : undefined
            }
            onPress={markSent}
          />
        </>
      }
    >
      {nothingToStartFrom ? (
        <EmptyState
          icon="mail"
          title={t('draft.empty.title')}
          description={t('draft.empty.description')}
          action={
            <Button
              label={t('draft.empty.startBlank')}
              icon="edit-2"
              variant="outline"
              size="md"
              onPress={() => load(undefined)}
            />
          }
        />
      ) : (
        <View style={styles.body}>
          <Button
            label={
              chosenId
                ? (emailSnippets.find((s) => s.id === chosenId)?.title ?? t('draft.blank'))
                : started
                  ? t('draft.blank')
                  : t('draft.startFromSnippet')
            }
            icon="mail"
            variant="outline"
            size="md"
            full
            onPress={() => setPickerOpen(true)}
          />

          <ScrollView style={styles.editorScroll} keyboardShouldPersistTaps="handled">
            <TextInput
              multiline
              value={text}
              onChangeText={(next) => {
                setText(next)
                setDirty(true)
              }}
              placeholder={t('draft.placeholder')}
              placeholderTextColor={c.text3}
              accessibilityLabel={t('draft.editorLabel')}
              style={[
                styles.editor,
                { color: c.text1, backgroundColor: c.well, borderColor: c.hairline },
              ]}
            />
          </ScrollView>

          {/* The count is the only thing standing between a half-filled template
              and an email addressed to [NAME]. */}
          <Txt
            size="xs"
            tone={blanks.count > 0 ? 'warning' : 'muted'}
            accessibilityLiveRegion="polite"
          >
            {empty
              ? t('draft.status.empty')
              : blanks.count === 0
                ? t('draft.status.noBlanks')
                : t('draft.status.blanksLeft', {
                    count: blanks.count,
                    names: blanks.names.join(', '),
                  })}
            {blanks.names.some((n) => n.includes('NAME') || n.includes('PERSON'))
              ? t('draft.status.nameNever')
              : ''}
          </Txt>
        </View>
      )}

      <MenuSheet
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        title={t('draft.picker.title')}
        description={t('draft.picker.description')}
        actions={[
          ...emailSnippets.map((s) => ({
            id: s.id,
            label: s.title,
            icon: 'mail' as const,
            checked: s.id === chosenId,
            onPress: () => load(s),
          })),
          {
            id: 'blank',
            label: t('draft.blank'),
            icon: 'edit-2' as const,
            checked: chosenId === null && started,
            onPress: () => load(undefined),
          },
        ]}
      />
    </Sheet>
  )
}

const styles = StyleSheet.create({
  body: { flex: 1, minHeight: 0, gap: space[3] },
  editorScroll: { flex: 1, minHeight: 0 },
  editor: {
    minHeight: 240,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    padding: space[3],
    fontFamily: fonts.regular,
    fontSize: type.base,
    lineHeight: 22,
    textAlignVertical: 'top',
  },
})
