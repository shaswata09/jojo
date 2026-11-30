/**
 * The inbox hook's own listener: who may announce that the extension is here.
 *
 * `useCaptureInbox` listens for the bridge's "ready" announcement and, on
 * hearing it, records the version it names and probes again. It is the second
 * `message` listener in `capture-bridge.ts` and carries the same guard as the
 * first — the message must come from this window, at this origin — because
 * anything holding a reference to the window can post to it.
 *
 * No jsdom and no renderer — D20. The four hooks the function uses are replaced
 * by the smallest thing that runs its body once, the way `capture-bridge.test.ts`
 * replaces `window`: state setters record what they were given, and the effect
 * runs at once and hands back its clean-up.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Listener = (event: { source: unknown; origin: string; data: unknown }) => void

const hook = vi.hoisted(() => ({
  /** Every state write, by the order its `useState` was called in. */
  writes: [] as { slot: number; value: unknown }[],
  slots: 0,
  cleanups: [] as (() => void)[],
}))

vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (initial: unknown) => {
    const slot = hook.slots++
    return [initial, (value: unknown) => hook.writes.push({ slot, value })]
  },
  useRef: (current: unknown) => ({ current }),
  useCallback: (fn: unknown) => fn,
  useEffect: (effect: () => void | (() => void)) => {
    const cleanup = effect()
    if (typeof cleanup === 'function') hook.cleanups.push(cleanup)
  },
}))

const listeners = new Set<Listener>()
const posted: { type: string; id: number }[] = []

const fakeWindow = {
  location: { origin: 'https://jojo.test' },
  addEventListener: (type: string, fn: Listener) => {
    if (type === 'message') listeners.add(fn)
  },
  removeEventListener: (_type: string, fn: Listener) => {
    listeners.delete(fn)
  },
  postMessage: (message: { type: string; id: number }) => {
    posted.push(message)
  },
  setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms) as unknown as number,
  clearTimeout: (id: number) => {
    clearTimeout(id)
  },
  setInterval: (fn: () => void, ms: number) => setInterval(fn, ms) as unknown as number,
  clearInterval: (id: number) => {
    clearInterval(id)
  },
}

vi.stubGlobal('window', fakeWindow)
vi.stubGlobal('document', {
  visibilityState: 'visible',
  documentElement: { hasAttribute: () => false },
  addEventListener: () => {},
  removeEventListener: () => {},
})

const { useCaptureInbox } = await import('./capture-bridge')

/** The hook's states, in the order it declares them. */
const VERSION = 2

const versionsHeard = () => hook.writes.filter((w) => w.slot === VERSION).map((w) => w.value)

const announce = (source: unknown, origin: string, version: string) => {
  for (const listener of Array.from(listeners)) {
    listener({ source, origin, data: { type: 'jojo:capture-ready', version } })
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  listeners.clear()
  posted.length = 0
  hook.writes.length = 0
  hook.slots = 0
})

afterEach(async () => {
  for (const cleanup of hook.cleanups.splice(0)) cleanup()
  // The probes still waiting give up; nothing is left on the clock.
  await vi.advanceTimersByTimeAsync(60_000)
  vi.useRealTimers()
})

describe('the extension announcing itself to the inbox', () => {
  it('is believed only from this window at this origin', () => {
    useCaptureInbox()
    // Mounted: listening, and one probe out.
    expect(posted).toHaveLength(1)
    expect(posted[0]).toMatchObject({ type: 'jojo:capture-request' })

    const anotherWindow = { name: 'a frame inside the page' }
    announce(anotherWindow, 'https://jojo.test', '6.6.6')
    announce(fakeWindow, 'https://evil.example', '6.6.6')
    announce(anotherWindow, 'https://evil.example', '6.6.6')

    // Not recorded as the installed version, and no probe sent on its say-so.
    expect(versionsHeard()).toEqual([])
    expect(posted).toHaveLength(1)

    announce(fakeWindow, 'https://jojo.test', '1.4.0')
    expect(versionsHeard()).toEqual(['1.4.0'])
    expect(posted).toHaveLength(2)
  })

  it('stops listening when the inbox goes away', () => {
    useCaptureInbox()
    for (const cleanup of hook.cleanups.splice(0)) cleanup()
    announce(fakeWindow, 'https://jojo.test', '1.4.0')
    expect(versionsHeard()).toEqual([])
    expect(posted).toHaveLength(1)
  })
})
