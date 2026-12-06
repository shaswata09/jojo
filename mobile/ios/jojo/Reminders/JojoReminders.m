// Registers the Swift class `JojoReminders` with React Native (Q365). Swift
// cannot run React Native's registration macro itself; this file declares the
// module and each method's Objective-C signature, and `JojoReminders.swift`
// implements them. The selectors here and the `@objc(...)` names there must agree.
#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(JojoReminders, NSObject)

RCT_EXTERN_METHOD(replace:(NSArray *)items
                  channelName:(NSString *)channelName
                  resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(canNotify:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(request:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

RCT_EXTERN_METHOD(openSettings)

RCT_EXTERN_METHOD(takeLaunchUrl:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)

@end
