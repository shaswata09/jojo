/**
 * A pipeline's cadence, tested as the pure functions it is.
 *
 * Moved out of `proposal.test.ts` with the functions, each case under the
 * title it already had. Every instant is passed in, so "a day later" is an
 * argument rather than a wait.
 */

import { describe, expect, it } from 'vitest'
import {
  IDLE_ROUNDS_BEFORE_SHUTDOWN,
  WORKING_GAP_MS,
  intervalMs,
  isDue,
  scheduleOf,
  shouldOfferShutdown,
} from './pipeline-schedule'

describe('when a pipeline offers to switch itself off', () => {
  it('waits for two empty rounds, not one', () => {
    expect(shouldOfferShutdown(1, 0)).toBe(false)
    expect(shouldOfferShutdown(IDLE_ROUNDS_BEFORE_SHUTDOWN, 0)).toBe(true)
  })

  /*
   * The case the constant exists for. A queue the user has not answered is the
   * opposite of "nothing left to do", and asking to shut down while cards sit
   * unanswered reads as the app giving up on its own suggestions.
   */
  it('never offers while suggestions are still waiting for an answer', () => {
    expect(shouldOfferShutdown(99, 1)).toBe(false)
  })
})

describe('when the next round is due', () => {
  const at = (ms: number) => new Date(Date.parse('2026-08-23T09:00:00.000Z') + ms).toISOString()
  const START = at(0)

  it('runs a pipeline that has never run, immediately', () => {
    expect(isDue('daily', undefined, START)).toBe(true)
  })

  /*
   * The case the whole cadence exists for. A daily pipeline that just found six
   * things has no business waiting until tomorrow to look for a seventh — the
   * toggle promises it works through the backlog, and a schedule applied while
   * there is still work turns that into a poll.
   */
  it('keeps a working pipeline working, whatever its schedule says', () => {
    expect(isDue('weekly', START, at(WORKING_GAP_MS - 1), 0)).toBe(false)
    expect(isDue('weekly', START, at(WORKING_GAP_MS), 0)).toBe(true)
    expect(isDue('daily', START, at(WORKING_GAP_MS), 1)).toBe(true)
  })

  /*
   * And the other half: once it has proven twice that there is nothing left,
   * the schedule takes over. This is the state a pipeline spends its life in.
   */
  it('falls back to the schedule once it has run out of work', () => {
    const idle = IDLE_ROUNDS_BEFORE_SHUTDOWN
    expect(isDue('daily', START, at(WORKING_GAP_MS), idle)).toBe(false)
    expect(isDue('daily', START, at(intervalMs('daily')), idle)).toBe(true)
    expect(isDue('hourly', START, at(intervalMs('hourly')), idle)).toBe(true)
    expect(isDue('hourly', START, at(intervalMs('hourly') - 1), idle)).toBe(false)
  })

  it('reads a schedule nobody recognises as daily', () => {
    expect(scheduleOf('fortnightly')).toBe('daily')
    expect(scheduleOf('  WEEKLY ')).toBe('weekly')
    expect(intervalMs('nonsense')).toBe(intervalMs('daily'))
  })

  it('runs rather than stalling when a stored instant is unreadable', () => {
    expect(isDue('daily', 'not a date', START, 99)).toBe(true)
  })
})
