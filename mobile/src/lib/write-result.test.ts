/**
 * The refusal a stage move shows instead of its success line — the phone's
 * copy of the web's `write-result.test.ts`, case for case, because the rule is
 * the same and only the catalog the two sentences come from differs.
 */

import { describe, expect, it } from 'vitest'
import { announceRefusal, refusalToast } from './write-result'

describe('refusalToast', () => {
  it('says nothing about a write that went through', () => {
    expect(refusalToast({ ok: true })).toBeNull()
  })

  it('says nothing for a hook that still returns nothing', () => {
    expect(refusalToast(undefined)).toBeNull()
  })

  it("names a refusal in the tool's own words", () => {
    expect(refusalToast({ ok: false, errors: [{ message: 'Cannot be blank.' }] })).toEqual({
      title: 'That did not save',
      description: 'Cannot be blank.',
      tone: 'danger',
    })
  })

  it('still says something when the refusal carries no message', () => {
    expect(refusalToast({ ok: false, errors: [] })?.description).toBe(
      'Something about that record did not fit.',
    )
  })
})

describe('announceRefusal', () => {
  it('shows the refusal and reports it', () => {
    const shown: unknown[] = []
    expect(announceRefusal({ ok: false, errors: [{ message: 'No.' }] }, (t) => shown.push(t))).toBe(
      true,
    )
    expect(shown).toHaveLength(1)
  })

  it('stays quiet on success', () => {
    const shown: unknown[] = []
    expect(announceRefusal({ ok: true }, (t) => shown.push(t))).toBe(false)
    expect(shown).toHaveLength(0)
  })
})
