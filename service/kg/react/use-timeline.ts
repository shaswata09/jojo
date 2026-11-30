/**
 * L4 — useTimeline(). Signature frozen; the façade that re-exported it is gone.
 *
 * `toggleDone` survives here as a compatibility shim and only here. The tools
 * split it into `complete` and `reopen` (no `toggle` verb, §4) because a toggle
 * is an instruction to invert whatever it finds, and by the time an undo fires
 * the item may have been unticked on another screen — so the undo re-ticks it.
 * This hook reads the current value and asks for the one the card meant, which
 * is the same fix the Undo on the completion toast in `PriorityActions.tsx`
 * writes out by hand three times.
 *
 * Every bucket is measured against the provider's `today`, not against a module
 * constant. Nothing under `kg` reads a clock or imports one (D26) — the day
 * arrives through `KgProvider`'s `now`, and a completion stamped with the
 * fixtures' October in 2027 is a lie the user reads on the card.
 */

import { useCallback, useMemo } from 'react'
import { addDays, bucketOf, followUpsOf, remindersOf } from '../core/dates'
import { filedUnder } from '../core/filed-under'
import type { TimelineItem } from '../core/model'
import type { GraphSnapshot } from '../core/snapshot'
import type { ToolResult } from '../tools/runtime'
import type { InputOf, OutputOf, ToolName } from '../tools'
import { useGraph, useKg } from './kg-context'
import { useRun } from './use-tool'
import { removalOf } from './use-vault'
import { asNull, asText, present } from './patch'

/**
 * `applicationIds` is optional here and required on the projection.
 *
 * The projection guarantees a list so no reader has to tell `undefined` from
 * `[]`; a draft is what a form hands in, and requiring it would mean every
 * caller that files an item under nothing writes `applicationIds: []` to say so.
 */
// Defined in `core/model.ts` and re-exported here, where every caller already
// looks for it. It moved because `core/stage-policy.ts` returns one and core
// may not import this layer.
export type { TimelineDraft } from '../core/model'
import type { TimelineDraft } from '../core/model'

/**
 * Tick an item off, or un-tick it — whichever its CURRENT state is not.
 *
 * Read, then asked for a specific state. Calling a `toggle` tool would have
 * put the same bug in the layer below: an undo firing after the item was
 * unticked elsewhere would tick it again.
 *
 * At module level, over the graph, the tool call and the day, because inside
 * the hook's `useCallback` nothing ran it (D20): the condition could be
 * inverted — ticking a reminder reopened an open item, un-ticking stamped
 * today as its completion — with the whole suite green. `use-timeline.test.ts`
 * runs it against a real repository.
 */
export function toggleDoneWith(
  graph: Pick<GraphSnapshot, 'node'>,
  run: <N extends ToolName>(name: N, input: InputOf<N>) => ToolResult<OutputOf<N>>,
  today: string,
  id: string,
) {
  const item = graph.node(id, 'timelineItem')
  if (!item) return
  return item.props.completedOn
    ? run('timeline.item.reopen', { id })
    : run('timeline.item.complete', { id, on: today })
}

/**
 * The items dated in one month of one year.
 *
 * Matched on the 'YYYY-MM' prefix rather than by parsing. The year has to be
 * part of the test or October 2027 lists October 2026's deadlines, and an ISO
 * string compares correctly without ever becoming a Date.
 */
export function monthOf(all: readonly TimelineItem[], y: number, m: number): TimelineItem[] {
  const prefix = `${y}-${String(m).padStart(2, '0')}`
  return all.filter((i) => i.date.startsWith(prefix))
}

/** What is still open from `today` through the six days after it — seven days, both ends in. */
export function thisWeekOf(all: readonly TimelineItem[], today: string): TimelineItem[] {
  const end = addDays(today, 6)
  return all.filter((i) => !i.completedOn && i.date >= today && i.date <= end)
}

export function useTimeline() {
  const graph = useGraph()
  const { repo, projections, today } = useKg()
  const run = useRun()

  const all = projections.timeline(graph)

  const byId = useMemo(() => new Map(all.map((i) => [i.id, i])), [all])
  const get = useCallback((id: string) => byId.get(id), [byId])

  const forApplication = useCallback(
    // `includes`, not `===`: an item can be about several applications now.
    (appId: string) => filedUnder(all, appId),
    [all],
  )

  const forDay = useCallback((iso: string) => all.filter((i) => i.date === iso), [all])

  const forMonth = useCallback((y: number, m: number) => monthOf(all, y, m), [all])

  /*
   * `format` is the note's formatting ENCODED — `encodeFormat`'s string, the
   * name the snippet draft uses — and goes to the tool as `noteFormat`. Not a
   * field of `TimelineItem`: the item a screen holds never carries it, so a
   * whole item handed back here cannot send stale spans.
   */
  const add = useCallback(
    (draft: TimelineDraft & { format?: string }): TimelineItem => {
      const result = run('timeline.item.create', {
        title: draft.title,
        date: draft.date,
        kind: draft.kind,
        ...present('detail', draft.detail),
        ...present('note', draft.note),
        ...present('noteFormat', draft.format),
        ...present('startMins', draft.startMins),
        ...present('durationMins', draft.durationMins),
        ...present('urgency', draft.urgency),
        ...present('remind', draft.remind),
        ...present('location', draft.location),
        ...present('joinUrl', draft.joinUrl),
        ...present('applicationIds', draft.applicationIds),
        ...present('completedOn', draft.completedOn ?? undefined),
      })
      if (!result.ok) throw new Error(result.errors[0]?.message ?? 'Could not add the item.')
      const created = projections.timeline(repo.getSnapshot()).find((i) => i.id === result.output)
      if (!created) throw new Error('The item was created and could not be read back.')
      return created
    },
    [run, repo, projections],
  )

  const update = useCallback(
    (id: string, patch: Partial<TimelineItem> & { format?: string }) => {
      return run('timeline.item.update', {
        id,
        ...present('title', patch.title),
        ...present('date', patch.date),
        ...present('kind', patch.kind),
        ...present('urgency', patch.urgency),
        ...present('remind', patch.remind),
        ...asText('detail', patch, 'detail'),
        ...asText('note', patch, 'note'),
        ...present('noteFormat', patch.format),
        ...asText('location', patch, 'location'),
        ...asText('joinUrl', patch, 'joinUrl'),
        ...asNull('startMins', patch, 'startMins'),
        ...asNull('durationMins', patch, 'durationMins'),
        ...asNull('completedOn', patch, 'completedOn'),
        ...asNull('applicationIds', patch, 'applicationIds'),
      })
    },
    [run],
  )

  const remove = useCallback(
    (id: string) => {
      // `ok` and the refusal as well as the Undo, as the Vault's removals do:
      // a delete refused (gone already, removed in another tab) must not be
      // toasted as "deleted" with an Undo that does nothing.
      return removalOf(run('timeline.item.delete', { id }))
    },
    [run],
  )

  const toggleDone = useCallback(
    // The graph as it is NOW, not the one this render was given: the tick may
    // follow another write in the same handler.
    (id: string) => toggleDoneWith(repo.getSnapshot(), run, today, id),
    [repo, run, today],
  )

  const snooze = useCallback(
    (id: string, days: number) => {
      return run('timeline.item.snooze', { id, days })
    },
    [run],
  )

  const reschedule = useCallback(
    (id: string, iso: string) => {
      return run('timeline.item.reschedule', { id, date: iso })
    },
    [run],
  )

  // In due-date order, deliberately — the one Vault list that is NOT newest
  // added first. The reasoning is in `remindersOf`, in `core/dates.ts`, where
  // it has tests under it: hooks here are never mounted (D20), so a rule that
  // only two components could observe would be a rule with nothing holding it.
  const reminders = useMemo(() => remindersOf(all), [all])

  const overdue = useMemo(() => all.filter((i) => bucketOf(i, today) === 'overdue'), [all, today])
  const todayItems = useMemo(() => all.filter((i) => bucketOf(i, today) === 'today'), [all, today])
  const upcoming = useMemo(() => all.filter((i) => bucketOf(i, today) === 'upcoming'), [all, today])
  const followUps = useMemo(() => followUpsOf([...all], today), [all, today])

  const thisWeek = useMemo(() => thisWeekOf(all, today), [all, today])

  return useMemo(
    () => ({
      all,
      get,
      forApplication,
      forDay,
      forMonth,
      add,
      update,
      remove,
      toggleDone,
      snooze,
      reschedule,
      reminders,
      overdue,
      today: todayItems,
      upcoming,
      followUps,
      thisWeek,
    }),
    [
      all,
      get,
      forApplication,
      forDay,
      forMonth,
      add,
      update,
      remove,
      toggleDone,
      snooze,
      reschedule,
      reminders,
      overdue,
      todayItems,
      upcoming,
      followUps,
      thisWeek,
    ],
  )
}
