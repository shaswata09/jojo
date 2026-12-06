package dev.jojo.tracker.reminders

import android.app.AlarmManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** The reminder alarm went off: post whatever is due and arm the next. Runs whether or not the app is open. */
class ReminderReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != ReminderSchedule.ACTION) return
    ReminderSchedule.deliverDue(context)
  }
}

/**
 * Arms the reminder alarm again when Android has forgotten it or its instants
 * have gone stale: a restart, an update of the app, the clock or the time zone
 * being changed (each notice's local day and minute are worked out again in the
 * new zone), or exact alarms being granted. Revoking exact alarms sends nothing
 * — Android stops the app instead — so that case waits for the next launch.
 */
class ReminderBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      Intent.ACTION_TIMEZONE_CHANGED -> ReminderSchedule.rearm(context, zoneChanged = true)
      Intent.ACTION_BOOT_COMPLETED,
      Intent.ACTION_MY_PACKAGE_REPLACED,
      Intent.ACTION_TIME_CHANGED,
      AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED -> ReminderSchedule.rearm(context)
    }
  }
}
