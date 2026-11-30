/**
 * `report()` itself, with the Firebase SDK replaced by spies.
 *
 * The neighbouring files test the gate's answer (`analyticsOn`), the settings
 * the SDK is handed (`ANALYTICS_INIT`) and the forgetting. None of them calls
 * `report()`, so the three lines that decide what reaches the vendor — the
 * consent gate, the vocabulary check, the re-check after the SDK has loaded —
 * were never run. Here they are, against an SDK that records what it is told.
 *
 * "Loading the SDK" is itself the thing being consented to (the import is a
 * request to Google's servers in a real build), so the mocks count how often
 * their modules are evaluated: off must mean zero, not "loaded but silent".
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sdk = {
  /** How many times each SDK module was evaluated, i.e. fetched in a real build. */
  loads: { app: 0, analytics: 0 },
  /** What `isSupported()` answers; a test swaps it to hold the load open. */
  supported: (): Promise<boolean> => Promise.resolve(true),
  handle: { name: 'the analytics handle' },
  getApps: vi.fn((): unknown[] => []),
  initializeApp: vi.fn((): unknown => ({ name: 'the app' })),
  isSupported: vi.fn((): Promise<boolean> => Promise.resolve(true)),
  setConsent: vi.fn(),
  initializeAnalytics: vi.fn((): unknown => ({})),
  setAnalyticsCollectionEnabled: vi.fn(),
  logEvent: vi.fn(),
}

/**
 * Registered afresh for every load of `./analytics`, because a mock's factory
 * runs once per registration: that is what lets `loads` say whether THIS test
 * imported the SDK, rather than whether any test before it did.
 */
function mockSdk() {
  vi.doMock('firebase/app', () => {
    sdk.loads.app += 1
    return { getApps: sdk.getApps, initializeApp: sdk.initializeApp }
  })
  vi.doMock('firebase/analytics', () => {
    sdk.loads.analytics += 1
    return {
      isSupported: sdk.isSupported,
      setConsent: sdk.setConsent,
      initializeAnalytics: sdk.initializeAnalytics,
      setAnalyticsCollectionEnabled: sdk.setAnalyticsCollectionEnabled,
      logEvent: sdk.logEvent,
    }
  })
}

/** A localStorage that lives for one test. */
function fakeWindow() {
  const store = new Map<string, string>()
  return {
    store,
    window: {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    },
  }
}

/** The setup step that asks about crash reports and usage — see `onboarding.ts`. */
const ASKED = 'jojo.onboarding.crash'

const ALLOWED_BUILD = {
  VITE_ANALYTICS: 'true',
  VITE_FIREBASE_APP_ID: '1:2:web:3',
  VITE_ANALYTICS_ID: 'G-TEST',
}

async function load(env: Record<string, string>) {
  vi.resetModules()
  mockSdk()
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v)
  return import('./analytics')
}

/**
 * Long enough for everything `report()` started to have finished: two dynamic
 * imports, `isSupported()`, and the import inside the `then`. Macrotasks, so
 * every microtask queued in between has run.
 */
async function settled(): Promise<void> {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0))
}

let fake: ReturnType<typeof fakeWindow>
let warn: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  fake = fakeWindow()
  vi.stubGlobal('window', fake.window)
  sdk.loads.app = 0
  sdk.loads.analytics = 0
  sdk.supported = () => Promise.resolve(true)
  for (const spy of [
    sdk.getApps,
    sdk.initializeApp,
    sdk.isSupported,
    sdk.setConsent,
    sdk.initializeAnalytics,
    sdk.setAnalyticsCollectionEnabled,
    sdk.logEvent,
  ]) {
    spy.mockClear()
  }
  sdk.isSupported.mockImplementation(() => sdk.supported())
  sdk.initializeAnalytics.mockImplementation(() => sdk.handle)
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  warn.mockRestore()
  vi.doUnmock('firebase/app')
  vi.doUnmock('firebase/analytics')
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

/** Nothing of the SDK was fetched, initialised or told anything. */
function expectSdkUntouched() {
  expect(sdk.loads).toEqual({ app: 0, analytics: 0 })
  expect(sdk.isSupported).not.toHaveBeenCalled()
  expect(sdk.initializeApp).not.toHaveBeenCalled()
  expect(sdk.initializeAnalytics).not.toHaveBeenCalled()
  expect(sdk.logEvent).not.toHaveBeenCalled()
}

describe('reporting an event: the consent gate', () => {
  it('does not load the SDK, let alone report, before the question has been asked', async () => {
    const analytics = await load(ALLOWED_BUILD)
    // `main.tsx` does exactly this at module scope, before React mounts.
    analytics.report('app_opened', {} as never)
    analytics.report('screen_viewed', { screen: 'dashboard' })
    await settled()
    expectSdkUntouched()
  })

  it('does not load the SDK once asked and left unanswered', async () => {
    const analytics = await load(ALLOWED_BUILD)
    fake.store.set(ASKED, new Date(0).toISOString())
    analytics.report('screen_viewed', { screen: 'dashboard' })
    await settled()
    expectSdkUntouched()
  })

  it('does not load the SDK for somebody who declined', async () => {
    const analytics = await load(ALLOWED_BUILD)
    fake.store.set(ASKED, new Date(0).toISOString())
    analytics.setAnalyticsEnabled(false)
    analytics.report('screen_viewed', { screen: 'dashboard' })
    await settled()
    expectSdkUntouched()
  })

  it('does not load the SDK in a build without the capability, even after a yes', async () => {
    const analytics = await load({ ...ALLOWED_BUILD, VITE_ANALYTICS: '' })
    fake.store.set(ASKED, new Date(0).toISOString())
    analytics.setAnalyticsEnabled(true)
    analytics.report('screen_viewed', { screen: 'dashboard' })
    await settled()
    expectSdkUntouched()
  })

  it('sends a declared event, exactly as given, after an explicit yes', async () => {
    const analytics = await load(ALLOWED_BUILD)
    fake.store.set(ASKED, new Date(0).toISOString())
    analytics.setAnalyticsEnabled(true)

    analytics.report('screen_viewed', { screen: 'vault' })
    await settled()

    expect(sdk.logEvent).toHaveBeenCalledTimes(1)
    expect(sdk.logEvent).toHaveBeenCalledWith(sdk.handle, 'screen_viewed', { screen: 'vault' })
    expect(warn).not.toHaveBeenCalled()
  })

  it('initialises the SDK once, with advertising consent denied before it starts', async () => {
    const analytics = await load(ALLOWED_BUILD)
    analytics.setAnalyticsEnabled(true)

    // One after the other: two imports of a mocked module in flight at once
    // is a race in the test runner's mocking, not something a page does.
    analytics.report('screen_viewed', { screen: 'vault' })
    await settled()
    analytics.report('screen_viewed', { screen: 'scout' })
    await settled()

    expect(sdk.loads).toEqual({ app: 1, analytics: 1 })
    expect(sdk.initializeAnalytics).toHaveBeenCalledTimes(1)
    expect(sdk.initializeAnalytics).toHaveBeenCalledWith(
      expect.anything(),
      analytics.ANALYTICS_INIT,
    )
    expect(sdk.setConsent).toHaveBeenCalledWith(analytics.ANALYTICS_CONSENT)
    // A consent DEFAULT only when it is set before initialising.
    expect(sdk.setConsent.mock.invocationCallOrder[0]).toBeLessThan(
      sdk.initializeAnalytics.mock.invocationCallOrder[0] ?? 0,
    )
    expect(sdk.setAnalyticsCollectionEnabled).toHaveBeenCalledWith(sdk.handle, true)
    expect(sdk.logEvent.mock.calls.map((call) => call[2])).toEqual([
      { screen: 'vault' },
      { screen: 'scout' },
    ])
  })

  it('sends nothing when the switch is turned off while the SDK is still loading', async () => {
    const analytics = await load(ALLOWED_BUILD)
    analytics.setAnalyticsEnabled(true)

    // The load is held open at `isSupported()`, as a slow network would hold it.
    let release: (supported: boolean) => void = () => {}
    sdk.supported = () =>
      new Promise<boolean>((resolve) => {
        release = resolve
      })

    analytics.report('screen_viewed', { screen: 'vault' })
    await settled()
    expect(sdk.isSupported).toHaveBeenCalledTimes(1)
    expect(sdk.logEvent).not.toHaveBeenCalled()

    analytics.setAnalyticsEnabled(false)
    release(true)
    await settled()

    expect(sdk.logEvent).not.toHaveBeenCalled()
    // …and the SDK it finished loading was told to collect nothing.
    expect(sdk.setAnalyticsCollectionEnabled).toHaveBeenCalledTimes(1)
    expect(sdk.setAnalyticsCollectionEnabled).toHaveBeenCalledWith(sdk.handle, false)
  })

  it('tells an SDK that is already loaded the moment the switch is turned off', async () => {
    const analytics = await load(ALLOWED_BUILD)
    analytics.setAnalyticsEnabled(true)
    analytics.report('screen_viewed', { screen: 'vault' })
    await settled()
    sdk.setAnalyticsCollectionEnabled.mockClear()
    sdk.logEvent.mockClear()

    analytics.setAnalyticsEnabled(false)
    await settled()
    expect(sdk.setAnalyticsCollectionEnabled).toHaveBeenCalledWith(sdk.handle, false)

    analytics.report('screen_viewed', { screen: 'scout' })
    await settled()
    expect(sdk.logEvent).not.toHaveBeenCalled()
  })

  it('reports nothing, and breaks nothing, where the browser cannot run analytics', async () => {
    const analytics = await load(ALLOWED_BUILD)
    analytics.setAnalyticsEnabled(true)
    sdk.supported = () => Promise.resolve(false)

    expect(() => {
      analytics.report('screen_viewed', { screen: 'vault' })
    }).not.toThrow()
    await settled()

    expect(sdk.initializeAnalytics).not.toHaveBeenCalled()
    expect(sdk.logEvent).not.toHaveBeenCalled()
  })
})

describe('reporting an event: only what the vocabulary declares', () => {
  async function on() {
    const analytics = await load(ALLOWED_BUILD)
    fake.store.set(ASKED, new Date(0).toISOString())
    analytics.setAnalyticsEnabled(true)
    return analytics
  }

  it('drops a declared event carrying a value outside its list, and says so', async () => {
    const analytics = await on()
    // An employer name arriving through a cast: the case the check exists for.
    analytics.report('screen_viewed', { screen: 'Acme Corp' } as never)
    await settled()
    expect(sdk.logEvent).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('drops a declared event carrying a parameter it does not declare', async () => {
    const analytics = await on()
    analytics.report('screen_viewed', {
      screen: 'vault',
      url: 'https://example.com/jobs/1',
    } as never)
    await settled()
    expect(sdk.logEvent).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('drops an event the vocabulary does not declare', async () => {
    const analytics = await on()
    analytics.report('employer_typed' as never, {} as never)
    await settled()
    expect(sdk.logEvent).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('does not fetch the SDK for an event it is going to drop', async () => {
    const analytics = await on()
    analytics.report('screen_viewed', { screen: 'Acme Corp' } as never)
    await settled()
    expect(sdk.loads).toEqual({ app: 0, analytics: 0 })
  })

  it('still sends the valid event that follows a dropped one', async () => {
    const analytics = await on()
    analytics.report('screen_viewed', { screen: 'Acme Corp' } as never)
    analytics.report('vault_item_added', { kind: 'file' })
    await settled()
    expect(sdk.logEvent).toHaveBeenCalledTimes(1)
    expect(sdk.logEvent).toHaveBeenCalledWith(sdk.handle, 'vault_item_added', { kind: 'file' })
  })
})
