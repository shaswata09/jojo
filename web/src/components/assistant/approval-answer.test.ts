/**
 * Decline declines.
 *
 * The approval card's two buttons each spelled their own answer inline, and
 * the Decline button's `false` could be turned into `true` with every check
 * green: the assistant asks to delete a record, the person presses Decline,
 * and the delete runs. The answer now lives in `approval-answer.ts`; this runs
 * it against the real run registry and the real agent loop, with a model that
 * asks to delete something, and looks at whether the delete ran.
 *
 * What is left in the JSX is which button names which choice. Nothing here
 * renders a component (D20), so that one binding per button is read as source
 * at the end — a text pin, not an executed test.
 */

import { beforeAll, describe, expect, it, vi } from 'vitest'
import { MutableSnapshot } from '@jojo/service/core/snapshot'
import type { ToolHost } from '@jojo/service/agent/execute'
import type { Turn } from '@jojo/service/core/model-server'
import type { NodeId } from '@jojo/service/core/model'
import { createAgentRuns } from '@jojo/service/react/agent-runs'
import { APPROVAL_ANSWERS, answerApproval } from './approval-answer'
import host from './ApprovalHost.tsx?raw'

const A = 'thread:a' as NodeId

/**
 * The registry loads the agent loop on a run's first turn (a dynamic import),
 * and under a full parallel suite that first load can outlast `waitFor`'s
 * default second. Loaded once up front, every run below starts warm.
 */
beforeAll(async () => {
  await import('@jojo/service/agent/loop')
})

/** Long enough for a loaded machine; a hang still fails, just not at 1s. */
const PATIENCE = { timeout: 10_000 }

/** A model that asks to delete something, once, and then answers. */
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

/** A run parked on its approval, and the tool host that would do the delete. */
async function parked() {
  const run = vi.fn<ToolHost['run']>(() => ({
    ok: true,
    output: null,
    announcement: { title: 'Done' },
    undo: null,
  }))
  const tools: ToolHost = {
    memory: () => new MutableSnapshot(),
    today: () => '2026-09-14',
    check: (_n, input) => ({ ok: true, value: input }),
    run,
  }
  const runs = createAgentRuns()
  const onSettled = vi.fn()
  runs.start({
    threadId: A,
    prompt: 'delete it',
    history: [],
    llm: () => deleting(),
    host: tools,
    onSettled,
  })
  await vi.waitFor(() => expect(runs.get(A)?.pending).not.toBeNull(), PATIENCE)
  const report = vi.fn()
  const settled = () => vi.waitFor(() => expect(onSettled).toHaveBeenCalled(), PATIENCE)
  return { runs, run, report, settled }
}

describe('answering an approval card', () => {
  it('does not run the write when the person declines', async () => {
    const h = await parked()

    answerApproval('decline', A, true, { decide: h.runs.decide, report: h.report })
    await h.settled()

    expect(h.run).not.toHaveBeenCalled()
    expect(h.runs.get(A)?.pending).toBeNull()
  })

  it('runs the write when the person allows it', async () => {
    const h = await parked()

    answerApproval('allow', A, true, { decide: h.runs.decide, report: h.report })
    await h.settled()

    expect(h.run).toHaveBeenCalledTimes(1)
    expect(h.run.mock.calls[0]?.[0]).toBe('application.delete')
  })

  it('reports the answer that was given, and whether the step was destructive', async () => {
    const declined = await parked()
    answerApproval('decline', A, true, { decide: declined.runs.decide, report: declined.report })
    await declined.settled()
    expect(declined.report.mock.calls).toEqual([
      ['assistant_tool_decided', { decision: 'declined', destructive: true }],
    ])

    const allowed = await parked()
    answerApproval('allow', A, false, { decide: allowed.runs.decide, report: allowed.report })
    await allowed.settled()
    expect(allowed.report.mock.calls).toEqual([
      ['assistant_tool_decided', { decision: 'approved', destructive: false }],
    ])
  })

  it('answers the conversation that asked, and only that one', () => {
    const decide = vi.fn()
    answerApproval('decline', A, true, { decide, report: vi.fn() })
    expect(decide.mock.calls).toEqual([[A, false]])
  })

  it('keeps the answer and the reported decision together', () => {
    expect(APPROVAL_ANSWERS).toEqual({
      allow: { allowed: true, decision: 'approved' },
      decline: { allowed: false, decision: 'declined' },
    })
  })
})

/**
 * The binding left in the JSX, read as source (D20), comments stripped so a
 * paragraph about the wiring cannot stand in for it.
 */
const code = host.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1')
const buttons = code.match(/<Button\b[\s\S]*?<\/Button>/g) ?? []
const labelled = (key: string) => buttons.filter((b) => b.includes(`{t('${key}')}`))

describe('the two buttons on the approval card', () => {
  it('binds the Decline button to the decline answer', () => {
    const [button, ...others] = labelled('approval.decline')
    expect(others).toHaveLength(0)
    expect(button).toMatch(
      /onClick=\{\(\)\s*=>\s*answerApproval\(\s*'decline',\s*run\.threadId,\s*destructive,\s*answering,?\s*\)\s*\}/,
    )
  })

  it('binds the Allow button to the allow answer', () => {
    const [button, ...others] = labelled('approval.allow')
    expect(others).toHaveLength(0)
    expect(button).toMatch(
      /onClick=\{\(\)\s*=>\s*answerApproval\(\s*'allow',\s*run\.threadId,\s*destructive,\s*answering,?\s*\)\s*\}/,
    )
  })

  it('answers through the run registry and the analytics report', () => {
    expect(code).toMatch(/const answering = \{\s*decide: runs\.decide,\s*report,?\s*\}/)
    // Nothing on the card answers a run except through the mapping.
    expect(code.match(/\bdecide\(/g)).toBeNull()
  })
})
