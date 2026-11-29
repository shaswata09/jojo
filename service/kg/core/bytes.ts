/**
 * The three byte helpers the transfer protocol is built from. L1 core.
 *
 * ## Why this exists
 *
 * Each of them was written out per file. `ascii` was byte-identical in
 * `pairing.ts`, `convoy.ts` and `handoff-pull.ts` and spelled inline twice more
 * in `handoff.ts`; the big-endian counter was written three times across
 * `convoy.ts` and `handoff-pull.ts`; concatenation twice. They are small, which
 * is why copying them was cheap — and they build the labels, nonces and
 * authenticated framing that BOTH ends of a pairing must agree on byte for
 * byte. A copy that drifts there is not a style problem: the two devices derive
 * different keys and the transfer fails at the confirmation, with nothing in
 * either app's tests to say which file changed.
 *
 * No `TextEncoder` and no `DataView` tricks: core states its own dependencies
 * (`check-platform.mjs`), and Hermes does not ship a `TextEncoder` anyway — see
 * `core/utf8.ts` for the decoder's half of that story.
 */

/**
 * A string of ASCII as bytes, one per character.
 *
 * ASCII only, and masked to seven bits rather than checked: every caller passes
 * a label written as a literal in its own file, so there is nothing to refuse,
 * and the mask keeps the output a function of the low seven bits alone.
 */
export const ascii = (text: string): Uint8Array => {
  const out = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i) & 0x7f
  return out
}

/**
 * The parts end to end, in a new array.
 *
 * Takes a list rather than rest arguments: a received transfer is thousands of
 * chunks, and spreading that many arguments into a call is how a stack
 * overflows on the device with the least of it.
 */
export const concatBytes = (parts: readonly Uint8Array[]): Uint8Array => {
  let size = 0
  for (const part of parts) size += part.byteLength
  const out = new Uint8Array(size)
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.byteLength
  }
  return out
}

/** An unsigned 32-bit number as four bytes, most significant first. */
export const u32be = (value: number): Uint8Array =>
  new Uint8Array([(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff])
