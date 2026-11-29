import { useCallback, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { DialogsContext, useTriggerOriginTracking } from '@/lib/dialogs-context'
import type { NavigationRequest } from '@/lib/dialogs-context'
import type { DialogName, OpenDialog } from '@/lib/dialogs-context'

/**
 * One place that knows which dialog is open.
 *
 * The same create dialogs are reachable from the topbar, the command palette,
 * empty states, the board's per-column buttons and a row's overflow menu. If
 * each of those owned an `open` boolean, the same dialog would be mounted five
 * times with five drifting sets of props — so entry points name a dialog and
 * the host mounts it, once.
 *
 * Exactly one dialog at a time. Stacking modals over a prototype is a trap:
 * escape becomes ambiguous, focus has to be handed back down a chain, and no
 * flow here is long enough to need it. Opening a second dialog replaces the
 * first rather than burying it.
 *
 * Session-only, like the rest of the app's state.
 *
 * The host that MOUNTS the open dialog is `components/layout/DialogHost.tsx`.
 * It was the second half of this file, and it is why this file imported four
 * feature dialogs from under `lib` — the one direction `lib` may not import in
 * (`scripts/check-lib-imports.mjs`). This half needs none of them: it holds a
 * name and its props, and stays here with the other providers `main.tsx`
 * stacks.
 */
export function DialogsProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<OpenDialog | null>(null)
  const [pendingNavigation, setPendingNavigation] = useState<NavigationRequest | null>(null)

  // Remembers the control a dialog was summoned from, so the panel can grow out
  // of it instead of out of the middle of the screen. Owned here rather than by
  // `DialogContent` so the listeners are installed once for the whole app —
  // and so the dialogs that never pass through this registry (the delete
  // confirmation, the stage transition, the palette) get an origin too.
  useTriggerOriginTracking()

  const open = useCallback((name: DialogName, props: Record<string, unknown> = {}) => {
    setCurrent({ name, props })
  }, [])

  const close = useCallback(() => setCurrent(null), [])

  const closeAndGo = useCallback((path: string) => {
    setCurrent(null)
    setPendingNavigation({ path })
  }, [])

  // Clears only the request it was handed: a second ask that arrived while the
  // first was being acted on must not be wiped out by the first's settling.
  const settleNavigation = useCallback((request: NavigationRequest) => {
    setPendingNavigation((now) => (now === request ? null : now))
  }, [])

  const value = useMemo(
    () => ({ open, close, current, closeAndGo, pendingNavigation, settleNavigation }),
    [open, close, current, closeAndGo, pendingNavigation, settleNavigation],
  )

  return <DialogsContext value={value}>{children}</DialogsContext>
}
