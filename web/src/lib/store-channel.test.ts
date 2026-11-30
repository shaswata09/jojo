/**
 * The real cross-tab channel, over a real BroadcastChannel.
 *
 * Every other storage test passes `channel: null` or a hand-made loopback, on
 * purpose — they are about the driver. So the one object that tells a second
 * tab "the store changed, re-read it" was never run: what it lets through to
 * subscribers, what it drops, and what `close` does. If it silently delivered
 * nothing, each tab would go on writing whole records over the other's edits.
 *
 * Node has BroadcastChannel, with the browser's semantics for everything used
 * here: same name reaches every OTHER instance, in order, never the poster. So
 * "another tab" below is simply a second channel of the same name.
 *
 * Here rather than beside `kg/storage/channel.ts`: `check-no-copies` lists the
 * files that may live under `web/src/kg`, and a test of this one is not on it.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createStoreChannel, nullChannel } from '@/kg/storage/channel'
import type { Channel, StoreEvent } from '@/kg/storage/channel'

const commit = (entryId: string): StoreEvent => ({
  kind: 'commit',
  at: '2026-11-29T10:00:00.000Z' as StoreEvent['at'],
  entryId,
})

/** Everything opened by a test, closed after it: an open channel keeps Node alive. */
const opened: { close: () => void }[] = []

/** A channel as one tab holds it, and everything its subscriber was handed. */
function tab(name: string) {
  const channel = createStoreChannel(name)
  opened.push(channel)
  const heard: StoreEvent[] = []
  const unsubscribe = channel.subscribe((event) => heard.push(event))
  return { channel, heard, unsubscribe }
}

/** A tab running some other build: the platform channel itself, posting anything. */
function rawTab(name: string) {
  const raw = new BroadcastChannel(`${name}:store`)
  opened.push(raw)
  return raw
}

/**
 * Posts one more commit and waits for `listener` to hear it.
 *
 * Delivery is in order per channel, so once this one has arrived, everything
 * posted before it has been delivered or dropped — no sleeping on a guess.
 */
async function flushedTo(listener: { heard: StoreEvent[] }, from: Channel, entryId = 'flush') {
  from.post(commit(entryId))
  await vi.waitFor(() => expect(listener.heard.map((e) => e.entryId)).toContain(entryId))
}

let names = 0
const freshName = () => `jojo-channel-test-${String(++names)}`

afterEach(() => {
  for (const channel of opened.splice(0)) channel.close()
  vi.unstubAllGlobals()
})

describe('telling the other tabs about a commit', () => {
  it('reaches every other tab on the same store, and not the tab that posted it', async () => {
    const name = freshName()
    const a = tab(name)
    const b = tab(name)
    const c = tab(name)
    expect(a.channel.crossTab).toBe(true)

    a.channel.post(commit('e1'))
    await vi.waitFor(() => expect(c.heard).toHaveLength(1))

    expect(b.heard).toEqual([commit('e1')])
    expect(c.heard).toEqual([commit('e1')])
    expect(a.heard).toEqual([])
  })

  it('keeps one store’s commits away from another’s', async () => {
    const mine = freshName()
    const a = tab(mine)
    const b = tab(mine)
    const elsewhere = tab(freshName())

    a.channel.post(commit('e1'))
    await flushedTo(b, a.channel)
    await new Promise((resolve) => setTimeout(resolve, 10))

    expect(elsewhere.heard).toEqual([])
  })

  it('goes out under the name every build of the app listens on', async () => {
    // The name is shared with tabs running other builds, so it is a contract.
    const name = freshName()
    const a = tab(name)
    const other: unknown[] = []
    const raw = rawTab(name)
    raw.onmessage = (message) => other.push(message.data)

    a.channel.post(commit('e1'))
    await vi.waitFor(() => expect(other).toEqual([commit('e1')]))
  })
})

describe('what a tab accepts from the channel', () => {
  it('hands its subscribers a commit, and nothing it cannot read as one', async () => {
    const name = freshName()
    const listener = tab(name)
    const raw = rawTab(name)

    for (const junk of [
      null,
      undefined,
      'commit',
      42,
      [],
      {},
      { kind: 'commit' },
      { kind: 'commit', at: '2026-11-29T10:00:00.000Z' },
      { kind: 'commit', entryId: 'e0' },
      { kind: 'commit', at: 1764410400000, entryId: 'e0' },
      { kind: 'commit', at: '2026-11-29T10:00:00.000Z', entryId: 7 },
      // Another build's idea of an event.
      { kind: 'reset', at: '2026-11-29T10:00:00.000Z', entryId: 'e0' },
      { type: 'commit', at: '2026-11-29T10:00:00.000Z', entryId: 'e0' },
    ]) {
      raw.postMessage(junk)
    }
    raw.postMessage(commit('real'))
    await vi.waitFor(() => expect(listener.heard.length).toBeGreaterThan(0))

    expect(listener.heard).toEqual([commit('real')])
  })

  it('stops telling a subscriber that has unsubscribed, and only that one', async () => {
    const name = freshName()
    const poster = tab(name)
    const listener = tab(name)
    const second: StoreEvent[] = []
    listener.channel.subscribe((event) => second.push(event))

    listener.unsubscribe()
    poster.channel.post(commit('e1'))
    await vi.waitFor(() => expect(second).toHaveLength(1))

    expect(listener.heard).toEqual([])
    expect(second).toEqual([commit('e1')])
  })

  it('reaches everyone subscribed when the round began, even if one of them unsubscribes another', async () => {
    const name = freshName()
    const poster = tab(name)
    const channel = createStoreChannel(name)
    opened.push(channel)
    const order: string[] = []
    let dropSecond = () => {}
    channel.subscribe(() => {
      order.push('first')
      dropSecond()
    })
    dropSecond = channel.subscribe(() => order.push('second'))

    poster.channel.post(commit('e1'))
    await vi.waitFor(() => expect(order).toContain('first'))
    expect(order).toEqual(['first', 'second'])

    // …and is gone from the next round.
    poster.channel.post(commit('e2'))
    await vi.waitFor(() => expect(order.filter((who) => who === 'first')).toHaveLength(2))
    expect(order).toEqual(['first', 'second', 'first'])
  })
})

describe('closing the channel', () => {
  it('delivers nothing afterwards, and leaves the other tabs talking', async () => {
    const name = freshName()
    const a = tab(name)
    const closed = tab(name)
    const still = tab(name)

    closed.channel.close()
    a.channel.post(commit('e1'))
    await flushedTo(still, a.channel)

    expect(closed.heard).toEqual([])
    expect(still.heard.map((e) => e.entryId)).toEqual(['e1', 'flush'])
  })

  it('swallows a post that lands after the close, and sends nothing', async () => {
    // The `blocking` path: everything is shut down and a drain already in
    // flight posts afterwards.
    const name = freshName()
    const a = tab(name)
    const b = tab(name)

    a.channel.close()
    expect(() => {
      a.channel.post(commit('late'))
    }).not.toThrow()
    // Closing twice is the same as closing once.
    expect(() => {
      a.channel.close()
    }).not.toThrow()

    const c = tab(name)
    await flushedTo(b, c.channel)
    expect(b.heard.map((e) => e.entryId)).toEqual(['flush'])
  })
})

describe('a runtime where tabs cannot be reached', () => {
  it('gives the channel that carries nothing where there is no BroadcastChannel, and says so', () => {
    vi.stubGlobal('BroadcastChannel', undefined)
    const channel = createStoreChannel(freshName())
    expect(channel).toBe(nullChannel)
    expect(channel.crossTab).toBe(false)
  })

  it('gives the same where constructing one throws, as in a sandboxed frame', () => {
    vi.stubGlobal(
      'BroadcastChannel',
      class {
        constructor() {
          throw new DOMException('opaque origin', 'SecurityError')
        }
      },
    )
    const channel = createStoreChannel(freshName())
    expect(channel).toBe(nullChannel)
    expect(channel.crossTab).toBe(false)
  })

  it('lets the channel that carries nothing be used like the real one', () => {
    const heard: StoreEvent[] = []
    const unsubscribe = nullChannel.subscribe((event) => heard.push(event))
    expect(() => {
      nullChannel.post(commit('e1'))
      unsubscribe()
      nullChannel.close()
    }).not.toThrow()
    expect(heard).toEqual([])
  })
})
