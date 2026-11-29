/**
 * The phone's Assistant wiring, where it had drifted from the web's.
 *
 * `AgentScreen` builds the same `useAgent` options web builds once in
 * `web/src/lib/use-conversation.ts`, and three lines of the phone's copy were
 * behind:
 *
 * - the chooser and summariser took one argument where the port passes two
 *   (`ask(messages, signal?)`, `service/kg/agent/retrieve-llm.ts`), so Stop
 *   ended the loop and left their request on the socket until its timeout;
 * - a conversation filed under an application never named that application
 *   to the model (`focus`), though the screen can file one;
 * - the stored entries and the replayed history were rebuilt on every render,
 *   and `useAgent` rebuilds `send` whenever either changes identity.
 *
 * Nothing is mounted here (the screen imports React Native, which this runner
 * does not load), so each assertion is a narrow read of the line that makes
 * the decision, comments removed. The matcher that moved out with the scripted
 * screen is pure and is run, in `components/assistant/scripts.test.ts`.
 */

import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel: string) =>
  readFileSync(path.join(SRC, rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')

describe('the phone’s Assistant wiring matches the port it is written against', () => {
  const screen = read('screens/AssistantScreen.tsx')

  it('cancels a chooser or summariser request when the run is stopped', () => {
    expect(screen).toMatch(
      /ask: \(messages: readonly ChatMessage\[\], signal\?: Cancellation\) => \{\s*const controller = new AbortController\(\)\s*signal\?\.onAbort\?\.\(\(\) => \{\s*controller\.abort\(\)\s*\}\)\s*return agentTurn\(helper, messages, \[\], controller\.signal\)/,
    )
    // The one-argument form, which dropped the signal.
    expect(screen).not.toMatch(/agentTurn\(helper, messages, \[\]\)/)
  })

  it('names the application a conversation is filed under to the model', () => {
    expect(screen).toMatch(
      /const subject = active\?\.applicationId \? byId\.get\(active\.applicationId\) : undefined/,
    )
    expect(screen).toMatch(
      /focusLine\(\{ id: subject\.id, org: subject\.org, role: subject\.role \}\)/,
    )
    expect(screen).toMatch(/\.\.\.\(focus === undefined \? \{\} : \{ focus \}\)/)
  })

  it('keeps the stored entries and the history across renders that did not change the conversation', () => {
    expect(screen).toMatch(
      /const stored = useMemo\(\(\) => \(active \? toAgentEntries\(active\.entries\) : \[\]\), \[active\]\)/,
    )
    expect(screen).toMatch(
      /const history = useMemo\(\s*\(\) => \(active \? historyFor\(active\.entries, active\.contextThrough\)\.history : \[\]\),\s*\[active\],\s*\)/,
    )
    expect(screen).toMatch(/thread: \{\s*id: activeId,\s*entries: stored,\s*history,/)
  })
})

describe('the scripted Assistant lives beside the other assistant components', () => {
  const screen = read('screens/AssistantScreen.tsx')

  it('is its own file, with its script table in a module that can be run', () => {
    expect(existsSync(path.join(SRC, 'components/assistant/ScriptedScreen.tsx'))).toBe(true)
    expect(read('components/assistant/ScriptedScreen.tsx')).toMatch(
      /import \{ FALLBACK, SCRIPTS, scriptFor \} from '@\/components\/assistant\/scripts'/,
    )
    expect(screen).toContain(
      "import { ScriptedScreen } from '@/components/assistant/ScriptedScreen'",
    )
    expect(screen).not.toMatch(/function ScriptedScreen\b/)
    expect(screen).not.toMatch(/\bSCRIPTS\b|\bscriptFor\b/)
  })

  it('draws both screens from one stylesheet, so the split cannot make them drift', () => {
    for (const file of ['screens/AssistantScreen.tsx', 'components/assistant/ScriptedScreen.tsx']) {
      expect(read(file), file).toContain(
        "import { transcriptStyles as styles } from '@/components/assistant/transcript-styles'",
      )
    }
    expect(read('components/assistant/ScriptedScreen.tsx')).not.toMatch(/StyleSheet\.create/)
  })
})
