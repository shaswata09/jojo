/**
 * The two sequences in `ApplicationDialog` that have consequences after the
 * dialog is gone: Save in create mode, and closing a form with text in it.
 *
 * Both were bodies inside the component, where nothing could run them (D20),
 * and both had one line that could be removed or inverted with the whole gate
 * green:
 *
 * - `if (stop.signal.aborted) return` after the duplicate check. Without it a
 *   person who presses Escape while the model-backed check is running gets the
 *   record created anyway, with no dialog left on screen to say so.
 * - `if (!dirty) return` on the way out. Inverted, typed text is thrown away
 *   with no way back while an untouched form shows a discard toast.
 *
 * They are plain functions over the dialog's collaborators here — the check,
 * the abort signal, the create call, the toast — and `dialog-flow.test.ts`
 * runs them. The component is the thin call around them.
 */

import { displayName } from '@jojo/service/core/model'
import type { Application } from '@jojo/service/core/model'
import type { ToastOptions } from '@jojo/service/react/toast'
import type { ApplicationInitial, FormState } from '@/components/applications/dialog/form-state'

export type CreateFlow<Found> = {
  /** The signal the check was started with; aborted when the dialog closes. */
  signal: Pick<AbortSignal, 'aborted'>
  /** The duplicate check — the record already on file, or nothing. */
  check: () => Promise<Found | null>
  /** The check is over, whatever it came to: the form stops saying "Checking". */
  checked: () => void
  /** A duplicate was found: show the original and wait for the person. */
  hold: (found: Found) => void
  /** Writes the record; true when the store took it. */
  create: () => boolean
  close: () => void
}

/**
 * The check between Save and the write.
 *
 * Nothing is written until the check has answered, and nothing at all once
 * the dialog has been dismissed in the meantime. A hit holds the save for the
 * person to decide; a check that threw is not a duplicate, and the save must
 * not hang on it.
 */
export async function checkThenCreate<Found>(flow: CreateFlow<Found>): Promise<void> {
  let found: Found | null = null
  try {
    found = await flow.check()
  } catch {
    // A check that threw is not a duplicate. The save must not hang on it.
    found = null
  }
  flow.checked()
  if (flow.signal.aborted) return
  if (found) {
    flow.hold(found)
    return
  }
  if (flow.create()) flow.close()
}

/** The typed values, in the shape that reopens the dialog holding them. */
export function draftOf(
  form: FormState,
  keywords: string[],
  initial: ApplicationInitial | undefined,
): ApplicationInitial {
  return {
    ...initial,
    org: form.org,
    role: form.role,
    roleTag: form.roleTag || undefined,
    stage: form.stage,
    source: form.source === 'none' ? undefined : form.source,
    url: form.url,
    location: form.location,
    comp: form.comp,
    note: form.note,
    noteFormat: form.noteFormat,
    deadline: form.deadline,
    keywords,
    // So the form it reopens counts as unsaved — see `hasUnsaved`.
    restored: true,
  }
}

export type DismissDeps = {
  /** Stops a duplicate check still running, so its answer creates nothing. */
  abort: () => void
  close: () => void
  /** Anything typed that closing would take with it (`hasUnsaved`). */
  dirty: boolean
  /** The typed values, read only when there is something to hand back. */
  draft: () => ApplicationInitial
  /** Opens the dialog again, holding the draft. */
  reopen: (draft: ApplicationInitial) => void
  toast: (options: ToastOptions) => void
  mode: 'create' | 'edit'
  /** The record being edited, when there is one — it names the toast. */
  record: Application | undefined
  /** `t` of the `applications` catalogue. */
  t: (key: string, values?: Record<string, string>) => string
}

/**
 * Escape, the backdrop and Cancel all land here.
 *
 * The close is never blocked — it is made reversible instead: a form with
 * something typed leaves a toast whose Undo hands the dialog back with every
 * field as it was. A form nobody touched closes without a word.
 */
export function dismissDialog(deps: DismissDeps): void {
  deps.abort()
  deps.close()
  if (!deps.dirty) return

  const draft = deps.draft()
  const { mode, record, t } = deps
  deps.toast({
    title: mode === 'create' ? t('dialog.draftDiscarded') : t('dialog.changesDiscarded'),
    description:
      mode === 'create'
        ? t('dialog.draftDiscardedBody')
        : record
          ? t('dialog.changesDiscardedBody', { name: displayName(record) })
          : t('dialog.changesDiscardedBodyNoName'),
    action: {
      label: t('common.undo'),
      onClick: () => deps.reopen(draft),
    },
  })
}
