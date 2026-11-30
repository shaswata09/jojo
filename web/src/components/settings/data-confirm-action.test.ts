/**
 * The Settings confirmation runs the write its dialog described.
 *
 * Three destructive actions share one dialog. A review swapped two of them
 * inside `DataPanel` and nothing failed, because nothing could press Confirm:
 * the panel cannot be mounted here (D20). The choice is `runPending` now, run
 * below with three recorded handlers; the last block reads the one line the
 * panel keeps, which names its own handlers.
 */

import { describe, expect, it } from 'vitest'
import type { PendingData } from './data-confirm-copy'
import { runPending } from './data-confirm-action'
import dataPanelSource from './DataPanel.tsx?raw'

/** The panel's three writes, each recording that it ran. */
function handlers() {
  const ran: PendingData[] = []
  return {
    ran,
    actions: {
      storage: () => void ran.push('storage'),
      empty: () => void ran.push('empty'),
      demo: () => void ran.push('demo'),
    },
  }
}

describe('confirming a Settings data dialog', () => {
  it('loads the demo data, and clears nothing, when the demo dialog is confirmed', () => {
    const h = handlers()
    expect(runPending('demo', h.actions)).toBe('demo')
    expect(h.ran).toEqual(['demo'])
  })

  it('clears the records, and loads nothing, when the clear dialog is confirmed', () => {
    const h = handlers()
    expect(runPending('empty', h.actions)).toBe('empty')
    expect(h.ran).toEqual(['empty'])
  })

  it('wipes the browser storage only when the storage dialog is confirmed', () => {
    const h = handlers()
    expect(runPending('storage', h.actions)).toBe('storage')
    expect(h.ran).toEqual(['storage'])
  })

  it('runs exactly one write per confirmation, whichever dialog it was', () => {
    for (const pending of ['demo', 'empty', 'storage'] as const) {
      const h = handlers()
      runPending(pending, h.actions)
      expect(h.ran).toEqual([pending])
    }
  })

  it('never clears anything when no dialog is pending', () => {
    // No Confirm button is drawn then; the chain it replaced fell through to
    // the demo load, and so does this — never to either of the two wipes.
    const h = handlers()
    expect(runPending(null, h.actions)).toBe('demo')
    expect(h.ran).toEqual(['demo'])
  })
})

describe('the handlers the Settings panel hands over (source text)', () => {
  const code = dataPanelSource
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')

  it('names each write under the dialog that describes it', () => {
    expect(code).toMatch(
      /const applyPending = \(\) => \{\s*runPending\(pending, \{\s*storage: \(\) => void onClearStorage\(\),\s*empty: \(\) => void onClearRecords\(\),\s*demo: \(\) => void onLoadDemo\(\),\s*\}\)\s*\}/,
    )
    expect(code).toMatch(/onConfirm=\{applyPending\}/)
  })
})
