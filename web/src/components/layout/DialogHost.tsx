import { useCallback, useState } from 'react'
import { AddFromLinkDialog } from '@/components/applications/AddFromLinkDialog'
import { ApplicationDialog } from '@/components/applications/ApplicationDialog'
import type { ApplicationInitial } from '@/components/applications/ApplicationDialog'
import { applicationDeadlineOf } from '@/components/applications/deadline'
import { editInitial } from '@/components/applications/dialog/form-state'
import { DraftDialog } from '@/components/draft/DraftDialog'
import type { DraftDialogProps } from '@/components/draft/DraftDialog'
import { TimelineItemDialog } from '@/components/timeline/TimelineItemDialog'
import type { TimelineItem } from '@jojo/service/core/model'
import { useApplications } from '@jojo/service/react/use-applications'
import { useTimeline } from '@jojo/service/react/use-timeline'
import { NO_MOUNT, mountKey, nextMount } from '@/lib/dialog-mount'
import { useDialogs } from '@/lib/dialogs-context'

/*
 * The half of `lib/dialogs.tsx` that mounts feature dialogs, moved here whole.
 *
 * `DialogsProvider` — which only holds the open dialog's name and props — is
 * still in `lib/dialogs.tsx` with the other providers. This half imports the
 * application, draft and timeline dialogs, and `lib` may import `components/ui`
 * only (`scripts/check-lib-imports.mjs`): some thirty modules import
 * `@/lib/dialogs-context`, the dialogs below among them, so a host filed under
 * `lib` was a `lib` module one import away from a cycle with its own children.
 * Under `layout` because it is app shell, mounted once in `main.tsx`.
 */

/** What `open('application', …)` accepts. */
type ApplicationProps = {
  mode?: 'create' | 'edit'
  /**
   * Edit mode: which record. The host reads the application and its deadline
   * out of the store, so a call site does not have to — see below for why the
   * deadline in particular cannot be left to the caller.
   */
  id?: string
  /** Create mode: whatever is already known, e.g. from a pasted URL. */
  initial?: ApplicationInitial
}

/** What `open('applicationFromLink', …)` accepts: a URL, and whether to read it at once. */
type FromLinkProps = {
  url?: string
  start?: boolean
}

/** What `open('timelineItem', …)` accepts. Pass an `initial` with an id to edit. */
type TimelineItemProps = {
  mode?: 'reminder' | 'event'
  initial?: Partial<TimelineItem>
}

/** What `open('draft', …)` accepts. Both are optional — a draft with neither is blank. */
type DraftProps = Pick<DraftDialogProps, 'itemId' | 'applicationId'>

/**
 * Renders whichever dialog is open. Mount it once, next to the router outlet.
 *
 * It is mounted at the root, OUTSIDE the router — so nothing reachable from
 * here may import a value from `react-router`: a hook throws at render, a
 * `<Link>` does too, and the root boundary then replaces the whole app with
 * "Something broke". This used to be a sentence — "none of the three dialogs
 * below does today" — and the fourth, `AddFromLinkDialog`, did from the day it
 * was written. `scripts/check-outside-router.mjs` enforces it in lint now. A
 * dialog that needs to go somewhere closes and lets the route that opened it
 * navigate, or links with `hrefOutsideRouter` when a page load is wanted. It is
 * also why `DraftDialog` disables its "Open in assistant" button rather than
 * linking to the route.
 *
 * Every name in `DialogName` has a branch here. That is the contract: a name
 * with no branch is an `open()` that type-checks and does nothing, which is
 * indistinguishable from a broken button.
 */
export function DialogHost() {
  const { current, close } = useDialogs()
  const { get } = useApplications()
  const { forApplication } = useTimeline()

  /**
   * Which open request each key belongs to. See `dialog-mount.ts` for the bug.
   *
   * Adjusted during render rather than in an effect, so the first painted frame
   * already carries the new key: an effect would have mounted the previous
   * instance for one frame with the new props, which for a dialog whose fields
   * are lazy `useState` initialisers means seeding them from the wrong initial.
   */
  const [mount, setMount] = useState(() => nextMount(NO_MOUNT, current))
  const showing = nextMount(mount, current)
  if (showing !== mount) setMount(showing)

  // A dialog only ever reports `false` here — it closes itself, and the host
  // unmounts it rather than keeping a closed dialog mounted with stale props.
  const onOpenChange = useCallback(
    (open: boolean) => {
      if (!open) close()
    },
    [close],
  )

  if (!current) return null

  if (current.name === 'application') {
    const props = current.props as ApplicationProps
    const mode = props.mode ?? 'create'
    const record = props.id ? get(props.id) : undefined

    // The deadline field has to be seeded from the very item the dialog will
    // write back to. It treats an unchanged field as "do not touch the
    // calendar", so a blank prefill on a record that already has a deadline
    // reads as "cleared" and deletes it — and any other date reads as a move.
    const deadline = record ? applicationDeadlineOf(forApplication(record.id))?.date : undefined
    const initial = record ? editInitial(record, props.initial, deadline) : props.initial

    return (
      <ApplicationDialog
        // Keyed per OPEN, not per record. Keyed on the record alone, pressing
        // "Draft discarded · Undo" while a blank new-application dialog was
        // already up matched the mounted instance's key, so React reused it and
        // the restored draft in `initial` was never read — the form stayed blank
        // and the toast was spent. `open` below is a literal because a mount now
        // exists only while the dialog is up.
        key={mountKey(`application:${props.id ?? 'new'}`, showing)}
        open
        onOpenChange={onOpenChange}
        mode={mode}
        initial={initial}
      />
    )
  }

  if (current.name === 'timelineItem') {
    const props = current.props as TimelineItemProps
    return (
      <TimelineItemDialog
        // Per open, for the reason the application dialog above gives: this one
        // seeds its fields the same way and would have kept the previous open's
        // values just as silently.
        key={mountKey(`timelineItem:${props.initial?.id ?? 'new'}`, showing)}
        open
        onOpenChange={onOpenChange}
        mode={props.mode ?? 'reminder'}
        initial={props.initial}
      />
    )
  }

  if (current.name === 'applicationFromLink') {
    // Keyed per open, like the two above: its state is a URL being typed and a
    // read in flight, and neither should survive a close and reopen.
    const props = current.props as FromLinkProps
    return (
      <AddFromLinkDialog
        key={mountKey('applicationFromLink', showing)}
        open
        url={props.url}
        start={props.start}
      />
    )
  }

  if (current.name === 'draft') {
    const props = current.props as DraftProps
    return (
      <DraftDialog
        // Keyed on the record the draft is for AND on which open it is, so
        // asking for the same reminder's draft twice re-seeds the template and
        // the substituted text rather than leaving the first one's half-edited
        // message in the editor.
        key={mountKey(`draft:${props.itemId ?? props.applicationId ?? 'new'}`, showing)}
        open
        onOpenChange={onOpenChange}
        itemId={props.itemId}
        applicationId={props.applicationId}
      />
    )
  }

  return null
}
