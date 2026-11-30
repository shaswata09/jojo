/**
 * The request parser, which is the part of the listener an attacker can reach.
 *
 * A socket open on a home network accepts bytes from every device on it, and
 * this is what those bytes hit first — before any key, before any signature. So
 * most of what follows is malformed, oversized, or subtly wrong, and the
 * assertion is always that it is REFUSED rather than interpreted.
 *
 * The parser is pure, so all of this runs without a socket. What a real socket
 * adds is delivery in arbitrary pieces, which is exactly why `readRequest` takes
 * the whole buffer each time and can answer `'incomplete'`.
 */

import { describe, expect, it } from 'vitest'
import {
  MAX_BODY_BYTES,
  OUTCOME_BYTES,
  PULL_REQUEST_BYTES,
  chunkPath,
  openOutcome,
  outcomeByte,
  outcomeOf,
  outcomePath,
  pairPath,
  pullPath,
  readRequest,
  requestLength,
  writeResponse,
} from './handoff'
import type { SessionKeys } from './pairing'
import type { Secrets } from './secrets'

const TOKEN = '0123456789abcdef0123456789abcdef'
const NL = '\r\n'

const enc = (text: string): Uint8Array =>
  new Uint8Array([...text].map((c) => c.charCodeAt(0) & 0xff))

const request = (head: string, extra: Uint8Array = new Uint8Array(0)): Uint8Array => {
  const header = enc(head)
  const out = new Uint8Array(header.byteLength + extra.byteLength)
  out.set(header, 0)
  out.set(extra, header.byteLength)
  return out
}

const get = (path: string) => request(`GET ${path} HTTP/1.1${NL}Host: x${NL}${NL}`)

const post = (path: string, payload: Uint8Array, length: string | number = payload.byteLength) =>
  request(`POST ${path} HTTP/1.1${NL}Host: x${NL}Content-Length: ${length}${NL}${NL}`, payload)

describe('the three requests it answers', () => {
  it('reads a request for the pairing response', () => {
    expect(readRequest(get(pairPath(TOKEN)), TOKEN)).toEqual({
      route: 'pair',
      body: new Uint8Array(0),
    })
  })

  it('reads a chunk, body intact', () => {
    // Arbitrary binary including nulls and bytes above 0x7f — a sealed chunk is
    // not text, and a parser that decoded the whole request as UTF-8 first would
    // mangle exactly these.
    const payload = new Uint8Array([0, 1, 0xff, 0xfe, 0x80, 0, 0x7f])
    const read = readRequest(post(chunkPath(TOKEN), payload), TOKEN)
    expect(read).not.toBe('refused')
    if (typeof read === 'string') return
    expect(read.route).toBe('chunk')
    expect([...read.body]).toEqual([...payload])
  })

  it('reads a preflight, which a browser sends before the POST', () => {
    for (const path of [pairPath(TOKEN), chunkPath(TOKEN)]) {
      const bytes = request(`OPTIONS ${path} HTTP/1.1${NL}Host: x${NL}${NL}`)
      expect(readRequest(bytes, TOKEN), path).toEqual({
        route: 'preflight',
        body: new Uint8Array(0),
      })
    }
  })

  it('says how much of the buffer one request consumed', () => {
    const payload = new Uint8Array(40).fill(7)
    const bytes = post(chunkPath(TOKEN), payload)
    const read = readRequest(bytes, TOKEN)
    if (typeof read === 'string') throw new Error('expected a request')
    expect(requestLength(bytes, read)).toBe(bytes.byteLength)
  })
})

describe('waiting for the rest, which is the normal case on a network', () => {
  it('waits for the end of the headers, at every split', () => {
    const full = `GET ${pairPath(TOKEN)} HTTP/1.1${NL}Host: x${NL}${NL}`
    for (let cut = 1; cut < full.length; cut += 1) {
      expect(readRequest(enc(full.slice(0, cut)), TOKEN), `cut ${cut}`).toBe('incomplete')
    }
    expect(readRequest(enc(full), TOKEN)).not.toBe('incomplete')
  })

  it('waits for the whole body, at every split', () => {
    const payload = new Uint8Array(64).fill(0xab)
    const bytes = post(chunkPath(TOKEN), payload)
    for (let cut = 1; cut < bytes.byteLength; cut += 1) {
      expect(readRequest(bytes.subarray(0, cut), TOKEN), `cut ${cut}`).toBe('incomplete')
    }
    expect(readRequest(bytes, TOKEN)).not.toBe('incomplete')
  })

  it('does not wait forever for a header that never ends', () => {
    // The cheapest attack on any listener: open a socket, send bytes with no
    // blank line, and let the device run out of memory.
    expect(readRequest(enc('GET /' + 'a'.repeat(9000)), TOKEN)).toBe('refused')
  })

  /**
   * The same limit when the header DOES end. A request that arrives whole in
   * one read never passes through the "still waiting" branch above, so without
   * this a header of any size is parsed as long as its blank line came with it.
   */
  it('refuses a header that ends but is longer than any real one', () => {
    const start = `GET ${pairPath(TOKEN)} HTTP/1.1${NL}X-Pad: `
    const padded = (total: number) =>
      enc(start + 'a'.repeat(total - start.length - 2 * NL.length) + NL + NL)

    expect(padded(4096).byteLength).toBe(4096)
    expect(readRequest(padded(4096), TOKEN)).toEqual({ route: 'pair', body: new Uint8Array(0) })
    expect(readRequest(padded(4097), TOKEN)).toBe('refused')
    expect(readRequest(padded(9000), TOKEN)).toBe('refused')
  })
})

describe('everything it must refuse', () => {
  it('refuses a path without the right token', () => {
    // The token is what stops any web page talking to a socket open on
    // somebody's home network. A refusal tells it nothing at all.
    for (const path of ['/jojo/pair', '/jojo//pair', '/pair', '/jojo/wrongtoken/pair', '/']) {
      expect(readRequest(get(path), TOKEN), path).toBe('refused')
    }
  })

  it('refuses a path that merely STARTS with the right one', () => {
    // A prefix match would admit traversal and anything appended to it.
    for (const suffix of ['/../../etc', 'x', '/', '?a=1', '/..%2f']) {
      expect(readRequest(get(pairPath(TOKEN) + suffix), TOKEN), suffix).toBe('refused')
    }
  })

  it('refuses the wrong method on the right path', () => {
    for (const method of ['POST', 'PUT', 'DELETE', 'HEAD', 'TRACE']) {
      const bytes = request(`${method} ${pairPath(TOKEN)} HTTP/1.1${NL}${NL}`)
      expect(readRequest(bytes, TOKEN), method).toBe('refused')
    }
    expect(readRequest(get(chunkPath(TOKEN)), TOKEN)).toBe('refused')
  })

  it('refuses a Content-Length that is not plainly a number', () => {
    // `Number` accepts every one of these, and a parser built on it reads the
    // wrong number of bytes — which for a length means reading the NEXT
    // request's bytes as this one's body.
    for (const value of ['0x10', '1e3', '', '+8', '-1', '8.0', 'eight']) {
      expect(
        readRequest(post(chunkPath(TOKEN), new Uint8Array(8), value), TOKEN),
        JSON.stringify(value),
      ).toBe('refused')
    }
  })

  it('refuses a POST with no Content-Length rather than guessing', () => {
    const bytes = request(
      `POST ${chunkPath(TOKEN)} HTTP/1.1${NL}Host: x${NL}${NL}`,
      new Uint8Array(4),
    )
    expect(readRequest(bytes, TOKEN)).toBe('refused')
  })

  it('refuses a body larger than any real chunk', () => {
    const bytes = request(
      `POST ${chunkPath(TOKEN)} HTTP/1.1${NL}Content-Length: ${MAX_BODY_BYTES + 1}${NL}${NL}`,
    )
    expect(readRequest(bytes, TOKEN)).toBe('refused')
  })

  it('refuses rubbish that is not a request at all', () => {
    for (const junk of [`${NL}${NL}`, `not http${NL}${NL}`, `  ${NL}${NL}`]) {
      expect(readRequest(enc(junk), TOKEN), JSON.stringify(junk)).toBe('refused')
    }
  })

  it('is case-insensitive about the header NAME, as HTTP requires', () => {
    // Real clients differ. Getting this wrong means a POST from one browser
    // works and from another does not.
    for (const name of ['Content-Length', 'content-length', 'CONTENT-LENGTH']) {
      const bytes = request(
        `POST ${chunkPath(TOKEN)} HTTP/1.1${NL}${name}: 4${NL}${NL}`,
        new Uint8Array(4),
      )
      expect(readRequest(bytes, TOKEN), name).not.toBe('refused')
    }
  })
})

describe('what it answers with', () => {
  const textOf = (b: Uint8Array) => String.fromCharCode(...b)

  it('sends a body a browser will actually hand over', () => {
    // Without the CORS header the browser fetches this successfully and then
    // refuses to let jojo read it — a failure with nothing wrong on the wire.
    const out = textOf(writeResponse(200, new Uint8Array([1, 2, 3])))
    expect(out).toContain('HTTP/1.1 200 OK')
    expect(out).toContain('Access-Control-Allow-Origin: *')
    expect(out).toContain('Content-Length: 3')
    expect(out).toContain('Connection: close')
  })

  it('states a length that matches the body, for every status', () => {
    // A length that disagrees with the body hangs the client until it times
    // out, which reads as "the transfer froze" rather than as a bug here.
    for (const status of [200, 204, 400, 404, 409] as const) {
      const payload = new Uint8Array(status === 200 ? 17 : 0)
      const bytes = writeResponse(status, payload)
      const text = textOf(bytes)
      expect(text, String(status)).toContain(`Content-Length: ${payload.byteLength}`)
      const end = text.indexOf('\r\n\r\n') + 4
      expect(bytes.byteLength - end, String(status)).toBe(payload.byteLength)
    }
  })

  it('does not corrupt a binary body', () => {
    const payload = new Uint8Array(256)
    for (let i = 0; i < 256; i += 1) payload[i] = i
    const bytes = writeResponse(200, payload)
    // Searched over the whole response: the header alone is ~225 bytes, and a
    // prefix shorter than that finds no separator and silently reads from 3.
    const end = textOf(bytes).indexOf('\r\n\r\n') + 4
    expect([...bytes.subarray(end)]).toEqual([...payload])
  })
})

/*
 * Q129: the phone also serves its own backup, to a computer that asks for it.
 * The listener speaks ONE direction for its whole life, and the other
 * direction's requests are refused by shape — a phone that is sending must not
 * accept chunks, and one that is receiving has nothing to hand out.
 */
describe('a phone that is sending (the pull direction)', () => {
  const proof = new Uint8Array(PULL_REQUEST_BYTES).fill(7)

  it('reads a pull request, body intact, only when it is sending', () => {
    const read = readRequest(post(pullPath(TOKEN), proof), TOKEN, 'pull')
    expect(read).toEqual({ route: 'pull', body: proof })
    // The same bytes to a phone that is receiving are nothing it answers.
    expect(readRequest(post(pullPath(TOKEN), proof), TOKEN)).toBe('refused')
    expect(readRequest(post(pullPath(TOKEN), proof), TOKEN, 'push')).toBe('refused')
  })

  it('refuses a chunk posted to a phone that is sending', () => {
    expect(readRequest(post(chunkPath(TOKEN), new Uint8Array(8)), TOKEN, 'pull')).toBe('refused')
    // And the preflight for it, so a browser is never told it may try.
    const preflight = request(`OPTIONS ${chunkPath(TOKEN)} HTTP/1.1${NL}${NL}`)
    expect(readRequest(preflight, TOKEN, 'pull')).toBe('refused')
  })

  it('still answers the pairing request and the pull preflight', () => {
    expect(readRequest(get(pairPath(TOKEN)), TOKEN, 'pull')).toEqual({
      route: 'pair',
      body: new Uint8Array(0),
    })
    const preflight = request(`OPTIONS ${pullPath(TOKEN)} HTTP/1.1${NL}${NL}`)
    expect(readRequest(preflight, TOKEN, 'pull')).toEqual({
      route: 'preflight',
      body: new Uint8Array(0),
    })
  })

  it("refuses a pull under a different session's token", () => {
    const other = 'fedcba9876543210fedcba9876543210'
    expect(readRequest(post(pullPath(other), proof), TOKEN, 'pull')).toBe('refused')
    expect(readRequest(get(pairPath(other)), TOKEN, 'pull')).toBe('refused')
  })

  it('refuses a pull request of any size but the one it has', () => {
    // Bigger is the attack — a phone asked to buffer a body it has no use for.
    // Smaller is a request it cannot read. Both are refused on the declared
    // length, before the body is waited for.
    for (const size of [0, PULL_REQUEST_BYTES - 1, PULL_REQUEST_BYTES + 1, MAX_BODY_BYTES]) {
      const head = request(`POST ${pullPath(TOKEN)} HTTP/1.1${NL}Content-Length: ${size}${NL}${NL}`)
      expect(readRequest(head, TOKEN, 'pull'), String(size)).toBe('refused')
    }
  })
})

describe('what became of the transfer on the receiving side', () => {
  it('lets the computer ASK a receiving phone, and only with a GET', () => {
    expect(readRequest(get(outcomePath(TOKEN)), TOKEN, 'push')).toEqual({
      route: 'outcome',
      body: new Uint8Array(0),
    })
    // A receiving phone is told nothing: a POST here is not a thing it answers.
    expect(readRequest(post(outcomePath(TOKEN), outcomeByte('applied')), TOKEN, 'push')).toBe(
      'refused',
    )
  })

  it('lets the computer TELL a sending phone, in exactly one byte', () => {
    // One outcome byte, then the 32-byte proof the phone checks
    // (`openOutcome`; the crypto is `crypto/handoff-pull.test.ts`). The parser
    // only holds the size.
    const sealed = new Uint8Array(OUTCOME_BYTES)
    sealed.set(outcomeByte('declined'), 0)
    expect(readRequest(post(outcomePath(TOKEN), sealed), TOKEN, 'pull')).toEqual({
      route: 'outcome',
      body: sealed,
    })
    // A sending phone has nothing to report back, so a GET is refused.
    expect(readRequest(get(outcomePath(TOKEN)), TOKEN, 'pull')).toBe('refused')
    // The bare byte, with no proof, is not an outcome.
    expect(readRequest(post(outcomePath(TOKEN), outcomeByte('applied')), TOKEN, 'pull')).toBe(
      'refused',
    )
    for (const size of [0, 2, OUTCOME_BYTES - 1, OUTCOME_BYTES + 1, MAX_BODY_BYTES]) {
      const head = request(
        `POST ${outcomePath(TOKEN)} HTTP/1.1${NL}Content-Length: ${size}${NL}${NL}`,
      )
      expect(readRequest(head, TOKEN, 'pull'), String(size)).toBe('refused')
    }
  })

  it("refuses an outcome under a different session's token", () => {
    const other = 'fedcba9876543210fedcba9876543210'
    expect(readRequest(get(outcomePath(other)), TOKEN, 'push')).toBe('refused')
    expect(
      readRequest(post(outcomePath(other), new Uint8Array(OUTCOME_BYTES)), TOKEN, 'pull'),
    ).toBe('refused')
  })

  it('round-trips every outcome through its byte, and reads nothing else', () => {
    for (const outcome of ['pending', 'applied', 'declined', 'failed'] as const) {
      expect(outcomeOf(outcomeByte(outcome))).toBe(outcome)
    }
    expect(outcomeOf(Uint8Array.of(4))).toBeNull()
    expect(outcomeOf(new Uint8Array(0))).toBeNull()
    expect(outcomeOf(Uint8Array.of(1, 1))).toBeNull()
  })

  /**
   * A byte that names no outcome is refused for being that, before the proof is
   * worked out — a body from anyone at all does not get the session key used
   * on it. The proof here is the one the stand-in derives, so the byte is the
   * only thing wrong with each body. (Real proofs: `crypto/handoff-pull.test.ts`.)
   */
  it('refuses a sealed body whose byte names no outcome, before any key work', async () => {
    let derived = 0
    const secrets = {
      derive: async () => {
        derived += 1
        return new Uint8Array(OUTCOME_BYTES - 1)
      },
    } as unknown as Secrets
    const keys: SessionKeys = {
      offererToAnswerer: new Uint8Array(32),
      answererToOfferer: new Uint8Array(32),
    }
    const sealed = (byte: number) => {
      const body = new Uint8Array(OUTCOME_BYTES)
      body[0] = byte
      return body
    }

    for (const byte of [4, 9, 255]) {
      expect(await openOutcome(secrets, keys, sealed(byte), 'pull'), String(byte)).toBeNull()
      expect(await openOutcome(secrets, keys, sealed(byte), 'push'), String(byte)).toBeNull()
    }
    expect(derived).toBe(0)

    // The same stand-in opens a byte that IS an outcome, so the byte decided it.
    expect(await openOutcome(secrets, keys, sealed(outcomeByte('declined')[0]!), 'pull')).toBe(
      'declined',
    )
    expect(derived).toBe(1)
  })
})
