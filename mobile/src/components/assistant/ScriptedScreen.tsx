import { useRef, useState } from 'react'
import { Pressable, StyleSheet, TextInput, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { Feather } from '@react-native-vector-icons/feather/static'
import { FALLBACK, SCRIPTS, scriptFor } from '@/components/assistant/scripts'
import type { Message, Script } from '@/components/assistant/scripts'
import { transcriptStyles as styles } from '@/components/assistant/transcript-styles'
import { Button, IconButton } from '@/components/ui/Button'
import { Chip } from '@/components/ui/Chip'
import { EmptyState } from '@/components/ui/EmptyState'
import { Screen } from '@/components/ui/Screen'
import { Panel } from '@/components/ui/Surface'
import { Txt } from '@/components/ui/Text'
import { useVault } from '@/lib/store-context'
import { useCopy } from '@/lib/use-copy'
import { useToast } from '@/lib/toast-context'
import type { RootStackParamList } from '@/navigation/types'
import { toTab } from '@/navigation/to-tab'
import { useColors } from '@/theme/theme-context'
import { radius, space } from '@/theme/tokens'

/**
 * The assistant with no model behind it.
 *
 * Everything here is a worked example and says so. This was the whole screen
 * before Settings could reach a model, and it is unchanged in behaviour — what
 * changed is that it no longer has to ASK whether one is connected, because
 * `AssistantScreen` (`screens/AssistantScreen.tsx`) answered that before
 * rendering it.
 *
 * It lived in that file, under an agent screen it shares no state with; the
 * two are told apart at the top of `AssistantScreen` and nothing below that
 * split is common but the look, which is `transcript-styles.ts`. The script
 * table and its matcher are `scripts.ts`.
 */
export function ScriptedScreen() {
  const { t } = useTranslation('screens')
  const c = useColors()
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()
  const [messages, setMessages] = useState<Message[]>([])
  const [prompt, setPrompt] = useState('')
  const nextId = useRef(0)
  const { copy, isCopied } = useCopy()

  const { addSnippet } = useVault()
  const { toast } = useToast()

  /**
   * The unconnected path, and the only one this screen had for its whole life.
   *
   * No model, no request, no delay. Every message it produces carries
   * `scriptId`, which is what puts the badge on it.
   */
  const send = (text: string, chosen?: Script) => {
    const clean = text.trim()
    if (!clean) return
    const at = nextId.current
    nextId.current += 2
    setPrompt('')
    // A quick action names its script outright: its label is translated, and
    // the cues it would otherwise be matched by are not.
    const script = chosen ?? scriptFor(clean)
    setMessages((prev) => [
      ...prev,
      { id: `m${at}`, role: 'you', text: clean },
      {
        id: `m${at + 1}`,
        role: 'assistant',
        text: t(`assistant.scripts.${script.id}.reply`),
        scriptId: script.id,
      },
    ])
  }

  const saveToSnippets = (message: Message) => {
    const script = SCRIPTS.find((s) => s.id === message.scriptId) ?? FALLBACK
    const snippet = addSnippet({
      title: t(`assistant.scripts.${script.id}.title`),
      tag: script.tag,
      body: message.text,
    })
    toast({
      title: t('assistant.saved'),
      description: t('assistant.savedDescription', { title: snippet.title, tag: snippet.tag }),
      action: {
        label: t('assistant.openVault'),
        onPress: () => toTab(navigation, 'Vault', { tool: 'snippets' }),
      },
    })
  }

  /** A conversation of canned replies is the cheapest record in the app. */
  const clearConversation = () => {
    const previous = messages
    setMessages([])
    toast({
      title: t('assistant.scripted.cleared'),
      description: t('assistant.scripted.messages', { count: previous.length }),
      tone: 'danger',
      action: { label: t('shared.undo'), onPress: () => setMessages(previous) },
    })
  }

  return (
    <Screen
      title={t('assistant.title')}
      subtitle={t('assistant.scripted.subtitle')}
      actions={
        messages.length > 0 ? (
          <Button label={t('assistant.clear')} variant="ghost" onPress={clearConversation} />
        ) : undefined
      }
    >
      {/*
       * A banner, and somewhere to press.
       *
       * The subtitle said "connect a local model" and offered no way to do it
       * — so the one screen where a person discovers the assistant needs a
       * model was also the one screen with no route to the setting. Web has
       * had a warning strip with a link to Settings since it was written.
       */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('assistant.scripted.connectLabel')}
        onPress={() => navigation.navigate('Settings')}
        style={{
          flexDirection: 'row',
          alignItems: 'flex-start',
          gap: space[2.5],
          backgroundColor: c.warningSoft,
          borderColor: c.warningBorder,
          borderWidth: StyleSheet.hairlineWidth,
          borderRadius: radius.md,
          padding: space[3],
          marginBottom: space[3],
          minHeight: 44,
        }}
      >
        <Feather name="alert-triangle" size={16} color={c.warning} style={{ marginTop: 1 }} />
        <View style={{ flex: 1, gap: space[1] }}>
          <Txt size="sm" color={c.warning}>
            {t('assistant.scripted.banner')}
          </Txt>
          <Txt size="sm" color={c.warning} weight="medium">
            {t('assistant.scripted.connect')}
          </Txt>
        </View>
      </Pressable>

      {/* Stated once, at the top, in the same words the Job scout uses for the
          same fact. The per-reply badge below repeats it because a reply that
          scrolled away from this banner would otherwise read as a real answer. */}
      <Panel>
        {messages.length === 0 ? (
          <EmptyState
            icon="message-square"
            title={t('assistant.emptyTitle')}
            description={t('assistant.scripted.emptyDescription')}
          />
        ) : (
          <View style={{ gap: space[3] }}>
            {messages.map((m) =>
              m.role === 'you' ? (
                <View key={m.id} style={styles.youRow}>
                  <View style={[styles.you, { backgroundColor: c.well }]}>
                    <Txt size="sm">{m.text}</Txt>
                  </View>
                </View>
              ) : (
                <View key={m.id} style={[styles.reply, { borderColor: c.hairline }]}>
                  {/* Keyed to the message, not to the branch. This was an
                      unconditional amber chip and the comment above it said
                      that was deliberate — true while every reply on this screen
                      WAS an example, and false the moment `send` learned to call
                      a real model. Caught on a device: a genuine 400 from vLLM
                      was rendered under the words "no model connected", which is
                      the one thing a badge like this must never say wrongly.

                      Present `scriptId` means example; `failed` means the
                      request went out and did not come back; neither means it is
                      a model's answer and wears nothing. */}
                  <Chip tone="amber" size="sm">
                    {t('assistant.scripted.badge')}
                  </Chip>
                  <Txt size="sm" style={{ marginTop: space[2] }}>
                    {m.text}
                  </Txt>
                  <View style={styles.replyActions}>
                    <Button
                      label={isCopied(m.id) ? t('assistant.copied') : t('assistant.copy')}
                      icon={isCopied(m.id) ? 'check' : 'copy'}
                      variant="ghost"
                      onPress={() => copy(m.text, m.id)}
                    />
                    <Button
                      label={t('assistant.saveToSnippets')}
                      icon="bookmark"
                      variant="ghost"
                      onPress={() => saveToSnippets(m)}
                    />
                  </View>
                </View>
              ),
            )}
          </View>
        )}

        {/* Empty thread only, same as the connected panel — the two must not
            diverge for the person who has not set a model up yet, and that
            includes when the openers disappear. */}
        {messages.length === 0 ? (
          <View style={[styles.prompts, { marginBottom: space[2] }]}>
            {SCRIPTS.map((s) => (
              <Button
                key={s.id}
                label={t(`assistant.scripts.${s.id}.action`)}
                variant="outline"
                size="sm"
                onPress={() => {
                  send(t(`assistant.scripts.${s.id}.action`), s)
                }}
              />
            ))}
          </View>
        ) : null}

        <View style={styles.composer}>
          <TextInput
            value={prompt}
            onChangeText={setPrompt}
            placeholder={t('assistant.scripted.placeholder')}
            placeholderTextColor={c.text3}
            accessibilityLabel={t('assistant.ask')}
            returnKeyType="send"
            onSubmitEditing={() => {
              send(prompt)
            }}
            style={[
              styles.input,
              { color: c.text1, backgroundColor: c.well, borderColor: c.hairlineStrong },
            ]}
          />
          <IconButton
            icon="arrow-up"
            label={t('assistant.send')}
            disabled={!prompt.trim()}
            onPress={() => {
              send(prompt)
            }}
          />
        </View>
      </Panel>

      <Txt size="sm" tone="secondary">
        {t('assistant.scripted.footer')}
      </Txt>
    </Screen>
  )
}
