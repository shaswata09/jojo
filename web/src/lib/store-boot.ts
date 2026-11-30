/**
 * The store provider's decisions, as functions a test can run: what a boot's
 * result puts on screen, what the store reports itself as, what a boot that
 * threw falls back to, and what *Start fresh* does once it has asked for the
 * database to be deleted.
 *
 * They were the body of `StoreProvider` (`store.tsx`), which no test executed:
 * it renders, and nothing here mounts (D20). A change could have made *Start
 * fresh* reopen a store it had failed to delete and call it fresh, left a boot
 * that threw as a grey screen, or put the first-run choice back over a store
 * that had already been decided, with nothing failing. The provider keeps the
 * module-level session, the React state and the effects; `store-boot.test.ts`
 * runs these.
 */
import { i18next } from '@/i18n/i18n'
import type { StorePhase } from '@jojo/service/react/status-context'
import type { BootState } from '@/lib/boot-context'

/*
 * The shapes below are read off `BootState` rather than imported from
 * `repo/boot` and `storage/driver`: only the composition seams in `lib/` may
 * import those layers (`check-layers`, APP_SEAMS), and this file is the
 * decisions, not a seam. `BootResult` and `Driver` are assignable to them, which
 * `store.tsx` — a seam — proves by passing its own.
 */
type Session = Extract<BootState, { phase: 'ready' }>['session']

/** What `boot()` answers — `BootResult` in `repo/boot.ts`. */
export type BootAnswer =
  | { outcome: 'ready'; session: Session }
  | { outcome: 'first-run'; session: Session }
  | {
      outcome: 'unavailable'
      reason: Extract<BootState, { phase: 'unavailable' }>['reason']
      detail: string
      session: Session
    }
  | {
      outcome: 'corrupt'
      detail: string
      rescued: Extract<BootState, { phase: 'corrupt' }>['rescued']
    }

/** The two calls *Start fresh* makes on a driver — `Driver` in `storage/driver.ts`. */
export type DeletingDriver = {
  destroy: () => Promise<{ ok: true } | { ok: false; error: { message: string } }>
  close: () => void
}

/**
 * BootResult -> the state the gate switches on.
 *
 * `dataSetChosen` is whether the first-run fork has been answered in this
 * process (`store.tsx` explains why that lives at module scope).
 */
export function stateOf(result: BootAnswer, dataSetChosen: boolean, hydratedAt: number): BootState {
  switch (result.outcome) {
    case 'ready':
      return { phase: 'ready', session: result.session, hydratedAt, firstRun: false }
    case 'first-run':
      return {
        phase: 'ready',
        session: result.session,
        hydratedAt,
        // `&& !dataSetChosen`, because this result is cached: a remount after the
        // choice was made re-reads the same settled `first-run` promise, and
        // without this it would put the fork back up over a decided store.
        firstRun: !dataSetChosen,
      }
    case 'unavailable':
      return {
        phase: 'unavailable',
        reason: result.reason,
        detail: result.detail,
        session: result.session,
        hydratedAt,
      }
    case 'corrupt':
      return { phase: 'corrupt', detail: result.detail, rescued: result.rescued }
  }
}

/**
 * The public reading, for `useStoreStatus()`.
 *
 * `unavailable` keeps its own `StorePhase` even though the app is mounted over a
 * working in-memory session: anything asking "is this store real" has to be able
 * to get "no" for an answer, and reporting `ready` because a repository happens
 * to exist is how a card ends up promising a save that cannot happen.
 */
export function phaseOf(state: BootState): StorePhase {
  switch (state.phase) {
    case 'ready':
      return { phase: 'ready', dataSet: state.session.meta.dataSet, hydratedAt: state.hydratedAt }
    case 'unavailable':
      return { phase: 'unavailable', reason: state.reason }
    case 'corrupt':
      return { phase: 'corrupt', detail: state.detail, rescued: state.rescued !== null }
    case 'loading':
      return { phase: 'loading' }
  }
}

/**
 * Runs `open`, and hands what it threw to `fallback` as a sentence — so a boot
 * that throws instead of reporting still ends in a state the gate can draw.
 */
export async function openOrFallBack(
  open: () => Promise<void>,
  fallback: (detail: string) => void,
): Promise<void> {
  try {
    await open()
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e)
    fallback(detail)
  }
}

/** The state a boot that threw falls back to: the in-memory session, said to be unavailable. */
export function fallbackState(detail: string, session: Session, hydratedAt: number): BootState {
  return {
    phase: 'unavailable',
    reason: 'unsupported',
    detail,
    session,
    hydratedAt,
  }
}

export type StartFreshDeps = {
  /** A driver of its own: `destroy` deletes by name, `close` drops its channel. */
  driver: DeletingDriver
  /** How long to wait for the delete before saying who is holding it. */
  graceMs: number
  /** Raises a toast (`toastRef.current`). */
  say: (toast: { title: string; description: string; tone: 'danger' }) => void
  /** The delete landed: clears the interruption and puts the gate back to loading. */
  reset: () => void
  /** Boots again (`openGuarded`). */
  reopen: () => Promise<void>
  /** No longer busy. */
  done: () => void
}

/**
 * *Start fresh*, from the delete on: deletes the database, and boots again only
 * once the delete has landed.
 *
 * Raced, because `deleteDatabase` does not fail when it is blocked — it waits.
 * A second tab holding the database open makes the delete pending rather than
 * refused, and `destroy()` then resolves only once that tab closes, which could
 * be tomorrow. Unraced, the button on the recovery panel read "Working…" for
 * the rest of the session with nothing on screen to say why. The delete stays
 * queued and lands when the other tab goes; this only stops us pretending to be
 * busy while it does.
 */
export async function startFreshWith(deps: StartFreshDeps): Promise<'held' | 'failed' | 'fresh'> {
  const destroyed = await Promise.race([
    deps.driver.destroy(),
    new Promise<'held'>((resolve) => setTimeout(() => resolve('held'), deps.graceMs)),
  ])
  deps.driver.close()
  if (destroyed === 'held') {
    deps.say({
      title: i18next.t('messages:store.heldTitle'),
      description: i18next.t('messages:store.heldDescription'),
      tone: 'danger',
    })
    deps.done()
    return 'held'
  }
  if (!destroyed.ok) {
    deps.say({
      title: i18next.t('messages:store.deleteFailedTitle'),
      description: i18next.t('messages:store.deleteFailedDescription', {
        error: destroyed.error.message,
      }),
      tone: 'danger',
    })
    deps.done()
    return 'failed'
  }
  deps.reset()
  await deps.reopen()
  deps.done()
  return 'fresh'
}
