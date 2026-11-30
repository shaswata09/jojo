/**
 * Moving a snippet to another filing, and the Undo that moves it back — in one
 * place that can be run.
 *
 * `SnippetsTool` did this inside its `onMove` handler: write the new tag, move
 * the open editor's baseline with it, raise a toast whose Undo writes the tag
 * the snippet came from. A test cannot mount the tool (D20), and with the Undo
 * writing the NEW tag instead the suite stayed green — the toast went away and
 * the snippet stayed where it had been moved to.
 *
 * The write, the editor's refile and the toast are handed in; which tag each
 * call carries is decided here. `snippet-move.test.ts` runs it against the real
 * `vault.snippet.update` and reads the store back after Undo.
 */
import type { Snippet, SnippetTag } from '@jojo/service/core/model'
import type { WriteResult } from '@/components/common/write-result'

export type MoveSnippetDeps = {
  /** `useVault().updateSnippet`, as the tool uses it: a new tag for one snippet. */
  update: (id: string, patch: { tag: SnippetTag }) => WriteResult
  /** Shows a refusal and answers true; answers false for a write that landed. */
  refused: (result: WriteResult) => boolean
  /** Moves the open editor's baseline, when it is open on this snippet. */
  refile: (tag: SnippetTag) => void
  /** The "moved" toast, with the Undo to put on it. */
  say: (undo: () => void) => void
}

export function moveSnippet(
  deps: MoveSnippetDeps,
  snippet: Pick<Snippet, 'id' | 'tag'>,
  next: SnippetTag,
): void {
  const before = snippet.tag
  if (deps.refused(deps.update(snippet.id, { tag: next }))) return
  // The move is stored, so the open editor's baseline moves with it: a
  // filing the store already holds is not an unsaved change, and Save in that
  // editor must not be the thing that files it back.
  deps.refile(next)
  deps.say(() => {
    if (deps.refused(deps.update(snippet.id, { tag: before }))) return
    deps.refile(before)
  })
}
