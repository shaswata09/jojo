/**
 * The one distinction every write builder in this directory rests on.
 *
 *   `{ }`                  leave the field alone
 *   `{ field: undefined }` clear the field
 *
 * A tool's schema drops an explicit `undefined` before the tool sees it, so a
 * clear that is not turned into the tool's own spelling of one — `null` for a
 * nullable field, `''` for a text field — arrives as "not mentioned". The save
 * reports success and the old value stays. Nothing downstream can notice: the
 * write that was sent is a valid write.
 *
 * `exactOptionalPropertyTypes` refuses `{ field: undefined }` at compile time
 * while the forms and the undo paths still produce it at run time, which is why
 * the patches below are cast.
 */

import { describe, expect, it } from 'vitest'
import { asNull, asText, present } from './patch'

type Patch = {
  appliedOn?: string
  flagged?: boolean
  rounds?: number
  role?: string
  offer?: { comp: string } | null
}

/** A patch that names `field` and gives it no value: the spelling of a clear. */
const clearing = (field: keyof Patch): Patch => ({ [field]: undefined }) as unknown as Patch

describe('asNull, a nullable tool field', () => {
  it('turns a key that is present and undefined into an explicit null', () => {
    const input = asNull('appliedOn', clearing('appliedOn'), 'appliedOn')
    expect(input).toEqual({ appliedOn: null })
    // `toEqual` reads an undefined value and a missing key as the same thing;
    // the tool does not, so the key and its value are both checked outright.
    expect(Object.hasOwn(input, 'appliedOn')).toBe(true)
    expect(input.appliedOn).toBeNull()
  })

  it('leaves out a key the patch never mentioned', () => {
    const patch: Patch = { role: 'Lecturer' }
    const input = asNull('appliedOn', patch, 'appliedOn')
    expect(Object.keys(input)).toEqual([])
  })

  it('passes a value through unchanged', () => {
    const offer = { comp: '$120k' }
    const patch: Patch = { appliedOn: '2026-09-01', offer }
    expect(asNull('appliedOn', patch, 'appliedOn')).toEqual({ appliedOn: '2026-09-01' })
    expect(asNull('offer', patch, 'offer').offer).toBe(offer)
  })

  it('keeps false, zero and an empty string as the values they are', () => {
    // Only a missing value is a clear. "Not flagged" is a thing a person says.
    const patch: Patch = { flagged: false, rounds: 0, role: '' }
    expect(asNull('flagged', patch, 'flagged')).toEqual({ flagged: false })
    expect(asNull('rounds', patch, 'rounds')).toEqual({ rounds: 0 })
    expect(asNull('role', patch, 'role')).toEqual({ role: '' })
  })

  it('keeps a null the caller already spelled', () => {
    const patch: Patch = { offer: null }
    const input = asNull('offer', patch, 'offer')
    expect(Object.hasOwn(input, 'offer')).toBe(true)
    expect(input.offer).toBeNull()
  })

  it('writes under the tool’s name for the field, not the record’s', () => {
    const patch: Patch = { appliedOn: '2026-09-01' }
    expect(asNull('on', patch, 'appliedOn')).toEqual({ on: '2026-09-01' })
    expect(asNull('on', clearing('appliedOn'), 'appliedOn')).toEqual({ on: null })
  })
})

describe('asText, a required-string tool field', () => {
  it('turns a key that is present and undefined into an empty string', () => {
    const input = asText('role', clearing('role'), 'role')
    expect(Object.hasOwn(input, 'role')).toBe(true)
    expect(input.role).toBe('')
  })

  it('leaves out a key the patch never mentioned', () => {
    const patch: Patch = { appliedOn: '2026-09-01' }
    expect(Object.keys(asText('role', patch, 'role'))).toEqual([])
  })

  it('passes a string through unchanged', () => {
    const patch: Patch = { role: 'Lecturer' }
    expect(asText('role', patch, 'role')).toEqual({ role: 'Lecturer' })
  })
})

describe('present, a key the caller supplied a value for', () => {
  it('leaves out an undefined value', () => {
    expect(Object.keys(present('deadline', undefined))).toEqual([])
  })

  it('keeps every other value, null and false included', () => {
    // `null` is how a form deletes a deadline, so it has to arrive as one.
    const cleared = present('deadline', null)
    expect(Object.hasOwn(cleared, 'deadline')).toBe(true)
    expect(cleared.deadline).toBeNull()
    expect(present('flagged', false)).toEqual({ flagged: false })
    expect(present('deadline', '2026-10-15')).toEqual({ deadline: '2026-10-15' })
  })
})
