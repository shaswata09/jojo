package dev.jojo.tracker.reminders

import android.content.Intent
import android.provider.Settings
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.uimanager.ViewManager

/**
 * `NativeModules.JojoReminders`, as `mobile/src/lib/reminder-notifications.ts`
 * calls it. Hand-over, two questions and two system pages; the scheduling itself is
 * `ReminderSchedule`, which the receivers share.
 */
class RemindersModule(private val context: ReactApplicationContext) :
  ReactContextBaseJavaModule(context) {

  override fun getName() = "JojoReminders"

  /** Replaces every scheduled notice. Resolves with how many were armed. */
  @ReactMethod
  fun replace(items: ReadableArray, channelName: String, promise: Promise) {
    try {
      val notices =
        (0 until items.size()).mapNotNull { index ->
          val item = items.getMap(index) ?: return@mapNotNull null
          Notice(
            key = item.getString("key") ?: return@mapNotNull null,
            at = item.getDouble("at").toLong(),
            title = item.getString("title") ?: "",
            body = item.getString("body") ?: "",
            url = item.getString("url") ?: "jojo://today",
            day = if (item.hasKey("day")) item.getString("day") else null,
            mins = if (item.hasKey("mins")) item.getInt("mins") else null,
          )
        }
      promise.resolve(ReminderSchedule.replace(context, notices, channelName))
    } catch (e: Exception) {
      promise.reject("reminders/replace", e.message, e)
    }
  }

  /** Whether a notice posted now would be shown: the permission AND the app's own switch in system settings. */
  @ReactMethod
  fun canNotify(promise: Promise) {
    promise.resolve(ReminderSchedule.canNotify(context))
  }

  /** Whether reminders go off at the minute, or may be up to an hour late. */
  @ReactMethod
  fun exact(promise: Promise) {
    promise.resolve(ReminderSchedule.exact(context))
  }

  /** The system page where "Alarms & reminders" is switched on for jojo (Android 12 and later). */
  @ReactMethod
  fun openExactSettings() {
    if (android.os.Build.VERSION.SDK_INT < 31) return
    open(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, android.net.Uri.parse("package:" + context.packageName)))
  }

  /**
   * Opens a system page, or jojo's own App info page if this phone has no
   * handler for it (some makers' builds). An unhandled intent thrown on the
   * module thread would take the app down.
   */
  private fun open(intent: Intent) {
    try {
      context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: android.content.ActivityNotFoundException) {
      try {
        context.startActivity(
          Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.parse("package:" + context.packageName))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
      } catch (_: Exception) {
        // Nothing to open; the Settings text already says what is off.
      }
    }
  }

  /** The system page for jojo's notifications, where a refusal can be undone. */
  @ReactMethod
  fun openSettings() {
    open(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName))
  }
}

/**
 * Registered by hand in `MainApplication`. The legacy package form, which the
 * new architecture still loads through its interop layer — measured working on
 * React Native 0.81 in a release build.
 */
class RemindersPackage : ReactPackage {
  @Deprecated("The legacy package entry point, kept for the interop layer.")
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(RemindersModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
