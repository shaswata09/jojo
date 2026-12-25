/**
 * L4 — the change log in Settings, for both apps: its rows, and its Undo and
 * Redo.
 *
 * Which row a press reaches is `journalLog` in `repo/journal-log.ts`. The two
 * panels each held their own copy of that rule ("the top row, unless…"), and
 * both copies were wrong in the same way.
 */

import type { DomainText } from '../core/domain-text'
import { journalLog } from '../repo/journal-log'
import type { JournalLog } from '../repo/journal-log'
import type { Repository } from '../repo/repository'
import type { UndoDirection } from './host'
import { useGraph, useKg } from './kg-context'
import { useToast } from './toast'
import type { ToastOptions } from './toast'

/**
 * One press. Read again here rather than taken from the render the button was
 * drawn in: a write that landed in between may have moved the answer.
 *
 * Said in the ⌘Z toast's words, which are already in every language.
 */
export function stepLogWith(
  repo: Pick<Repository, 'audit' | 'canRevert' | 'revert'>,
  toast: (options: ToastOptions) => void,
  text: DomainText,
  direction: UndoDirection,
): void {
  const step = journalLog(repo.audit, repo.canRevert)[direction]
  if (step === null) {
    toast({ title: text.undo.refused(direction, 'nothing') })
    return
  }
  repo.revert(step.revertId)
  const label = text.undo.journal(step.change.label)
  toast({
    title: text.undo.done(direction),
    ...(label === undefined ? {} : { description: label }),
  })
}

export function useJournalLog(): JournalLog & { step: (direction: UndoDirection) => void } {
  const { repo, text } = useKg()
  const { toast } = useToast()
  // Read for its effect on rendering, not for its value: the audit ring is a
  // plain getter and nothing re-renders when it grows. The graph subscription
  // ticks on exactly the same commits.
  useGraph()
  return {
    ...journalLog(repo.audit, repo.canRevert),
    step: (direction) => stepLogWith(repo, toast, text, direction),
  }
}
