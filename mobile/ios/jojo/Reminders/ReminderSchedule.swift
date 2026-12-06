import Foundation
import React
import UIKit
import UserNotifications

/// One notice as the app hands it over — the same fields Android's `Notice` reads.
struct ReminderNotice {
  let key: String
  /// Epoch milliseconds.
  let at: Double
  let title: String
  let body: String
  let url: String
  /// `YYYY-MM-DD` and minutes after local midnight, when the plan gave them.
  let day: String?
  let mins: Int?

  init?(_ raw: [String: Any]) {
    guard let key = raw["key"] as? String,
      let at = (raw["at"] as? NSNumber)?.doubleValue,
      let title = raw["title"] as? String,
      let body = raw["body"] as? String,
      let url = raw["url"] as? String
    else { return nil }
    self.key = key
    self.at = at
    self.title = title
    self.body = body
    self.url = url
    self.day = raw["day"] as? String
    self.mins = (raw["mins"] as? NSNumber)?.intValue
  }

  /// One notice at one local moment, as Android writes it: the key and the
  /// local day and minute. Not the instant, which moves with the time zone — a
  /// 9:00 notice shown in New York would be shown again in London.
  var id: String {
    if let day, let mins { return "\(key)@\(day)T\(mins)" }
    return "\(key)@\(Int64(at))"
  }

  /// The wall-clock moment: iOS fires it at that local time in whatever zone
  /// the phone is in then, so a nine o'clock reminder is still at nine after a
  /// flight. Gregorian on purpose — `day` is an ISO date, and the phone's own
  /// calendar may be Japanese or Buddhist — with the zone that follows the
  /// phone's, so attaching the calendar does not pin the zone of today.
  var moment: DateComponents {
    var gregorian = Calendar(identifier: .gregorian)
    gregorian.timeZone = .autoupdatingCurrent
    if let day, let mins {
      let parts = day.split(separator: "-").compactMap { Int($0) }
      if parts.count == 3 {
        var c = DateComponents()
        c.calendar = gregorian
        c.year = parts[0]
        c.month = parts[1]
        c.day = parts[2]
        c.hour = mins / 60
        c.minute = mins % 60
        return c
      }
    }
    var c = gregorian.dateComponents(
      [.year, .month, .day, .hour, .minute], from: Date(timeIntervalSince1970: at / 1000))
    c.calendar = gregorian
    return c
  }
}

/// The device half of jojo's reminder notifications on iOS (Q365) — the
/// counterpart of `android/…/reminders/ReminderSchedule.kt`, and held to the same
/// rules. What to notify and when is decided once, in JavaScript
/// (`service/kg/core/reminder-plan.ts`), for both phones; this only hands the list
/// to the system.
///
/// ## What iOS does that Android needed code for
///
/// iOS keeps scheduled notifications itself — through a restart, an app update
/// and a change of time zone (`moment` is local wall-clock time) — and shows each
/// one at the minute. So there is no boot receiver, no alarm to chain and no
/// "exact times" permission here; the app's Settings never offers one.
///
/// ## Due is due — and only once (as on Android)
///
/// The app's list carries notices that fell due in the last twelve hours and are
/// not done. One the phone has not shown yet is shown at once — a deadline due
/// today that arrived by transfer at ten. Each notice is remembered by key and
/// local moment once it is shown or handed to iOS to show (`delivered`), so the
/// next hand-over, which still carries it, does not show it again, in this time
/// zone or another. One handed over that is still waiting when the list is
/// replaced had not been shown, and is forgotten; one due now that could not be
/// shown (notifications off) is not remembered, so it is shown at the next
/// hand-over within the twelve hours.
///
/// Where iOS differs, because it does not say: a notice iOS was holding goes
/// off without this code running, so it counts as shown once its moment has
/// passed — even if notifications were switched off at that minute and on
/// again later. Android, whose own alarm posts it, can tell, and shows it later.
///
/// Every hand-over runs on one serial queue: the app can replace the list again
/// while the system is still answering for the last one.
final class ReminderSchedule: NSObject, UNUserNotificationCenterDelegate {
  static let shared = ReminderSchedule()

  /// Every request this module makes starts with this; nothing else is touched.
  static let prefix = "jojo.reminder."
  static let category = "jojo.reminder"
  private static let deliveredKey = "jojo.reminders.delivered"

  /// A notice missed while the phone was off is still shown if it is younger than this.
  static let lateGraceMs: Double = 12 * 60 * 60 * 1000
  /// Due within this is shown now: a calendar trigger for the current minute never fires.
  static let earlyMs: Double = 60 * 1000

  private let queue = DispatchQueue(label: "dev.jojo.tracker.reminders")
  private var center: UNUserNotificationCenter { .current() }

  // MARK: - The hand-over

  /// Replaces what iOS has waiting with `notices`. Calls back with how many are
  /// still to come.
  func replace(_ notices: [ReminderNotice], channelName: String, done: @escaping (Int) -> Void) {
    queue.async {
      // With previews hidden (the phone's "Show Previews" setting), a locked
      // screen shows only that a reminder came: a title can be an employer's
      // name or an interview the person would rather not show. Android's
      // public version says the same words.
      self.center.setNotificationCategories([
        UNNotificationCategory(
          identifier: Self.category, actions: [], intentIdentifiers: [],
          hiddenPreviewsBodyPlaceholder: channelName, options: [])
      ])

      let waiting = self.wait { (finish: @escaping ([UNNotificationRequest]) -> Void) in
        self.center.getPendingNotificationRequests(completionHandler: finish)
      }.filter { $0.identifier.hasPrefix(Self.prefix) }

      var delivered = self.delivered()
      // Handed over and still waiting: it was never shown.
      for request in waiting {
        if let id = request.content.userInfo["id"] as? String { delivered.removeValue(forKey: id) }
      }
      self.center.removePendingNotificationRequests(withIdentifiers: waiting.map(\.identifier))

      // Read once: whether a notice shown now would be seen.
      let visible = self.wait { (finish: @escaping (Bool) -> Void) in self.canNotify(finish) }
      let now = Date().timeIntervalSince1970 * 1000
      var ahead = 0
      for notice in notices {
        // Already shown — here or, before a flight, in another zone.
        if delivered[notice.id] != nil { continue }
        let trigger = UNCalendarNotificationTrigger(dateMatching: notice.moment, repeats: false)
        // Due by the plan's clock, or by iOS's: a moment with no next firing
        // has passed on this phone's clock, whatever `at` says.
        let firing = trigger.nextTriggerDate()?.timeIntervalSince1970
        if notice.at <= now + Self.earlyMs || firing == nil || firing! * 1000 <= now + Self.earlyMs {
          // Older than the grace it is dropped rather than arriving as a pile
          // after a week with the phone off.
          if now - notice.at > Self.lateGraceMs { continue }
          if visible && self.add(notice, trigger: nil) { delivered[notice.id] = notice.at }
        } else {
          if self.add(notice, trigger: trigger) { delivered[notice.id] = notice.at }
          ahead += 1
        }
      }
      self.remember(delivered, now: now)
      done(ahead)
    }
  }

  private func add(_ notice: ReminderNotice, trigger: UNNotificationTrigger?) -> Bool {
    let content = UNMutableNotificationContent()
    content.title = notice.title
    content.body = notice.body
    content.sound = .default
    content.categoryIdentifier = Self.category
    content.threadIdentifier = "reminders"
    content.userInfo = ["url": notice.url, "id": notice.id]
    let request = UNNotificationRequest(
      identifier: Self.prefix + notice.key, content: content, trigger: trigger)
    // Refused while notifications are off for jojo; the next hand-over tries again.
    return wait { (finish: @escaping (Bool) -> Void) in
      self.center.add(request) { error in finish(error == nil) }
    }
  }

  /// Runs a callback-style system call to completion on this queue.
  private func wait<T>(_ call: (@escaping (T) -> Void) -> Void) -> T {
    let semaphore = DispatchSemaphore(value: 0)
    var result: T?
    call { value in
      result = value
      semaphore.signal()
    }
    semaphore.wait()
    return result!
  }

  /// `key@instant` of every notice shown or handed over lately, so none is shown twice.
  private func delivered() -> [String: Double] {
    let raw = UserDefaults.standard.dictionary(forKey: Self.deliveredKey) ?? [:]
    return raw.compactMapValues { ($0 as? NSNumber)?.doubleValue }
  }

  private func remember(_ delivered: [String: Double], now: Double) {
    let cutoff = now - 2 * Self.lateGraceMs
    UserDefaults.standard.set(delivered.filter { $0.value >= cutoff }, forKey: Self.deliveredKey)
  }

  // MARK: - Permission

  /// Whether a notice shown now would be seen: allowed, and not with every way
  /// of showing it switched off (Android's muted channel).
  func canNotify(_ done: @escaping (Bool) -> Void) {
    center.getNotificationSettings { settings in
      switch settings.authorizationStatus {
      case .authorized, .provisional, .ephemeral:
        done(
          settings.alertSetting == .enabled || settings.lockScreenSetting == .enabled
            || settings.notificationCenterSetting == .enabled)
      default:
        done(false)
      }
    }
  }

  /// Asks once. iOS never shows the question twice, so a "no" is `blocked`:
  /// the way back is the system's Settings page.
  func request(_ done: @escaping (String) -> Void) {
    center.getNotificationSettings { settings in
      switch settings.authorizationStatus {
      case .notDetermined:
        self.center.requestAuthorization(options: [.alert, .sound]) { granted, _ in
          done(granted ? "granted" : "blocked")
        }
      case .denied:
        done("blocked")
      default:
        done("granted")
      }
    }
  }

  /// The system's page for jojo's notifications. While iOS has never had an
  /// answer — the question was dismissed with jojo, or settings were restored
  /// from a backup without it — that page has no switch to find, so the
  /// question is asked instead; coming back to the front re-plans.
  func openSettings() {
    center.getNotificationSettings { settings in
      if settings.authorizationStatus == .notDetermined {
        self.request { _ in }
        return
      }
      self.openSettingsPage()
    }
  }

  private func openSettingsPage() {
    DispatchQueue.main.async {
      if let url = URL(string: UIApplication.openNotificationSettingsURLString) {
        UIApplication.shared.open(url)
      }
    }
  }

  // MARK: - Showing and tapping

  /// Shown while jojo is open too, as Android does; iOS hides them by default.
  func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    completionHandler(
      notification.request.identifier.hasPrefix(Self.prefix) ? [.banner, .list, .sound] : [])
  }

  /// A tap opens jojo at the record, through the same `jojo://` links the app
  /// already answers.
  func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    defer { completionHandler() }
    let request = response.notification.request
    guard request.identifier.hasPrefix(Self.prefix),
      let link = request.content.userInfo["url"] as? String,
      let url = URL(string: link)
    else { return }
    open(url)
  }

  private let lock = NSLock()
  private var launchURL: URL?
  private var appListening = false

  /// A tap that launched jojo arrives before the app can listen for links: it
  /// is kept for `takeLaunchURL`, which the app's navigation reads as its
  /// first address. Once the app has asked, a tap is an ordinary incoming link.
  private func open(_ url: URL) {
    lock.lock()
    let listening = appListening
    if !listening { launchURL = url }
    lock.unlock()
    guard listening else { return }
    DispatchQueue.main.async {
      _ = RCTLinkingManager.application(UIApplication.shared, open: url, options: [:])
    }
  }

  func takeLaunchURL() -> String? {
    lock.lock()
    defer { lock.unlock() }
    appListening = true
    let url = launchURL
    launchURL = nil
    return url?.absoluteString
  }
}
