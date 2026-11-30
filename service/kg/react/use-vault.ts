/**
 * L4 — useVault(). Signature frozen; the façade that re-exported it is gone.
 *
 * Three collections that took the same three edits through one generic
 * (`useCollectionActions`, in the removed `store-context.ts`). The generic is gone: it
 * could not carry a rule that belonged to one of the three, so `savedOn`, the id
 * prefix and the name field were all passed in as parameters and the call sites
 * became the documentation. Each collection now names its own tool.
 *
 * `addFile` goes through the bulk tool with a list of one. Two files dropped in
 * a single gesture used to mint their slug from a store read that predated both
 * of them and take the same id — one row, one keyword set, one delete taking out
 * two documents — which `sortDrop` in `components/vault/files/intake.ts` works
 * around by hand. Bulk is
 * what makes `ctx.mintSlug` able to see the sibling, so the workaround has
 * nothing left to do.
 */

import { useCallback, useMemo } from 'react'
import type { ContactRole, Person, Snippet, VaultFile, VaultLink } from '../core/model'
import { filedUnder } from '../core/filed-under'
import { useGraph, useKg } from './kg-context'
import { useReadBack } from './read-back'
import { useRun } from './use-tool'
import { asNull, asText, nothingToRestore, present } from './patch'
import type { ToolResult } from '../tools/runtime'

/**
 * What every `remove*` (and the person filing calls) hands back: whether it
 * happened, why not if it did not, and the undo.
 *
 * One shape for every delete. `removeFile` returned this while `removeLink`,
 * `removeSnippet`, `removePerson`, `unfilePerson` and `useKeywords().removeLabel`
 * returned only `{ restore }`, so their callers could not tell a refusal from a
 * delete — an id already gone because the agent or another tab removed it still
 * got "<title> deleted" and an Undo that did nothing. `restore` is a no-op on a
 * refusal, so a caller that ignores `ok` is no worse off than before; one that
 * reads it can say what happened.
 */
export type Removal = {
  ok: boolean
  /** The tool's own reason, when it refused. */
  refusal: string | undefined
  restore: () => void
}

export function removalOf(result: ToolResult<unknown>): Removal {
  return result.ok
    ? { ok: true, refusal: undefined, restore: result.undo ?? nothingToRestore }
    : { ok: false, refusal: result.errors[0]?.message, restore: nothingToRestore }
}

/**
 * The Undo alone, for the deletes whose hooks are frozen at `{ restore }` —
 * `useApplications().remove`, and the three in `use-scout.ts`.
 *
 * The tool's own undo when it ran, and one that does nothing when it refused
 * (or committed nothing to take back). This expression was written out inside
 * each of those `useCallback`s, where no test could run it: negating `ok` made
 * every "Application deleted · Undo" a button that did nothing, and the whole
 * suite stayed green. `use-applications.test.ts` now deletes through the real
 * tool and presses what this returns.
 */
export function restoreOf(result: ToolResult<unknown>) {
  return (result.ok && result.undo) || nothingToRestore
}

/*
 * `applicationIds` is OPTIONAL on a draft and required on the projection.
 *
 * The projection guarantees a list so no reader has to tell `undefined` from
 * `[]`. A draft is the other direction — it is what a form hands in — and
 * requiring it there would mean every caller that files nothing under anything
 * writes `applicationIds: []` to say so.
 */
type Filing = {
  applicationIds?: string[]
  /**
   * A tripwire, not a field.
   *
   * `applicationId` was the singular this replaced. Excess-property checking
   * would have caught a leftover on an object LITERAL, but every caller that
   * had one wrote it through a conditional spread —
   * `...(match ? { applicationId: match.id } : {})` — and a spread is exempt
   * from that check. So both capture paths went on passing the old key, the
   * draft type went on ignoring it, and a posting that matched an application
   * silently stopped attaching to it. Nothing failed; it just quietly did less.
   *
   * Declaring it `never` makes it a KNOWN property rather than an excess one,
   * which is the one form of the check a spread cannot slip past.
   */
  applicationId?: never
}

type LinkDraft = Omit<VaultLink, 'id' | 'savedOn' | 'applicationIds'> & {
  savedOn?: string
} & Filing
type FileDraft = Omit<VaultFile, 'id' | 'savedOn' | 'applicationIds'> & {
  savedOn?: string
} & Filing
/**
 * `format` is the ENCODED spans — `encodeFormat`'s string, not the spans
 * themselves. The editor is the only caller that has any, and a draft type that
 * could express them would invite every other writer to try.
 */
type SnippetDraft = Omit<Snippet, 'id' | 'applicationIds'> & Filing & { format?: string }
/** `format` is the note's formatting, ENCODED, as on `SnippetDraft`. */
type PersonDraft = Omit<Person, 'id' | 'applicationIds'> & Filing & { format?: string }

/**
 * The eight draft → tool-input mappings, at module level.
 *
 * Each names its fields by hand, because a draft and a tool schema are not the
 * same shape, and a field that is not named is dropped without a word — the
 * write still returns `ok`. `uri` went that way twice (see `fileAddInput`), and
 * removing `applicationIds` from the file mapping left a document uploaded on
 * an application's page unfiled with every test green, because the mappings
 * were bodies inside `useCallback`s that nothing runs (D20). Same move, for the
 * same reason, as `applicationCreateInput` in `use-applications.ts`;
 * `use-vault.test.ts` holds each one to a compiler-complete draft.
 */
export function linkSaveInput(draft: LinkDraft) {
  return {
    title: draft.title,
    url: draft.url,
    category: draft.category,
    ...present('note', draft.note),
    ...present('savedOn', draft.savedOn),
    ...present('applicationIds', draft.applicationIds),
  }
}

export function linkUpdateInput(id: string, patch: Partial<VaultLink>) {
  return {
    id,
    ...present('title', patch.title),
    ...present('url', patch.url),
    ...present('category', patch.category),
    ...present('savedOn', patch.savedOn),
    ...asText('note', patch, 'note'),
    ...asNull('applicationIds', patch, 'applicationIds'),
  }
}

/** A list of one: `vault.file.add` is the bulk tool. See the header. */
export function fileAddInput(draft: FileDraft) {
  return {
    files: [
      {
        name: draft.name,
        kind: draft.kind,
        bucket: draft.bucket,
        size: draft.size,
        // `uri` was NOT forwarded here on the phone, and the omission is the
        // reason it is called out. `FileEditor.tsx` put the picked location
        // in the draft and `vault.file.add` declared the field, but this
        // mapping — the only caller's — listed the props by hand and left it
        // out, so every record written through the picker landed with no `uri`
        // and `documentExists(file.uri)` in `FileViewer.tsx` answered false
        // for all of them. A field written by nobody reads exactly like a
        // field nobody needs, which is how it nearly got dropped in the
        // extraction instead of connected.
        ...present('uri', draft.uri),
        // The two capture fields, forwarded for the reason the paragraph
        // above exists: this list is by hand, so a field the tool declares
        // and this omits is written by nobody and reads exactly like a field
        // nobody needs. `sourceUrl` is what a year-old copy is checked
        // against; losing it here would lose it silently.
        ...present('sourceUrl', draft.sourceUrl),
        ...present('capturedAt', draft.capturedAt),
        ...present('note', draft.note),
        ...present('savedOn', draft.savedOn),
        ...present('applicationIds', draft.applicationIds),
      },
    ],
  }
}

/**
 * `noteFormat` is the ENCODED spans, and a separate parameter for the same
 * reason the snippet's is: absent means "keep what is stored", which is what
 * every writer but the notes drawer wants.
 */
export function fileUpdateInput(id: string, patch: Partial<VaultFile>, noteFormat?: string) {
  return {
    id,
    ...present('name', patch.name),
    ...present('kind', patch.kind),
    ...present('bucket', patch.bucket),
    ...present('size', patch.size),
    // Forwarded for the reason `fileAddInput` gives about this exact field:
    // this list is by hand, and a field the tool declares and this omits is
    // written by nobody. It was omitted, and every posting captured on a
    // phone lost the location of its own bytes.
    ...present('uri', patch.uri),
    ...present('savedOn', patch.savedOn),
    ...asText('note', patch, 'note'),
    ...present('noteFormat', noteFormat),
    ...asNull('applicationIds', patch, 'applicationIds'),
  }
}

export function snippetCreateInput(draft: SnippetDraft) {
  return {
    title: draft.title,
    tag: draft.tag,
    body: draft.body,
    ...present('format', draft.format),
    ...present('applicationIds', draft.applicationIds),
  }
}

export function snippetUpdateInput(id: string, patch: Partial<Snippet>, format?: string) {
  return {
    id,
    ...present('title', patch.title),
    ...present('tag', patch.tag),
    ...present('body', patch.body),
    /*
     * The ENCODED spans, and only from a caller that has them. Absent means
     * "keep what is stored", which is what every writer other than the
     * editor wants — a rename, a filing, an agent — and is why this is not
     * derived from `patch`.
     */
    ...present('format', format),
    ...asNull('applicationIds', patch, 'applicationIds'),
  }
}

export function personCreateInput(draft: PersonDraft) {
  return {
    name: draft.name,
    ...present('role', draft.role),
    ...present('affiliation', draft.affiliation),
    ...present('email', draft.email),
    ...present('phone', draft.phone),
    ...present('note', draft.note),
    ...present('noteFormat', draft.format),
    ...present('applicationIds', draft.applicationIds),
    ...present(
      'roles',
      draft.roles === undefined
        ? undefined
        : Object.entries(draft.roles).map(([applicationId, role]) => ({ applicationId, role })),
    ),
  }
}

export function personUpdateInput(id: string, patch: Partial<Person> & { format?: string }) {
  return {
    id,
    ...present('name', patch.name),
    ...present('role', patch.role),
    ...present('affiliation', patch.affiliation),
    ...present('email', patch.email),
    ...present('phone', patch.phone),
    ...present('note', patch.note),
    ...present('noteFormat', patch.format),
    ...asNull('applicationIds', patch, 'applicationIds'),
    // The whole list or nothing, like `applicationIds`: an empty list is
    // "every brief cleared", which is a real edit and has to reach the tool.
    ...present('briefs', patch.briefs),
  }
}

export function useVault() {
  const graph = useGraph()
  const { projections } = useKg()
  const run = useRun()

  const links = projections.links(graph)
  const files = projections.files(graph)
  const snippets = projections.snippets(graph)
  const people = projections.people(graph)

  const readBack = useReadBack()

  /**
   * Everything filed under one job, in one call.
   *
   * The mirror of `useTimeline`'s selector of the same name, and it exists for
   * the same reason: the application's own page has to show what is attached to
   * it, and without this every caller writes the same three filters — which is
   * three chances to compare against the wrong field, and two apps doing it
   * twice each.
   *
   * Returns the three lists separately rather than one merged array. They are
   * different shapes with different row actions, the page renders them as three
   * sections, and a merged list would have to be re-split by every reader.
   */
  const forApplication = useCallback(
    // `includes`, not `===`: a record can be filed under several applications
    // now, and the one being asked about may not be the first of them.
    (appId: string) => ({
      links: filedUnder(links, appId),
      files: filedUnder(files, appId),
      snippets: filedUnder(snippets, appId),
      people: filedUnder(people, appId),
    }),
    [links, files, snippets, people],
  )

  const addLink = useCallback(
    (draft: LinkDraft): VaultLink => {
      const result = run('vault.link.save', linkSaveInput(draft))
      if (!result.ok) throw new Error(result.errors[0]?.message ?? 'Could not save the link.')
      return readBack(projections.links, result.output)
    },
    [run, readBack, projections],
  )

  const updateLink = useCallback(
    (id: string, patch: Partial<VaultLink>) => {
      return run('vault.link.update', linkUpdateInput(id, patch))
    },
    [run],
  )

  const removeLink = useCallback(
    (id: string) => {
      return removalOf(run('vault.link.delete', { id }))
    },
    [run],
  )

  const addFile = useCallback(
    (draft: FileDraft): VaultFile => {
      const result = run('vault.file.add', fileAddInput(draft))
      if (!result.ok) throw new Error(result.errors[0]?.message ?? 'Could not add the file.')
      const id = result.output[0]
      if (id === undefined) throw new Error('The file was added and no id came back.')
      return readBack(projections.files, id)
    },
    [run, readBack, projections],
  )

  /**
   * `noteFormat` is the ENCODED spans, and a separate parameter for the same
   * reason the snippet's is: absent means "keep what is stored", which is what
   * every writer but the notes drawer wants.
   */
  const updateFile = useCallback(
    (id: string, patch: Partial<VaultFile>, noteFormat?: string) => {
      return run('vault.file.update', fileUpdateInput(id, patch, noteFormat))
    },
    [run],
  )

  const removeFile = useCallback(
    (id: string) => {
      // `ok` and the refusal ride along so a caller can stop before it deletes
      // the bytes and says "deleted" about a record that is still there.
      return removalOf(run('vault.file.delete', { id }))
    },
    [run],
  )

  const addSnippet = useCallback(
    (draft: SnippetDraft): Snippet => {
      const result = run('vault.snippet.create', snippetCreateInput(draft))
      if (!result.ok) throw new Error(result.errors[0]?.message ?? 'Could not save the snippet.')
      return readBack(projections.snippets, result.output)
    },
    [run, readBack, projections],
  )

  /**
   * Copy a snippet through the tool that knows what a copy is.
   *
   * NOT `addSnippet` with the body read out of the record, which is what both
   * apps' Duplicate buttons did. `vault.snippet.duplicate` drops `tailored` and
   * strips the marks, and its own comment says why each matters: a copy that
   * kept the provenance turns up on an application's tailoring card claiming a
   * model wrote it, and a body is only ever READ as marked when the record says
   * so — so a copy that kept `**` and `##` shows them to the person as typed
   * characters. Duplicating a tailored CV did both at once.
   */
  const duplicateSnippet = useCallback(
    (id: string, title?: string): Snippet => {
      // `title` goes into the SAME write. Renaming afterwards made one button
      // press two journal entries, so a single ⌘Z took the rename back and left
      // a copy carrying the original's exact title next to the original.
      const result = run('vault.snippet.duplicate', { id, ...present('title', title) })
      if (!result.ok) throw new Error(result.errors[0]?.message ?? 'Could not copy the snippet.')
      return readBack(projections.snippets, result.output)
    },
    [run, readBack, projections],
  )

  const updateSnippet = useCallback(
    (id: string, patch: Partial<Snippet>, format?: string) => {
      return run('vault.snippet.update', snippetUpdateInput(id, patch, format))
    },
    [run],
  )

  const removeSnippet = useCallback(
    (id: string) => {
      return removalOf(run('vault.snippet.delete', { id }))
    },
    [run],
  )

  const addPerson = useCallback(
    (draft: PersonDraft): Person => {
      const result = run('vault.person.create', personCreateInput(draft))
      if (!result.ok) throw new Error(result.errors[0]?.message ?? 'Could not save the person.')
      return readBack(projections.people, result.output)
    },
    [run, readBack, projections],
  )

  const updatePerson = useCallback(
    (id: string, patch: Partial<Person> & { format?: string }) => {
      return run('vault.person.update', personUpdateInput(id, patch))
    },
    [run],
  )

  const removePerson = useCallback(
    (id: string) => {
      return removalOf(run('vault.person.delete', { id }))
    },
    [run],
  )

  /**
   * Name one person on one application, or change what they are on it, without
   * touching their other jobs. `role: null` clears it; leaving it out keeps it.
   */
  const filePerson = useCallback(
    (id: string, applicationId: string, role?: ContactRole | null) => {
      return removalOf(
        run('vault.person.file', {
          id,
          applicationId,
          ...(role === undefined ? {} : { role }),
        }),
      )
    },
    [run],
  )

  /** Take one person off one application. They stay in the Vault and on their other jobs. */
  const unfilePerson = useCallback(
    (id: string, applicationId: string) => {
      return removalOf(run('vault.person.unfile', { id, applicationId }))
    },
    [run],
  )

  return useMemo(
    () => ({
      links,
      forApplication,
      addLink,
      updateLink,
      removeLink,
      files,
      addFile,
      updateFile,
      removeFile,
      snippets,
      addSnippet,
      duplicateSnippet,
      updateSnippet,
      removeSnippet,
      people,
      addPerson,
      updatePerson,
      removePerson,
      filePerson,
      unfilePerson,
    }),
    [
      links,
      forApplication,
      addLink,
      updateLink,
      removeLink,
      files,
      addFile,
      updateFile,
      removeFile,
      snippets,
      addSnippet,
      duplicateSnippet,
      updateSnippet,
      removeSnippet,
      people,
      addPerson,
      updatePerson,
      removePerson,
      filePerson,
      unfilePerson,
    ],
  )
}
