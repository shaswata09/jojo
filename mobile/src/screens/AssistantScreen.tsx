import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useReadDocument } from '@/lib/read-document'
import { contextOf } from '@jojo/service/core/provider'
import { useModelSettings } from '@/lib/model-settings-context'
import { agentTurn, isConfigured } from '@/lib/llm'
import type { ChatMessage } from '@jojo/service/core/model-server'
import { DEFAULT_THINKING, helperThinking } from '@jojo/service/core/model-server'
import { useAgent } from '@jojo/service/react/use-agent'
import { appNoteText } from '@jojo/service/react/app-note'
import { useDomain } from '@/i18n/domain'
import type { RunSignal } from '@jojo/service/react/agent-runs'
import type { AgentEntry } from '@jojo/service/react/use-agent'
import {
  historyFor,
  toAgentEntries,
  toThreadEntries,
  useThreads,
} from '@jojo/service/react/use-threads'
import { useApplications } from '@/lib/store-context'
import { approvalOf } from '@jojo/service/core/model'
import type { NodeId } from '@jojo/service/core/model'
import { ThreadBar } from '@/components/assistant/ThreadBar'
import { ThreadListSheet } from '@/components/assistant/ThreadListSheet'
import type { AgentStep } from '@jojo/service/agent/loop'
import { CATALOG } from '@jojo/service/agent/catalog'
import type { Cancellation } from '@jojo/service/agent/types'
import { focusLine } from '@jojo/service/agent/focus'
import { StepRow, Thinking } from '@/components/assistant/AgentTrace'
import { ScriptedScreen } from '@/components/assistant/ScriptedScreen'
import { transcriptStyles as styles } from '@/components/assistant/transcript-styles'
import { Pressable, StyleSheet, TextInput, View } from 'react-native'
import { Trans, useTranslation } from 'react-i18next'
import { useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { Button, IconButton } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Screen } from '@/components/ui/Screen'
import { Divider, Panel } from '@/components/ui/Surface'
import { Txt } from '@/components/ui/Text'
import { useVault } from '@/lib/store-context'
import { useCopy } from '@/lib/use-copy'
import { useKeyboardOverlap } from '@/lib/use-keyboard-overlap'
import { useToast } from '@/lib/toast-context'
import type { RootStackParamList } from '@/navigation/types'
import { useColors } from '@/theme/theme-context'
import { space } from '@/theme/tokens'
import { report } from '@/lib/analytics'
import { toTab } from '@/navigation/to-tab'

/*
 * The system prompt and the history window both moved into the agent loop,
 * which owns the model-facing transcript now — see `kg/agent/loop.ts`. They
 * were duplicated here and in the web route, and a prompt that drifts between
 * two platforms is two assistants with the same name.
 */

export function AssistantScreen() {
  const { settings } = useModelSettings()
  // Both composers sit at the foot of a scrolling screen, and on Android the
  // window is no longer resized for the keyboard (edge-to-edge). Padding the
  // frame by what the keyboard covers shrinks the scroller, and Android's
  // ScrollView keeps the focused input in view as it shrinks.
  const keyboard = useKeyboardOverlap()
  // The split is at the top because the two modes share almost nothing below it:
  // one has a transcript of messages and the other a trace of tool calls.
  return (
    <View
      ref={keyboard.ref}
      onLayout={keyboard.onLayout}
      style={[frame.keyboard, { paddingBottom: keyboard.overlap }]}
    >
      {isConfigured(settings) ? <AgentScreen /> : <ScriptedScreen />}
    </View>
  )
}

/* ---------------------------------- agent --------------------------------- */

/**
 * The assistant with a model behind it, acting on the records.
 *
 * The screen is a trace, not a chat. What the model SAID is one entry among
 * many; what it DID is the rest, and those are the entries a person came to
 * read. That ordering is `useAgent`'s flat entry list rendered straight through
 * — nothing here re-sorts or groups it, because an interleaving computed at
 * render time is one that can be computed wrongly.
 */
function AgentScreen() {
  const { t } = useTranslation('screens')
  const domain = useDomain()
  const c = useColors()
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()
  const { settings, reader } = useModelSettings()
  const { byId } = useApplications()
  const { threads, create, save, rename, file, remove, setApproval, setContext } = useThreads()

  /*
   * Which conversation is open, in state AND in a ref.
   *
   * The ref is what `onSettled` reads. It runs at the end of a run, from a
   * closure created when the run started, and by then the state it captured may
   * be a conversation ago — the first exchange of a NEW thread settles into a
   * thread that did not exist when `send` was called.
   */
  const [activeId, setActiveId] = useState<NodeId | null>(null)
  const activeRef = useRef<NodeId | null>(null)
  const openThread = (id: NodeId | null) => {
    activeRef.current = id
    setActiveId(id)
  }
  const active = threads.find((t) => t.id === activeId) ?? null
  const [browsing, setBrowsing] = useState(false)

  /**
   * Reopen the most recent conversation on arrival, once.
   *
   * Without it a relaunch lands on a blank thread with the whole history one tap
   * away, which reads as having lost it. Guarded by a ref rather than by
   * `activeId`, because New sets that back to null on purpose.
   */
  const opened = useRef(false)
  useEffect(() => {
    if (opened.current || threads.length === 0) return
    opened.current = true
    openThread(threads[0]?.id ?? null)
  }, [threads])
  const [prompt, setPrompt] = useState('')
  const { copy, isCopied } = useCopy()
  const { addSnippet } = useVault()
  const { toast } = useToast()

  /**
   * A destructive call, waiting on a person.
   *
   * The promise is held open in state until a button is pressed. That is the
   * whole approval mechanism: `runAgent` awaits `approve`, so the loop is
   * genuinely stopped — not racing a sheet — and nothing is written while the
   * question is on screen.
   */
  /*
   * The approval question is NOT held here any more.
   *
   * It used to be screen state resolved by a sheet rendered from this screen,
   * so the question existed only while the screen was on the stack. Leaving
   * mid-run — and every exit from this screen pops it — parked `runAgent` on
   * `await approve(...)` with nothing able to resolve it, forever, and the
   * exchange was never saved. The registry keeps it on the run and
   * `ApprovalSheet` draws it wherever the person is.
   */

  /**
   * Built per RUN, so Stop can cancel the request rather than only the loop.
   *
   * `agentTurn` has always taken a signal and no caller ever passed one, so
   * stopping left the socket open until the sixty-second timeout while the UI
   * already said the run had stopped — and the cancelled turn then arrived as a
   * red error blaming the model. The controller lives here because
   * `AbortController` is a platform global the shared layer may not name.
   */
  const llm = useCallback(
    (run: RunSignal) => {
      const controller = new AbortController()
      run.onAbort(() => {
        controller.abort()
      })
      return (messages: Parameters<typeof agentTurn>[1], tools: Parameters<typeof agentTurn>[2]) =>
        agentTurn(settings, messages, tools, controller.signal)
    },
    [settings],
  )

  /**
   * Saves an exchange, creating the conversation if this was the first one.
   *
   * Created at the SETTLE rather than at the send: creating it up front would
   * change the loaded thread's key mid-exchange, and the reload that follows
   * would replace the live turns with the empty ones just written — the user's
   * question vanishing as they watch.
   */
  /**
   * Mints the conversation for a first question, before the run starts.
   *
   * At send rather than at settle, so the run can be keyed by the conversation
   * it belongs to — and so the question is stored the moment it is asked. On a
   * phone that second half matters more than on the web: React Native suspends
   * JavaScript outright when the app leaves the foreground, so an interrupted
   * run is the ordinary case rather than the unlucky one, and this is what
   * leaves the question behind rather than nothing at all.
   */
  const startThread = useCallback(
    (asked: string) => {
      const made = create({ title: asked, entries: [{ kind: 'you', text: asked }] })
      if (!made.ok) return null
      openThread(made.output)
      return made.output
    },
    [create],
  )

  const onSettled = useCallback(
    (threadId: NodeId, settled: readonly AgentEntry[]) => {
      // The conversation this run was FOR, handed back by the registry. Reading
      // "which is open now" is what used to write one conversation's answer
      // into another.
      save(threadId, toThreadEntries(settled))
    },
    [save],
  )

  /**
   * Reading a document, if a reader is configured.
   *
   * `undefined` below when it is not, which is what makes `vault.file.read`
   * refuse with an explanation rather than fail.
   *
   * The body moved to `lib/read-document.ts` when the CV reader and the fit
   * assessment needed the same lookup — the same move web made with its copy.
   */
  const convert = useReadDocument()

  /*
   * Two more agents, each with its own model call and each allowed to fail.
   *
   * `chooser` reads the request and says which tools it needs — a name and a
   * line each is ~2,600 tokens against ~16,000 for the schemas, so choosing
   * costs about a sixth of what it saves and saves it on every round. It never
   * sees the conversation, which is what keeps it cheap as the chat grows.
   *
   * `summariser` runs only when the conversation no longer fits, and replaces
   * what a trim would have thrown away with a short note — so a long chat loses
   * detail rather than memory.
   *
   * Both take the same transport as the main loop here. They do not have to:
   * choosing from a list and summarising are far easier than doing the work,
   * and an app that wanted to point them at a smaller model would change only
   * these two lines.
   */
  const chooser = useMemo(() => {
    // Minimal reasoning for the helpers — see `helperThinking`.
    const helper = { ...settings, thinking: helperThinking(settings.thinking ?? DEFAULT_THINKING) }
    return {
      // The run's Stop, so a chooser or summariser call nobody is waiting for
      // is cancelled rather than run to its timeout. The port has always
      // passed it (`ask(messages, signal?)`) and this took one argument, so
      // Stop on the phone ended the loop and left this request on the socket —
      // the same omission `llm` above records for the main turn, one call over.
      ask: (messages: readonly ChatMessage[], signal?: Cancellation) => {
        const controller = new AbortController()
        signal?.onAbort?.(() => {
          controller.abort()
        })
        return agentTurn(helper, messages, [], controller.signal)
      },
    }
  }, [settings])

  // Kept across commits that do not touch this conversation (`active` is
  // reused while its node is unchanged), so `send` — which `useAgent` rebuilds
  // whenever either of these changes identity — is not rebuilt on every render
  // and every unrelated write. They were computed inline in the options below.
  const stored = useMemo(() => (active ? toAgentEntries(active.entries) : []), [active])
  /*
   * The part the stored summary does NOT cover — and, ahead of it, the
   * person's own turns from the part it does.
   *
   * `contextThrough` is where a previous compaction reached; sending those
   * entries again alongside the summary would defeat the compaction and
   * make the conversation grow faster than before it happened. But the
   * summary holds no user words by design (the summariser never sees a
   * user turn), so the loop carries them verbatim instead — and a boundary
   * advanced past them lost them on the very next turn. `historyFor` does
   * the replay and the slice as one reading, so this screen and the other
   * cannot disagree about it; see `use-threads.ts`.
   */
  const history = useMemo(
    () => (active ? historyFor(active.entries, active.contextThrough).history : []),
    [active],
  )

  /*
   * The application this conversation is filed under, named to the model.
   *
   * A conversation can be filed under a job here (`ThreadBar`'s `onFile`), and
   * the web has passed this line for one since `focusLine` existed. The phone
   * never did, so "move this one to interview" in a filed conversation made the
   * model search by name or ask which job was meant. Absent for a conversation
   * about nothing in particular, which then sends the system message it always
   * did.
   */
  const subject = active?.applicationId ? byId.get(active.applicationId) : undefined
  const focus = subject
    ? focusLine({ id: subject.id, org: subject.org, role: subject.role })
    : undefined

  const { entries, busy, send, stop, clear } = useAgent({
    llm,
    chooser,
    summariser: chooser,
    onSettled,
    startThread,
    /*
     * The person's own context window, or the provider's default.
     *
     * This is the surface where it matters most: the Assistant is the only one
     * that keeps a conversation, and measured over ten ordinary follow-ups the
     * request grew 8,227 → 21,062 tokens with nothing bounding it. Without this
     * the loop cannot trim, and the SERVER truncates instead — from the front,
     * where the system prompt is.
     */
    window: contextOf(settings),
    ...(reader ? { convert } : {}),
    /*
     * Persist a summary the loop writes, so the next turn sends it instead of
     * summarising the same exchanges again. Rare: only a conversation that has
     * outgrown the model's window ever reaches this.
     */
    onCompacted: setContext,
    thread: {
      id: activeId,
      entries: stored,
      history,
      ...(active?.context === undefined ? {} : { context: active.context }),
      /*
       * The mode this turn is sent under, by the service's one reading of a
       * conversation's mode (`approvalOf`): no conversation yet, or one that
       * never chose, is Manual — asked before every write. No default is
       * spelled here, so the phone cannot come to disagree with it.
       */
      approval: approvalOf(active ?? {}),
      ...(focus === undefined ? {} : { focus }),
    },
  })

  const submit = () => {
    const clean = prompt.trim()
    if (!clean || busy) return
    setPrompt('')
    // That a question was asked, and nothing about the question — as on the web.
    void report('assistant_asked', { tools_available: CATALOG.length, has_model: true })
    void send(clean)
  }

  /**
   * Undoing one step of the agent's work.
   *
   * Goes through the same `undo` the toast on a button press would have called,
   * because it IS that undo. The row stays on screen afterwards: the trace is a
   * record of what happened, and a step vanishing when it is reverted would make
   * the record wrong.
   */
  const undoStep = (step: AgentStep) => {
    step.undo?.()
    toast({
      title: t('assistant.undone'),
      description: step.announcement?.title ?? step.title,
      tone: 'danger',
    })
  }

  /** The question that produced a given answer, for the snippet's title. */
  const askedBefore = (index: number) => {
    for (let i = index - 1; i >= 0; i--) {
      const e = entries[i]
      if (e?.kind === 'you') return e.text
    }
    return t('assistant.title')
  }

  const saveAnswer = (text: string, asked: string) => {
    const snippet = addSnippet({
      // Titled with the question, because an agent answer has no script behind
      // it to take a title from and "Assistant reply 3" helps nobody find it.
      title: asked.length > 60 ? `${asked.slice(0, 57)}…` : asked,
      tag: 'Email',
      body: text,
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

  return (
    <Screen
      title={t('assistant.title')}
      subtitle={t('assistant.agent.subtitle')}
      actions={
        entries.length > 0 ? (
          <Button
            label={t('assistant.clear')}
            variant="ghost"
            disabled={busy}
            onPress={() => {
              clear()
              openThread(null)
            }}
          />
        ) : null
      }
    >
      <Panel>
        <Txt size="sm" tone="secondary">
          <Trans
            t={t}
            i18nKey="assistant.agent.intro"
            values={{ model: settings.model, endpoint: settings.endpoint, tools: CATALOG.length }}
            components={{ code: <Txt mono /> }}
          />
        </Txt>
      </Panel>

      <Panel>
        <ThreadBar
          threads={threads}
          activeId={activeId}
          byId={byId}
          busy={busy}
          onBrowse={() => setBrowsing(true)}
          onRename={(id, title) => {
            rename(id, title)
          }}
          onFile={(id, applicationId) => {
            const result = file(id, applicationId)
            if (result.ok) {
              toast({
                title: result.announcement.title,
                ...(result.undo
                  ? { action: { label: t('shared.undo'), onPress: result.undo } }
                  : {}),
              })
            }
          }}
          onSetApproval={(id, mode) => {
            setApproval(id, mode)
          }}
          onDelete={(id) => {
            const result = remove(id)
            if (!result.ok) return
            // The open conversation just stopped existing; showing its turns
            // under a title that is gone reads as a failed delete.
            clear()
            openThread(null)
            toast({
              title: t('assistant.agent.deleted'),
              tone: 'danger',
              ...(result.undo ? { action: { label: t('shared.undo'), onPress: result.undo } } : {}),
            })
          }}
        />
        <Divider style={{ marginVertical: space[3] }} />

        {entries.length === 0 ? (
          <EmptyState
            icon="cpu"
            title={t('assistant.emptyTitle')}
            description={t('assistant.agent.emptyDescription')}
          />
        ) : (
          /*
           * Announced as it changes. A reply after a ten-second run, and the
           * error card below it, both landed in silence — so a screen-reader
           * user had no way to know the assistant had finished, or failed.
           * `polite` because the answer is worth hearing after whatever the
           * person is doing, not on top of it.
           */
          <View style={{ gap: space[3] }} accessibilityLiveRegion="polite">
            {entries.map((entry, index) => {
              if (entry.kind === 'you') {
                return (
                  <View key={entry.id} style={{ alignItems: 'flex-end' }}>
                    <View style={[styles.you, { backgroundColor: c.well }]}>
                      <Txt size="sm">{entry.text}</Txt>
                    </View>
                  </View>
                )
              }
              if (entry.kind === 'step') {
                return <StepRow key={entry.id} step={entry.step} onUndo={undoStep} />
              }
              if (entry.kind === 'thought') {
                return (
                  <ThoughtRow
                    key={entry.id}
                    text={entry.text}
                    live={busy && index === entries.length - 1}
                  />
                )
              }
              if (entry.kind === 'note') {
                // Narration while it is still working. Quieter than an answer on
                // purpose: it is not the reply, and styling it like one makes a
                // run look finished when it is not. The app's own notes are
                // stored in English and shown in the language on screen.
                return (
                  <Txt key={entry.id} size="sm" tone="muted" style={{ fontStyle: 'italic' }}>
                    {entry.app === true ? appNoteText(entry.text, domain) : entry.text}
                  </Txt>
                )
              }
              if (entry.kind === 'error') {
                return (
                  <View
                    key={entry.id}
                    style={[styles.reply, { borderColor: c.danger, backgroundColor: c.dangerSoft }]}
                  >
                    <Txt size="sm" tone="danger">
                      {entry.text}
                    </Txt>
                  </View>
                )
              }
              return (
                <View key={entry.id} style={[styles.reply, { borderColor: c.hairline }]}>
                  <Txt size="sm">{entry.text}</Txt>
                  <View style={styles.replyActions}>
                    <Button
                      label={isCopied(entry.id) ? t('assistant.copied') : t('assistant.copy')}
                      icon={isCopied(entry.id) ? 'check' : 'copy'}
                      variant="ghost"
                      onPress={() => copy(entry.text, entry.id)}
                    />
                    <Button
                      label={t('assistant.saveToSnippets')}
                      icon="bookmark"
                      variant="ghost"
                      onPress={() => {
                        saveAnswer(entry.text, askedBefore(index))
                      }}
                    />
                  </View>
                </View>
              )
            })}
            {/* Only while nothing else is moving. A spinner under a step that is
                already spinning says the same thing twice. */}
            {busy && entries.at(-1)?.kind !== 'step' && entries.at(-1)?.kind !== 'thought' ? (
              <Thinking model={settings.model} />
            ) : null}
          </View>
        )}

        {/* Openers, and ONLY while the thread is empty — the web app does the
            same, in the same place, for the same reason. They are what a person
            reads when they do not know what to ask, which stops being true the
            moment they have asked. Left in permanently they sat between the
            transcript and the box, so every turn pushed a row of unrelated
            prompts against the last reply and squeezed the conversation. */}
        {entries.length === 0 ? (
          <View style={[styles.prompts, { marginBottom: space[2] }]}>
            {AGENT_PROMPTS.map((key) => {
              const p = t(`assistant.agent.prompts.${key}`)
              return (
                <Button
                  key={key}
                  label={p}
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onPress={() => {
                    send(p)
                  }}
                />
              )
            })}
          </View>
        ) : null}

        <View style={styles.composer}>
          <TextInput
            value={prompt}
            onChangeText={setPrompt}
            placeholder={t('assistant.agent.placeholder')}
            placeholderTextColor={c.text3}
            accessibilityLabel={t('assistant.ask')}
            returnKeyType="send"
            editable={!busy}
            onSubmitEditing={submit}
            style={[
              styles.input,
              {
                color: busy ? c.text3 : c.text1,
                backgroundColor: c.well,
                borderColor: c.hairlineStrong,
              },
            ]}
          />
          {busy ? (
            // Stop rather than a disabled send: a run that has gone wrong is
            // exactly when a person most needs a control, and the loop checks
            // the flag between every round.
            <Button label={t('assistant.stop')} variant="outline" onPress={stop} />
          ) : (
            <IconButton
              icon="arrow-up"
              label={t('assistant.send')}
              disabled={!prompt.trim()}
              onPress={submit}
            />
          )}
        </View>
      </Panel>

      <Txt size="sm" tone="secondary">
        {t('assistant.agent.footer')}
      </Txt>

      <ThreadListSheet
        open={browsing}
        threads={threads}
        activeId={activeId}
        byId={byId}
        onOpen={openThread}
        onNew={() => {
          clear()
          openThread(null)
        }}
        onClose={() => setBrowsing(false)}
      />
    </Screen>
  )
}

/**
 * Openers that exercise the surface rather than showing off.
 *
 * Two reads and two writes, and each one is a task with an id in the middle of
 * it — which is the shape that actually tests whether a small model can chain
 * `memory.search` into a write instead of inventing an id.
 */
const AGENT_PROMPTS = ['waiting', 'add', 'noDeadline', 'flag'] as const

/** The frame only; the transcript and composer are `transcriptStyles`, shared with `ScriptedScreen`. */
const frame = StyleSheet.create({
  keyboard: { flex: 1 },
})

/**
 * What the model thought before answering, folded away — the web transcript's
 * `ThoughtRow`, for the phone. Closed by default; while it is still being
 * written it says "Thinking…" and shows its latest line.
 */
function ThoughtRow({ text, live }: { text: string; live: boolean }) {
  const { t } = useTranslation('screens')
  const [open, setOpen] = useState(false)
  const latest = text.trim().split('\n').filter(Boolean).at(-1) ?? ''
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={live ? t('assistant.thought.liveLabel') : t('assistant.thought.label')}
        onPress={() => setOpen((was) => !was)}
        hitSlop={8}
      >
        <Txt size="xs" tone="muted">
          {open ? '▾ ' : '▸ '}
          {live ? t('assistant.thought.live') : t('assistant.thought.done')}
        </Txt>
      </Pressable>
      {open ? (
        <Txt size="xs" tone="muted" style={{ marginTop: space[1], paddingLeft: space[3] }}>
          {text}
        </Txt>
      ) : live && latest ? (
        <Txt
          size="xs"
          tone="muted"
          numberOfLines={1}
          style={{ marginTop: space[1], fontStyle: 'italic' }}
        >
          {latest}
        </Txt>
      ) : null}
    </View>
  )
}
