/**
 * Pushing a dated item out from the dashboard: the write, the day it says, and
 * the Undo — in one place that can be run.
 *
 * The row's menu offers "by a day", "by 3 days", "by a week". Pressing one
 * snoozes the item by that many days and raises a toast naming the day it now
 * sits on. Those were two separate uses of the same number inside
 * `OwedThisWeek`, which a test cannot mount (D20): with the write given one day
 * more than the toast, the deadline landed on the 16th under a toast that said
 * the 15th, and the suite stayed green.
 *
 * Both uses are here now, off the one `by`, with the timeline's two writes and
 * the toast handed in. `push-out.test.ts` runs it against the real snooze tool
 * and holds the day that was said against the day that was stored.
 */
import { addDays } from '@jojo/service/core/dates'
import type { TimelineItem } from '@jojo/service/core/model'
import { snoozeAnchor } from '@/components/common/snooze'
import type { WriteResult } from '@/components/common/write-result'

export type PushOutDeps = {
  /** `useTimeline().snooze`: moves the item out by a number of days. */
  snooze: (id: string, days: number) => WriteResult
  /** `useTimeline().reschedule`: puts the item on a named day. */
  reschedule: (id: string, date: string) => unknown
  /** Shows a refusal and answers true; answers false for a write that landed. */
  refused: (result: WriteResult) => boolean
  /** The toast: the day the item now sits on, and the Undo that takes it back. */
  say: (landsOn: string, undo: () => void) => void
}

export function pushOut(deps: PushOutDeps, item: Pick<TimelineItem, 'id' | 'date'>, by: number) {
  const before = item.date
  if (deps.refused(deps.snooze(item.id, by))) return
  deps.say(addDays(snoozeAnchor(item.date), by), () => {
    // The date it came from is the one thing a second snooze cannot recover.
    deps.reschedule(item.id, before)
  })
}
