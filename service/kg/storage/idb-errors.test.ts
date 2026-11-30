/**
 * What a thrown storage error is taken to mean.
 *
 * `classify` is one ternary, and each arm of it is a different thing the user
 * is told and a different thing the write queue does next: `unavailable` is
 * retried, the other three stop it, and `corrupt` alone opens the recovery
 * panel that offers to start fresh. Moving a name from one arm to another
 * breaks nothing that throws — it changes which sentence somebody reads over
 * records that are perfectly intact — so every arm is pinned here by name.
 *
 * Plain objects and `Error`s carrying a `name`, never a `DOMException`: this
 * layer compiles without the DOM, and `errorName` reads the name off whatever
 * it is handed for exactly that reason.
 */

import { describe, expect, it } from 'vitest'
import type { StorageFailureCode } from './driver'
import { classify, messageOf } from './idb-errors'

/** An error as a browser throws one: an `Error` whose `name` says which. */
const named = (name: string, message = 'refused', cause?: unknown): Error => {
  const error = cause === undefined ? new Error(message) : new Error(message, { cause })
  error.name = name
  return error
}

const codeOf = (thrown: unknown): StorageFailureCode => {
  const result = classify<void>(thrown, 'commit')
  if (result.ok) throw new Error('classify answered ok for a thrown value')
  return result.error.code
}

describe('classify', () => {
  it('reads a full disk as quota, which stops the queue and shows the storage-full banner', () => {
    expect(codeOf(named('QuotaExceededError'))).toBe('storage/quota')
    expect(codeOf({ name: 'QuotaExceededError' })).toBe('storage/quota')
  })

  it('reads a database newer than this build as blocked, never as corrupt', () => {
    expect(codeOf(named('VersionError'))).toBe('storage/blocked')
    expect(codeOf({ name: 'VersionError', message: 'the requested version is lower' })).toBe(
      'storage/blocked',
    )
  })

  it('reads a failure decided by the row itself as corrupt', () => {
    for (const name of ['ConstraintError', 'DataError', 'DataCloneError']) {
      expect(codeOf(named(name)), name).toBe('storage/corrupt')
      expect(codeOf({ name }), name).toBe('storage/corrupt')
    }
  })

  it('reads anything it does not recognise as unavailable, the one code that is retried', () => {
    const unknown: unknown[] = [
      named('Error'),
      named('InvalidStateError'),
      named('TransactionInactiveError'),
      named('UnknownError'),
      { name: 'NotFoundError' },
      // A name that is not a string is not a name.
      { name: 42 },
      {},
      'the disk went away',
      42,
      null,
      undefined,
    ]
    for (const thrown of unknown) {
      expect(codeOf(thrown), String(thrown)).toBe('storage/unavailable')
    }
  })

  /**
   * Chrome reports a quota failure inside a transaction as an `AbortError`
   * whose `cause` is the `QuotaExceededError`. Read as the abort it would be
   * `unavailable`, and the queue would retry a write that can never fit.
   */
  it('reads an abort by what caused it, however many aborts it is wrapped in', () => {
    expect(codeOf(named('AbortError', 'aborted', named('QuotaExceededError')))).toBe(
      'storage/quota',
    )
    expect(codeOf(named('AbortError', 'aborted', named('VersionError')))).toBe('storage/blocked')
    expect(codeOf(named('AbortError', 'aborted', { name: 'ConstraintError' }))).toBe(
      'storage/corrupt',
    )
    expect(
      codeOf(named('AbortError', 'outer', named('AbortError', 'inner', named('DataError')))),
    ).toBe('storage/corrupt')
  })

  it('reads an abort with no cause worth naming as unavailable', () => {
    expect(codeOf(named('AbortError'))).toBe('storage/unavailable')
    expect(codeOf(named('AbortError', 'aborted', 'a string says nothing'))).toBe(
      'storage/unavailable',
    )
    expect(codeOf(named('AbortError', 'aborted', {}))).toBe('storage/unavailable')
    // An error that is its own cause is read once, not until the stack runs out.
    const loop = named('AbortError')
    loop.cause = loop
    expect(codeOf(loop)).toBe('storage/unavailable')
  })

  it('does not look past a name that already says what happened', () => {
    // The cause is the detail of a failure that has a name; only an abort is a
    // wrapper to be opened.
    expect(codeOf(named('VersionError', 'newer', named('QuotaExceededError')))).toBe(
      'storage/blocked',
    )
    expect(codeOf(named('TransactionInactiveError', 'late', named('ConstraintError')))).toBe(
      'storage/unavailable',
    )
  })

  it('says which operation failed, under which name, and what the error said', () => {
    expect(classify<void>(named('VersionError', 'a newer build wrote it'), 'open')).toEqual({
      ok: false,
      error: {
        code: 'storage/blocked',
        message: 'open: VersionError — a newer build wrote it',
        context: { name: 'VersionError', operation: 'open' },
      },
    })
    // The name reported is the one the code was decided by: the cause's.
    expect(
      classify<void>(named('AbortError', 'aborted', named('QuotaExceededError', 'full')), 'commit'),
    ).toEqual({
      ok: false,
      error: {
        code: 'storage/quota',
        message: 'commit: QuotaExceededError — aborted',
        context: { name: 'QuotaExceededError', operation: 'commit' },
      },
    })
    // An abort that wraps nothing keeps its own name rather than losing it.
    expect(classify<void>(named('AbortError', 'aborted'), 'replace')).toEqual({
      ok: false,
      error: {
        code: 'storage/unavailable',
        message: 'replace: AbortError — aborted',
        context: { name: 'AbortError', operation: 'replace' },
      },
    })
    expect(classify<void>('the disk went away', 'readAll')).toEqual({
      ok: false,
      error: {
        code: 'storage/unavailable',
        message: 'readAll: error — the disk went away',
        context: { name: '', operation: 'readAll' },
      },
    })
  })
})

describe('messageOf', () => {
  it('takes the message of an error, a string as it is, and the text of anything else', () => {
    expect(messageOf(new Error('no room'))).toBe('no room')
    expect(messageOf('no room')).toBe('no room')
    expect(messageOf(null)).toBe('null')
    expect(messageOf(7)).toBe('7')
  })
})
