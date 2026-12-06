/**
 * Reminder and deadline notifications on the phone (Q364): what is asked, when,
 * and what the device is handed. Run against a fake device and a fake store,
 * the way `reminder-device.ts` is swapped out; the timing rules themselves are
 * `service/kg/core/reminder-plan.test.ts`.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { Application } from '@jojo/service/core/model'
import type { TimelineItem } from '@jojo/service/core/model-timeline'
import { localInstant } from '@jojo/service/core/reminder-plan'
import {
  REMINDER_KEYS,
  linkFor,
  noticeText,
  setRemindersEnabled,
  shouldAsk,
  syncReminders,
  type DeviceNotice,
  type Permission,
  type ReminderPort,
} from './reminder-notifications'

const NOW = localInstant('2026-12-10', 8 * 60)
const t = (key: string) => `«${key}»`

const app = { id: 'app:1', org: 'Rice', role: 'Postdoc' } as Application
const deadline: TimelineItem = {
  id: 'd1',
  title: 'Rice — Postdoc',
  date: '2026-12-15',
  allDay: true,
  kind: 'deadline',
  urgency: 'amber',
  applicationIds: ['app:1'],
  remind: false,
}
const reminder: TimelineItem = {
  id: 'r1',
  title: 'Chase the referee',
  date: '2026-12-11',
  allDay: false,
  startMins: 14 * 60,
  kind: 'follow-up',
  urgency: 'gray',
  applicationIds: ['app:1'],
  remind: true,
}

function device(
  over: { canNotify?: boolean; answer?: Permission; available?: boolean; exact?: boolean } = {},
) {
  const calls = { replaced: [] as DeviceNotice[][], requests: 0, channel: '' }
  const port: ReminderPort = {
    available: over.available ?? true,
    replace: (notices, channel) => {
      calls.replaced.push([...notices])
      calls.channel = channel
      return Promise.resolve(notices.length)
    },
    canNotify: () => Promise.resolve(over.canNotify ?? true),
    request: () => {
      calls.requests += 1
      return Promise.resolve(over.answer ?? 'granted')
    },
    openSettings: () => {},
    // Android's capability, present only when a case gives it (iOS has none).
    ...(over.exact === undefined
      ? {}
      : {
          exactTimes: {
            allowed: () => Promise.resolve(over.exact === true),
            openSettings: () => {},
          },
        }),
  }
  const disk = new Map<string, string>()
  const store = {
    read: (k: string) => Promise.resolve(disk.get(k) ?? null),
    write: (k: string, v: string) => {
      disk.set(k, v)
      return Promise.resolve()
    },
  }
  return { port, store, calls, disk }
}

const sync = (d: ReturnType<typeof device>, items: TimelineItem[], firstRunDone = true) =>
  syncReminders({
    port: d.port,
    store: d.store,
    items,
    applications: [app],
    now: NOW,
    t,
    firstRunDone,
  })

describe('what a notice says and opens', () => {
  it('names a reminder, its time and the application it is about, and opens that application', () => {
    const d = device()
    return sync(d, [reminder]).then(() => {
      const [notice] = d.calls.replaced.at(-1) ?? []
      expect(notice).toMatchObject({
        title: 'Chase the referee',
        body: '«reminders.notice.reminder» · 14:00 · Rice — Postdoc',
        url: 'jojo://application/app%3A1',
        at: localInstant('2026-12-11', 14 * 60),
      })
    })
  })

  it("does not repeat the application's name under a deadline whose title already is it", () => {
    const notice = noticeText(
      {
        key: 'd1#deadline-today',
        at: 1,
        kind: 'deadline-today',
        itemId: 'd1',
        title: 'Rice — Postdoc',
        time: null,
        applicationIds: ['app:1'],
        day: '2026-12-15',
        mins: 540,
      },
      new Map([['app:1', app]]),
      t,
    )
    expect(notice.body).toBe('«reminders.notice.deadlineToday»')
  })

  it('opens the calendar for a reminder filed under no application', () => {
    expect(
      linkFor({
        key: 'x',
        at: 1,
        kind: 'reminder',
        itemId: 'x',
        title: 'x',
        time: null,
        applicationIds: [],
        day: '2026-12-15',
        mins: 540,
      }),
    ).toBe('jojo://calendar')
  })

  it('names an application that has no employer by its role, without a stray dash', () => {
    const notice = noticeText(
      {
        key: 'r#reminder',
        at: 1,
        kind: 'reminder',
        itemId: 'r',
        title: 'Send the statement',
        time: null,
        applicationIds: ['app:2'],
        day: '2026-12-15',
        mins: 540,
      },
      new Map([['app:2', { org: '', role: 'Postdoc' }]]),
      t,
    )
    expect(notice.body).toBe('«reminders.notice.reminder» · Postdoc')
  })

  it('hands the device the local day and minute, for a change of time zone', async () => {
    const d = device()
    await sync(d, [reminder])
    expect(d.calls.replaced.at(-1)?.[0]).toMatchObject({ day: '2026-12-11', mins: 14 * 60 })
  })
})

describe('asking for permission', () => {
  it('asks once, the first time there is something to remind about', async () => {
    const d = device()
    await sync(d, [deadline])
    await sync(d, [deadline, reminder])
    expect(d.calls.requests).toBe(1)
    expect(d.disk.has(REMINDER_KEYS.asked)).toBe(true)
  })

  it('does not ask when there is nothing to remind about', async () => {
    const d = device()
    await sync(d, [])
    expect(d.calls.requests).toBe(0)
    expect(d.disk.has(REMINDER_KEYS.asked)).toBe(false)
  })

  it('waits until first run is over, so the question does not land on top of jojo’s own', async () => {
    const d = device()
    await sync(d, [deadline], false)
    expect(d.calls.requests).toBe(0)
    await sync(d, [deadline], true)
    expect(d.calls.requests).toBe(1)
  })

  it('does not ask again after a no', async () => {
    const d = device({ answer: 'denied', canNotify: false })
    await sync(d, [deadline])
    await sync(d, [deadline])
    expect(d.calls.requests).toBe(1)
  })

  it('asks again when the question was never answered, as when jojo was swiped away under it', async () => {
    // The process dying with the system's question on screen: the request
    // never comes back. Here it fails, which ends the run at the same point.
    const d = device()
    d.port.request = () => {
      d.calls.requests += 1
      return Promise.reject(new Error('jojo was closed with the question on screen'))
    }
    await expect(sync(d, [deadline])).rejects.toThrow()
    expect(d.disk.has(REMINDER_KEYS.asked)).toBe(false)
    d.port.request = () => {
      d.calls.requests += 1
      return Promise.resolve('granted')
    }
    await sync(d, [deadline])
    expect(d.calls.requests).toBe(2)
    expect(d.disk.has(REMINDER_KEYS.asked)).toBe(true)
  })

  it('is the rule shouldAsk states', () => {
    const base = { notices: 1, enabled: true, asked: false, firstRunDone: true }
    expect(shouldAsk(base)).toBe(true)
    expect(shouldAsk({ ...base, notices: 0 })).toBe(false)
    expect(shouldAsk({ ...base, enabled: false })).toBe(false)
    expect(shouldAsk({ ...base, asked: true })).toBe(false)
    expect(shouldAsk({ ...base, firstRunDone: false })).toBe(false)
  })
})

describe('what the device is handed', () => {
  it('is every notice the records call for, the day-before deadline first', async () => {
    const d = device()
    const result = await sync(d, [reminder, deadline])
    expect(d.calls.replaced.at(-1)?.map((n) => n.key)).toEqual([
      'r1#reminder',
      'd1#deadline-tomorrow',
      'd1#deadline-today',
    ])
    expect(d.calls.channel).toBe('«reminders.channel»')
    expect(result).toMatchObject({
      state: 'scheduled',
      planned: 3,
      next: { key: 'r1#reminder' },
      exact: true,
    })
  })

  it('drops a deadline once it is done, so a ticked-off application stops nagging', async () => {
    const d = device()
    await sync(d, [deadline])
    await sync(d, [{ ...deadline, completedOn: '2026-12-10' }])
    expect(d.calls.replaced.at(-1)).toEqual([])
  })

  it('is nothing while the switch is off, which cancels what was scheduled', async () => {
    const d = device()
    await sync(d, [deadline])
    await setRemindersEnabled(false, d.port, d.store, NOW)
    expect(await sync(d, [deadline])).toEqual({ state: 'off' })
    expect(d.calls.replaced.at(-1)).toEqual([])
  })

  it('says when Android may hold reminders up to an hour, so Settings can offer exact times', async () => {
    expect(await sync(device({ exact: false }), [deadline])).toMatchObject({
      state: 'scheduled',
      exact: false,
    })
    expect(await sync(device({ exact: true }), [deadline])).toMatchObject({
      state: 'scheduled',
      exact: true,
    })
  })

  it('is on time where the phone has no way to be late, as on iOS', async () => {
    const d = device()
    expect(d.port.exactTimes).toBeUndefined()
    expect(await sync(d, [deadline])).toMatchObject({ state: 'scheduled', exact: true })
  })

  it('hands over a notice that fell due an hour ago, but does not count it as coming up', async () => {
    // The device posts it at once (it remembers what it has posted); Settings
    // counts only what is still ahead.
    const d = device()
    const earlier: TimelineItem = { ...reminder, id: 'r0', date: '2026-12-10', startMins: 7 * 60 }
    const result = await sync(d, [earlier, reminder])
    expect(d.calls.replaced.at(-1)?.map((n) => n.key)).toEqual(['r0#reminder', 'r1#reminder'])
    expect(result).toMatchObject({ state: 'scheduled', planned: 1, next: { key: 'r1#reminder' } })
  })

  it('says notifications are off once the person said no, even with nothing planned', async () => {
    const d = device({ answer: 'denied', canNotify: false })
    await sync(d, [deadline])
    expect(await sync(d, [])).toEqual({ state: 'blocked', planned: 0 })
  })

  it('does not call notifications off before anyone has been asked', async () => {
    // Android 13 reads "not allowed" until the question has been put.
    expect(await sync(device({ canNotify: false }), [])).toMatchObject({ state: 'scheduled' })
  })

  it('still schedules when Android has notifications off, and says so', async () => {
    const d = device({ canNotify: false })
    expect(await sync(d, [deadline])).toEqual({ state: 'blocked', planned: 2 })
    expect(d.calls.replaced.at(-1)).toHaveLength(2)
  })

  it('does nothing at all where the device has no notifications (iOS today)', async () => {
    const d = device({ available: false })
    expect(await sync(d, [deadline])).toEqual({ state: 'unavailable' })
    expect(d.calls.replaced).toEqual([])
    expect(d.calls.requests).toBe(0)
  })
})

describe('the Settings switch', () => {
  it('asks the system when turned on, if it never has been', async () => {
    const d = device()
    await setRemindersEnabled(true, d.port, d.store, NOW)
    expect(d.calls.requests).toBe(1)
    await setRemindersEnabled(true, d.port, d.store, NOW)
    expect(d.calls.requests).toBe(1)
  })

  it('never asks when turned off', async () => {
    const d = device()
    await setRemindersEnabled(false, d.port, d.store, NOW)
    expect(d.calls.requests).toBe(0)
    expect(d.disk.get(REMINDER_KEYS.enabled)).toBe('off')
  })
})

describe('the wiring a test of the logic cannot see', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
  const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8')

  it('keeps the schedule in step with the store from inside it, and only over a store that opened', () => {
    // The stand-in for a store that did not open is empty: planning from it
    // would cancel every reminder the phone holds.
    expect(read('src/lib/store.tsx')).toMatch(
      /\{state\.why === null \? <ReminderScheduler \/> : null\}/,
    )
  })

  it('declares what Android needs to post, and to re-arm after a restart', () => {
    const manifest = read('android/app/src/main/AndroidManifest.xml')
    expect(manifest).toContain('android.permission.POST_NOTIFICATIONS')
    expect(manifest).toContain('android.permission.RECEIVE_BOOT_COMPLETED')
    expect(manifest).toContain('android:name=".reminders.ReminderReceiver"')
    expect(manifest).toMatch(/ReminderBootReceiver[\s\S]*?android\.intent\.action\.BOOT_COMPLETED/)
    // Exact times through the permission the person can switch, never through
    // USE_EXACT_ALARM, which Play reserves for alarm clocks; and the alarms are
    // re-armed when the person switches it.
    expect(manifest).toContain('android.permission.SCHEDULE_EXACT_ALARM')
    expect(manifest).not.toMatch(
      /<uses-permission android:name="android\.permission\.USE_EXACT_ALARM"/,
    )
    expect(manifest).toMatch(
      /ReminderBootReceiver[\s\S]*?SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED/,
    )
  })

  it('registers the native module the port calls, under the name it calls it by', () => {
    expect(read('android/app/src/main/java/dev/jojo/tracker/MainApplication.kt')).toContain(
      'add(dev.jojo.tracker.reminders.RemindersPackage())',
    )
    const kotlin = read('android/app/src/main/java/dev/jojo/tracker/reminders/RemindersModule.kt')
    expect(kotlin).toContain('override fun getName() = "JojoReminders"')
    expect(read('src/lib/reminder-device.android.ts')).toContain('.JojoReminders')
  })

  it('builds the iOS module into the app, under the same name, and calls only what it declares', () => {
    const objc = read('ios/jojo/Reminders/JojoReminders.m')
    expect(objc).toContain('RCT_EXTERN_MODULE(JojoReminders, NSObject)')
    const pbx = read('ios/jojo.xcodeproj/project.pbxproj')
    for (const file of ['ReminderSchedule.swift', 'JojoReminders.swift', 'JojoReminders.m']) {
      expect(pbx).toContain(`/* ${file} in Sources */,`)
    }
    // Every native call the iOS port makes is a method the module declares.
    const port = read('src/lib/reminder-device.ios.ts') + read('src/lib/notification-launch.ios.ts')
    const called = new Set([...port.matchAll(/native\?\.(\w+)\(/g)].map((m) => m[1]))
    const declared = new Set([...objc.matchAll(/RCT_EXTERN_METHOD\((\w+)/g)].map((m) => m[1]))
    expect(called.size).toBeGreaterThan(3)
    for (const name of called) expect(declared).toContain(name)
  })

  it('calls only what the Android module declares', () => {
    const kotlin = read('android/app/src/main/java/dev/jojo/tracker/reminders/RemindersModule.kt')
    const declared = new Set([...kotlin.matchAll(/@ReactMethod\s+fun (\w+)/g)].map((m) => m[1]))
    const called = new Set(
      [...read('src/lib/reminder-device.android.ts').matchAll(/native\?\.(\w+)\(/g)].map(
        (m) => m[1],
      ),
    )
    expect(called.size).toBeGreaterThan(3)
    for (const name of called) expect(declared).toContain(name)
  })

  it('sets the notification delegate before React Native starts, or a launching tap is lost', () => {
    const app = read('ios/jojo/AppDelegate.swift')
    const delegate = app.indexOf(
      'UNUserNotificationCenter.current().delegate = ReminderSchedule.shared',
    )
    expect(delegate).toBeGreaterThan(-1)
    expect(delegate).toBeLessThan(app.indexOf('factory.startReactNative('))
  })
})
