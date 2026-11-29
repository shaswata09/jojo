/**
 * Which worked example answers a typed message on the scripted Assistant.
 *
 * The matcher could not be run while it lived inside `AssistantScreen.tsx`
 * (that file imports React Native, which this runner does not load). The cases
 * are the ones web's `components/assistant/scripts.test.ts` holds its own
 * matcher to, because the two tables are meant to answer alike.
 */

import { describe, expect, it } from 'vitest'
import { FALLBACK, SCRIPTS, scriptFor } from './scripts'

describe('scriptFor on the phone', () => {
  it('picks the script whose cue is in the message, case-insensitively', () => {
    expect(scriptFor('Help with my COVER LETTER').id).toBe('cover-letter')
    expect(scriptFor('a campus visit next week').id).toBe('interview')
  })

  it('breaks ties by the order of SCRIPTS', () => {
    // "posting" cues parse-posting, "tailor" cues tailor-cv, which comes first.
    expect(scriptFor('tailor this posting').id).toBe('tailor-cv')
  })

  it('falls back when nothing matches, rather than improvising', () => {
    expect(scriptFor('what is the weather')).toBe(FALLBACK)
    expect(scriptFor('')).toBe(FALLBACK)
  })

  it('keeps the five worked examples, each with cues and a tag to file under', () => {
    expect(SCRIPTS.map((s) => s.id)).toEqual([
      'cover-letter',
      'tailor-cv',
      'parse-posting',
      'follow-up',
      'interview',
    ])
    for (const s of SCRIPTS) {
      expect(s.cues.length, s.id).toBeGreaterThan(0)
      // Lower case, because the message is folded before it is searched.
      for (const cue of s.cues) expect(cue, s.id).toBe(cue.toLowerCase())
    }
    // The fallback is never matched by a cue; it is what is left.
    expect(FALLBACK.cues).toEqual([])
  })
})
