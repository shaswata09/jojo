/**
 * Leaving the assistant's approval sheet must never run the step it asked about.
 *
 * The handlers are run here against the real run registry and the real agent
 * loop, parked on a real approval: a model that asks to delete an application,
 * and a tool host that records whether the delete was reached. That is the
 * question the sheet exists to ask, so that is what each exit is checked
 * against — not a boolean, but whether the application is still there.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import type { ToolHost } from '@jojo/service/agent/execute'
import type { NodeId } from '@jojo/service/core/model'
import type { Turn } from '@jojo/service/core/model-server'
import { MutableSnapshot } from '@jojo/service/core/snapshot'
import { createAgentRuns } from '@jojo/service/react/agent-runs'
import { approvalHandlers } from './approval-answer'

const THREAD = 'thread:a' as NodeId

/** A model that asks to delete something, once, and then says it is done. */
function deleting() {
  let asked = false
  return async (): Promise<Turn> => {
    if (asked) return { ok: true, text: 'done', toolCalls: [], finishReason: 'stop' }
    asked = true
    return {
      ok: true,
      text: null,
      toolCalls: [{ id: 'c1', name: 'application_delete', args: { id: 'app:1' }, raw: '{}' }],
      finishReason: 'tool_calls',
    }
  }
}

/** A run parked on "Delete application?", with the sheet's handlers over it. */
async function parked() {
  const ran: string[] = []
  const host: ToolHost = {
    memory: () => new MutableSnapshot(),
    today: () => '2026-09-14',
    check: (_n, input) => ({ ok: true, value: input }),
    run: (name) => {
      ran.push(name)
      return { ok: true, output: null, announcement: { title: 'Done' }, undo: null }
    },
  }
  const runs = createAgentRuns()
  const settled = vi.fn()
  runs.start({
    threadId: THREAD,
    prompt: 'delete it',
    history: [],
    llm: () => deleting(),
    host,
    onSettled: settled,
  })
  // Generous: the first run in a cold process also loads the loop and the catalog.
  await vi.waitFor(() => expect(runs.waiting()).toHaveLength(1), { timeout: 10_000 })
  const run = runs.waiting()[0]
  expect(run?.pending?.step.name).toBe('application.delete')

  const report = vi.fn()
  const handlers = approvalHandlers(runs, run, run?.pending?.step.destructive === true, report)
  const finished = () => vi.waitFor(() => expect(settled).toHaveBeenCalled(), { timeout: 10_000 })
  return { handlers, ran, report, finished, runs }
}

describe('the assistant’s approval sheet, asked "Delete application?"', () => {
  it('does not delete when the sheet is swiped away, tapped out of or backed out of', async () => {
    const { handlers, ran, finished, runs } = await parked()

    handlers.onDismiss()
    await finished()

    expect(ran).toEqual([])
    expect(runs.get(THREAD)?.pending).toBeNull()
  })

  it('does not delete when "Don’t" is pressed', async () => {
    const { handlers, ran, finished } = await parked()

    handlers.onDecline()
    await finished()

    expect(ran).toEqual([])
  })

  it('deletes only when "Allow" is pressed', async () => {
    const { handlers, ran, finished } = await parked()
    expect(ran).toEqual([])

    handlers.onAllow()
    await finished()

    expect(ran).toEqual(['application.delete'])
  })

  it('counts the two buttons as what they were, and a dismissal not at all', async () => {
    const dismissed = await parked()
    dismissed.handlers.onDismiss()
    await dismissed.finished()
    expect(dismissed.report).not.toHaveBeenCalled()

    const declined = await parked()
    declined.handlers.onDecline()
    await declined.finished()
    expect(declined.report.mock.calls).toEqual([
      ['assistant_tool_decided', { decision: 'declined', destructive: true }],
    ])

    const allowed = await parked()
    allowed.handlers.onAllow()
    await allowed.finished()
    expect(allowed.report.mock.calls).toEqual([
      ['assistant_tool_decided', { decision: 'approved', destructive: true }],
    ])
  })

  it('answers nothing when no run is waiting', () => {
    const decide = vi.fn()
    const handlers = approvalHandlers({ decide }, undefined, false, vi.fn())

    handlers.onDismiss()
    handlers.onDecline()
    handlers.onAllow()

    expect(decide).not.toHaveBeenCalled()
  })
})

/*
 * Text pins, not executed tests: nothing here can mount `ApprovalSheet`, so
 * what is left in its JSX — which control is handed which of the three
 * handlers — is read off the source, comments removed.
 */
describe('the approval sheet’s controls', () => {
  const sheet = readFileSync(
    path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      '../components/assistant/ApprovalSheet.tsx',
    ),
    'utf8',
  )
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')

  it('builds its handlers from the tested mapping and decides nothing itself', () => {
    expect(sheet).toMatch(
      /const answer = approvalHandlers\(runs, run, step\?\.destructive === true, report\)/,
    )
    expect(sheet).not.toMatch(/\.decide\(/)
  })

  it('hands the sheet’s close the dismissal, which is a no', () => {
    const closes = sheet.match(/\bonClose=\{[^}]*\}/g)
    expect(closes).toEqual(['onClose={answer.onDismiss}'])
  })

  it('hands "Don’t" the decline and "Allow" the approval', () => {
    const buttons = sheet.match(/<Button\b[\s\S]*?\/>/g) ?? []
    const handlerOf = (label: string) =>
      buttons
        .filter((b) => b.includes(`label={t('${label}')}`))
        .map((b) => b.match(/\bonPress=\{([^}]*)\}/)?.[1])

    expect(buttons).toHaveLength(2)
    expect(handlerOf('trace.dont')).toEqual(['answer.onDecline'])
    expect(handlerOf('trace.allow')).toEqual(['answer.onAllow'])
  })
})
