/**
 * The two phones' reminder ports and the iOS launch address (Q365), run.
 *
 * These are the only reminder files each phone has of its own in JavaScript,
 * and no other test reaches them: the logic tests use a fake port, and
 * TypeScript sees only the base files. Each case loads the platform file by
 * name over a stand-in `react-native` whose native module is what the case
 * says, the way Metro would hand that phone's app the file.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const rn = vi.hoisted(() => ({
  NativeModules: {} as Record<string, unknown>,
  Platform: { OS: 'android', Version: 34 as number | string },
  PermissionsAndroid: {
    PERMISSIONS: { POST_NOTIFICATIONS: 'android.permission.POST_NOTIFICATIONS' },
    RESULTS: { GRANTED: 'granted', DENIED: 'denied', NEVER_ASK_AGAIN: 'never_ask_again' },
    request: vi.fn(),
  },
  Linking: { getInitialURL: vi.fn() },
}))
vi.mock('react-native', () => rn)

beforeEach(() => {
  vi.resetModules()
  rn.NativeModules = {}
  rn.Platform.Version = 34
  rn.PermissionsAndroid.request.mockReset()
  rn.Linking.getInitialURL.mockReset()
})
afterEach(() => vi.useRealTimers())

describe('the iOS port', () => {
  it('asks through the native module and reports what it answered', async () => {
    const request = vi.fn().mockResolvedValue('blocked')
    rn.NativeModules = { JojoReminders: { request, canNotify: vi.fn().mockResolvedValue(true) } }
    const { reminderPort } = await import('./reminder-device.ios')
    expect(reminderPort.available).toBe(true)
    expect(await reminderPort.request()).toBe('blocked')
    expect(request).toHaveBeenCalledOnce()
  })

  it('has no exact-times capability: iOS has nothing to allow', async () => {
    rn.NativeModules = { JojoReminders: {} }
    const { reminderPort } = await import('./reminder-device.ios')
    expect(reminderPort.exactTimes).toBeUndefined()
  })

  it('is unavailable, and does nothing, in a build without the module', async () => {
    const { reminderPort } = await import('./reminder-device.ios')
    expect(reminderPort.available).toBe(false)
    expect(await reminderPort.request()).toBe('unavailable')
    expect(await reminderPort.replace([], 'Reminders')).toBe(0)
    expect(await reminderPort.canNotify()).toBe(false)
  })
})

describe('the Android port', () => {
  it('asks Android 13 and later through the runtime permission', async () => {
    rn.NativeModules = { JojoReminders: { canNotify: vi.fn() } }
    rn.PermissionsAndroid.request.mockResolvedValue('never_ask_again')
    const { reminderPort } = await import('./reminder-device.android')
    expect(await reminderPort.request()).toBe('blocked')
    expect(rn.PermissionsAndroid.request).toHaveBeenCalledWith(
      'android.permission.POST_NOTIFICATIONS',
    )
  })

  it('on Android 12, where there is no question, reports whether notifications are on', async () => {
    rn.Platform.Version = 31
    rn.NativeModules = { JojoReminders: { canNotify: vi.fn().mockResolvedValue(false) } }
    const { reminderPort } = await import('./reminder-device.android')
    expect(await reminderPort.request()).toBe('blocked')
    expect(rn.PermissionsAndroid.request).not.toHaveBeenCalled()
  })

  it('carries exact times, read from the module', async () => {
    const openExactSettings = vi.fn()
    rn.NativeModules = {
      JojoReminders: { exact: vi.fn().mockResolvedValue(false), openExactSettings },
    }
    const { reminderPort } = await import('./reminder-device.android')
    expect(await reminderPort.exactTimes?.allowed()).toBe(false)
    reminderPort.exactTimes?.openSettings()
    expect(openExactSettings).toHaveBeenCalledOnce()
  })
})

describe('the address a reminder tap opened the iOS app at', () => {
  it('is an ordinary link when there is one', async () => {
    rn.Linking.getInitialURL.mockResolvedValue('jojo://settings')
    const takeLaunchUrl = vi.fn().mockResolvedValue('jojo://application/app%3A1')
    rn.NativeModules = { JojoReminders: { takeLaunchUrl } }
    const { getInitialURL } = await import('./notification-launch.ios')
    expect(await getInitialURL?.()).toBe('jojo://settings')
    // Taken all the same, which tells the native side the app now listens.
    expect(takeLaunchUrl).toHaveBeenCalledOnce()
  })

  it('is the tapped reminder when the app was not opened by a link', async () => {
    rn.Linking.getInitialURL.mockResolvedValue(null)
    rn.NativeModules = {
      JojoReminders: { takeLaunchUrl: vi.fn().mockResolvedValue('jojo://application/app%3A1') },
    }
    const { getInitialURL } = await import('./notification-launch.ios')
    expect(await getInitialURL?.()).toBe('jojo://application/app%3A1')
  })

  it('does not wait on a Linking that never answers (facebook/react-native#25675)', async () => {
    vi.useFakeTimers()
    rn.Linking.getInitialURL.mockReturnValue(new Promise(() => {}))
    rn.NativeModules = {
      JojoReminders: { takeLaunchUrl: vi.fn().mockResolvedValue('jojo://calendar') },
    }
    const { getInitialURL } = await import('./notification-launch.ios')
    const url = getInitialURL?.()
    await vi.advanceTimersByTimeAsync(150)
    expect(await url).toBe('jojo://calendar')
  })

  it('is nothing to add on Android, which keeps React Navigation’s own', async () => {
    const { getInitialURL } = await import('./notification-launch')
    expect(getInitialURL).toBeUndefined()
  })
})
