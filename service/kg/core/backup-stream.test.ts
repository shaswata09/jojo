/**
 * The backup written and read in pieces must be the backup `backup.ts` reads
 * and writes whole — the same file, the same verdicts, byte for byte.
 *
 * The streaming reader is a JSON parser of its own, and a second parser is a
 * second chance to read a file differently. So every case here is checked
 * against `readBackup` on the same text, split at many chunk sizes — including
 * one character at a time, which puts a chunk boundary inside every token,
 * every escape and every base64 quad the file has.
 */
import { describe, expect, it } from 'vitest'
import { BACKUP_FORMAT, buildBackup, readBackup, toBase64 } from './backup'
import type { BackupRead } from './backup'
import {
  BACKUP_TAIL,
  backupHead,
  base64Bytes,
  createBackupReader,
  documentParts,
} from './backup-stream'
import type { StoredNode } from './model'

// By hand, as `backup.test.ts` does: `core` is typed without the DOM, so
// TextEncoder and TextDecoder are not names here. Both are ASCII-only uses.
const enc = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff)
const ascii = (bytes: Uint8Array): string => {
  let out = ''
  for (let at = 0; at < bytes.length; at += 8192)
    out += String.fromCharCode(...bytes.subarray(at, at + 8192))
  return out
}

const node = (id: string) =>
  ({
    id,
    type: 'application',
    props: { slug: id, role: 'Lecturer — “quoted”, \\ slashed, ✓', stage: 'draft' },
    createdAt: '2026-08-22T09:00:00.000Z',
    updatedAt: '2026-08-22T09:00:00.000Z',
  }) as unknown as StoredNode

/** Bytes that are not text, so a codec that only works on ASCII is caught. */
const noise = (n: number, seed = 7) => {
  const out = new Uint8Array(n)
  let x = seed
  for (let i = 0; i < n; i += 1) {
    // `Math.imul`: a plain multiply overflows a double's precision and the
    // bytes come out nearly all zero — base64 with no `/` in it at all.
    x = (Math.imul(x, 1664525) + 1013904223) | 0
    out[i] = x >>> 24
  }
  return out
}

const DOCS = [
  { path: 'Documents/file:a__CV.pdf', data: noise(10_000) },
  { path: 'Documents/file:b__Résumé — final.pdf', data: noise(1, 3) },
  { path: 'Documents/file:c__empty.txt', data: new Uint8Array(0) },
  { path: 'Documents/file:d__two.bin', data: noise(2, 5) },
]

const INPUT = {
  exportedAt: '2026-10-22T10:00:00.000Z',
  nodes: [node('app_1'), node('app_2')],
  edges: [],
  readable: { applications: [{ role: 'x' }], note: 'line\nbreak\t"q"' },
}

/** The streaming writer's file, joined — small enough here to be one string. */
function streamed(slice?: number): string {
  const parts: string[] = [backupHead(INPUT)]
  DOCS.forEach((d, i) => {
    for (const p of documentParts(d, i === 0, slice))
      parts.push(typeof p === 'string' ? p : ascii(p))
  })
  parts.push(BACKUP_TAIL)
  return parts.join('')
}

const whole = () => JSON.stringify(buildBackup({ ...INPUT, documents: DOCS }))

function readInChunks(text: string, size: number): BackupRead {
  const reader = createBackupReader()
  for (let at = 0; at < text.length; at += size) reader.push(text.slice(at, at + size))
  return reader.end()
}

const SIZES = [1, 3, 7, 1000, Number.MAX_SAFE_INTEGER]

describe('base64 as bytes', () => {
  it('is exactly toBase64, for every tail length', () => {
    for (let n = 0; n <= 12; n += 1) {
      const b = noise(n, n + 1)
      expect(ascii(base64Bytes(b)), String(n)).toBe(toBase64(b))
    }
    expect(ascii(base64Bytes(noise(99_999)))).toBe(toBase64(noise(99_999)))
  })
})

describe('the streamed file', () => {
  it('is a backup the whole-file reader accepts, holding the same records and bytes', () => {
    for (const slice of [3, 30, 3001, undefined]) {
      const read = readBackup(streamed(slice))
      expect(read.ok, String(slice)).toBe(true)
      if (!read.ok) continue
      expect(read.value.nodes).toEqual(INPUT.nodes)
      expect(read.value.documents).toEqual(DOCS)
    }
  })

  it('keeps the readable half and the format marker', () => {
    const file = JSON.parse(streamed()) as Record<string, unknown>
    expect(file['format']).toBe(BACKUP_FORMAT)
    expect(file['readable']).toEqual(INPUT.readable)
  })

  it('opens with no documents at all', () => {
    const text = backupHead(INPUT) + BACKUP_TAIL
    expect(readBackup(text)).toMatchObject({ ok: true, value: { documents: [] } })
  })
})

describe('reading in chunks', () => {
  it("gives readBackup's answer for the streamed file, wherever the chunks fall", () => {
    const text = streamed(30)
    const expected = readBackup(text)
    for (const size of SIZES) expect(readInChunks(text, size), String(size)).toEqual(expected)
  })

  it('reads a file from the whole-file writer too, where data comes before bytes', () => {
    const text = whole()
    const expected = readBackup(text)
    expect(expected.ok).toBe(true)
    for (const size of SIZES) expect(readInChunks(text, size), String(size)).toEqual(expected)
  })

  it('reads a pretty-printed file and an escaped slash in the base64', () => {
    // Both are things another tool may do to a file a person kept: indent it,
    // or write `/` as `\/`, which JSON allows. A `/` is common in base64.
    const pretty = JSON.stringify(JSON.parse(whole()), null, 2).replace(
      /(?<="data": "[^"]*?)\//g,
      '\\/',
    )
    expect(pretty).toContain('\\/')
    const expected = readBackup(pretty)
    expect(expected.ok).toBe(true)
    for (const size of SIZES) expect(readInChunks(pretty, size), String(size)).toEqual(expected)
  })

  it('treats a __proto__ key as data, the way JSON.parse does', () => {
    const text = whole().replace('"readable":{', '"readable":{"__proto__":{"polluted":true},')
    const read = readInChunks(text, 5)
    expect(read.ok).toBe(true)
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
  })

  it('refuses everything readBackup refuses, with the same code', () => {
    const good = JSON.parse(whole()) as { documents: { data: string; bytes: number }[] }
    const truncatedDoc = structuredClone(good)
    truncatedDoc.documents[0]!.data = toBase64(enc('%PDF'))
    const cases = [
      'not json at all',
      '{}',
      whole().slice(0, -40), // a download cut off part-way
      JSON.stringify({ format: BACKUP_FORMAT, version: 1 }),
      JSON.stringify({
        format: BACKUP_FORMAT,
        version: 99,
        graph: { nodes: [], edges: [] },
        documents: [],
      }),
      JSON.stringify({ format: BACKUP_FORMAT, version: 1, graph: { nodes: [], edges: [] } }),
      JSON.stringify({ jojo: 3, exportedAt: 'x', applications: [] }),
      JSON.stringify(truncatedDoc),
      ...['!!!!', 'A===', 'AB=C', 'ABC', 'SGVsᄒᄒᄒᄒ', 'AB==AB=='].map((data) =>
        JSON.stringify({
          format: BACKUP_FORMAT,
          version: 1,
          graph: { nodes: [], edges: [] },
          documents: [{ path: 'a', data }],
        }),
      ),
      JSON.stringify({
        format: BACKUP_FORMAT,
        version: 1,
        graph: { nodes: [], edges: [] },
        documents: [{ path: 'a' }],
      }),
      whole() + 'x',
    ]
    for (const text of cases) {
      const expected = readBackup(text)
      expect(expected.ok, text.slice(0, 50)).toBe(false)
      for (const size of [1, 4, 1000]) {
        const got = readInChunks(text, size)
        expect(got.ok, `${text.slice(0, 50)} @${String(size)}`).toBe(false)
        if (!got.ok && !expected.ok)
          expect(got.error.code, `${text.slice(0, 50)} @${String(size)}`).toBe(expected.error.code)
      }
    }
  })

  /**
   * The verdicts the validator gives, reached through the other parser.
   *
   * A file that is JSON and not a backup has no brackets to trip on, so what
   * the two readers say of it depends on their handing the validator the same
   * VALUE — a bare `42` or `null` included, which this parser only finishes
   * reading when the input ends.
   */
  it('says what readBackup says of JSON that is not an object or holds half a graph', () => {
    const withGraph = (graph: unknown) =>
      JSON.stringify({ format: BACKUP_FORMAT, version: 1, graph, documents: [] })
    const cases = [
      'null',
      '42',
      '-0.5e1',
      'true',
      'false',
      '"jojo.backup"',
      '[]',
      ' [ { } ] ',
      withGraph({ nodes: [] }),
      withGraph({ edges: [] }),
      withGraph({ nodes: [], edges: 'x' }),
      withGraph({ nodes: 'x', edges: [] }),
      withGraph([]),
      withGraph(null),
      withGraph(7),
    ]
    for (const text of cases) {
      const expected = readBackup(text)
      expect(expected.ok, text).toBe(false)
      if (!expected.ok) expect(expected.error.code, text).not.toBe('backup/unreadable')
      for (const size of [1, 4, 1000]) {
        expect(readInChunks(text, size), `${text} @${String(size)}`).toEqual(expected)
      }
    }
  })

  it('names the damaged document, as readBackup does', () => {
    const text = JSON.stringify({
      format: BACKUP_FORMAT,
      version: 1,
      graph: { nodes: [], edges: [] },
      documents: [{ path: 'Documents/x__CV.pdf', data: '!!!!' }],
    })
    expect(readInChunks(text, 3)).toEqual(readBackup(text))
  })

  it('survives a damaged byte count without reserving it', () => {
    // `bytes` sizes the buffer up front; a corrupt one must be refused, not allocated.
    const text = streamed().replace('"bytes":10000', '"bytes":999999999999')
    const read = readInChunks(text, 1000)
    expect(read.ok).toBe(false)
    if (!read.ok) expect(read.error.message).toContain('truncated')
  })
})

describe('review 3: escapes, literals and large documents', () => {
  it('reads base64 that another tool wrapped with \\n escapes or wrote as \\u escapes', () => {
    const good = whole()
    // MIME-style wrapping, written as JSON escapes inside the string.
    const wrapped = good.replace(
      /("data":")([^"]*)(")/g,
      (_m, a: string, data: string, z: string) =>
        a + (data.match(/.{1,76}/g) ?? []).join('\\r\\n') + '\\t' + z,
    )
    expect(wrapped).toContain('\\r\\n')
    // Every `A` in the base64 spelled as its \u escape.
    const unicode = good.replace(
      /("data":")([^"]*)(")/g,
      (_m, a: string, data: string, z: string) => a + data.replace(/A/g, '\\u0041') + z,
    )
    expect(unicode).toContain('\\u0041')
    for (const text of [wrapped, unicode]) {
      const expected = readBackup(text)
      expect(expected.ok).toBe(true)
      for (const size of [...SIZES, 2, 64])
        expect(readInChunks(text, size), String(size)).toEqual(expected)
    }
  })

  it('refuses inside base64 what JSON.parse refuses, with readBackup’s code', () => {
    const doc = (data: string) =>
      `{"format":"${BACKUP_FORMAT}","version":1,"graph":{"nodes":[],"edges":[]},"documents":[{"path":"a","data":"${data}"}]}`
    // A bad escape, a bad \u escape, a raw line break, and an escaped quote
    // that decodes to a character base64 does not have.
    for (const text of [
      doc('QUJD\\xRA=='),
      doc('QUJD\\u00G1'),
      doc('QUJD\nQUJD'),
      doc('QUJD\\"QUJD'),
    ]) {
      const expected = readBackup(text)
      expect(expected.ok, text).toBe(false)
      for (const size of [1, 2, 3, 1000]) {
        const got = readInChunks(text, size)
        expect(got.ok, `${text} @${String(size)}`).toBe(false)
        if (!got.ok && !expected.ok)
          expect(got.error.code, `${text} @${String(size)}`).toBe(expected.error.code)
      }
    }
  })

  it('reads \\u escapes, a lone surrogate, false and null in a record the way JSON.parse does', () => {
    const odd = {
      ...node('app_odd'),
      props: {
        slug: 'odd',
        role: 'a\u0001b\u001fc \ud800 😀',
        stage: 'draft',
        remote: false,
        closedAt: null,
      },
    } as unknown as StoredNode
    const text = JSON.stringify(buildBackup({ ...INPUT, nodes: [odd], documents: DOCS }))
    expect(text).toContain('\\u0001')
    expect(text).toContain('\\ud800')
    const expected = readBackup(text)
    expect(expected.ok).toBe(true)
    for (const size of SIZES) expect(readInChunks(text, size), String(size)).toEqual(expected)
  })

  it('joins a document bigger than its first buffer, when data comes before bytes', () => {
    // A writer that puts `data` before `bytes` — any key order is legal — so
    // the reader cannot size the buffer and has to grow it past its first
    // megabyte, then join the pieces.
    const big = noise(1_500_000, 11)
    const built = JSON.parse(
      JSON.stringify(
        buildBackup({ ...INPUT, documents: [{ path: 'Documents/file:big__scan.pdf', data: big }] }),
      ),
    ) as { documents: { path: string; bytes: number; data: string }[] }
    built.documents = built.documents.map(({ path, data, bytes }) => ({ path, data, bytes }))
    const text = JSON.stringify(built)
    expect(text.indexOf('"data"')).toBeLessThan(text.indexOf('"bytes"'))
    const read = readInChunks(text, 64 * 1024)
    expect(read.ok).toBe(true)
    if (read.ok) {
      const got = read.value.documents[0]?.data
      expect(got?.length).toBe(big.length)
      expect(got && got.every((b, i) => b === big[i])).toBe(true)
    }
  })

  it('refuses a bad escape, a bad \\u escape and a leading zero in the record half too', () => {
    const good = whole()
    const cases = [
      good.replace('"stage":"draft"', '"stage":"dr\\xaft"'),
      good.replace('"stage":"draft"', '"stage":"dr\\u12G4aft"'),
      good.replace('"version":1', '"version":01'),
      good.replace('"stage":"draft"', '"stage":"dr\u0001aft"'),
    ]
    for (const text of cases) {
      expect(text).not.toBe(good)
      const expected = readBackup(text)
      expect(expected.ok).toBe(false)
      for (const size of [1, 7, 1000]) {
        const got = readInChunks(text, size)
        expect(got.ok).toBe(false)
        if (!got.ok && !expected.ok) expect(got.error.code).toBe(expected.error.code)
      }
    }
  })
})

/**
 * The grammar itself. Each file below is a whole, valid backup with one piece
 * of JSON structure broken, so a parser that let the break through would not
 * stumble a little later — it would hand back a backup, and a restore replaces
 * everything. `JSON.parse` refuses every one of them; this parser has to refuse
 * them too, and for the reason named, wherever the chunks fall.
 */
describe('broken JSON structure', () => {
  const good = () => JSON.stringify(buildBackup({ ...INPUT, documents: DOCS.slice(1) }))
  const broken = (from: string, to: string): string => {
    const text = good()
    expect(text.split(from)).toHaveLength(2)
    return text.replace(from, to)
  }
  const refusedFor = (text: string, reason: string) => {
    const expected = readBackup(text)
    expect(expected.ok, reason).toBe(false)
    if (!expected.ok) expect(expected.error.code, reason).toBe('backup/unreadable')
    for (const size of [1, 7, 1000]) {
      const got = readInChunks(text, size)
      expect(got.ok, `${reason} @${String(size)}`).toBe(false)
      if (got.ok) continue
      expect(got.error.code, `${reason} @${String(size)}`).toBe('backup/unreadable')
      expect(got.error.message, `@${String(size)}`).toContain(`${reason} at character `)
    }
  }

  it('is whole before anything is broken', () => {
    expect(readBackup(good()).ok).toBe(true)
    expect(readInChunks(good(), 7)).toEqual(readBackup(good()))
  })

  it('refuses a list closed as an object, and an object closed as a list', () => {
    refusedFor(
      broken('"applications":[{"role":"x"}]', '"applications":[{"role":"x"}}'),
      'Mismatched bracket',
    )
    refusedFor(
      broken('"applications":[{"role":"x"}]', '"applications":[{"role":"x"]]'),
      'Mismatched bracket',
    )
  })

  it('refuses a key with no colon after it', () => {
    refusedFor(broken('"version":1,', '"version" 1,'), 'Expected ":"')
    refusedFor(broken('"version":1,', '"version",1,'), 'Expected ":"')
  })

  it('refuses anything but a quoted key where a key belongs, a trailing comma included', () => {
    refusedFor(broken('{"role":"x"}', '{1:"x"}'), 'Expected a key')
    refusedFor(broken('{"role":"x"}', '{role:"x"}'), 'Expected a key')
    refusedFor(broken('{"role":"x"}', '{"role":"x",}'), 'Expected a key')
    refusedFor(broken('{"role":"x"}', '{,"role":"x"}'), 'Expected a key')
  })

  it('refuses two values with nothing between them', () => {
    const reason = 'Expected "," or a closing bracket'
    refusedFor(broken('"version":1,"', '"version":1 "'), reason)
    refusedFor(broken('[{"role":"x"}]', '[{"role":"x"}{"role":"y"}]'), reason)
    refusedFor(broken('"version":1,', '"version":1:'), reason)
  })

  it('refuses a character no value starts with, a trailing comma in a list included', () => {
    refusedFor(broken('"version":1,', '"version":@,'), 'Unexpected "@"')
    refusedFor(broken('"version":1,', '"version":True,'), 'Unexpected "T"')
    refusedFor(broken('[{"role":"x"}]', '[{"role":"x"},]'), 'Unexpected "]"')
    refusedFor(broken('"edges":[]', '"edges":[}'), 'Unexpected "}"')
    refusedFor(broken('"version":1,', '"version":,'), 'Unexpected ","')
  })

  it('refuses a word that is not true, false or null, however long it runs', () => {
    refusedFor(broken('"version":1,', '"version":nul,'), 'Unexpected token "nul"')
    refusedFor(
      broken('"version":1,', `"version":${'n'.repeat(400)},`),
      `Unexpected token "${'n'.repeat(12)}"`,
    )
    // Past the longest token it will hold, it stops collecting rather than
    // growing a buffer for as long as the file keeps sending letters.
    refusedFor(broken('"version":1,', `"version":${'n'.repeat(401)},`), 'Token too long')
    refusedFor('n'.repeat(5000), 'Token too long')
  })

  it('reads a bare number or word that the end of the file cuts short as JSON.parse does', () => {
    refusedFor('tru', 'Unexpected token "tru"')
    refusedFor('-', 'Bad number "-"')
    refusedFor('1e', 'Bad number "1e"')
  })

  it('reads a number as long as the longest token it will hold', () => {
    const text = broken('"version":1,', `"version":1.${'0'.repeat(398)},`)
    const expected = readBackup(text)
    expect(expected.ok).toBe(true)
    for (const size of SIZES) expect(readInChunks(text, size), String(size)).toEqual(expected)
  })
})
