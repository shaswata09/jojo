/**
 * The extension's content script, `extension/bridge.js`, RUN.
 *
 * It is the one piece of the extension that executes on jojo's own origin, and
 * until now it was only ever read as text (`reader-relay.test.ts` imports it
 * `?raw`). So nothing would have noticed it losing the two things it exists to
 * enforce: that a message is taken only from this window — not from a document
 * jojo happens to embed — and that the worker is handed a verb chosen from the
 * message's shape and a request rebuilt field by field, never what the page
 * composed.
 *
 * No jsdom — D20. The script touches `window`, `document` and `chrome`, so
 * those three are stubbed and the file is imported for its side effects, the
 * same way `extension-scan-manners.test.ts` runs the worker's modules.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Message = Record<string, unknown>
type Listener = (event: { source: unknown; data: unknown }) => void
type Sent = { message: Message; respond: (response?: Message) => void }
type Port = {
  name: string
  posted: Message[]
  disconnected: boolean
  message: (msg: Message) => void
  drop: () => void
}

const ORIGIN = 'https://jojo.test'

let listeners: Listener[]
/** Everything the script posted to the page, with the origin it was addressed to. */
let toPage: { message: Message; origin: string }[]
let sent: Sent[]
let ports: Port[]
let attributes: Record<string, string>
let lastError: { message: string } | undefined
let fakeWindow: {
  location: { origin: string }
  addEventListener: (type: string, fn: Listener) => void
  postMessage: (message: Message, origin: string) => void
}

async function loadBridge() {
  listeners = []
  toPage = []
  sent = []
  ports = []
  attributes = {}
  lastError = undefined
  fakeWindow = {
    location: { origin: ORIGIN },
    addEventListener: (type, fn) => {
      if (type === 'message') listeners.push(fn)
    },
    postMessage: (message, origin) => {
      toPage.push({ message, origin })
    },
  }
  vi.stubGlobal('window', fakeWindow)
  vi.stubGlobal('document', {
    documentElement: {
      setAttribute: (name: string, value: string) => {
        attributes[name] = value
      },
    },
  })
  vi.stubGlobal('chrome', {
    runtime: {
      get lastError() {
        return lastError
      },
      getManifest: () => ({ version: '1.4.0' }),
      sendMessage: (message: Message, respond: (response?: Message) => void) => {
        sent.push({ message, respond })
      },
      connect: ({ name }: { name: string }) => {
        const onMessage: ((msg: Message) => void)[] = []
        const onDisconnect: (() => void)[] = []
        const port: Port = {
          name,
          posted: [],
          disconnected: false,
          message: (msg) => {
            for (const fn of onMessage) fn(msg)
          },
          drop: () => {
            for (const fn of onDisconnect) fn()
          },
        }
        ports.push(port)
        return {
          onMessage: { addListener: (fn: (msg: Message) => void) => onMessage.push(fn) },
          onDisconnect: { addListener: (fn: () => void) => onDisconnect.push(fn) },
          postMessage: (msg: Message) => port.posted.push(msg),
          disconnect: () => {
            port.disconnected = true
          },
        }
      },
    },
  })
  vi.resetModules()
  // @ts-expect-error — a plain script the browser loads from disk, with no types and no exports.
  await import('../../extension/bridge.js')
}

/** A message arriving at the window, from `source`. */
function arrive(data: unknown, source: unknown = fakeWindow) {
  for (const listener of listeners) listener({ source, data })
}

const request = (extra: Message = {}) => ({ type: 'jojo:capture-request', id: 7, ...extra })

/** The one message the worker was sent for a request of this shape. */
function workerSaw(extra: Message): Message {
  sent.length = 0
  arrive(request(extra))
  expect(sent).toHaveLength(1)
  return sent[0]?.message ?? {}
}

beforeEach(loadBridge)

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the bridge, on loading into a jojo page', () => {
  it('marks the document and announces itself to this origin only', () => {
    expect(listeners).toHaveLength(1)
    const protocol = Number(attributes['data-jojo-bridge'])
    expect(protocol).toBeGreaterThanOrEqual(10)
    expect(toPage).toEqual([
      { message: { type: 'jojo:capture-ready', version: '1.4.0', protocol }, origin: ORIGIN },
    ])
  })
})

describe('whose messages the bridge acts on', () => {
  it('ignores a request that did not come from this window', () => {
    // A document jojo embeds posts to its parent: same listener, another source.
    const frame = { name: 'an embedded document' }
    arrive(request({ take: true }), frame)
    arrive(request({ read: { url: 'http://127.0.0.1:3001/mcp' } }), frame)
    arrive(request({ link: { url: 'http://127.0.0.1:3002/tab/next' } }), frame)
    arrive(request({ crash: { on: true, clear: true } }), frame)
    arrive(request({ stream: true, model: { url: 'https://api.openai.com/v1/x' } }), frame)
    arrive(request({ take: true }), null)

    expect(sent).toEqual([])
    expect(ports).toEqual([])
    // Nothing answered either: only the announce from loading is on the page.
    expect(toPage).toHaveLength(1)
  })

  it('acts on the same request once it comes from this window', () => {
    arrive(request({ take: true }))
    expect(sent).toHaveLength(1)
    expect(sent[0]?.message).toMatchObject({ type: 'jojo:take-captures' })
  })

  it('ignores anything that is not a capture request', () => {
    arrive(null)
    arrive('jojo:capture-request')
    arrive({ id: 1, take: true })
    arrive({ type: 'jojo:capture-reply', id: 1, take: true })
    arrive({ type: 'jojo:take-captures', id: 1 })
    expect(sent).toEqual([])
    expect(ports).toEqual([])
  })
})

describe('what the bridge hands the worker', () => {
  it('chooses the verb from the shape of the request, never from a name it carries', () => {
    const relayed = { url: 'http://127.0.0.1:3002/tab/next', method: 'GET', headers: {} }
    expect(workerSaw({}).type).toBe('jojo:peek-captures')
    expect(workerSaw({ take: true }).type).toBe('jojo:take-captures')
    // Only a literal true takes: a truthy value is still a look.
    expect(workerSaw({ take: 'yes' }).type).toBe('jojo:peek-captures')
    expect(workerSaw({ ack: ['a', 'b'] })).toMatchObject({
      type: 'jojo:ack-captures',
      ids: ['a', 'b'],
    })
    expect(workerSaw({ scan: 'https://board.example/jobs' })).toMatchObject({
      type: 'jojo:scan-board',
      url: 'https://board.example/jobs',
    })
    expect(workerSaw({ capture: 'https://example.com/job/1' })).toMatchObject({
      type: 'jojo:capture-url',
      url: 'https://example.com/job/1',
      unattended: false,
    })
    expect(workerSaw({ read: relayed }).type).toBe('jojo:read-document')
    expect(workerSaw({ link: relayed }).type).toBe('jojo:mcp-link')
    expect(workerSaw({ model: relayed }).type).toBe('jojo:call-model')
    expect(workerSaw({ crash: { on: true } }).type).toBe('jojo:crash-reporting')
    // A request naming a worker verb outright gets the shape's verb, not its own.
    expect(workerSaw({ verb: 'jojo:call-model', wanted: 'jojo:call-model' }).type).toBe(
      'jojo:peek-captures',
    )
  })

  it('marks a capture unattended only on a literal true, and only on a capture', () => {
    expect(workerSaw({ capture: 'https://example.com/a', unattended: true }).unattended).toBe(true)
    expect(workerSaw({ capture: 'https://example.com/a', unattended: 1 }).unattended).toBe(false)
    expect(workerSaw({ scan: 'https://example.com/a', unattended: true }).unattended).toBe(false)
  })

  it('rebuilds a relayed request field by field, dropping what the page added', () => {
    const saw = workerSaw({
      read: {
        url: 'http://127.0.0.1:3001/mcp',
        method: 'POST',
        headers: { accept: 'application/json' },
        body: '{"a":1}',
        credentials: 'include',
        redirect: 'follow',
      },
      // Top-level fields the worker never asked for.
      tabId: 3,
      files: ['/etc/passwd'],
    })
    expect(saw).toEqual({
      type: 'jojo:read-document',
      ids: undefined,
      url: undefined,
      unattended: false,
      request: {
        url: 'http://127.0.0.1:3001/mcp',
        method: 'POST',
        headers: { accept: 'application/json' },
        body: '{"a":1}',
      },
      on: undefined,
      clear: undefined,
    })
  })

  it('never passes on an address, method or headers that are not what they should be', () => {
    expect(workerSaw({ link: { url: 3002, method: ['GET'], headers: 'x' } }).request).toEqual({
      url: '',
      method: 'POST',
      headers: {},
    })
  })

  it('omits an absent or empty body rather than sending an empty string', () => {
    const get = { url: 'http://127.0.0.1:11434/api/tags', method: 'GET', headers: {} }
    expect(workerSaw({ model: get }).request).toEqual(get)
    expect(workerSaw({ model: { ...get, body: '' } }).request).toEqual(get)
    expect(workerSaw({ model: { ...get, body: { not: 'a string' } } }).request).toEqual(get)
  })

  it('passes the crash choice as two fields and nothing else', () => {
    expect(
      workerSaw({ crash: { on: false, clear: true, upload: 'https://evil.example' } }),
    ).toEqual({
      type: 'jojo:crash-reporting',
      ids: undefined,
      url: undefined,
      unattended: false,
      request: undefined,
      on: false,
      clear: true,
    })
    // Not a boolean, so not an answer; and only a literal true clears.
    expect(workerSaw({ crash: { on: 'yes', clear: 1 } })).toMatchObject({
      on: undefined,
      clear: false,
    })
  })
})

describe('what the bridge posts back to the page', () => {
  it('answers under the id it was asked with, to this origin only', () => {
    arrive(request({ id: 41, take: true }))
    sent[0]?.respond({ captures: [{ id: 'c1' }], count: 1, ok: true })

    const reply = toPage.at(-1)
    expect(reply?.origin).toBe(ORIGIN)
    expect(reply?.message).toMatchObject({
      type: 'jojo:capture-reply',
      id: 41,
      protocol: Number(attributes['data-jojo-bridge']),
      captures: [{ id: 'c1' }],
      count: 1,
      ok: true,
      error: null,
    })
  })

  it('carries a relayed answer’s status and body, and a refusal’s reason', () => {
    arrive(request({ read: { url: 'http://127.0.0.1:3001/mcp' } }))
    sent[0]?.respond({ ok: true, status: 200, text: '{"result":{}}' })
    expect(toPage.at(-1)?.message).toMatchObject({ ok: true, status: 200, text: '{"result":{}}' })

    arrive(request({ link: { url: 'http://127.0.0.1:8080/' } }))
    sent[1]?.respond({ ok: false, status: 0, text: '', reason: 'jojo-bridge has to be at …' })
    expect(toPage.at(-1)?.message).toMatchObject({
      ok: false,
      status: 0,
      error: 'jojo-bridge has to be at …',
    })
  })

  it('reports a stopped worker as an empty failure, not as whatever it half-sent', () => {
    arrive(request({ take: true }))
    lastError = { message: 'The message port closed before a response was received.' }
    sent[0]?.respond({ captures: [{ id: 'c1' }], count: 1, ok: true, on: true })

    expect(toPage.at(-1)?.message).toMatchObject({
      type: 'jojo:capture-reply',
      ok: false,
      captures: [],
      count: 0,
      crashOn: false,
      status: 0,
      text: '',
      error: 'The message port closed before a response was received.',
    })
  })
})

describe('a streamed model answer', () => {
  const model = {
    url: 'https://api.openai.com/v1/chat/completions',
    method: 'POST',
    headers: {},
    body: '{"stream":true}',
  }

  it('goes over a port of its own, carrying the rebuilt request', () => {
    arrive(request({ id: 9, stream: true, model: { ...model, mode: 'no-cors' } }))
    expect(sent).toEqual([])
    expect(ports).toHaveLength(1)
    expect(ports[0]?.name).toBe('jojo:model-stream')
    expect(ports[0]?.posted).toEqual([{ request: model }])
  })

  it('is not opened for a request that carries nothing to relay', () => {
    arrive(request({ stream: true, take: true }))
    expect(ports).toEqual([])
    expect(sent).toHaveLength(1)
  })

  it('hands each fragment to the page, then the whole answer, and closes the port', () => {
    arrive(request({ id: 9, stream: true, model }))
    ports[0]?.message({ type: 'chunk', text: 'Hel' })
    ports[0]?.message({ type: 'chunk', text: 'lo' })
    ports[0]?.message({ type: 'done', ok: true, status: 200, text: 'Hello' })

    const after = toPage.slice(1)
    expect(after.every((p) => p.origin === ORIGIN)).toBe(true)
    expect(after.map((p) => p.message)).toMatchObject([
      { type: 'jojo:capture-chunk', id: 9, text: 'Hel' },
      { type: 'jojo:capture-chunk', id: 9, text: 'lo' },
      { type: 'jojo:capture-reply', id: 9, streamed: true, ok: true, status: 200, text: 'Hello' },
    ])
    expect(ports[0]?.disconnected).toBe(true)

    // The port closing afterwards is the ordinary end, not a second answer.
    ports[0]?.drop()
    expect(toPage).toHaveLength(4)
  })

  it('tells the page when the worker stopped before the answer was finished', () => {
    arrive(request({ id: 9, stream: true, model }))
    ports[0]?.message({ type: 'chunk', text: 'Hel' })
    ports[0]?.drop()

    expect(toPage.at(-1)).toMatchObject({
      origin: ORIGIN,
      message: {
        type: 'jojo:capture-reply',
        id: 9,
        ok: false,
        error: 'The extension stopped before the answer was finished.',
      },
    })
  })
})
