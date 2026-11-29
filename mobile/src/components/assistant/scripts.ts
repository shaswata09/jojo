/**
 * The Assistant's scripted replies: which worked example answers a message
 * when no model is connected. Rendered by `ScriptedScreen.tsx`; the matcher is
 * checked in `scripts.test.ts`.
 *
 * This table and `scriptFor` sat at the top of `screens/AssistantScreen.tsx`,
 * above an agent screen that never reads them, and could only be checked by
 * reading the file as text. Out here they are a pure module — no React Native
 * import — so the test runs the matcher itself. Web keeps its own at
 * `web/src/components/assistant/scripts.ts` with the same ids, cues and tags;
 * the two differ in where the words come from (see below), which is why this
 * is a twin and not an import.
 */

import type { SnippetTag } from '@jojo/service/core/model'

/**
 * A worked example, and the prompt that produces it.
 *
 * Every reply on the scripted screen comes from this list. Nothing is
 * generated, nothing is fetched, and no reply is ever shown without the badge
 * saying so — the badge is part of the component rather than something a call
 * site can forget.
 */
export type Script = {
  id: string
  /** Words in a typed message that pick this script over the fallback. */
  cues: string[]
  /** The tag a snippet made from the reply is filed under. */
  tag: SnippetTag
}

/*
 * The words — the quick-action label, the reply, and the title a snippet made
 * from it is filed under — are in the `screens` catalog under
 * `assistant.scripts.<id>`, so each worked example reads in the reader's
 * language. The cues stay here: they are matched against what was typed.
 */
export const SCRIPTS: Script[] = [
  {
    id: 'cover-letter',
    cues: ['cover letter', 'letter of application', 'motivation'],
    tag: 'Cover letter',
  },
  {
    id: 'tailor-cv',
    cues: ['cv', 'resume', 'tailor'],
    tag: 'Application form',
  },
  {
    id: 'parse-posting',
    cues: ['posting', 'parse', 'job ad', 'advert'],
    tag: 'Application form',
  },
  {
    id: 'follow-up',
    cues: ['follow up', 'follow-up', 'chase', 'nudge', 'email'],
    tag: 'Email',
  },
  {
    id: 'interview',
    cues: ['interview', 'job talk', 'chalk talk', 'campus visit'],
    tag: 'Application form',
  },
]

/**
 * What comes back when nothing in the message matches a script.
 *
 * It says what it is rather than improvising, because the alternative — a
 * plausible-sounding paragraph about whatever was typed — is the exact thing a
 * screen with no model behind it must not do.
 */
export const FALLBACK: Script = {
  id: 'fallback',
  cues: [],
  tag: 'Application form',
}

/** First script with a cue in the message. Order in SCRIPTS breaks ties. */
export function scriptFor(text: string): Script {
  const haystack = text.toLowerCase()
  return SCRIPTS.find((s) => s.cues.some((cue) => haystack.includes(cue))) ?? FALLBACK
}

export type Message = {
  id: string
  role: 'you' | 'assistant'
  text: string
  /** Set when the reply came from the worked-example list rather than a model. */
  scriptId?: string
  /** Set when a real request failed, so the row can say what went wrong. */
  failed?: boolean
}
