/**
 * L4 — useScout().
 *
 * No longer "signature frozen": that constraint existed to let the removed
 * `store-context.ts` façade keep re-exporting this unchanged, and the façade is
 * gone. `addMatch` was dropped on that basis — see below.
 *
 * The two promotions used to be `addApplication` followed by `updateMatch` in
 * one tick with nothing making them atomic (both in the removed
 * `store-context.ts`): a failure between them produced an application nothing pointed at,
 * and the match still offering "Add to applications" for a job you had already
 * added. They are one tool and one transaction now, and one Undo.
 *
 * `linked` is not passed anywhere below. It was the `BECAME` edge rendered as a
 * boolean and needed four write sites to stay honest; it is derived in the
 * projection, so a posting cannot claim a link to an application that is gone.
 */

import { useCallback, useMemo } from 'react'
import type { Match, Pipeline, RoleTag, SavedPosting } from '../core/model'
import type { ToolResult, ToolRuntime } from '../tools/runtime'
import { useGraph, useKg } from './kg-context'
import { useReadBack } from './read-back'
import { useRun } from './use-tool'
import { asNull, nothingToRestore, present } from './patch'

type PostingDraft = Omit<SavedPosting, 'id' | 'savedOn' | 'linked'> & {
  savedOn?: string
  linked?: boolean
}

/*
 * The decisions below were lines inside `useScout`'s callbacks, where nothing
 * could run them (D20: no component is ever mounted). Each takes the tool call
 * as an argument and the hook is the thin call around it; `use-scout.test.ts`
 * runs them against a real repository and tool runtime.
 */

/**
 * What a remove hands back to put the record back: the tool's own undo when the
 * delete landed, and a no-op when it was refused or made nothing to take back.
 *
 * The twin of the same expression in `use-applications.ts` (`remove`). It is
 * spelled here rather than imported because that file lifts its own copy; when
 * the two meet, one of them should go.
 */
export function restoreOf(result: ToolResult<unknown>) {
  return (result.ok && result.undo) || nothingToRestore
}

/**
 * Saves a posting and, when the draft names an application, links it — or
 * leaves nothing behind.
 *
 * `readBack` is the hook's read of the posting just made (`useReadBack` over
 * `projections.postings`), handed in so this needs no tree.
 */
export function addPostingWith(
  run: ToolRuntime['run'],
  readBack: (id: string) => SavedPosting,
  draft: PostingDraft,
): SavedPosting {
  const result = run('scout.posting.save', {
    url: draft.url,
    title: draft.title,
    ...present('size', draft.size),
    ...present('savedOn', draft.savedOn),
  })
  if (!result.ok) throw new Error(result.errors[0]?.message ?? 'Could not save the posting.')
  // The application link is a second, typed write rather than a field on the
  // create: `BECAME` is an edge, and a posting saved with a pointer nobody
  // followed is what `linked` used to be.
  //
  // The consequence, which is the part that bites: this is TWO commits, so
  // it lands two journal entries and two undo entries. That is safe only
  // because `undoableWith` (in `undo.ts`) reverts every entry a handler
  // committed rather than just the last one — otherwise one ⌘Z would strip
  // the link and leave the posting behind. Anyone folding these back into a
  // single `scout.posting.save` input should do it for atomicity, and should
  // know that the two-entry path is currently load-bearing on that rule.
  if (draft.applicationId !== undefined) {
    const linked = run('scout.posting.update', {
      id: result.output,
      applicationId: draft.applicationId,
    })
    // A refused link used to be dropped, leaving a posting saved with no
    // tie to the application the caller asked for. The save is taken back
    // and the refusal thrown, the way a refused save already is (R38).
    if (!linked.ok) {
      result.undo?.()
      throw new Error(linked.errors[0]?.message ?? 'Could not link the posting.')
    }
  }
  return readBack(result.output)
}

/**
 * Edits a pipeline: the switch first, as its own tool, then the fields.
 *
 * `enabled` is its own tool: pausing a pipeline is a decision with its own
 * undo label, and folding it into the generic edit would announce "Pipeline
 * updated" for a switch the user flicked.
 */
export function updatePipelineWith(run: ToolRuntime['run'], id: string, patch: Partial<Pipeline>) {
  const switched =
    patch.enabled === undefined
      ? undefined
      : run('scout.pipeline.enable.set', { id, enabled: patch.enabled })
  // A refused switch stops here, so the caller hears the first refusal
  // rather than a later success that hides it.
  if (switched !== undefined && !switched.ok) return switched
  const edits = {
    ...present('name', patch.name),
    ...present('source', patch.source),
    ...present('schedule', patch.schedule),
    ...present('filter', patch.filter),
  }
  if (Object.keys(edits).length > 0) return run('scout.pipeline.update', { id, ...edits })
  return switched
}

export function useScout() {
  const graph = useGraph()
  const { repo, projections } = useKg()
  const run = useRun()

  const matches = projections.matches(graph)
  const postings = projections.postings(graph)
  const pipelines = projections.pipelines(graph)

  const readBack = useReadBack()

  const application = useCallback(
    (id: string) => projections.application(repo.getSnapshot(), id),
    [repo, projections],
  )

  /* -------------------------------- matches ------------------------------- */

  // `addMatch` was here and is deleted: nothing in the app ever called it. It
  // was retained on the strength of a note in `kg/tools/scout.ts` claiming it was
  // "part of a signature 36 files compile against" — that count belonged to the
  // removed `store-context.ts` façade, not to this hook, and `useScout` has six
  // consumers, none of which destructures it. Matches are created by
  // `scout.match.save` from the tools layer and promoted from here; the app has
  // no hand-authored-match surface. If one lands, this is four lines.

  const updateMatch = useCallback(
    (id: string, patch: Partial<Match>) => {
      return run('scout.match.update', {
        id,
        ...present('role', patch.role),
        ...present('detail', patch.detail),
        ...present('fit', patch.fit),
        ...asNull('applicationId', patch, 'applicationId'),
      })
    },
    [run],
  )

  const removeMatch = useCallback(
    (id: string) => {
      const result = run('scout.match.dismiss', { id })
      return { restore: restoreOf(result) }
    },
    [run],
  )

  /* ------------------------------- postings ------------------------------- */

  // Two writes, and the first is taken back when the second is refused:
  // `addPostingWith`.
  const addPosting = useCallback(
    (draft: PostingDraft): SavedPosting =>
      addPostingWith(run, (id) => readBack(projections.postings, id), draft),
    [run, readBack, projections],
  )

  const updatePosting = useCallback(
    (id: string, patch: Partial<SavedPosting>) => {
      return run('scout.posting.update', {
        id,
        ...present('title', patch.title),
        ...present('url', patch.url),
        ...present('size', patch.size),
        ...present('savedOn', patch.savedOn),
        ...asNull('applicationId', patch, 'applicationId'),
      })
    },
    [run],
  )

  const removePosting = useCallback(
    (id: string) => {
      const result = run('scout.posting.delete', { id })
      return { restore: restoreOf(result) }
    },
    [run],
  )

  /* ------------------------------- pipelines ------------------------------ */

  const addPipeline = useCallback(
    (draft: Omit<Pipeline, 'id'>): Pipeline => {
      const result = run('scout.pipeline.create', {
        name: draft.name,
        source: draft.source,
        schedule: draft.schedule,
        filter: draft.filter,
        enabled: draft.enabled,
        ...(draft.kind === undefined ? {} : { kind: draft.kind }),
      })
      if (!result.ok) throw new Error(result.errors[0]?.message ?? 'Could not add the pipeline.')
      return readBack(projections.pipelines, result.output)
    },
    [run, readBack, projections],
  )

  // The switch first, and a refused switch stops the edit: `updatePipelineWith`.
  const updatePipeline = useCallback(
    (id: string, patch: Partial<Pipeline>) => updatePipelineWith(run, id, patch),
    [run],
  )

  const removePipeline = useCallback(
    (id: string) => {
      const result = run('scout.pipeline.delete', { id })
      return { restore: restoreOf(result) }
    },
    [run],
  )

  /* ------------------------------ promotions ------------------------------ */

  const promoteToApplication = useCallback(
    (matchId: string, roleTag?: RoleTag) => {
      const result = run('scout.match.promote', { id: matchId, ...present('roleTag', roleTag) })
      return result.ok ? application(result.output) : undefined
    },
    [run, application],
  )

  const promotePosting = useCallback(
    (postingId: string, roleTag?: RoleTag) => {
      const result = run('scout.posting.promote', { id: postingId, ...present('roleTag', roleTag) })
      return result.ok ? application(result.output) : undefined
    },
    [run, application],
  )

  return useMemo(
    () => ({
      matches,
      updateMatch,
      removeMatch,
      postings,
      addPosting,
      updatePosting,
      removePosting,
      pipelines,
      addPipeline,
      updatePipeline,
      removePipeline,
      promoteToApplication,
      promotePosting,
    }),
    [
      matches,
      updateMatch,
      removeMatch,
      postings,
      addPosting,
      updatePosting,
      removePosting,
      pipelines,
      addPipeline,
      updatePipeline,
      removePipeline,
      promoteToApplication,
      promotePosting,
    ],
  )
}
