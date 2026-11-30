/**
 * Whether another record names the same file on the device.
 *
 * `FilesTool`'s Duplicate copies a record's `uri` verbatim, so two rows can and
 * do point at one file. Deleting one of them must leave the bytes alone, or the
 * surviving row's document goes with it — `trashDocument(uri, shared)` in
 * `documents.ts` does the leaving-alone, and this is the answer it is given.
 *
 * It was one line inside the screen's delete handler, where nothing could run
 * it: inverted to `other.uri !== f.uri` it passed every test, and a shared
 * document was moved aside under the record that still had it.
 *
 * A record is never counted against itself, by id — the list a screen holds
 * still contains the row being deleted.
 */

import type { VaultFile } from '@jojo/service/core/model'

type Named = Pick<VaultFile, 'id' | 'uri'>

export function isSharedDocument(files: readonly Named[], file: Named): boolean {
  return files.some((other) => other.id !== file.id && other.uri === file.uri)
}
