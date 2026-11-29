/**
 * The byte helpers under the transfer protocol.
 *
 * `pairing.test.ts`, `handoff.test.ts` and the tests under `kg/crypto` already
 * prove the two ends agree with EACH OTHER — and they would keep agreeing if
 * both ends changed together, which is exactly what one shared helper makes
 * possible. So the cases here are fixed bytes written out by hand: a label, a
 * counter or a join that moves is a break with every device already paired on
 * the old spelling, and only a literal can see that.
 */

import { describe, expect, it } from 'vitest'
import { ascii, concatBytes, u32be } from './bytes'

describe('ascii', () => {
  it('is one byte per character, in order', () => {
    expect([...ascii('jojo/v1')]).toEqual([0x6a, 0x6f, 0x6a, 0x6f, 0x2f, 0x76, 0x31])
    expect(ascii('').byteLength).toBe(0)
  })

  it('keeps the low seven bits of anything that is not ASCII', () => {
    // Not a feature anyone should lean on — every caller passes a literal label
    // — but it is what all three copies of this did, so it is what one does.
    expect([...ascii('é')]).toEqual([0xe9 & 0x7f])
    expect([...ascii('—')]).toEqual([0x2014 & 0x7f])
  })
})

describe('u32be', () => {
  it('writes the most significant byte first', () => {
    expect([...u32be(0)]).toEqual([0, 0, 0, 0])
    expect([...u32be(1)]).toEqual([0, 0, 0, 1])
    expect([...u32be(256)]).toEqual([0, 0, 1, 0])
    expect([...u32be(0x01020304)]).toEqual([1, 2, 3, 4])
  })

  it('reaches the top of the range without going negative', () => {
    // `>>` rather than `>>>` on the high byte would sign-extend here.
    expect([...u32be(0xffffffff)]).toEqual([0xff, 0xff, 0xff, 0xff])
    expect([...u32be(0x80000000)]).toEqual([0x80, 0, 0, 0])
  })
})

describe('concatBytes', () => {
  it('joins the parts end to end, empty ones included', () => {
    const joined = concatBytes([
      new Uint8Array([1, 2]),
      new Uint8Array(0),
      new Uint8Array([3]),
      new Uint8Array([4, 5, 6]),
    ])
    expect([...joined]).toEqual([1, 2, 3, 4, 5, 6])
    expect(concatBytes([]).byteLength).toBe(0)
  })

  it('copies, so the result does not move when a part does', () => {
    const part = new Uint8Array([7, 8])
    const joined = concatBytes([part])
    part[0] = 0
    expect([...joined]).toEqual([7, 8])
  })

  it('takes more parts than a call can take arguments', () => {
    // Why it takes a list: a received transfer is thousands of chunks, and
    // `concat(...held)` is a stack overflow waiting for a large enough backup.
    const parts = Array.from({ length: 200_000 }, (_, i) => new Uint8Array([i & 0xff]))
    const joined = concatBytes(parts)
    expect(joined.byteLength).toBe(200_000)
    expect(joined[199_999]).toBe(199_999 & 0xff)
  })
})
