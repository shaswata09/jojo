/**
 * iOS: the address the app was opened at, counting a reminder tap (Q365).
 *
 * A tap that launches jojo reaches `ReminderSchedule.swift` before the app can
 * listen for links; it keeps the address for `takeLaunchUrl`. The first call
 * takes it and tells the native side the app is listening, so every later tap
 * arrives as an ordinary link through `Linking`.
 *
 * The rest is React Navigation's own `getInitialURL`: `Linking`'s address, given
 * up on after 150 ms (facebook/react-native#25675).
 */
import { Linking, NativeModules } from 'react-native'

const native = (
  NativeModules as { JojoReminders?: { takeLaunchUrl: () => Promise<string | null> } }
).JojoReminders

const LINKING_WAIT_MS = 150

export const getInitialURL: (() => Promise<string | null | undefined>) | undefined = async () => {
  const [link, tapped] = await Promise.all([
    Promise.race([
      Linking.getInitialURL(),
      new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), LINKING_WAIT_MS)),
    ]),
    native?.takeLaunchUrl() ?? Promise.resolve(null),
  ])
  return link ?? tapped
}
