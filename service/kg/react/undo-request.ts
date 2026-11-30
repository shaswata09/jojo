/**
 * L4 — what the graph does when the platform says "the user asked to undo".
 *
 * `Host.onUndoRequest` hands over a direction; the adapter has already decided
 * which keystroke that was and whether to suppress it (`webHost` owns the ⌘Z
 * chord and the "not while the caret is in a text field" guard, and
 * `web/src/lib/host.test.ts` holds it to them). What is left is here: which
 * direction runs which half of the runtime, and that the answer is said out
 * loud either way.
 *
 * It was a `useCallback` body inside `KgProvider`'s `useHostBindings`, in a
 * file with JSX in it that no test imports (D20), so `undo` could be wired to
 * `runtime.redo()` and back with the whole suite green — ⌘Z redoing and ⇧⌘Z
 * undoing, in the browser. Same move `undo.ts` and `use-tool.ts` made: the
 * decision takes its collaborators as arguments, the hook is the `useCallback`
 * around it, and `undo-request.test.ts` runs it against a real repository.
 */

import type { DomainText } from '../core/domain-text'
import type { ToolRuntime } from '../tools/runtime'
import type { UndoDirection } from './host'
import type { ToastOptions } from './toast'
import { undoShortcutToast } from './undo'

/**
 * Said out loud rather than swallowed, refused or not: a shortcut that does
 * nothing and reports nothing reads as a shortcut that is not wired up, and
 * the next thing the user does is press it again. In the app's words — see
 * `undoShortcutToast`.
 */
export function undoRequestWith(
  runtime: Pick<ToolRuntime, 'undo' | 'redo'>,
  toast: (options: ToastOptions) => void,
  text: DomainText,
  direction: UndoDirection,
): void {
  const result = direction === 'redo' ? runtime.redo() : runtime.undo()
  toast(undoShortcutToast(result, direction, text))
}
