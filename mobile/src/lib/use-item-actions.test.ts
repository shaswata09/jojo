/**
 * The half of the snooze rule that prints, held against the half that writes.
 *
 * `timeline.item.snooze` anchors on `dayOf(ctx.now)`; `anchorOf` here is its
 * mirror, so a menu and the "now due" toast can print the date the store is
 * about to write. The web's copy of the rule is held by
 * `web/src/components/common/snooze.test.ts`, and these are its cases — with
 * the phone's own difference, which is that `TODAY` moves when the clock is
 * read rather than when a tab reloads (`today.ts`).
 *
 * Every case imports the module under a fake clock, as `today.test.ts` does,
 * because the day it is measured against is read at module load. Local
 * `new Date(y, m, d, …)` throughout, never a UTC string.
 *
 * Below those, the writes themselves (`itemActions`): tick, snooze, move,
 * duplicate and delete, each run against a real repository and tool runtime
 * and each followed through its toast's Undo. They lived inside the hook's
 * `useMemo`, which nothing here can mount, so `complete` could have called
 * `remove` — or Done on a Today card could have been wired to `destroy` — with
 * every test green. The timeline and keyword functions handed in are the
 * hooks' own bodies without the hooks (`use-timeline.ts`, `use-keywords.ts`):
 * same tool, same input.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addDays } from '@jojo/service/core/dates'
import type { TimelineDraft, TimelineItem } from '@jojo/service/core/model'
import { dayOf } from '@jojo/service/core/project'
import { MutableSnapshot } from '@jojo/service/core/snapshot'
import { freshMeta } from '@jojo/service/repo/meta'
import { createRepository } from '@jojo/service/repo/repository'
import { createMemoryDriver } from '@jojo/service/storage/memory-driver'
import { createToolRuntime } from '@jojo/service/tools/runtime'
import { asNull, present } from '@jojo/service/react/patch'
import { createProjections } from '@jojo/service/react/projections'
import { recordKey, tagIndexOf } from '@jojo/service/react/use-keywords'
import { removalOf } from '@jojo/service/react/use-vault'
import type { ToastOptions } from './toast-context'

// The key itself is what a case below needs to read, and the real module pulls
// in twenty locales' catalogs on every re-import.
// With options, the options are printed after the key, so a toast can be read
// for the date or the title it was given.
vi.mock('@/i18n/i18n', () => ({
  i18next: {
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key} ${JSON.stringify(options)}` : key,
  },
}))

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetModules()
})

afterEach(() => {
  vi.useRealTimers()
  vi.resetModules()
})

/** What `tools/timeline.ts` does, spelled out, so the two rules face each other. */
const storeAnchor = (date: string, at: string) => {
  const today = dayOf(at)
  return date < today ? today : date
}

const dated = (date: string): TimelineItem => ({
  id: `item-${date}`,
  title: 'Chase the reference',
  date,
  allDay: true,
  kind: 'follow-up',
  urgency: 'gray',
  applicationIds: [],
  remind: true,
})

describe('anchorOf', () => {
  it('counts an overdue reminder from today and a future one from its own date', async () => {
    vi.setSystemTime(new Date(2026, 9, 12, 9, 0, 0))
    const { anchorOf } = await import('./use-item-actions')
    expect(anchorOf(dated('2026-10-05'))).toBe('2026-10-12')
    expect(anchorOf(dated('2026-10-20'))).toBe('2026-10-20')
    // Due today counts from today either way.
    expect(anchorOf(dated('2026-10-12'))).toBe('2026-10-12')
  })

  it('still promises the day the store will write, twenty minutes after midnight', async () => {
    vi.setSystemTime(new Date(2026, 9, 12, 23, 50, 0))
    const { anchorOf } = await import('./use-item-actions')
    const { now } = await import('./today')
    const overdue = dated('2026-10-05')
    expect(addDays(anchorOf(overdue), 1)).toBe('2026-10-13')

    // The app stays resident past midnight; the next write reads the clock.
    vi.setSystemTime(new Date(2026, 9, 13, 0, 10, 0))
    const at = now()

    expect(anchorOf(overdue)).toBe(storeAnchor(overdue.date, at))
    // "Tomorrow" now prints the 14th, which is what the write produces.
    expect(addDays(anchorOf(overdue), 1)).toBe('2026-10-14')
  })
})

describe('snoozeLabel', () => {
  it('says "tomorrow" only for a snooze that counts from today', async () => {
    vi.setSystemTime(new Date(2026, 9, 12, 9, 0, 0))
    const { SNOOZE_STEPS, snoozeLabel } = await import('./use-item-actions')
    const labels = (date: string) => SNOOZE_STEPS.map((step) => snoozeLabel(dated(date), step))

    const soon = ['messages:snooze.soon1', 'messages:snooze.soon3', 'messages:snooze.soon7']
    const later = ['messages:snooze.later1', 'messages:snooze.later3', 'messages:snooze.later7']
    // Overdue, or due today: a day's snooze really does land tomorrow.
    expect(labels('2026-10-05')).toEqual(soon)
    expect(labels('2026-10-12')).toEqual(soon)
    // Due next Friday: a day's snooze lands on the Saturday, not tomorrow.
    expect(labels('2026-10-16')).toEqual(later)
  })
})

/**
 * A store with a clock, and the functions `useItemActions` takes from its three
 * hooks, built without them.
 *
 * `at` sets the fake clock the module reads `TODAY` from and the runtime stamps
 * its writes with, so the day a label promises and the day the tool counts from
 * are the same day, as they are on a phone.
 */
async function world(at: Date) {
  vi.setSystemTime(at)
  const { itemActions } = await import('./use-item-actions')
  let tick = 0
  const now = () => new Date(at.getTime() + tick++ * 1000).toISOString()
  const today = dayOf(now())
  const repo = createRepository({
    driver: createMemoryDriver(),
    snapshot: new MutableSnapshot(),
    meta: freshMeta(now(), 'empty'),
    now,
  })
  const runtime = createToolRuntime({ repo, now })
  const projections = createProjections(today)
  const run = runtime.run
  const items = () => projections.timeline(repo.getSnapshot())
  const item = (id: string) => items().find((i) => i.id === id)

  // `use-timeline.ts`, line for line.
  const add = (draft: TimelineDraft): TimelineItem => {
    const result = run('timeline.item.create', {
      title: draft.title,
      date: draft.date,
      kind: draft.kind,
      ...present('detail', draft.detail),
      ...present('note', draft.note),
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
    const created = item(result.output)
    if (!created) throw new Error('The item was created and could not be read back.')
    return created
  }
  const update = (id: string, patch: Partial<TimelineItem>) =>
    run('timeline.item.update', {
      id,
      ...present('title', patch.title),
      ...present('date', patch.date),
      ...asNull('completedOn', patch, 'completedOn'),
    })
  const remove = (id: string) => removalOf(run('timeline.item.delete', { id }))
  const toggleDone = (id: string) => {
    const node = repo.getSnapshot().node(id, 'timelineItem')
    if (!node) return
    return node.props.completedOn
      ? run('timeline.item.reopen', { id })
      : run('timeline.item.complete', { id, on: today })
  }
  const snooze = (id: string, days: number) => run('timeline.item.snooze', { id, days })
  const reschedule = (id: string, iso: string) => run('timeline.item.reschedule', { id, date: iso })

  // `use-keywords.ts`, the three the actions use.
  const labelIdsOf = (key: string) => {
    const record = recordKey(key)
    if (record === undefined) return []
    const mine = tagIndexOf(repo.getSnapshot()).onRecord.get(record)
    return mine === undefined ? [] : [...mine]
  }
  const setRecord = (key: string, labelIds: readonly string[]) => {
    const record = recordKey(key)
    if (record === undefined) return
    return run('keyword.record.set', { record, keywords: [...labelIds] })
  }
  const removeRecord = (key: string) => setRecord(key, [])
  const keyword = (name: string) => {
    const made = run('keyword.create', { name })
    if (!made.ok) throw new Error('keyword.create refused')
    return made.output
  }

  const toasts: ToastOptions[] = []
  const actions = itemActions({
    add,
    update,
    remove,
    toggleDone,
    snooze,
    reschedule,
    labelIdsOf,
    setRecord,
    removeRecord,
    toast: (options) => toasts.push(options),
  })

  return {
    today,
    actions,
    add,
    item,
    items,
    setRecord,
    labelIdsOf,
    keyword,
    toasts,
    /** Presses the Undo on the toast raised last. */
    undo: () => {
      const action = toasts.at(-1)?.action
      if (!action) throw new Error('the last toast carries no Undo')
      action.onPress()
    },
  }
}

const MONDAY_MORNING = new Date(2026, 9, 12, 9, 0, 0)
const reminder = { title: 'Chase the reference', kind: 'follow-up', remind: true } as const

describe('itemActions', () => {
  it('ticks a reminder off without deleting it, and its Undo reopens it', async () => {
    const w = await world(MONDAY_MORNING)
    const made = w.add({ ...reminder, date: '2026-10-14' })

    w.actions.complete(made)

    expect(w.item(made.id)).toMatchObject({ title: reminder.title, completedOn: w.today })
    expect(w.toasts).toHaveLength(1)
    expect(w.toasts[0].title).toContain('itemActions.completed ')
    expect(w.toasts[0].tone).toBeUndefined()

    w.undo()

    expect(w.item(made.id)).toBeDefined()
    expect(w.item(made.id)?.completedOn ?? null).toBeNull()
    expect(w.items()).toHaveLength(1)
  })

  it('reopens a ticked reminder, and its Undo puts back the day it was ticked on', async () => {
    const w = await world(MONDAY_MORNING)
    const done = w.add({ ...reminder, date: '2026-10-05', completedOn: '2026-10-06' })

    w.actions.complete(done)

    expect(w.item(done.id)?.completedOn ?? null).toBeNull()
    expect(w.toasts[0].title).toContain('itemActions.reopened ')

    w.undo()

    // The day it had, not today: the Undo is a write of the old value, not a
    // second toggle.
    expect(w.item(done.id)?.completedOn).toBe('2026-10-06')
  })

  it('snoozes by the step from the day the toast names, and its Undo puts the old date back', async () => {
    const w = await world(MONDAY_MORNING)
    const ahead = w.add({ ...reminder, date: '2026-10-20' })
    const overdue = w.add({ ...reminder, title: 'Send the transcript', date: '2026-10-05' })

    w.actions.push(ahead, 3)

    // Dated ahead: counted from its own date.
    expect(w.item(ahead.id)?.date).toBe('2026-10-23')
    expect(w.toasts.at(-1)?.description).toContain('\\"day\\":23')
    w.undo()
    expect(w.item(ahead.id)?.date).toBe('2026-10-20')

    w.actions.push(overdue, 1)

    // Overdue: counted from today, and the toast says the day that was written.
    expect(w.item(overdue.id)?.date).toBe('2026-10-13')
    expect(w.toasts.at(-1)?.description).toContain('\\"day\\":13')
    w.undo()
    expect(w.item(overdue.id)?.date).toBe('2026-10-05')
    // Neither was ticked off or removed on the way.
    expect(w.items().map((i) => i.completedOn ?? null)).toEqual([null, null])
  })

  it('moves to a picked date and back, and writes nothing for the date it already has', async () => {
    const w = await world(MONDAY_MORNING)
    const made = w.add({ ...reminder, date: '2026-10-14' })

    w.actions.moveTo(made, '2026-10-14')
    w.actions.moveTo(made, '')
    expect(w.toasts).toHaveLength(0)
    expect(w.item(made.id)?.date).toBe('2026-10-14')

    w.actions.moveTo(made, '2026-10-30')
    expect(w.item(made.id)?.date).toBe('2026-10-30')

    w.undo()
    expect(w.item(made.id)?.date).toBe('2026-10-14')
  })

  it('makes one copy carrying the keywords and no tick, and its Undo removes only the copy', async () => {
    const w = await world(MONDAY_MORNING)
    const made = w.add({ ...reminder, date: '2026-10-05', completedOn: '2026-10-06' })
    const urgent = w.keyword('urgent')
    w.setRecord(made.id, [urgent])

    const copy = w.actions.duplicate(made)

    expect(w.items()).toHaveLength(2)
    expect(copy.id).not.toBe(made.id)
    expect(w.item(copy.id)).toMatchObject({ date: '2026-10-05', kind: 'follow-up', remind: true })
    expect(w.item(copy.id)?.title).toContain(reminder.title)
    expect(w.item(copy.id)?.completedOn ?? null).toBeNull()
    expect(w.labelIdsOf(copy.id)).toEqual([urgent])

    w.undo()

    expect(w.items().map((i) => i.id)).toEqual([made.id])
    // The original keeps its tick and its keyword.
    expect(w.item(made.id)?.completedOn).toBe('2026-10-06')
    expect(w.labelIdsOf(made.id)).toEqual([urgent])
  })

  it('deletes the record, and its Undo brings it back with its keywords', async () => {
    const w = await world(MONDAY_MORNING)
    const made = w.add({ ...reminder, date: '2026-10-14' })
    const kept = w.add({ ...reminder, title: 'Send the transcript', date: '2026-10-15' })
    const urgent = w.keyword('urgent')
    w.setRecord(made.id, [urgent])
    const before = w.item(made.id)

    w.actions.destroy(made)

    expect(w.items().map((i) => i.id)).toEqual([kept.id])
    expect(w.toasts[0]).toMatchObject({ tone: 'danger' })
    expect(w.toasts[0].title).toContain('itemActions.deleted ')

    w.undo()

    expect(w.item(made.id)).toEqual(before)
    expect(w.labelIdsOf(made.id)).toEqual([urgent])
    expect(w.items()).toHaveLength(2)
  })
})
