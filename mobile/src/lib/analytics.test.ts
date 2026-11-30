/**
 * What reaches the Firebase SDK, and when.
 *
 * `reporting-consent.test.ts` holds what `analyticsEnabled()` ANSWERS. This
 * holds what is done with the answer: `report()` asks it before every event,
 * and the native collection switch is set from it at startup and on every
 * change. Those are two barriers in front of one promise — nothing about how
 * somebody uses the app leaves the phone unless they said yes — and neither was
 * run by any test, so either could be removed with the suite green.
 *
 * ## How the SDK is stood in for
 *
 * `analytics.ts` reaches it with `require`, on purpose (the package may be
 * absent from a build), and `vi.mock` only intercepts `import`. So the stand-in
 * is put where `require` looks: node's own module cache, under the path the
 * installed package resolves to. Nothing of the real package is loaded.
 */

import { createRequire } from 'node:module'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/** One string per key, which is all AsyncStorage is. */
const disk = new Map<string, string>()

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (k: string) => Promise.resolve(disk.get(k) ?? null),
    setItem: (k: string, v: string) => {
      disk.set(k, v)
      return Promise.resolve()
    },
    multiGet: (keys: string[]) =>
      Promise.resolve(keys.map((k) => [k, disk.get(k) ?? null] as [string, string | null])),
  },
}))

/** The three calls `analytics.ts` makes on the SDK, watched. */
const sdk = {
  logEvent: vi.fn((_name: string, _params?: Record<string, unknown>) => Promise.resolve()),
  setAnalyticsCollectionEnabled: vi.fn((_enabled: boolean) => Promise.resolve()),
  resetAnalyticsData: vi.fn(() => Promise.resolve()),
}

const nodeRequire = createRequire(import.meta.url)
const SDK_PATH = nodeRequire.resolve('@react-native-firebase/analytics')
nodeRequire.cache[SDK_PATH] = {
  id: SDK_PATH,
  filename: SDK_PATH,
  loaded: true,
  exports: { default: () => sdk },
} as unknown as NodeJS.Module

// And the app package, which `firebase-app.ts` asks for a default app before
// the SDK is loaded at all: a build with a Firebase config has one.
const APP_PATH = nodeRequire.resolve('@react-native-firebase/app')
nodeRequire.cache[APP_PATH] = {
  id: APP_PATH,
  filename: APP_PATH,
  loaded: true,
  exports: { getApps: () => [{ name: '[DEFAULT]' }] },
} as unknown as NodeJS.Module

const { report, setAnalyticsEnabled, setUp } = await import('./analytics')

/** The key `setAnalyticsEnabled` writes the answer under. */
const ANSWER = 'jojo/analytics/v1'

beforeEach(() => {
  disk.clear()
  vi.clearAllMocks()
})

describe('a usage event', () => {
  it('is not handed to the SDK on a fresh install, where nobody has been asked', async () => {
    await report('application_created', { source: 'manual' })
    expect(sdk.logEvent).not.toHaveBeenCalled()
  })

  it('is handed to the SDK once the person has said yes', async () => {
    await setAnalyticsEnabled(true)
    await report('application_created', { source: 'manual' })
    expect(sdk.logEvent).toHaveBeenCalledExactlyOnceWith('application_created', {
      source: 'manual',
    })
  })

  it('is not handed to the SDK after a yes was changed to a no', async () => {
    await setAnalyticsEnabled(true)
    await setAnalyticsEnabled(false)
    await report('application_created', { source: 'manual' })
    expect(sdk.logEvent).not.toHaveBeenCalled()
  })

  it('is dropped when it is outside the vocabulary, even after a yes', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await setAnalyticsEnabled(true)
    // A name nobody declared, and a declared name carrying an employer.
    await report('employer_viewed' as never, {} as never)
    await report('application_created', { source: 'Initech' } as never)
    expect(sdk.logEvent).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledTimes(2)
    warn.mockRestore()
  })

  it('never rejects, even when the SDK does', async () => {
    await setAnalyticsEnabled(true)
    sdk.logEvent.mockRejectedValueOnce(new Error('native module threw'))
    await expect(report('app_opened', {})).resolves.toBeUndefined()
    expect(sdk.logEvent).toHaveBeenCalledOnce()
  })
})

describe('the native collection switch', () => {
  it('is turned on by a yes and off by a no', async () => {
    await setAnalyticsEnabled(true)
    expect(sdk.setAnalyticsCollectionEnabled.mock.calls).toEqual([[true]])
    await setAnalyticsEnabled(false)
    expect(sdk.setAnalyticsCollectionEnabled.mock.calls).toEqual([[true], [false]])
  })

  it('is set to off at startup when no answer is stored', async () => {
    await setUp()
    expect(sdk.setAnalyticsCollectionEnabled.mock.calls).toEqual([[false]])
  })

  it('is set at startup from the answer that is stored', async () => {
    disk.set(ANSWER, 'on')
    await setUp()
    disk.set(ANSWER, 'off')
    await setUp()
    expect(sdk.setAnalyticsCollectionEnabled.mock.calls).toEqual([[true], [false]])
  })

  it('forgets the app-instance id and the queued events on a no, and not on a yes', async () => {
    await setAnalyticsEnabled(true)
    expect(sdk.resetAnalyticsData).not.toHaveBeenCalled()
    await setAnalyticsEnabled(false)
    expect(sdk.resetAnalyticsData).toHaveBeenCalledOnce()
  })
})
