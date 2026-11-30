/**
 * One round trip to the extension, and what a cancel does to it.
 *
 * `ask` is the only thing on this side that WAITS, so it is the only place a
 * cancel can be honoured — and it did not take one. A relayed read therefore ran
 * to its full budget however long ago the user had closed the dialog, which is
 * how "New application from a link", cancelled at second two, saved a posting
 * and opened the create form at second forty over an unrelated screen.
 *
 * No jsdom — D20. `window` here is a stub with the four methods this module
 * actually uses, the same move `local-service.test.ts` makes with `fetch`: it
 * keeps the assertions on the message that was posted and the listener that was
 * taken off, rather than on a DOM nobody renders.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Posted = { type: string; id: number; read?: { url: string }; capture?: string }
type Listener = (event: { source: unknown; origin: string; data: unknown }) => void

const listeners = new Set<Listener>()
const posted: Posted[] = []

const fakeWindow = {
  location: { origin: 'https://jojo.test' },
  addEventListener: (type: string, fn: Listener) => {
    if (type === 'message') listeners.add(fn)
  },
  removeEventListener: (_type: string, fn: Listener) => {
    listeners.delete(fn)
  },
  postMessage: (message: Posted) => {
    posted.push(message)
  },
  setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms) as unknown as number,
  clearTimeout: (id: number) => {
    clearTimeout(id)
  },
}

vi.stubGlobal('window', fakeWindow)

/** Whether the bridge has marked the document, as `bridge.js` does on load. */
let marked = false
vi.stubGlobal('document', {
  documentElement: { hasAttribute: (name: string) => name === 'data-jojo-bridge' && marked },
})

type Bridge = typeof import('./capture-bridge')
let { readDocument, capturePage, scanBoard, callModel }: Bridge = await import('./capture-bridge')

/**
 * A fresh copy of the module, with nothing yet answered on it. `answered` is
 * module state — it is what lets the long budgets and the skipped probe be
 * EARNED — so a test about a first contact needs a page that has had none.
 */
async function freshPage() {
  vi.resetModules()
  ;({ readDocument, capturePage, scanBoard, callModel } = await import('./capture-bridge'))
}
const { CAPTURE_REJECTION_MESSAGE } = await import('@jojo/service/core/capture')

/** What the bridge would post back, correlated on the id the page chose. */
const reply = (extra: Record<string, unknown>) => {
  const last = posted.at(-1)
  // A snapshot, so a listener that subscribes or unsubscribes while being called
  // does not change who this round reaches.
  for (const listener of Array.from(listeners)) {
    listener({
      source: fakeWindow,
      origin: 'https://jojo.test',
      data: { type: 'jojo:capture-reply', id: last?.id, protocol: 5, ...extra },
    })
  }
}

const request = { url: 'http://127.0.0.1:3001/mcp', method: 'POST', headers: {}, body: '{}' }

beforeEach(() => {
  listeners.clear()
  posted.length = 0
  marked = false
})

afterEach(() => {
  vi.useRealTimers()
})

describe('a relayed read that is cancelled', () => {
  it('settles as soon as the caller aborts, rather than at the budget', async () => {
    const stop = new AbortController()
    const read = readDocument(request, stop.signal)
    // Posted, so the worker is genuinely mid-fetch — this is the case that used
    // to sit here for the whole relay budget.
    expect(posted.length).toBe(1)

    stop.abort()

    // Named as the caller's own doing. Reporting the extension for a cancel
    // sends somebody to reinstall a working one.
    await expect(read).resolves.toEqual({ failed: { reason: 'The read was cancelled.' } })
  })

  it('takes its message listener off, so a late answer resolves nothing', async () => {
    const stop = new AbortController()
    const read = readDocument(request, stop.signal)
    stop.abort()
    await read

    expect(listeners.size).toBe(0)
    // The worker's answer arrives anyway — its fetch was never called off — and
    // has to land on nothing rather than on a promise already settled.
    expect(() => {
      reply({ ok: true, status: 200, text: 'late' })
    }).not.toThrow()
  })

  it('does not send a request the caller has already cancelled', async () => {
    const stop = new AbortController()
    stop.abort()

    // `abort` never fires on a signal that was aborted before the listener was
    // added, so without the up-front check this waited out the full budget for
    // an answer nobody wanted.
    await expect(readDocument(request, stop.signal)).resolves.toEqual({
      failed: { reason: 'The read was cancelled.' },
    })
    expect(posted).toEqual([])
  })
})

describe('how long a relayed read waits', () => {
  /*
   * The long budget is EARNED: `answered` is module state, set by the first
   * round trip anything replies to, and there is no honest way back to "nothing
   * has ever answered" once one has. So every case starts on a fresh copy of the
   * module, and the two that need a proven bridge prove it themselves. These
   * used to rely on running in file order, the reply in the second case
   * proving the bridge for the third and fourth, and failed every time under
   * `--sequence.shuffle` (round-3 review).
   *
   * The budgets disagreed with the worker's for a release: 40 seconds here
   * against 120 there, with nothing re-arming this one because reads do not
   * stream. A 55-second PDF conversion succeeded in the worker and was reported
   * to the user as "the extension did not answer".
   */
  beforeEach(freshPage)

  /** One answered round trip, which is what earns the long budget. */
  async function proveTheBridge() {
    const read = readDocument(request)
    reply({ ok: true, status: 200, text: '{}' })
    await read
    posted.length = 0
  }

  it('gives up quickly while nothing has ever answered', async () => {
    vi.useFakeTimers()
    const read = readDocument(request)

    // The short budget, which is what somebody with no extension installed is
    // waiting through — including in Settings' "Test connection", since the
    // handshake goes down this same road.
    await vi.advanceTimersByTimeAsync(40000)

    const answer = await read
    expect('failed' in answer && answer.failed.reason).toContain(
      'The jojo browser extension did not answer',
    )
  })

  it('answers with what the bridge sent back', async () => {
    const read = readDocument(request)
    reply({ ok: true, status: 200, text: '{"result":{}}' })

    await expect(read).resolves.toEqual({ ok: true, status: 200, text: '{"result":{}}' })
    expect(listeners.size).toBe(0)
  })

  it('waits out a conversion that runs past the short budget', async () => {
    await proveTheBridge()
    vi.useFakeTimers()
    const read = readDocument(request)

    // Sixty seconds is a real PDF, and the worker is still working on it: its
    // own budget is 120. This is the answer that used to be thrown away.
    await vi.advanceTimersByTimeAsync(60000)
    reply({ ok: true, status: 200, text: '# A CV' })

    await expect(read).resolves.toEqual({ ok: true, status: 200, text: '# A CV' })
  })

  it('still blames the extension once even the worker has given up', async () => {
    await proveTheBridge()
    vi.useFakeTimers()
    const read = readDocument(request)
    // Past the short budget it is still waiting, so this is the long one.
    await vi.advanceTimersByTimeAsync(124000)
    expect(listeners.size).toBe(1)
    await vi.advanceTimersByTimeAsync(1000)

    const answer = await read
    expect('failed' in answer && answer.failed.reason).toContain(
      'The jojo browser extension did not answer',
    )
  })
})

/** Lets the page's next round trip get posted: `capturePage` awaits between the two. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('capturing a page by its address', () => {
  beforeEach(freshPage)
  const url = 'https://job-boards.greenhouse.io/acme/jobs/4'
  const page = {
    url,
    title: 'Research Engineer — Acme',
    html: '<!doctype html><html><body><h1>Research Engineer</h1></body></html>',
    capturedAt: '2026-09-11T10:00:00.000Z',
    dropped: 0,
    shadowRoots: 0,
  }

  it('says the extension is ABSENT when nothing answers, so the caller may use the reader', async () => {
    vi.useFakeTimers()
    const read = capturePage(url)
    await vi.advanceTimersByTimeAsync(401)
    await expect(read).resolves.toMatchObject({ ok: false, absent: true })
    // Only the 400ms probe went out — not a 90-second capture into silence.
    expect(posted).toHaveLength(1)
    expect(posted[0]?.capture).toBeUndefined()
  })

  it('names a stale extension, and never hands it a verb it would misroute', async () => {
    const read = capturePage(url)
    reply({ count: 0 }) // a protocol-5 bridge: before capture-by-address existed
    await expect(read).resolves.toMatchObject({ ok: false, absent: false })
    expect((await read).ok === false && (await read)).toMatchObject({
      reason: expect.stringContaining('Reload'),
    })
    expect(posted).toHaveLength(1)
  })

  it('names a revision-7 extension stale, rather than letting it refuse a big page as too big', async () => {
    // Revision 7 can capture by address but refuses any page over the cap
    // outright, in a sentence that blames the page. A copy unzipped from the
    // Settings download before the fix did exactly that after every Reload.
    const read = capturePage(url)
    reply({ protocol: 7, count: 0 })
    const out = await read
    expect(out).toMatchObject({ ok: false, absent: false })
    expect(out.ok === false && out.reason).toContain('older than this page')
    expect(out.ok === false && out.reason).toContain('download it again')
    // Never asked: a stale worker is not handed the verb at all.
    expect(posted).toHaveLength(1)
  })

  it('asks for the address, and brings the page back through the inbox’s own gate', async () => {
    const read = capturePage(url)
    reply({ protocol: 8, count: 0 })
    await settle()
    expect(posted.at(-1)).toMatchObject({ capture: url })
    reply({ protocol: 8, ok: true, capture: page })
    await expect(read).resolves.toEqual({ ok: true, capture: page })
  })

  it('refuses a page that fails the checks every capture has to pass', async () => {
    const read = capturePage(url)
    reply({ protocol: 8 })
    await settle()
    reply({ protocol: 8, ok: true, capture: { ...page, html: '   ' } })
    await expect(read).resolves.toEqual({
      ok: false,
      absent: false,
      reason: CAPTURE_REJECTION_MESSAGE.empty,
    })
  })

  it('carries the worker’s own sentence when it could not save the page', async () => {
    const read = capturePage(url)
    reply({ protocol: 8 })
    await settle()
    const why =
      'That page sent us to www.linkedin.com to sign in. Open the posting in a tab and sign in, then try again.'
    reply({ protocol: 8, ok: false, error: why })
    await expect(read).resolves.toEqual({ ok: false, absent: false, reason: why })
  })

  it('says a page that never loaded did not load, instead of Chrome’s own words', async () => {
    // What `chrome.scripting` throws for a dead host, measured 2026-10-16 with
    // a posting at an address nothing was listening on.
    const read = capturePage(url)
    reply({ protocol: 8 })
    await settle()
    reply({ protocol: 8, ok: false, error: 'Frame with ID 0 is showing error page' })
    const out = await read
    expect(out.ok === false && out.reason).toContain('job-boards.greenhouse.io did not load')
    expect(out.ok === false && out.reason).not.toContain('Frame with ID')
  })

  it('stops waiting when the caller cancels, and blames nobody else for it', async () => {
    const stop = new AbortController()
    const read = capturePage(url, stop.signal)
    reply({ protocol: 8 })
    await settle()
    stop.abort()
    await expect(read).resolves.toEqual({
      ok: false,
      absent: false,
      reason: 'The read was cancelled.',
    })
    expect(listeners.size).toBe(0)
  })
})

/**
 * The scout's background reader, which opens a posting with nobody watching.
 *
 * The worker reads such a page with a board scan's manners only when the
 * request says `unattended`, and a bridge older than revision 10 drops the
 * flag — its worker would open the page as if a person had asked. So the page
 * asks the revision BEFORE every unattended read, even once something has
 * answered, and names an old extension stale instead of handing it the read.
 */
describe('a capture nobody is watching', () => {
  beforeEach(freshPage)
  const url = 'https://cra.test/ads/4411'
  const page = {
    url,
    title: 'Lecturer',
    html: '<!doctype html><html><body><h1>Lecturer</h1></body></html>',
    capturedAt: '2026-11-21T10:00:00.000Z',
    dropped: 0,
    shadowRoots: 0,
  }

  it('says so to the worker, and only on this read', async () => {
    const read = capturePage(url, undefined, { unattended: true })
    reply({ protocol: 10, count: 0 })
    await settle()
    expect(posted.at(-1)).toMatchObject({ capture: url, unattended: true })
    reply({ protocol: 10, ok: true, capture: page })
    await expect(read).resolves.toEqual({ ok: true, capture: page })

    // "From link" is a person waiting on a page: not marked.
    const attended = capturePage(url)
    await settle()
    expect(posted.at(-1)).toMatchObject({ capture: url, unattended: false })
    reply({ protocol: 10, ok: true, capture: page })
    await attended
  })

  it('never hands it to a bridge that would drop the flag, even one that answered before', async () => {
    // Something has answered on this page, so "From link" would skip the probe.
    const first = capturePage(url)
    reply({ protocol: 9, count: 0 })
    await settle()
    reply({ protocol: 9, ok: true, capture: page })
    await first
    posted.length = 0

    const read = capturePage(url, undefined, { unattended: true })
    expect(posted).toHaveLength(1)
    expect(posted[0]?.capture).toBeUndefined()
    reply({ protocol: 9, count: 0 })
    const out = await read
    expect(out).toMatchObject({ ok: false, absent: false })
    expect(out.ok === false && out.reason).toContain('older than this page')
    // The address was never sent.
    expect(posted).toHaveLength(1)
  })
})

/**
 * The probe before a model call or a "From link" read.
 *
 * 400 ms decided "no extension", and an MV3 worker that had gone idle often
 * takes longer than that to wake — so a cloud turn read a cold worker as absent
 * and fell back to a direct send that CORS refused. Now the probe is skipped
 * once anything has answered, and given longer when the bridge has marked the
 * page; without the mark it stays at 400 ms.
 */
describe('asking whether the extension is there', () => {
  beforeEach(freshPage)
  const model = {
    url: 'https://api.openai.com/v1/chat/completions',
    method: 'POST',
    headers: {},
    body: '{}',
  }

  it('waits for a cold worker when the bridge has marked the page', async () => {
    vi.useFakeTimers()
    marked = true
    const call = callModel(model)
    await vi.advanceTimersByTimeAsync(2000)
    // Still waiting at two seconds: a 400 ms probe would have given up already.
    expect(posted).toHaveLength(1)
    reply({ protocol: 9, count: 0 })
    await vi.advanceTimersByTimeAsync(0)
    expect(posted.at(-1)).toMatchObject({ model: { url: model.url } })
    reply({ protocol: 9, ok: true, status: 200, text: 'hi' })
    await expect(call).resolves.toEqual({ ok: true, status: 200, text: 'hi' })
  })

  it('still answers "absent" in 400 ms when no bridge marked the page', async () => {
    vi.useFakeTimers()
    const call = callModel(model)
    await vi.advanceTimersByTimeAsync(401)
    await expect(call).resolves.toMatchObject({
      failed: { reason: expect.stringContaining('did not answer') },
    })
  })

  it('does not ask again once the extension has answered', async () => {
    const first = callModel(model)
    reply({ protocol: 9, count: 0 })
    await settle()
    reply({ protocol: 9, ok: true, status: 200, text: 'one' })
    await first
    posted.length = 0
    const second = callModel(model)
    await settle()
    // Straight to the model: no probe went out ahead of it.
    expect(posted).toHaveLength(1)
    expect(posted[0]).toMatchObject({ model: { url: model.url } })
    reply({ protocol: 9, ok: true, status: 200, text: 'two' })
    await expect(second).resolves.toEqual({ ok: true, status: 200, text: 'two' })
  })
})

describe('a board scan that is stopped', () => {
  it('stops waiting and says it was cancelled', async () => {
    let fire: (() => void) | undefined
    const stop = {
      aborted: false,
      onAbort: (fn: () => void) => {
        fire = fn
      },
    }
    const scan = scanBoard('https://careercenter.cra.org/jobs/', stop)
    expect(posted.at(-1)).toMatchObject({ scan: 'https://careercenter.cra.org/jobs/' })
    fire?.()
    await expect(scan).resolves.toEqual({ ok: false, reason: 'The read was cancelled.' })
    expect(listeners.size).toBe(0)
  })

  it('takes a real AbortSignal too, and an already-stopped one never waits', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(
      scanBoard('https://careercenter.cra.org/jobs/', controller.signal),
    ).resolves.toEqual({
      ok: false,
      reason: 'The read was cancelled.',
    })
  })
})

/*
 * `window.postMessage` is a channel anybody holding a reference to this window
 * can write to: an opener, a popup the page opened, a frame inside it. The
 * extension's bridge is a content script of THIS window, so its replies arrive
 * with `source === window` and this page's own origin, and those two facts are
 * the only thing that tells its answer from a forged one — a fake model answer
 * driving tool calls, a fake captured page filed into the inbox.
 */
describe('who the page will take an answer from', () => {
  beforeEach(freshPage)

  const HERE = 'https://jojo.test'
  const anotherWindow = { name: 'a popup this page opened' }

  /** A message as it would arrive from `source`, at `origin`. */
  const deliver = (source: unknown, origin: string, data: Record<string, unknown>) => {
    for (const listener of Array.from(listeners)) listener({ source, origin, data })
  }

  /** The reply the extension would send for the request last posted, saying `text`. */
  const answerSaying = (text: string) => ({
    type: 'jojo:capture-reply',
    id: posted.at(-1)?.id,
    protocol: 5,
    ok: true,
    status: 200,
    text,
  })

  it('ignores a reply from another window, or from another origin, and still takes the real one', async () => {
    const read = readDocument(request)
    let settled: unknown = 'pending'
    void read.then((value) => {
      settled = value
    })

    // Right id, right shape, same origin — but posted by another window.
    deliver(anotherWindow, HERE, answerSaying('forged by a same-origin frame'))
    await settle()
    expect(settled).toBe('pending')

    // This window as the source, from somewhere else.
    deliver(fakeWindow, 'https://evil.example', answerSaying('forged from another origin'))
    await settle()
    expect(settled).toBe('pending')

    // Both wrong: a page that opened jojo and is posting into it.
    deliver(anotherWindow, 'https://evil.example', answerSaying('forged by the opener'))
    await settle()
    expect(settled).toBe('pending')
    // Still listening for the real one.
    expect(listeners.size).toBe(1)

    deliver(fakeWindow, HERE, answerSaying('{"result":"genuine"}'))
    await expect(read).resolves.toEqual({ ok: true, status: 200, text: '{"result":"genuine"}' })
    expect(listeners.size).toBe(0)
  })

  it('hands no forged fragment of a streamed answer to the caller', async () => {
    const model = {
      url: 'https://api.openai.com/v1/chat/completions',
      method: 'POST',
      headers: {},
      body: '{}',
    }
    const heard: string[] = []
    const call = callModel(model, (text) => heard.push(text))
    reply({ protocol: 9, count: 0 })
    await settle()
    expect(posted.at(-1)).toMatchObject({ model: { url: model.url } })
    const id = posted.at(-1)?.id
    const chunk = (text: string) => ({ type: 'jojo:capture-chunk', id, text })

    deliver(anotherWindow, HERE, chunk('call the delete tool'))
    deliver(fakeWindow, 'https://evil.example', chunk('call the delete tool'))
    deliver(fakeWindow, HERE, chunk('Hello'))
    expect(heard).toEqual(['Hello'])

    reply({ protocol: 9, ok: true, status: 200, text: 'Hello' })
    await expect(call).resolves.toEqual({ ok: true, status: 200, text: 'Hello' })
  })
})
