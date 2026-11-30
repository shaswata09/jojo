/**
 * The sending half's two refusals.
 *
 * The transfer itself — sealing, the order, the final flag, tampering — is
 * tested against real cryptography in `crypto/end-to-end.test.ts` and
 * `crypto/handoff-pull.test.ts`. What those never do is ask the plan for
 * something it cannot give, and both answers matter to a caller that loops:
 * a chunk size of zero is a transfer of infinitely many chunks, and a chunk
 * past the end is an empty one sealed WITHOUT the final flag, which the
 * receiver would accept and go on waiting after.
 */

import { describe, expect, it } from 'vitest'
import { CHUNK_BYTES, planConvoy } from './convoy'
import type { Secrets } from './secrets'

/** Only `seal` is reached here, and it hands the slice back so a chunk can be read. */
const secrets = {
  seal: async (...args: Uint8Array[]) => args[2] ?? new Uint8Array(0),
} as unknown as Secrets

const KEY = new Uint8Array(32).fill(7)
const payload = (bytes: number) => Uint8Array.from({ length: bytes }, (_, i) => i & 0xff)

describe('planning a convoy', () => {
  it('counts the chunks a payload becomes, and one for an empty payload', () => {
    expect(planConvoy(secrets, KEY, payload(10), 4)).toMatchObject({ size: 10, chunks: 3 })
    expect(planConvoy(secrets, KEY, payload(8), 4)).toMatchObject({ size: 8, chunks: 2 })
    expect(planConvoy(secrets, KEY, payload(0), 4)).toMatchObject({ size: 0, chunks: 1 })
    expect(planConvoy(secrets, KEY, payload(CHUNK_BYTES + 1)).chunks).toBe(2)
  })

  it('refuses a chunk size that is not a positive whole number of bytes', () => {
    for (const size of [0, -1, -4, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => planConvoy(secrets, KEY, payload(10), size), String(size)).toThrow(
        'a convoy chunk must be a positive whole number of bytes',
      )
    }
  })

  it('seals each chunk it planned and refuses one it did not', async () => {
    const plan = planConvoy(secrets, KEY, payload(10), 4)
    expect([...(await plan.seal(0))]).toEqual([0, 1, 2, 3])
    expect([...(await plan.seal(2))]).toEqual([8, 9])

    for (const seq of [3, 4, -1]) {
      await expect(plan.seal(seq), String(seq)).rejects.toThrow('no such chunk')
    }
    await expect(planConvoy(secrets, KEY, payload(0), 4).seal(1)).rejects.toThrow('no such chunk')
  })
})
