/**
 * L4 — keywords as graph reads and writes, for `src/lib/labels.tsx` to bind.
 *
 * D14: a keyword is a node and tagging is a `TAGS` edge. What used to be a
 * `Record<recordId, labelId[]>` in a provider ABOVE the store is now edges
 * inside it, which deletes a whole class of bug rather than fixing an instance
 * of it — every write that touched records had to carry the keyword map by hand,
 * fifteen sites did, and the ones that did not left edges outliving the records
 * they pointed at.
 *
 * `countFor` is a set-size read instead of the O(labels × records) scan the old
 * keyword provider in `labels.tsx` ran on every render (R-10).
 *
 * The filter SELECTION does not live here. It is UI state — which chips are lit
 * on this screen, in this tab — and it stays in `labels.tsx`, which is the whole
 * of what that file is now.
 */

import { useCallback, useMemo, useRef } from 'react'
import type { Label, LabelTone, NodeId } from '../core/model'
import { isNodeId } from '../core/ref'
import type { GraphSnapshot } from '../core/snapshot'
import type { ToolResult } from '../tools/runtime'
import type { InputOf, OutputOf, ToolName } from '../tools'
import { useGraph, useKg } from './kg-context'
import { useRun } from './use-tool'
import { removalOf } from './use-vault'

/**
 * A record key from a card, as a NodeId.
 *
 * Cards still spell an application's key `refKey('app', a.id)` — the wrapper
 * that used to disambiguate the six seeded records answering to 'stripe'. With
 * type-prefixed ids the id already says which, so the wrapper is redundant, and
 * `'app:' + 'app:0192…'` is what arrives. Unwrapping it here rather than editing
 * nineteen call sites keeps Wave 1's promise that no consumer file changes.
 *
 * This used to end "Wave 4's codemod deletes the wrapper and this function with
 * it". Wave 4 shipped and did not: the wrapper is gone from new call sites, but
 * `recordKey` is still reached, so it stays until the last caller does.
 */
export function recordKey(key: string): NodeId | undefined {
  // Both halves are read BEFORE the guard. `isNodeId` is a predicate over
  // `unknown`, so its false branch narrows a `string` to `never` and every
  // subsequent `key.slice` stops compiling — a fact worth writing down, because
  // the obvious fix is to weaken the predicate and that would cost the checks
  // it does everywhere else.
  const at = key.indexOf(':')
  const wrapped = at === -1 ? '' : key.slice(at + 1)
  if (isNodeId(key)) return key
  return isNodeId(wrapped) ? wrapped : undefined
}

/**
 * The no-keywords answer. Copied on the way out, every time, on purpose.
 *
 * This looks like the referential-stability trick it is named after and is not
 * one: both `labelsOf` returns below spread it, so each call allocates a fresh
 * array regardless and the shared const saves nothing measurable. The obvious
 * tidy-up is to return `EMPTY` itself — do not.
 *
 * `labelsOf` is typed `Label[]`, so returning the `readonly` const does not
 * compile, and the cheap way past that error is to widen the return type to
 * `readonly Label[]`. That is where the bug is: the third return is
 * `labels.filter(...)`, a genuinely fresh mutable array, so callers have always
 * been free to sort or splice what they get back. Hand them the module-level
 * const on the empty path and the first caller that sorts in place populates
 * every future "this record has no keywords" answer in the session.
 *
 * Kept as a const rather than inlining `[]` twice only so this note has
 * somewhere to live.
 */
const EMPTY: readonly Label[] = []

/**
 * Who carries which keyword, read off the `TAGS` edges once per commit.
 *
 * `key` spells every `TAGS` edge, so two indexes with the same key describe the
 * same tagging. That is what lets `useKeywords` keep its helpers' identity
 * across a commit that touched no tag. They used to depend on `graph`, which is
 * a new object on EVERY commit, so `LabelsProvider`'s context value changed on
 * every commit and every chip, filter and count under it re-rendered for a
 * sticky note being moved.
 */
export type TagIndex = {
  readonly key: string
  /** Record → the keywords on it. */
  readonly onRecord: ReadonlyMap<NodeId, ReadonlySet<NodeId>>
  /** Keyword → how many records it tags. */
  readonly count: ReadonlyMap<NodeId, number>
}

/**
 * Walked from the keyword end: a `TAGS` edge always starts at a keyword (see
 * `EDGE_SCHEMA`), so the keywords' out-edges are every tag there is.
 */
export function tagIndexOf(graph: Pick<GraphSnapshot, 'ofType' | 'out'>): TagIndex {
  const onRecord = new Map<NodeId, Set<NodeId>>()
  const count = new Map<NodeId, number>()
  const parts: string[] = []
  for (const keyword of graph.ofType('keyword')) {
    const edges = graph.out(keyword.id, 'TAGS')
    count.set(keyword.id, edges.length)
    parts.push(keyword.id)
    for (const edge of edges) {
      parts.push(edge.to)
      const mine = onRecord.get(edge.to)
      if (mine) mine.add(keyword.id)
      else onRecord.set(edge.to, new Set([keyword.id]))
    }
    // A separator no id contains, so `k1 r1 | k2` and `k1 | r1 k2` differ.
    parts.push('|')
  }
  return { key: parts.join(' '), onRecord, count }
}

/** The held index while the tagging is unchanged, so its identity says "same tags". */
export function sameTagging(held: TagIndex | null, fresh: TagIndex): TagIndex {
  return held !== null && held.key === fresh.key ? held : fresh
}

/*
 * The four decisions below were bodies inside `useKeywords`' `useCallback`s,
 * where nothing ran them (D20): the chip's toggle could attach what it should
 * detach, and the filter's counts could be anything, with the whole suite
 * green. They take the index, the graph and the tool call as arguments so
 * `use-keywords.test.ts` can run them against a real repository; the hook is
 * the memoisation around them.
 */

/**
 * The keywords on one record, in the order the keywords themselves are in.
 *
 * Display order follows the keyword list rather than the order they were
 * attached, which is what the old `labelsOf` did by filtering the labels array
 * — so a chip does not move when someone re-tags a record.
 */
export function labelsOn(tags: TagIndex, labels: readonly Label[], key: string): Label[] {
  const record = recordKey(key)
  if (record === undefined) return [...EMPTY]
  const mine = tags.onRecord.get(record)
  return mine === undefined ? [...EMPTY] : labels.filter((l) => mine.has(l.id))
}

/**
 * Put a keyword on a record, or take it off — whichever its CURRENT state is not.
 *
 * Read then asked for a state, not toggled in the tool. `keyword.attach` and
 * `keyword.detach` are two verbs for the reason §4 gives: an undo firing after
 * the chip was cleared elsewhere would put it back on.
 */
export function toggleOnWith(
  graph: Pick<GraphSnapshot, 'out'>,
  run: <N extends ToolName>(name: N, input: InputOf<N>) => ToolResult<OutputOf<N>>,
  key: string,
  labelId: string,
) {
  const record = recordKey(key)
  if (record === undefined) return
  const on = graph.out(labelId, 'TAGS').some((e) => e.to === record)
  return on
    ? run('keyword.detach', { record, keyword: labelId })
    : run('keyword.attach', { record, keyword: labelId })
}

/**
 * How many of these records carry each keyword — every keyword, one pass.
 *
 * Replaces a per-keyword `countWithin(labelId, ids)`, which the filter called
 * once per chip: for each keyword it built a `Set` of everything that keyword
 * tags, then walked the whole pool calling `recordKey` (an `indexOf`, a
 * `slice` and a parse) on every element. That is O(keywords × records) with a
 * heavy constant, and the filter re-ran it on every keystroke in the search
 * box — 10 ms per keystroke at 500 applications and 20 keywords, 97 ms at
 * 2,000 and 120.
 *
 * This walks the pool ONCE and reads each record's own `TAGS` edges, so the
 * cost is O(records × how many keywords each carries) and does not grow with
 * the number of keywords that exist. Returning a map also gives the caller a
 * single stable value to memoise on, which the per-keyword call could not.
 */
export function countsWithinOf(
  tags: TagIndex,
  ids: readonly string[],
): ReadonlyMap<string, number> {
  const out = new Map<string, number>()
  for (const id of ids) {
    const record = recordKey(id)
    if (record === undefined) continue
    for (const keyword of tags.onRecord.get(record) ?? []) {
      out.set(keyword, (out.get(keyword) ?? 0) + 1)
    }
  }
  return out
}

/** Whether a record carries at least one of the selected keywords. */
export function carriesAny(tags: TagIndex, key: string, selected: ReadonlySet<string>): boolean {
  const record = recordKey(key)
  if (record === undefined) return false
  for (const keyword of tags.onRecord.get(record) ?? []) if (selected.has(keyword)) return true
  return false
}

export function useKeywords() {
  const graph = useGraph()
  const { repo, projections } = useKg()
  const run = useRun()

  const labels = projections.keywords(graph)

  // Rebuilt per commit, kept per tagging: see `TagIndex`. The ref only ever
  // holds an index equal in content to the one just built, so a render that
  // React throws away leaves nothing wrong behind.
  const built = useMemo(() => tagIndexOf(graph), [graph])
  const held = useRef<TagIndex | null>(null)
  const tags = sameTagging(held.current, built)
  held.current = tags

  const labelsOf = useCallback(
    (key: string): Label[] => labelsOn(tags, labels, key),
    [tags, labels],
  )

  const labelIdsOf = useCallback((key: string) => labelsOf(key).map((l) => l.id), [labelsOf])

  const addLabel = useCallback(
    (name: string) => {
      // '' for a blank name is the one input that creates nothing, and it is the
      // documented contract: the picker calls this on every keystroke.
      if (!name.trim()) return ''
      const result = run('keyword.create', { name })
      return result.ok ? result.output : ''
    },
    [run],
  )

  const renameLabel = useCallback(
    (id: string, name: string) => {
      if (!name.trim()) return false
      return run('keyword.rename', { id, name }).ok
    },
    [run],
  )

  /**
   * The chip's colour: one of the eight, and optionally a custom one over it.
   *
   * `ink` is `null` to go back to the named colour rather than `undefined`,
   * because the two mean different things to the tool — absent leaves whatever
   * is stored alone, and a caller that wanted to CLEAR a custom colour by
   * omitting it would silently leave it on.
   */
  const setTone = useCallback(
    (id: string, tone: LabelTone, ink: string | null = null) => {
      return run('keyword.tone.set', { id, tone, ink })
    },
    [run],
  )

  /**
   * Delete, and the generic undo that replaced a hand-rolled three-part one.
   *
   * The old `removeLabel` in `labels.tsx` stashed the chip's slot, the records it was on and
   * whether it was filtering, then put all three back. Two of those are edges
   * and the journal captures them; the third is the filter selection, which is
   * UI state and is restored by the caller in `labels.tsx`.
   */
  const removeLabel = useCallback(
    (id: string) => {
      return removalOf(run('keyword.delete', { id }))
    },
    [run],
  )

  const toggleOn = useCallback(
    // The graph as it is NOW, not the one this render was given.
    (key: string, labelId: string) => toggleOnWith(repo.getSnapshot(), run, key, labelId),
    [repo, run],
  )

  const setRecord = useCallback(
    (key: string, labelIds: readonly string[]) => {
      const record = recordKey(key)
      if (record === undefined) return
      return run('keyword.record.set', { record, keywords: [...labelIds] })
    },
    [run],
  )

  /**
   * Forgets a record's tagging without touching the keywords themselves.
   *
   * Now the same call as "set it to nothing", because there is no longer a map
   * with a key in it that could be absent rather than empty — the distinction
   * `removeRecord` existed to preserve was an artefact of the map.
   */
  const removeRecord = useCallback(
    (key: string) => {
      const record = recordKey(key)
      if (record === undefined) return
      return run('keyword.record.set', { record, keywords: [] })
    },
    [run],
  )

  const countFor = useCallback((labelId: string) => tags.count.get(labelId as NodeId) ?? 0, [tags])

  const countsWithin = useCallback(
    (ids: readonly string[]): ReadonlyMap<string, number> => countsWithinOf(tags, ids),
    [tags],
  )

  const carries = useCallback(
    (key: string, selected: ReadonlySet<string>) => carriesAny(tags, key, selected),
    [tags],
  )

  /**
   * Memoised, like the other six hooks in this layer — it was the one that was not.
   *
   * Every member above is already individually stable, so for a consumer that
   * destructures this is invisible, and the asymmetry read as deliberate for long
   * enough that it needed settling one way or the other. It is not deliberate,
   * and the cost is one file down: `LabelsProvider` in `src/lib/labels.tsx` puts
   * the WHOLE object in a dep array (`removeLabel`, which needs both this and its
   * own selection state). A fresh identity per render therefore re-created that
   * callback per render, which invalidated the `useMemo` building the
   * `LabelsContext` value, which handed every chip, filter and count on the page
   * a new context value on every unrelated render in the tree.
   *
   * So the dep array below has to stay exhaustive. Dropping a member from it to
   * "stabilise" the object would freeze a stale closure into that provider.
   */
  return useMemo(
    () => ({
      labels,
      labelsOf,
      labelIdsOf,
      addLabel,
      renameLabel,
      setTone,
      removeLabel,
      toggleOn,
      setRecord,
      removeRecord,
      countFor,
      countsWithin,
      carries,
    }),
    [
      labels,
      labelsOf,
      labelIdsOf,
      addLabel,
      renameLabel,
      setTone,
      removeLabel,
      toggleOn,
      setRecord,
      removeRecord,
      countFor,
      countsWithin,
      carries,
    ],
  )
}
