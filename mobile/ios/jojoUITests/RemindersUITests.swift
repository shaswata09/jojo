import XCTest

/// Reminder notifications on iOS, through the real app and the real system (Q365):
/// the iOS counterpart of `JojoUiTest.t0_aReminderIsArmedPostedAndOpensJojo` on
/// Android.
///
/// From a fresh install: first run, then the system's notification question —
/// which must come only once first run is over — answered Allow. Two reminders
/// are made through the app's own form a few minutes ahead, and Settings must
/// list them without the Android-only "exact times" row. Then iOS itself must
/// deliver each at its minute: the first with jojo in the background, whose
/// tap must bring jojo forward on the calendar (a link through Linking), and
/// the second with jojo not running, whose tap must LAUNCH it on the calendar
/// (the address kept for `takeLaunchUrl`). Either landing elsewhere means the
/// tap's address was lost.
///
/// Needs a simulator where jojo has never been installed: the question is asked
/// once per install. CI's `ios-compile` job runs it on a fresh one.
final class RemindersUITests: XCTestCase {
  let app = XCUIApplication()
  let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

  override func setUp() {
    continueAfterFailure = false
  }

  func testRemindersAreAskedForScheduledShownAndOpenJojo() throws {
    app.launch()
    dismissFirstRun()

    // The system's question, after first run and not before.
    let question = springboard.alerts.firstMatch
    XCTAssertTrue(question.waitForExistence(timeout: 30), "iOS never asked to send notifications.")
    XCTAssertTrue(question.label.contains("Notifications"), "Unexpected alert: \(question.label)")
    question.buttons["Allow"].tap()

    // Two reminders, far enough ahead to be scheduled rather than shown at once.
    let first = Self.minuteAtLeast(secondsAhead: 150)
    let second = first + 3
    let warm = addReminder(title: "Zebra alpha", at: first)
    let cold = addReminder(title: "Zebra bravo", at: second)

    // Settings lists what iOS holds, and has nothing of Android's.
    XCUIDevice.shared.system.open(URL(string: "jojo://settings")!)
    let scheduled = app.staticTexts.matching(
      NSPredicate(format: "label BEGINSWITH 'Scheduled on this phone:' AND label CONTAINS %@", warm)
    ).firstMatch
    for _ in 0..<15 where !scheduled.exists { app.swipeUp() }
    let status = app.staticTexts.matching(
      NSPredicate(format: "label BEGINSWITH 'Scheduled on this phone:'")
    ).firstMatch
    XCTAssertTrue(
      scheduled.waitForExistence(timeout: 10),
      "Settings does not show the next reminder: \(status.exists ? status.label : "no status line")")
    XCTAssertFalse(app.buttons["Allow exact times"].exists, "iOS shows Android's exact-times row.")
    XCTAssertFalse(
      app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Android'")).firstMatch.exists,
      "Settings names Android on an iPhone.")

    // Warm: jojo in the background, iOS shows the first at its minute.
    XCUIDevice.shared.press(.home)
    try tapBanner(containing: warm, minutesAfterMidnight: first)
    XCTAssertTrue(app.wait(for: .runningForeground, timeout: 15), "The tap did not bring jojo back.")
    XCTAssertTrue(onCalendar(), "The tap brought jojo back somewhere other than the calendar.")

    // Cold: jojo not running; the tap must launch it at the calendar.
    app.terminate()
    try tapBanner(containing: cold, minutesAfterMidnight: second)
    XCTAssertTrue(app.wait(for: .runningForeground, timeout: 30), "The tap did not launch jojo.")
    XCTAssertTrue(onCalendar(), "A launch from the notification did not open the calendar.")
  }

  // MARK: - Steps

  /// Every first-run sheet, in whatever order they arrive, until none is left.
  private func dismissFirstRun() {
    let ways = ["Use the demo records", "Skip for now", "Not now", "Save choices", "Start empty"]
    for _ in 0..<10 {
      let way = app.buttons.matching(NSPredicate(format: "label IN %@", ways)).firstMatch
      if !way.waitForExistence(timeout: 5) { return }
      way.tap()
    }
  }

  /// Makes a reminder through the form; answers the title as it was saved —
  /// the simulator's autocorrect may have changed what was typed.
  private func addReminder(title: String, at minutes: Int) -> String {
    app.buttons["Create"].firstMatch.tap()
    let item = app.buttons.matching(NSPredicate(format: "label ENDSWITH 'New reminder'")).firstMatch
    XCTAssertTrue(item.waitForExistence(timeout: 10))
    item.tap()

    let name = app.textFields["Title"].firstMatch
    XCTAssertTrue(name.waitForExistence(timeout: 10))
    name.tap()
    name.typeText(title)
    let saved = (name.value as? String) ?? title
    app.switches["All day"].firstMatch.tap()
    let start = app.textFields["Start time"].firstMatch
    XCTAssertTrue(start.waitForExistence(timeout: 5))
    start.tap()
    let old = (start.value as? String) ?? ""
    start.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: old.count))
    start.typeText(String(format: "%02d:%02d", minutes / 60, minutes % 60))
    app.buttons["Add reminder"].firstMatch.tap()
    XCTAssertTrue(name.waitForNonExistence(timeout: 10), "The reminder form did not close.")
    return saved
  }

  /// Waits for iOS to show the notice, then taps it.
  private func tapBanner(containing title: String, minutesAfterMidnight minutes: Int) throws {
    let banner = springboard.descendants(matching: .any)
      .matching(NSPredicate(format: "label CONTAINS %@", title)).firstMatch
    let secondsUntil = Self.secondsUntil(minutes)
    XCTAssertTrue(
      banner.waitForExistence(timeout: secondsUntil + 60),
      "iOS did not show '\(title)' within a minute of its time.")
    banner.tap()
  }

  private func onCalendar() -> Bool {
    app.staticTexts.matching(NSPredicate(format: "label == 'Calendar'")).firstMatch
      .waitForExistence(timeout: 15)
  }

  // MARK: - Time

  /// The first whole minute at least `secondsAhead` from now, as minutes after
  /// local midnight. Waits past midnight rather than wrap into tomorrow.
  static func minuteAtLeast(secondsAhead: Double) -> Int {
    var target = Date().addingTimeInterval(secondsAhead)
    let calendar = Calendar.current
    if !calendar.isDate(target.addingTimeInterval(8 * 60), inSameDayAs: Date()) {
      Thread.sleep(forTimeInterval: calendar.startOfDay(for: target.addingTimeInterval(9 * 60))
        .timeIntervalSinceNow + 5)
      target = Date().addingTimeInterval(secondsAhead)
    }
    let parts = calendar.dateComponents([.hour, .minute, .second], from: target)
    return parts.hour! * 60 + parts.minute! + (parts.second! > 0 ? 1 : 0)
  }

  static func secondsUntil(_ minutes: Int) -> Double {
    let midnight = Calendar.current.startOfDay(for: Date())
    return max(0, midnight.addingTimeInterval(Double(minutes) * 60).timeIntervalSinceNow)
  }
}
