/**
 * The write behind "Save note" on a document — in one place that can be run.
 *
 * A note is its text and, beside it, its formatting. `updateFile` takes the
 * formatting as a third argument, and reads an ABSENT one as "keep what is
 * stored", which is what every other writer wants. The notes drawer is the one
 * caller that must always send it — `''` for a note with no marks — or clearing
 * every mark off a note cannot be saved, and marks added to one never are.
 *
 * That call was inline in `FileViewer`, which a test cannot mount (D20). With
 * the third argument removed the suite stayed green. `file-note.test.ts` runs
 * this against the real `vault.file.update` and reads the formatting back.
 */

/**
 * `update` is `useVault().updateFile`. `format` is the note's formatting,
 * ENCODED (`encodeFormat`), which is undefined for a note with no marks.
 */
export function saveFileNote<R>(
  update: (id: string, patch: { note: string | undefined }, noteFormat: string) => R,
  id: string,
  text: string,
  format: string | undefined,
): R {
  // '' rather than omitted: absent means "keep the formatting that is
  // stored", and clearing every mark off a note has to be savable.
  return update(id, { note: text || undefined }, format ?? '')
}
