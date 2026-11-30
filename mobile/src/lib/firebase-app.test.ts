/**
 * A build with no Firebase config must not load the reporting SDKs (Q362).
 *
 * The emulator job in CI builds the release app without `google-services.json`,
 * as every pull request and fork does, and the app crashed at launch: loading
 * Crashlytics looks up a default Firebase app that a config-less build never
 * made, and React Native turns a throw during a module's first load into a
 * fatal error, past the `try` around the `require`. These hold both halves: the
 * question is answered right, and with no default app neither SDK is touched.
 *
 * The packages are stood in for in node's own module cache, as in
 * `analytics.test.ts`, because `require` is how the app reaches them. Each SDK's
 * stand-in records any touch of its export: loading it is what crashed.
 */

import { createRequire } from 'node:module'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_APP, hasDefaultFirebaseApp } from './firebase-app'

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: () => Promise.resolve('on'),
    setItem: () => Promise.resolve(),
    multiGet: (keys: string[]) => Promise.resolve(keys.map((k) => [k, 'on'])),
  },
}))

describe('whether the build has a Firebase app', () => {
  it('says yes when the default app exists', () => {
    expect(hasDefaultFirebaseApp(() => ({ getApps: () => [{ name: DEFAULT_APP }] }))).toBe(true)
  })

  it('says no for a build made without the config file, which has no apps at all', () => {
    expect(hasDefaultFirebaseApp(() => ({ getApps: () => [] }))).toBe(false)
  })

  it('says no when only some other, named app exists', () => {
    expect(hasDefaultFirebaseApp(() => ({ getApps: () => [{ name: 'secondary' }] }))).toBe(false)
  })

  it('says no, rather than throwing, when the package is missing or refuses', () => {
    expect(
      hasDefaultFirebaseApp(() => {
        throw new Error('Cannot find module')
      }),
    ).toBe(false)
    expect(
      hasDefaultFirebaseApp(() => ({
        getApps: () => {
          throw new Error('native module missing')
        },
      })),
    ).toBe(false)
  })
})

describe('a build with no Firebase config, starting up', () => {
  const nodeRequire = createRequire(import.meta.url)
  const touched: string[] = []
  const standIn = (name: string, exports: object) => {
    const path = nodeRequire.resolve(name)
    nodeRequire.cache[path] = {
      id: path,
      filename: path,
      loaded: true,
      exports,
    } as unknown as NodeJS.Module
  }
  standIn('@react-native-firebase/app', { getApps: () => [] })
  for (const sdk of ['@react-native-firebase/crashlytics', '@react-native-firebase/analytics']) {
    standIn(sdk, {
      get default() {
        // On a phone, this load is the fatal error.
        touched.push(sdk)
        return () => ({})
      },
    })
  }

  it('turns crash reporting and analytics on without loading either SDK', async () => {
    const crash = await import('./crash')
    const analytics = await import('./analytics')
    await crash.setUp()
    await analytics.setUp()
    await crash.setCrashEnabled(true)
    await analytics.setAnalyticsEnabled(true)
    await analytics.report('application_created', { source: 'manual' })
    expect(touched).toEqual([])
  })
})
