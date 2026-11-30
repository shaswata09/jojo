/**
 * The extension's loopback guard, executed against the shipped source.
 *
 * WHY THIS IS A SECURITY TEST AND NOT A UNIT TEST. `jojo:read-document` relays a
 * request the PAGE composed, using the EXTENSION's `host_permissions` — which
 * are `http://*` and `https://*`. Without a check on the address, any script
 * that got onto jojo's origin could hand the worker any URL on the web and read
 * the response back: an open proxy wearing jojo's permissions, and a far worse
 * bug than the one the relay exists to fix.
 *
 * So the rule is asserted by running the real function — imported from the
 * worker module the browser loads — rather than by re-describing it here,
 * because a transcription of a guard is not the guard.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
// The three imports marked `prettier-ignore` below are kept on one line on
// purpose: `@ts-expect-error` covers only the line after it, and TypeScript
// reports an untyped module at its specifier, which a wrapped import puts on
// the last line, out of the directive's reach.
// prettier-ignore
// @ts-expect-error — a plain ES module the worker loads from disk, with no types.
import { isLoopback as workerIsLoopback, sameLoopbackServer } from '../../extension/worker/targets.js'
// prettier-ignore
// @ts-expect-error — as above.
import { JOJO_BRIDGE_ADDRESS, isKnownModelHost as workerIsKnownModelHost } from '../../extension/worker/routing.js'
// @ts-expect-error — as above.
import { modelRefusal as workerModelRefusal } from '../../extension/worker/routing.js'
// @ts-expect-error — as above.
import { READ_TIMEOUT_MS as WORKER_READ_TIMEOUT_MS, relay } from '../../extension/worker/relay.js'
// @ts-expect-error — as above.
import { LOAD_TIMEOUT_MS, SETTLE_MS } from '../../extension/worker/tabs.js'
// prettier-ignore
// @ts-expect-error — as above.
import { MORE_BUDGET_MS, PACE_MAX_WAIT_MS, ROBOTS_TIMEOUT_MS } from '../../extension/worker/scan-board.js'
// @ts-expect-error — as above.
import { onMcpLink, onReadDocument } from '../../extension/worker/relay-verbs.js'
// @ts-expect-error — as above.
import { PAGE_VERBS } from '../../extension/worker/messages.js'
import backgroundSource from '../../extension/background.js?raw'
import installSource from '../../extension/worker/install.js?raw'
import messagesSource from '../../extension/worker/messages.js?raw'
import relayVerbsSource from '../../extension/worker/relay-verbs.js?raw'

import bridgeCallerSource from './capture-bridge.ts?raw'
// Static, not `await import(...)` inside the test: a dynamic import compiled
// `mcp-link` and its graph on the test's clock, ~800 ms alone and past the 5 s
// timeout when several suites shared the machine (review 3, coverage-13).
import { BRIDGE_ADDRESS } from './mcp-link'
import bridgeSource from '../../extension/bridge.js?raw'

afterEach(() => {
  vi.unstubAllGlobals()
})

const isLoopback = workerIsLoopback as (url: string) => boolean

/** A function declaration out of a module's source, to the end of its body. */
function lift(source: string, name: string): string {
  const at = source.search(new RegExp(`(?:async )?function ${name}\\(`))
  if (at === -1) throw new Error(`${name} is not in that module any more`)
  let depth = 0
  for (let i = source.indexOf('{', at); i < source.length; i += 1) {
    const c = source[i]
    if (c === '{') depth += 1
    else if (c === '}') {
      depth -= 1
      if (depth === 0) return source.slice(at, i + 1)
    }
  }
  throw new Error(`could not find the end of ${name}`)
}

/**
 * Where the timeout decision ends, located by what the file actually says.
 *
 * This was `indexOf('const timer =')`, and the source says `let timer =`. The
 * miss returns -1, `slice(start, -1)` then takes everything up to the last
 * character, and every assertion below passed on text from anywhere in the
 * file — including assertions about lines that had been deleted.
 *
 * Asserted non-negative here so the same slip fails loudly instead of widening
 * the window again.
 */
/** A source slice with its comments removed, so an assertion cannot match prose. */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ')
}

function endOfTimeoutBlock(source: string): number {
  const from = source.indexOf('const timeout =')
  expect(from).toBeGreaterThan(0)
  // The declaration that CONSUMES the timeout, which is the line after the
  // decision. Searched from `const timeout =` because `setTimeout` also appears
  // earlier, in the re-arm inside the CHUNK branch.
  const at = source.indexOf('timer = window.setTimeout', from)
  expect(at).toBeGreaterThan(from)
  return at
}

describe('what the extension will relay to', () => {
  it('allows the addresses a reader on this machine actually listens on', () => {
    expect(isLoopback('http://127.0.0.1:3001/mcp/')).toBe(true)
    expect(isLoopback('http://localhost:3001/mcp/')).toBe(true)
    expect(isLoopback('http://[::1]:3001/mcp/')).toBe(true)
    // Any port, because the reader's is a flag the user chose.
    expect(isLoopback('http://127.0.0.1:9999/mcp/')).toBe(true)
  })

  it('refuses anything that is not this machine', () => {
    expect(isLoopback('http://example.com/mcp')).toBe(false)
    expect(isLoopback('https://example.com/mcp')).toBe(false)
    // A private address is still somebody else's machine.
    expect(isLoopback('http://192.168.1.10:3001/mcp')).toBe(false)
    expect(isLoopback('http://10.0.0.5:3001/mcp')).toBe(false)
  })

  it('is not fooled by an address that merely starts with a loopback host', () => {
    /*
     * The reason this is parsed rather than pattern-matched. Every one of these
     * passes a `startsWith('http://127.0.0.1')` test and every one of them is a
     * request to somebody else's server — userinfo before an `@` is a host that
     * is not the host.
     */
    expect(isLoopback('http://127.0.0.1@evil.example.com/')).toBe(false)
    expect(isLoopback('http://localhost@evil.example.com/mcp')).toBe(false)
    expect(isLoopback('http://127.0.0.1.evil.example.com/mcp')).toBe(false)
    expect(isLoopback('http://evil.example.com/?x=http://127.0.0.1')).toBe(false)
    expect(isLoopback('http://evil.example.com#http://127.0.0.1')).toBe(false)
  })

  it('refuses https, because a loopback reader has no certificate', () => {
    // Allowing it would imply there is an https story for a local server.
    expect(isLoopback('https://127.0.0.1:3001/mcp/')).toBe(false)
    expect(isLoopback('https://localhost:3001/mcp/')).toBe(false)
  })

  it('refuses schemes that are not http at all', () => {
    expect(isLoopback('file:///etc/passwd')).toBe(false)
    expect(isLoopback('chrome-extension://abc/background.js')).toBe(false)
    expect(isLoopback('javascript:alert(1)')).toBe(false)
    expect(isLoopback('data:text/plain,hi')).toBe(false)
  })

  it('refuses junk rather than throwing on it', () => {
    // The worker calls this on a value that crossed postMessage, so it has to
    // survive anything without taking the service worker down with it.
    for (const junk of ['', 'not a url', '://', '127.0.0.1:3001', '//127.0.0.1/mcp']) {
      expect(() => isLoopback(junk), junk).not.toThrow()
      expect(isLoopback(junk), junk).toBe(false)
    }
  })
})

describe('the relay is wired into the extension it ships with', () => {
  it('handles the read verb in the worker', () => {
    expect(messagesSource).toContain("'jojo:read-document'")
    expect(PAGE_VERBS.get('jojo:read-document')).toBe(onReadDocument)
    // And checks the address before fetching, not after.
    const handler = lift(relayVerbsSource, 'onReadDocument')
    // The address is checked BEFORE anything is fetched, not after.
    expect(handler.indexOf('isLoopback')).toBeLessThan(handler.indexOf('await relay('))
  })
})

describe('what the extension will relay a MODEL request to', () => {
  const isKnownModelHost = workerIsKnownModelHost as (url: string) => boolean

  it('allows the providers in its own list', () => {
    expect(isKnownModelHost('https://api.groq.com/openai/v1/chat/completions')).toBe(true)
    expect(isKnownModelHost('https://api.openai.com/v1/chat/completions')).toBe(true)
    expect(isKnownModelHost('https://api.anthropic.com/v1/messages')).toBe(true)
  })

  it('no longer relays to NVIDIA, which was removed as a provider (Q345)', () => {
    expect(isKnownModelHost('https://integrate.api.nvidia.com/v1/chat/completions')).toBe(false)
  })

  it('is an exact host match, not a suffix test', () => {
    /*
     * How allowlists usually fail. `endsWith('openai.com')` also accepts
     * `evil-openai.com`, and `includes` is worse again.
     */
    expect(isKnownModelHost('https://evil-openai.com/v1/chat/completions')).toBe(false)
    expect(isKnownModelHost('https://api.openai.com.evil.example/v1')).toBe(false)
    expect(isKnownModelHost('https://openai.com/v1')).toBe(false)
  })

  it('refuses anything not on the list, and plain http', () => {
    expect(isKnownModelHost('https://example.com/v1/chat/completions')).toBe(false)
    // http to a provider would be a downgrade nobody asked for.
    expect(isKnownModelHost('http://api.openai.com/v1/chat/completions')).toBe(false)
    expect(isKnownModelHost('https://127.0.0.1:3001/v1')).toBe(false)
  })

  it('refuses junk without throwing', () => {
    for (const junk of ['', 'not a url', '://', 'api.openai.com']) {
      expect(() => isKnownModelHost(junk), junk).not.toThrow()
      expect(isKnownModelHost(junk), junk).toBe(false)
    }
  })
})

/*
 * Round 3: the local model ports are also every dev server's (8000 Django,
 * 8080 anything, 5000 Flask), and the port was the only check — so
 * `jojo:call-model` at `http://localhost:8000/admin/` was relayed and its
 * answer read back. The path has to be a model API's as well.
 */
describe('which PATHS a local model request may go to', () => {
  /** The real `modelRefusal`, with the popup's routing as `saved`. */
  const refusalWith = (saved: unknown) => (url: string) => {
    vi.stubGlobal('chrome', {
      storage: { local: { get: async () => ({ 'jojo.routing': saved }) } },
    })
    return (workerModelRefusal as (url: string) => Promise<string | null>)(url)
  }

  it('refuses a dev server on a model port, switch or no switch', async () => {
    for (const saved of [undefined, { network: true }]) {
      for (const at of [
        'http://127.0.0.1:8000/admin/',
        'http://localhost:8080/api/secrets',
        'http://127.0.0.1:5000/',
        'http://localhost:8000/api/models',
        'http://localhost:8080/v1/admin/users',
        'http://10.0.0.5:8000/admin/',
      ]) {
        if (saved === undefined && at.startsWith('http://10.')) continue
        await expect(refusalWith(saved)(at), at).resolves.toMatch(/not a model API path/)
      }
    }
  })

  it('relays every path the app calls on every local server it supports', async () => {
    const refusal = refusalWith(undefined)
    for (const at of [
      // Ollama, native and OpenAI-compatible.
      'http://localhost:11434/api/chat',
      'http://localhost:11434/api/tags',
      'http://localhost:11434/v1/chat/completions',
      // LM Studio, vLLM / llama-cpp-python, llama.cpp, LocalAI, Jan, GPT4All,
      // text-generation-webui, KoboldCpp.
      'http://127.0.0.1:1234/v1/models',
      'http://127.0.0.1:1234/v1/chat/completions',
      'http://localhost:8000/v1/chat/completions',
      'http://127.0.0.1:8080/chat/completions',
      'http://127.0.0.1:8080/models',
      'http://127.0.0.1:8080/v1/embeddings',
      'http://localhost:1337/v1/chat/completions',
      'http://localhost:4891/v1/models',
      'http://127.0.0.1:5000/v1/chat/completions',
      'http://127.0.0.1:5001/v1/models',
      // An Anthropic-shaped proxy, and a prefixed one.
      'http://127.0.0.1:8080/v1/messages',
      'http://127.0.0.1:8080/openai/v1/chat/completions',
    ]) {
      await expect(refusal(at), at).resolves.toBeNull()
    }
    await expect(
      refusalWith({ network: true })('http://10.0.0.5:8103/v1/chat/completions'),
    ).resolves.toBeNull()
  })
})

describe('the page actually sends the relayed shapes across the wire', () => {
  /*
   * The bug this exists for, and it made the whole relay dead on arrival.
   *
   * `bridge.js` picks its verb from the SHAPE of the message it receives — there
   * is no type name on the wire, deliberately, so a page cannot name a verb the
   * worker was not expecting. `ask()` composed that message from an explicit
   * field list, and the list was written before `read` and `model` existed. So
   * both were dropped at the boundary, the bridge saw a bare object, chose
   * `peek`, and every relayed call came back as a capture count.
   *
   * Asserted on the source because there is nothing to mount: the fields have to
   * be in the literal that is posted.
   */
  it('includes read and model in the posted message', () => {
    const posted = bridgeCallerSource.slice(
      bridgeCallerSource.indexOf('window.postMessage('),
      bridgeCallerSource.indexOf(
        'window.location.origin',
        bridgeCallerSource.indexOf('window.postMessage('),
      ),
    )
    expect(posted).toContain('read: request.read')
    expect(posted).toContain('model: request.model')
  })

  it('gives a relayed request longer than the 400ms probe budget', () => {
    // A model answer and a PDF conversion both take seconds. The probe budget
    // would have abandoned every one and blamed the extension.
    const chooser = bridgeCallerSource.slice(
      bridgeCallerSource.indexOf('const timeout ='),
      endOfTimeoutBlock(bridgeCallerSource),
    )
    expect(chooser).toContain('request.read !== undefined')
    expect(chooser).toContain('request.model !== undefined')
  })
})

describe('a relayed GET carries no body', () => {
  /*
   * The bug this pins, reported from a real connection test:
   *
   *   Failed to execute 'fetch' on 'WorkerGlobalScope':
   *   Request with GET/HEAD method cannot have body.
   *
   * The bridge rebuilt an absent body as `''`, and an empty string is still a
   * body. The model list is a GET, so every connection test through the relay
   * died on it — and the message blamed the server for not running.
   */
  it('the bridge omits an absent body rather than sending an empty string', () => {
    const rebuild = bridgeSource.slice(
      bridgeSource.indexOf('const read ='),
      bridgeSource.indexOf('chrome.runtime.sendMessage'),
    )
    expect(rebuild).not.toContain("body: typeof relayed.body === 'string' ? relayed.body : ''")
    expect(rebuild).toMatch(/\.\.\.\(typeof relayed\.body === 'string' && relayed\.body !== ''/)
  })

  it('and the worker never attaches one to a GET, and sends nothing but GET and POST', async () => {
    // Belt and braces: the bridge is one caller, and the worker is the thing
    // that actually calls `fetch`. HEAD, PUT and DELETE are refused outright —
    // jojo sends none of them, and a relay that carried them let a page aim
    // any verb at any local server.
    const sent: { method?: string; body?: unknown }[] = []
    const relay = liftRelay(((_url: string, init: { method?: string; body?: unknown }) => {
      sent.push(init)
      return Promise.resolve(new Response('ok'))
    }) as unknown as () => Promise<unknown>)
    await relay({ url: 'http://127.0.0.1:3001/mcp', method: 'get', body: 'x' }, 'reader')
    expect(sent).toEqual([expect.objectContaining({ method: 'GET' })])
    expect(sent[0]).not.toHaveProperty('body')
    for (const method of ['HEAD', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
      const answer = await relay({ url: 'http://127.0.0.1:3001/mcp', method }, 'reader')
      expect(answer.ok, method).toBe(false)
      expect(answer.reason, method).toContain('GET and POST only')
    }
    expect(sent).toHaveLength(1)
  })

  it('names what it was calling, rather than saying "reader" for everything', () => {
    expect(relayVerbsSource).toContain("relay(request, 'reader')")
    expect(relayVerbsSource).toContain("relay(request, 'model provider')")
  })
})

describe('installing the extension reaches tabs that are already open', () => {
  /*
   * "MarkItDown does not show connected until you refresh." Nothing was broken:
   * a manifest content script runs on navigation and not retroactively, so the
   * tab somebody installed FROM — jojo's own Settings page, every time, because
   * that is where the installer is — had no bridge and no way to get one.
   */
  it('injects on install, using the manifest’s own patterns', () => {
    expect(backgroundSource).toContain('chrome.runtime.onInstalled.addListener')
    expect(backgroundSource).toContain('injectIntoOpenTabs')
    // Read from the manifest rather than repeated, so the port list has one owner.
    expect(installSource).toContain('chrome.runtime.getManifest().content_scripts')
  })
})

type Relayed = { ok: boolean; status: number; text: string; reason?: string }
type Relay = (
  request: { url: string; method?: string; headers?: Record<string, string>; body?: string },
  what: string,
) => Promise<Relayed>

/**
 * The real `relay`, with only `fetch` replaced. It reads the real
 * `READ_TIMEOUT_MS`: a test that supplied its own would be asserting against a
 * number the browser never uses.
 */
function liftRelay(fetchImpl: () => Promise<unknown>): Relay {
  return (request, what) => {
    vi.stubGlobal('fetch', fetchImpl)
    return (relay as Relay)(request, what)
  }
}

/** The number the worker actually ships, read out of the file the browser loads. */
const numberIn = (source: string, name: string): number => {
  const match = new RegExp(`const ${name} = (\\d+)`).exec(source)
  if (match === null) throw new Error(`${name} is not a plain number any more`)
  return Number(match[1])
}

const READ_TIMEOUT_MS = WORKER_READ_TIMEOUT_MS as number

describe('a relay whose far end is not there', () => {
  const request = { url: 'http://127.0.0.1:3001/mcp', method: 'POST', headers: {}, body: '{}' }

  /*
   * THE BUG THIS PINS, and it made every diagnostic in `relay` dead code.
   *
   * The catch block called `recordExtensionCrash`, which is defined nowhere in
   * the repo. So the commonest failure the relay has — a reader that was never
   * started — threw `ReferenceError` before the `return`, `sendResponse` was
   * never called, and the page got Chrome's "message port closed before a
   * response was received" instead of a sentence naming the address.
   *
   * Executed rather than read: the call sat in the file for a release without
   * anything noticing, precisely because nothing ever ran this path.
   */
  it('answers with a reason rather than throwing out of its own catch', async () => {
    const relay = liftRelay(() => Promise.reject(new TypeError('Failed to fetch')))

    const answer = await relay(request, 'reader')

    expect(answer.ok).toBe(false)
    expect(answer.status).toBe(0)
    expect(answer.reason).toContain('Could not reach the reader at http://127.0.0.1:3001/mcp')
  })

  it('names the model provider when that is what was being called', async () => {
    const relay = liftRelay(() => Promise.reject(new TypeError('Failed to fetch')))

    const answer = await relay({ ...request, url: 'https://api.openai.com/v1' }, 'model provider')

    expect(answer.reason).toContain('Could not reach the model provider')
    expect(answer.reason).not.toContain('reader')
  })

  it('says how long it waited when the wait is what ran out', async () => {
    const relay = liftRelay(() =>
      Promise.reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
    )

    const answer = await relay(request, 'reader')

    // The seconds come from the constant, so this stays true if the budget moves.
    expect(answer.reason).toBe(
      `The reader did not answer within ${String(READ_TIMEOUT_MS / 1000)} seconds.`,
    )
  })
})

describe('the two ends of one relayed request agree on how long it gets', () => {
  /*
   * They did not, and the disagreement was invisible from either side: the
   * worker gave a read 120 seconds while the page gave the same read the scan's
   * 40 and nothing re-armed it, because reads do not stream. A 55-second PDF
   * conversion therefore succeeded in the worker and was reported to the user as
   * "the extension did not answer", with the answer posted into a channel the
   * page had already closed.
   *
   * Two files, two constants, no import between them — the extension is loaded
   * from disk and cannot see the app's modules — which is the same situation
   * `policy.js` is in, and gets the same answer: transcribe, and let a test own
   * the claim that the transcription still holds.
   */
  const PAGE = numberIn(bridgeCallerSource, 'RELAY_TIMEOUT_MS')

  it('has the page willing to wait longer than the worker will work', () => {
    expect(PAGE).toBeGreaterThan(READ_TIMEOUT_MS)
  })

  it('does not leave the page waiting on a worker that has already given up', () => {
    // The margin is for one postMessage hop, not for a second thought. Wide and
    // the user waits out a minute of nothing after the worker stopped; narrow
    // and the page wins the race and writes the vaguer sentence.
    expect(PAGE - READ_TIMEOUT_MS).toBeLessThanOrEqual(10000)
  })

  it('spends that budget on the two verbs the worker actually relays', () => {
    /*
     * COMMENTS STRIPPED, because this reads the decision and the decision is
     * code. Matching the raw slice let `RELAY_TIMEOUT_MS` pass on the words
     * "see `RELAY_TIMEOUT_MS`" in a comment two lines above it: mutating the
     * actual `answered ? RELAY_TIMEOUT_MS : SCAN_TIMEOUT_MS` away left this
     * test green.
     */
    const chooser = withoutComments(
      bridgeCallerSource.slice(
        bridgeCallerSource.indexOf('const timeout ='),
        endOfTimeoutBlock(bridgeCallerSource),
      ),
    )
    expect(chooser).toContain('RELAY_TIMEOUT_MS')
    expect(chooser).toContain('request.read !== undefined')
    expect(chooser).toContain('request.model !== undefined')
    // A scan is a different job with a different far end, and keeps its own.
    expect(chooser).toContain('SCAN_TIMEOUT_MS')
  })
})

describe('the MCP link has a verb of its own', () => {
  /*
   * `jojo:mcp-link` carries the tab's side of the link to `jojo-bridge`, which
   * is how Claude Code reaches jojo's records. It is deliberately NOT
   * `jojo:read-document`: that verb is stopped by the popup's "Document reader"
   * switch, which is about MarkItDown. Borrowing it would mean somebody who
   * turned document reading off lost the link as well, and was told it was
   * because document reading is off.
   */
  const handler = lift(relayVerbsSource, 'onMcpLink')

  it('is handled in the worker, checking the address before fetching', () => {
    expect(messagesSource).toContain("'jojo:mcp-link'")
    expect(PAGE_VERBS.get('jojo:mcp-link')).toBe(onMcpLink)
    expect(handler.indexOf('isLoopback')).toBeGreaterThan(-1)
    expect(handler.indexOf('isLoopback')).toBeLessThan(handler.indexOf('await relay('))
  })

  it('is not behind the document reader switch', () => {
    // Comments stripped: the handler explains the switch at length, and an
    // assertion that matched the explanation would pass on prose.
    expect(withoutComments(handler)).not.toContain('reader.enabled')
  })

  it('is chosen by the bridge from the shape of the message', () => {
    expect(bridgeSource).toContain("'jojo:mcp-link'")
    expect(bridgeSource).toMatch(/data\.link !== undefined && data\.link !== null/)
  })

  it('is posted by the page and given the relayed budget', () => {
    const posted = bridgeCallerSource.slice(
      bridgeCallerSource.indexOf('window.postMessage('),
      bridgeCallerSource.indexOf(
        'window.location.origin',
        bridgeCallerSource.indexOf('window.postMessage('),
      ),
    )
    expect(posted).toContain('link: request.link')
    const chooser = withoutComments(
      bridgeCallerSource.slice(
        bridgeCallerSource.indexOf('const timeout ='),
        endOfTimeoutBlock(bridgeCallerSource),
      ),
    )
    expect(chooser).toContain('request.link !== undefined')
  })

  it('is only asked of a bridge new enough to carry it', () => {
    // Two constants in two files with no import between them — the same
    // situation as the timeouts above, with the same answer.
    expect(numberIn(bridgeSource, 'BRIDGE_PROTOCOL')).toBeGreaterThanOrEqual(
      numberIn(bridgeCallerSource, 'MCP_LINK_PROTOCOL'),
    )
  })
})

/**
 * The two loopback relays, pinned to the one server each is for.
 *
 * Both checked only `isLoopback`, so a page could relay any method to ANY port
 * on this machine — every dev server, database console and admin UI the person
 * had running — and read the answer. A read is now pinned to the reader address
 * saved in the popup, the link to jojo-bridge's own port.
 */
describe('which loopback server each relay may reach', () => {
  const same = sameLoopbackServer as (a: string, b: string) => boolean

  it('matches by port, whichever loopback spelling each side used', () => {
    expect(same('http://localhost:3001/mcp', 'http://127.0.0.1:3001/mcp')).toBe(true)
    expect(same('http://[::1]:3001/x', 'http://127.0.0.1:3001/mcp')).toBe(true)
    expect(same('http://127.0.0.1:5432/', 'http://127.0.0.1:3001/mcp')).toBe(false)
    expect(same('http://127.0.0.1/', 'http://127.0.0.1:80/')).toBe(true)
    expect(same('http://evil.example:3001/', 'http://127.0.0.1:3001/')).toBe(false)
  })

  const handler = (name: string) => withoutComments(lift(relayVerbsSource, name))

  it('pins a read to the reader address saved in the extension', () => {
    const read = handler('onReadDocument')
    expect(read).toContain('sameLoopbackServer(url, routes.reader.endpoint)')
    expect(read.indexOf('sameLoopbackServer')).toBeLessThan(read.indexOf('await relay('))
  })

  it('pins the link to jojo-bridge’s port, the one the page dials', () => {
    const link = handler('onMcpLink')
    expect(link).toContain('sameLoopbackServer(url, JOJO_BRIDGE_ADDRESS)')
    expect(link.indexOf('sameLoopbackServer')).toBeLessThan(link.indexOf('await relay('))
    const pinned = JOJO_BRIDGE_ADDRESS as string
    expect(pinned).toBe(BRIDGE_ADDRESS)
  })
})

/**
 * The same two pins, by RUNNING the handlers rather than reading them.
 *
 * The tests above find `sameLoopbackServer(…)` in each handler's text, which a
 * handler that calls it and then ignores the answer — or joins it to the
 * loopback check with the wrong operator — still satisfies. Here the real
 * `onMcpLink` and `onReadDocument` are called with a `fetch` that would answer
 * anything, and what matters is whether it was ever asked.
 */
describe('what each loopback relay actually fetches', () => {
  type Answer = { ok: boolean; status: number; text: string; reason?: string }
  type Verb = (message: unknown, sendResponse: (answer: Answer) => void) => Promise<void>

  /** One call of a real verb. `saved` is the popup's routing, as stored. */
  async function ask(verb: unknown, request: unknown, saved?: unknown) {
    const fetched: string[] = []
    vi.stubGlobal('chrome', {
      storage: { local: { get: async () => ({ 'jojo.routing': saved }) } },
    })
    vi.stubGlobal('fetch', async (input: string) => {
      fetched.push(input)
      return { ok: true, status: 200, text: async () => 'answered' }
    })
    const answers: Answer[] = []
    await (verb as Verb)({ request }, (answer) => answers.push(answer))
    expect(answers).toHaveLength(1)
    return { fetched, answer: answers[0] as Answer }
  }

  const get = (url: string) => ({ url, method: 'GET', headers: {} })
  const ANSWERED = { ok: true, status: 200, text: 'answered' }

  it('relays the link to jojo-bridge’s port, in any loopback spelling', async () => {
    for (const url of [
      'http://127.0.0.1:3002/tab/hello',
      'http://localhost:3002/tab/next',
      'http://[::1]:3002/tab/reply',
    ]) {
      const { fetched, answer } = await ask(onMcpLink, get(url))
      expect(fetched, url).toEqual([url])
      expect(answer, url).toEqual(ANSWERED)
    }
  })

  it('relays the link to no other port on this machine', async () => {
    for (const url of [
      // A dev server, a database console, the document reader, port 80.
      'http://127.0.0.1:8080/x',
      'http://localhost:5432/',
      'http://127.0.0.1:3001/mcp',
      'http://127.0.0.1/tab/hello',
      'http://localhost:30020/tab/hello',
    ]) {
      const { fetched, answer } = await ask(onMcpLink, get(url))
      expect(fetched, url).toEqual([])
      expect(answer.ok, url).toBe(false)
      expect(answer.reason, url).toContain(JOJO_BRIDGE_ADDRESS as string)
    }
  })

  it('relays the link to nothing that is not this machine, whatever the port', async () => {
    for (const url of [
      'http://evil.example:3002/tab/next',
      'http://127.0.0.1.evil.example:3002/tab/next',
      'http://192.168.1.20:3002/tab/next',
      'https://127.0.0.1:3002/tab/next',
      'https://example.com/',
      'not an address',
      '',
    ]) {
      const { fetched, answer } = await ask(onMcpLink, get(url))
      expect(fetched, url).toEqual([])
      expect(answer.ok, url).toBe(false)
    }
    // A message with no request at all, or an address that is not a string.
    expect((await ask(onMcpLink, undefined)).fetched).toEqual([])
    expect((await ask(onMcpLink, { url: 3002 })).fetched).toEqual([])
  })

  it('relays a read to the reader address saved in the extension, and the default when none is', async () => {
    const byDefault = await ask(onReadDocument, get('http://localhost:3001/mcp'))
    expect(byDefault.fetched).toEqual(['http://localhost:3001/mcp'])
    expect(byDefault.answer).toEqual(ANSWERED)

    const moved = { reader: { endpoint: 'http://127.0.0.1:4100/mcp' } }
    const saved = await ask(onReadDocument, get('http://localhost:4100/mcp'), moved)
    expect(saved.fetched).toEqual(['http://localhost:4100/mcp'])
    // …and the default port is then just another port on this machine.
    const old = await ask(onReadDocument, get('http://127.0.0.1:3001/mcp'), moved)
    expect(old.fetched).toEqual([])
    expect(old.answer.reason).toContain('http://127.0.0.1:4100/mcp')
  })

  it('relays a read to no other port on this machine, and nowhere off it', async () => {
    for (const url of [
      'http://127.0.0.1:3002/mcp',
      'http://localhost:8080/admin',
      'http://127.0.0.1:5432/',
    ]) {
      const { fetched, answer } = await ask(onReadDocument, get(url))
      expect(fetched, url).toEqual([])
      expect(answer.ok, url).toBe(false)
      expect(answer.reason, url).toContain('reader address saved in it')
    }
    for (const url of ['http://evil.example:3001/mcp', 'https://127.0.0.1:3001/mcp', '']) {
      const { fetched, answer } = await ask(onReadDocument, get(url))
      expect(fetched, url).toEqual([])
      expect(answer.reason, url).toContain('has to be on this machine')
    }
  })

  it('relays no read at all once the document reader is switched off', async () => {
    const { fetched, answer } = await ask(onReadDocument, get('http://127.0.0.1:3001/mcp'), {
      reader: { enabled: false },
    })
    expect(fetched).toEqual([])
    expect(answer.reason).toContain('switched off')
  })

  it('keeps the link working with the document reader switched off', async () => {
    const { fetched } = await ask(onMcpLink, get('http://127.0.0.1:3002/tab/hello'), {
      reader: { enabled: false },
    })
    expect(fetched).toEqual(['http://127.0.0.1:3002/tab/hello'])
  })
})

/**
 * The scan's budget, derived from the worker's worst case rather than guessed.
 *
 * The page gave a scan 40 s while the worker could spend 25 s loading, 2.5 s
 * settling and 10 s pressing "Load more" — 37.5 s before tab creation, two
 * script injections and the reply hop — so a slow board the worker read was
 * reported "could not be read" a moment before the rows arrived.
 */
describe('how long the page waits for a scan', () => {
  it('outlasts everything the worker may spend on one board, with real margin', () => {
    const worst =
      (LOAD_TIMEOUT_MS as number) +
      (SETTLE_MS as number) +
      (MORE_BUDGET_MS as number) +
      // The last "Load more" wait checks the budget BEFORE sleeping, so it can
      // overrun by one step of its poll.
      250 +
      // Before the tab: the board's robots.txt and the host's gap; after a
      // redirect to another of the board's hosts, that host's robots.txt too.
      // Left out, this passed while the worker could spend ~48.75 s against
      // the page's 50.
      2 * (ROBOTS_TIMEOUT_MS as number) +
      (PACE_MAX_WAIT_MS as number)
    expect(numberIn(bridgeCallerSource, 'SCAN_TIMEOUT_MS') - worst).toBeGreaterThanOrEqual(7500)
  })

  it('never hands the background reader to a bridge that would read without manners', () => {
    // An older bridge drops `unattended` and opens the page as if a person
    // asked for it; the page asks for the revision that keeps it.
    expect(numberIn(bridgeSource, 'BRIDGE_PROTOCOL')).toBeGreaterThanOrEqual(
      numberIn(bridgeCallerSource, 'MANNERED_CAPTURE'),
    )
    expect(bridgeSource).toMatch(
      /unattended: typeof data\.capture === 'string' && data\.unattended === true/,
    )
  })

  it('is not what somebody with no extension waits on a relayed read', () => {
    // Lengthening the scan must not lengthen "the extension did not answer".
    expect(numberIn(bridgeCallerSource, 'UNPROVEN_RELAY_TIMEOUT_MS')).toBeLessThanOrEqual(40000)
  })
})
