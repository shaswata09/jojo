/**
 * How navigation finds the address the app was opened at, where a reminder tap
 * needs something added to React Navigation's own answer (Q365).
 *
 * Nothing, here. On Android a reminder opens `jojo://…` as a view intent and
 * React Native's `Linking` hands it over like any other link, so the Android
 * app keeps React Navigation's own `getInitialURL`. iOS delivers a tap to the
 * notification delegate instead, before the app can listen for links —
 * `notification-launch.ios.ts` adds it, and only the iOS app is built with it.
 */
export const getInitialURL: (() => Promise<string | null | undefined>) | undefined = undefined
