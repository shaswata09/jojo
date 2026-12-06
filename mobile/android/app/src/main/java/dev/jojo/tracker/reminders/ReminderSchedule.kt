package dev.jojo.tracker.reminders

import android.Manifest
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import dev.jojo.tracker.R
import java.time.LocalDate
import java.time.ZoneId
import org.json.JSONArray
import org.json.JSONObject

/**
 * The device half of jojo's reminder notifications (Q364).
 *
 * What to notify and when is decided in JavaScript (`service/kg/core/reminder-plan.ts`)
 * and handed here as a whole list every time the records change. This keeps
 * that list in the app's private preferences and posts each notice when it
 * falls due, whether or not the app is running, and again after a restart.
 *
 * ## One alarm, for the earliest notice
 *
 * Not one alarm per notice. When the alarm goes off, `deliverDue` posts
 * EVERYTHING that is due and arms the alarm for the next one. Three deadlines at
 * nine arrive together rather than being spread over hours by Android's
 * per-app alarm quotas, and there is only ever one PendingIntent to keep right.
 *
 * ## Due is due, whoever notices first — and only once
 *
 * A notice is posted at the first of: its alarm going off, the app handing over
 * a new list, a restart. The app's list carries notices that fell due in the
 * last twelve hours and are not done (`graceMs` in the plan), so a 9:00 notice
 * Android is still holding back at 9:20 is posted when the person opens jojo,
 * and a deadline due today that arrives by transfer at ten is posted at once
 * rather than never. A notice the app leaves out has been done or deleted, and
 * is not posted. Every posted notice is remembered by key and local moment
 * (`delivered`), so the next hand-over, which still carries it, does not post
 * it again — in another time zone too; a notice moved to a new time is a new
 * moment and is posted then.
 * One that could not be posted — notifications off — is not remembered, and is
 * posted at the next hand-over within the twelve hours. iOS keeps the same
 * rules where it can see them (`ios/jojo/Reminders/ReminderSchedule.swift`
 * says where it cannot).
 *
 * ## Exact when Android allows it
 *
 * `setExactAndAllowWhileIdle` goes off at the minute, even in Doze, and needs
 * "Alarms & reminders" (SCHEDULE_EXACT_ALARM): granted with the install on
 * Android 12 and 13, switched on by the person from Android 14. Without it the
 * fallback is `setAndAllowWhileIdle`, which still fires in Doze but which
 * Android may deliver up to an hour late (`dumpsys alarm` showed `window=+1h`).
 * Granting it sends a broadcast and the alarm is re-armed exact. Revoking it
 * does not: Android stops the app and drops its exact alarms, and the next
 * launch re-plans — the gap is Android's, and Settings says times are not exact.
 *
 * ## Local time follows the phone
 *
 * Each notice keeps the local day and minute it was planned for. When the time
 * zone changes, its instant is worked out again in the new zone, so a nine
 * o'clock reminder still says nine o'clock after a flight, without the app being
 * opened.
 *
 * Every read-change-write of the list holds this object's lock: the app's
 * hand-over (on React Native's module thread) and the alarm (on the main
 * thread) otherwise interleave and one overwrites the other.
 */
data class Notice(
  val key: String,
  val at: Long,
  val title: String,
  val body: String,
  val url: String,
  /** `YYYY-MM-DD` and minutes after local midnight, when the plan gave them. */
  val day: String? = null,
  val mins: Int? = null,
) {
  fun toJson(): JSONObject =
    JSONObject()
      .put("key", key)
      .put("at", at)
      .put("title", title)
      .put("body", body)
      .put("url", url)
      .apply {
        if (day != null) put("day", day)
        if (mins != null) put("mins", mins)
      }

  /** The same notice, its instant worked out again in the phone's zone now. */
  fun inCurrentZone(): Notice {
    if (day == null || mins == null) return this
    return try {
      val instant =
        LocalDate.parse(day).atTime(mins / 60, mins % 60).atZone(ZoneId.systemDefault()).toInstant()
      copy(at = instant.toEpochMilli())
    } catch (_: Exception) {
      this
    }
  }

  companion object {
    fun fromJson(o: JSONObject) =
      Notice(
        key = o.getString("key"),
        at = o.getLong("at"),
        title = o.getString("title"),
        body = o.getString("body"),
        url = o.getString("url"),
        day = if (o.has("day")) o.getString("day") else null,
        mins = if (o.has("mins")) o.getInt("mins") else null,
      )
  }
}

object ReminderSchedule {
  const val CHANNEL = "reminders"
  const val ACTION = "dev.jojo.tracker.REMINDER"
  private const val PREFS = "jojo_reminders"
  private const val NOTICES = "notices"
  private const val CHANNEL_NAME = "channel_name"
  private const val DELIVERED = "delivered"

  /** A notice missed while the phone was off is still shown if it is younger than this. */
  const val LATE_GRACE_MS = 12 * 60 * 60 * 1000L

  /** An alarm that goes off this early still counts its notice as due. */
  private const val EARLY_MS = 60 * 1000L

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  @Synchronized
  fun stored(context: Context): List<Notice> {
    val raw = prefs(context).getString(NOTICES, null) ?: return emptyList()
    return try {
      val array = JSONArray(raw)
      (0 until array.length()).map { Notice.fromJson(array.getJSONObject(it)) }
    } catch (_: Exception) {
      // A list this module did not write, or one cut short: nothing can be
      // trusted in it, and the next replan from the app writes a whole one.
      emptyList()
    }
  }

  private fun store(context: Context, notices: List<Notice>) {
    val array = JSONArray()
    notices.forEach { array.put(it.toJson()) }
    // `commit`, under the lock: the next reader must see this list, not the last one.
    prefs(context).edit().putString(NOTICES, array.toString()).commit()
  }

  /** The `id` of every notice posted in the last day, with its instant, so none is posted twice. */
  private fun delivered(context: Context): MutableMap<String, Long> {
    val raw = prefs(context).getString(DELIVERED, null) ?: return mutableMapOf()
    return try {
      val o = JSONObject(raw)
      o.keys().asSequence().associateWith { o.getLong(it) }.toMutableMap()
    } catch (_: Exception) {
      mutableMapOf()
    }
  }

  private fun remember(context: Context, posted: Map<String, Long>) {
    val cutoff = System.currentTimeMillis() - 2 * LATE_GRACE_MS
    val o = JSONObject()
    posted.filterValues { it >= cutoff }.forEach { (k, v) -> o.put(k, v) }
    prefs(context).edit().putString(DELIVERED, o.toString()).commit()
  }

  /**
   * One notice at one local moment: its key and the local day and minute it was
   * planned for. NOT its instant — that changes with the time zone, and a 9:00
   * notice shown in New York would be shown again after landing in London.
   * iOS writes the same identity.
   */
  private fun id(notice: Notice) =
    if (notice.day != null && notice.mins != null) {
      "${notice.key}@${notice.day}T${notice.mins}"
    } else {
      "${notice.key}@${notice.at}"
    }

  /**
   * Replaces the list with `notices` from the app: posts the ones that are due
   * and have not been posted (see the header), keeps and arms the rest. Returns
   * how many are still to come.
   */
  @Synchronized
  fun replace(context: Context, notices: List<Notice>, channelName: String): Int {
    prefs(context).edit().putString(CHANNEL_NAME, channelName).commit()
    ensureChannel(context)
    return deliver(context, notices)
  }

  /**
   * After a restart, an app update, a clock or zone change, or exact alarms
   * being granted: Android has forgotten the alarm, or its instants are stale.
   */
  @Synchronized
  fun rearm(context: Context, zoneChanged: Boolean = false) {
    ensureChannel(context)
    val notices = stored(context).map { if (zoneChanged) it.inCurrentZone() else it }
    deliver(context, notices)
  }

  /** The alarm went off: post everything due, keep the rest, arm the next. */
  @Synchronized
  fun deliverDue(context: Context) {
    deliver(context, stored(context))
  }

  private fun deliver(context: Context, notices: List<Notice>): Int {
    val now = System.currentTimeMillis()
    val (due, ahead) = notices.partition { it.at <= now + EARLY_MS }
    val posted = delivered(context)
    // Anything due is posted once; older than the grace it is dropped rather
    // than arriving as a pile after a week with the phone off.
    for (notice in due) {
      if (now - notice.at > LATE_GRACE_MS || id(notice) in posted) continue
      // Remembered only once it is up: one that could not be shown —
      // notifications off — is shown at the next hand-over within the grace.
      if (show(context, notice)) posted[id(notice)] = notice.at
    }
    remember(context, posted)
    store(context, ahead)
    armNext(context, ahead)
    return ahead.size
  }

  /** Whether a notice posted now would be seen: permission, the app's switch, and the channel. */
  fun canNotify(context: Context): Boolean {
    val manager = NotificationManagerCompat.from(context)
    if (!manager.areNotificationsEnabled()) return false
    if (Build.VERSION.SDK_INT >= 33 &&
      ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
        PackageManager.PERMISSION_GRANTED
    ) {
      return false
    }
    // The person can silence just this channel in system settings.
    val channel = context.getSystemService(NotificationManager::class.java)?.getNotificationChannel(CHANNEL)
    return channel == null || channel.importance != NotificationManager.IMPORTANCE_NONE
  }

  /** Whether alarms go off at the minute (see the header), rather than within the hour. */
  fun exact(context: Context): Boolean {
    val alarms = context.getSystemService(AlarmManager::class.java) ?: return false
    return Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()
  }

  /** Posts `notice`; false when it could not be shown. */
  fun show(context: Context, notice: Notice): Boolean {
    if (!canNotify(context)) return false
    ensureChannel(context)
    // Opens jojo at the record, through the same `jojo://` links the app already answers.
    val open =
      Intent(Intent.ACTION_VIEW, Uri.parse(notice.url))
        .setPackage(context.packageName)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    val tap =
      PendingIntent.getActivity(
        context,
        notice.key.hashCode(),
        open,
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
      )
    val channelName = prefs(context).getString(CHANNEL_NAME, null) ?: "Reminders"
    // On a locked screen, only that a reminder came: a title can be an
    // employer's name or an interview the person would rather not show.
    val public =
      NotificationCompat.Builder(context, CHANNEL)
        .setSmallIcon(R.drawable.ic_stat_reminder)
        .setContentTitle(channelName)
        .build()
    val built: Notification =
      NotificationCompat.Builder(context, CHANNEL)
        .setSmallIcon(R.drawable.ic_stat_reminder)
        .setContentTitle(notice.title)
        .setContentText(notice.body)
        .setStyle(NotificationCompat.BigTextStyle().bigText(notice.body))
        .setCategory(NotificationCompat.CATEGORY_REMINDER)
        .setPriority(NotificationCompat.PRIORITY_DEFAULT)
        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        .setPublicVersion(public)
        .setWhen(notice.at)
        .setShowWhen(true)
        .setAutoCancel(true)
        .setContentIntent(tap)
        .build()
    return try {
      NotificationManagerCompat.from(context).notify(notice.key, 0, built)
      true
    } catch (_: SecurityException) {
      // Permission withdrawn between the check and the post.
      false
    }
  }

  private fun ensureChannel(context: Context) {
    val name = prefs(context).getString(CHANNEL_NAME, null) ?: "Reminders"
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    // Re-creating a channel only updates its name; the person's own settings for it stay.
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL, name, NotificationManager.IMPORTANCE_DEFAULT),
    )
  }

  /** The one alarm. Its identity never changes, so arming it again replaces it. */
  private fun alarm(context: Context): PendingIntent =
    PendingIntent.getBroadcast(
      context,
      0,
      Intent(context, ReminderReceiver::class.java).setAction(ACTION),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

  private fun armNext(context: Context, ahead: List<Notice>) {
    val alarms = context.getSystemService(AlarmManager::class.java) ?: return
    val pending = alarm(context)
    val next = ahead.minOfOrNull { it.at }
    if (next == null) {
      alarms.cancel(pending)
      return
    }
    try {
      if (exact(context)) {
        alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pending)
        return
      }
    } catch (_: SecurityException) {
      // Withdrawn between the check and the call: fall through to inexact.
    }
    alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pending)
  }
}
