/**
 * L4 — the change log in Settings, for both apps: its rows, and the Undo or
 * Redo beside each one.
 *
 * What a row offers is `journalLog` in `repo/journal-log.ts`. The two panels
 * each held their own copy of that rule ("the top row, unless…"), and both
 * copies were wrong in the same way.
 */

import type { DomainText } from '../core/domain-text'
import { journalLog } from '../repo/journal-log'
import type { LogRow } from '../repo/journal-log'
import type { Repository } from '../repo/repository'
import { useGraph, useKg } from './kg-context'
import { useToast } from './toast'
import type { ToastOptions } from './toast'

/**
 * Presses the button on one row, named by its change.
 *
 * The row is read again here rather than taken from the render the button was
 * drawn in: a write that landed in between may have moved the answer. If it
 * did, the press says so and changes nothing, rather than redoing what the
 * person meant to undo.
 *
 * Said in the ⌘Z toast's words, which are already in every language.
 */
export function pressLogRow(
  repo: Pick<Repository, 'audit' | 'canRevert' | 'revert'>,
  toast: (options: ToastOptions) => void,
  text: DomainText,
  pressed: LogRow,
): void {
  const direction = pressed.undone ? 'redo' : 'undo'
  const row = journalLog(repo.audit, repo.canRevert).find((r) => r.entry.id === pressed.entry.id)
  if (row === undefined || row.revertId === null || row.undone !== pressed.undone) {
    toast({ title: text.undo.refused(direction, 'changed') })
    return
  }
  repo.revert(row.revertId)
  const label = text.undo.journal(row.entry.label)
  toast({
    title: text.undo.done(direction),
    ...(label === undefined ? {} : { description: label }),
  })
}

export function useJournalLog(): { rows: readonly LogRow[]; press: (row: LogRow) => void } {
  const { repo, text } = useKg()
  const { toast } = useToast()
  // Read for its effect on rendering, not for its value: the audit ring is a
  // plain getter and nothing re-renders when it grows. The graph subscription
  // ticks on exactly the same commits.
  useGraph()
  return {
    rows: journalLog(repo.audit, repo.canRevert),
    press: (row) => pressLogRow(repo, toast, text, row),
  }
}
