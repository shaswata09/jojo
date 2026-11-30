/**
 * Whether this build has a Firebase app to report to (Q362).
 *
 * A build made without `google-services.json` — every pull-request build, every
 * fork, and the emulator job in CI — still contains the Firebase packages, but
 * natively it created no default app. `@react-native-firebase/crashlytics` and
 * `/analytics` look that app up the moment they are first loaded
 * (`namespaced.js`: "This will throw … if the default app is not configured"),
 * and React Native reports a throw while a module is first loaded as FATAL,
 * whatever `try` the `require` sits in: Metro's `guardedLoadModule` hands it to
 * `ErrorUtils.reportFatalError` before the `catch` around the call ever sees it.
 * So the phone crashed at launch with "No Firebase App '[DEFAULT]' has been
 * created" in exactly the build `ci.yml` promises runs with reporting off.
 *
 * The app package does not throw on load, and asking it for the apps it knows
 * does not throw either — so it is asked first, and the reporting modules are
 * loaded only when there is a default app for them to find.
 */
export const DEFAULT_APP = '[DEFAULT]'

type AppModule = { getApps?: () => readonly { name?: string }[] }

export function hasDefaultFirebaseApp(
  // `require`, not `import`: as in `crash.ts` and `analytics.ts`, the package
  // is reached at runtime so that its absence is a state, not a build error.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  load: () => unknown = () => require('@react-native-firebase/app'),
): boolean {
  try {
    const app = load() as AppModule
    return (app.getApps?.() ?? []).some((each) => each.name === DEFAULT_APP)
  } catch {
    return false
  }
}
