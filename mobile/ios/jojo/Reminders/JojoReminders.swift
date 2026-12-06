import Foundation
import React

/// `NativeModules.JojoReminders` on iOS (Q365): what `src/lib/reminder-device.ios.ts`
/// calls. The same name as Android's module, with the methods that mean
/// something on iOS — no `exact`/`openExactSettings` (iOS has no such setting),
/// and `request` here rather than in JavaScript (iOS asks through
/// UNUserNotificationCenter, not a React Native permission). The work is
/// `ReminderSchedule`.
@objc(JojoReminders)
final class JojoReminders: NSObject {
  @objc static func requiresMainQueueSetup() -> Bool { false }

  @objc(replace:channelName:resolve:reject:)
  func replace(
    _ items: NSArray, channelName: String, resolve: @escaping RCTPromiseResolveBlock,
    reject _: @escaping RCTPromiseRejectBlock
  ) {
    let notices = items.compactMap { ($0 as? [String: Any]).flatMap(ReminderNotice.init) }
    ReminderSchedule.shared.replace(notices, channelName: channelName) { resolve($0) }
  }

  @objc(canNotify:reject:)
  func canNotify(_ resolve: @escaping RCTPromiseResolveBlock, reject _: @escaping RCTPromiseRejectBlock) {
    ReminderSchedule.shared.canNotify { resolve($0) }
  }

  @objc(request:reject:)
  func request(_ resolve: @escaping RCTPromiseResolveBlock, reject _: @escaping RCTPromiseRejectBlock) {
    ReminderSchedule.shared.request { resolve($0) }
  }

  @objc func openSettings() {
    ReminderSchedule.shared.openSettings()
  }

  @objc(takeLaunchUrl:reject:)
  func takeLaunchUrl(_ resolve: @escaping RCTPromiseResolveBlock, reject _: @escaping RCTPromiseRejectBlock) {
    resolve(ReminderSchedule.shared.takeLaunchURL())
  }
}
