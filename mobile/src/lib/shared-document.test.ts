/**
 * The answer `FilesTool`'s delete gives `trashDocument` for "is this file
 * someone else's too". `documents-trash.test.ts` runs what `trashDocument`
 * does with a yes; this runs the yes.
 */

import { describe, expect, it } from 'vitest'
import { isSharedDocument } from './shared-document'

const CV = 'file:///data/user/0/app.jojo/files/documents/cv.pdf'
const LETTER = 'file:///data/user/0/app.jojo/files/documents/letter.pdf'

describe('isSharedDocument', () => {
  it('is shared when another record names the same file', () => {
    const original = { id: 'file:1', uri: CV }
    const copy = { id: 'file:2', uri: CV }
    // Either of the two is asked about; the other one is why.
    expect(isSharedDocument([original, copy], original)).toBe(true)
    expect(isSharedDocument([original, copy], copy)).toBe(true)
  })

  it('is not shared when every other record names a different file', () => {
    const cv = { id: 'file:1', uri: CV }
    const letter = { id: 'file:2', uri: LETTER }
    const typed = { id: 'file:3', uri: undefined }
    expect(isSharedDocument([cv, letter, typed], cv)).toBe(false)
  })

  it('does not count the record against itself', () => {
    const only = { id: 'file:1', uri: CV }
    expect(isSharedDocument([only], only)).toBe(false)
    // The same record read twice — a list rebuilt between render and tap —
    // is still one record.
    expect(isSharedDocument([{ ...only }], only)).toBe(false)
    expect(isSharedDocument([], only)).toBe(false)
  })
})
