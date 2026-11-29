/**
 * The refusal rule both apps bind their own two sentences to.
 *
 * Each app keeps its own `write-result.test.ts` for the words it supplies;
 * this one holds the rule itself, and the one thing only this file can see —
 * that the words are read when a refusal is shown, not when the module loads.
 */

import { describe, expect, it } from 'vitest'
import { announceRefusalWith, refusalToastWith } from './write-result'
import type { RefusalWords } from './write-result'

const WORDS: RefusalWords = { title: () => 'Title', fallback: () => 'Fallback' }

describe('refusalToastWith', () => {
  it('says nothing about a write that went through, or a hook that returns nothing', () => {
    expect(refusalToastWith({ ok: true }, WORDS)).toBeNull()
    expect(refusalToastWith(undefined, WORDS)).toBeNull()
    expect(refusalToastWith(null, WORDS)).toBeNull()
  })

  it("puts the tool's first message under the app's title", () => {
    const refused = {
      ok: false as const,
      errors: [{ message: 'Cannot be blank.' }, { message: 'x' }],
    }
    expect(refusalToastWith(refused, WORDS)).toEqual({
      title: 'Title',
      description: 'Cannot be blank.',
      tone: 'danger',
    })
  })

  it("falls back to the app's sentence when the refusal carries no message", () => {
    expect(refusalToastWith({ ok: false, errors: [] }, WORDS)?.description).toBe('Fallback')
  })

  it('reads the words when the refusal is shown, so a language switch is followed', () => {
    let language = 'en'
    const words: RefusalWords = {
      title: () => (language === 'en' ? 'That did not save' : 'Nicht gespeichert'),
      fallback: () => language,
    }
    expect(refusalToastWith({ ok: false, errors: [] }, words)?.title).toBe('That did not save')
    language = 'de'
    expect(refusalToastWith({ ok: false, errors: [] }, words)).toEqual({
      title: 'Nicht gespeichert',
      description: 'de',
      tone: 'danger',
    })
  })

  it('asks for no words at all on a write that went through', () => {
    const asked: string[] = []
    const words: RefusalWords = {
      title: () => (asked.push('title'), ''),
      fallback: () => (asked.push('fallback'), ''),
    }
    refusalToastWith({ ok: true }, words)
    expect(asked).toEqual([])
  })
})

describe('announceRefusalWith', () => {
  it('shows the refusal once and reports it', () => {
    const shown: unknown[] = []
    expect(
      announceRefusalWith({ ok: false, errors: [{ message: 'No.' }] }, (t) => shown.push(t), WORDS),
    ).toBe(true)
    expect(shown).toEqual([{ title: 'Title', description: 'No.', tone: 'danger' }])
  })

  it('stays quiet on success', () => {
    const shown: unknown[] = []
    expect(announceRefusalWith({ ok: true }, (t) => shown.push(t), WORDS)).toBe(false)
    expect(shown).toHaveLength(0)
  })
})
