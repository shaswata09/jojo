import { useEffect, useRef } from 'react'
import { AppState } from 'react-native'
import { useGraph, useKg } from '@jojo/service/react/kg-context'
import { i18next } from '@/i18n/i18n'
import { onOnboardingStep, onboardingStep } from '@/lib/onboarding'
import { useTourState } from '@/components/tour/store'
import { now } from '@/lib/today'
import { reminderPort } from '@/lib/reminder-device'
import { reminderStore } from '@/lib/reminder-store'
import { syncReminders } from '@/lib/reminder-notifications'
import { publishReminderStatus, replanReminders, setReplan } from '@/lib/reminder-status'

/**
 * Keeps the device's reminder notifications in step with the records (Q364).
 *
 * Renders nothing. Mounted once, inside a store that opened, so it sees every
 * change however it was made — a form, the assistant, Undo, a transfer that
 * replaced the whole store — and re-plans a moment after it. It also re-plans
 * when the app comes back to the front (time has passed), when the language
 * changes (the words on each notice), and when first run or the tour ends
 * (those hold the permission question back).
 *
 * ONE RUN AT A TIME. A run can sit in the system's permission dialog for as long
 * as the person takes; a second run started meanwhile used to finish first, and
 * then the first one replaced its newer list with an older one.
 *
 * A BOUNDED WAIT. The re-plan goes 1.5 s after the FIRST change of a burst and
 * reads the store as it is then; a later change in the burst does not push it
 * back, so a steady trickle of writes cannot postpone it for good.
 *
 * What the last re-plan found is published for the Settings panel
 * (`lib/reminder-status.ts`).
 */

const SETTLE_MS = 1_500

export function ReminderScheduler() {
  const graph = useGraph()
  const { projections } = useKg()
  const tour = useTourState()
  // The latest store, read when a run starts rather than when it was asked for.
  const latest = useRef({ graph, projections, touring: tour.active })
  latest.current = { graph, projections, touring: tour.active }

  const queue = useRef<Promise<void>>(Promise.resolve())
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    let live = true
    const run = async () => {
      const { graph: g, projections: p, touring } = latest.current
      const result = await syncReminders({
        port: reminderPort,
        store: reminderStore,
        items: p.timeline(g),
        applications: p.applications(g),
        // The app's own clock, which also carries `TODAY` over midnight.
        now: Date.parse(now()),
        t: (key, options) => i18next.t(`components:${key}`, options),
        // Nothing of first run left on screen, and no tour running over it.
        firstRunDone: onboardingStep() === null && !touring,
      })
      if (live) publishReminderStatus(result)
    }
    const replan = () => {
      queue.current = queue.current.then(run).catch(() => {
        // Reminders must never take a screen down; the next change re-plans.
      })
    }
    setReplan(replan)
    return () => {
      live = false
      setReplan(null)
      if (timer.current !== null) clearTimeout(timer.current)
      timer.current = null
    }
  }, [])

  useEffect(() => {
    if (timer.current !== null) return
    timer.current = setTimeout(() => {
      timer.current = null
      replanReminders()
    }, SETTLE_MS)
  }, [graph, projections, tour.active])

  useEffect(() => {
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') replanReminders()
    })
    const step = onOnboardingStep((next) => {
      if (next === null) replanReminders()
    })
    const language = () => replanReminders()
    i18next.on('languageChanged', language)
    return () => {
      app.remove()
      step()
      i18next.off('languageChanged', language)
    }
  }, [])

  return null
}
