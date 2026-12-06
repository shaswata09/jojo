/**
 * What the iOS project needs in order to build on current Xcode and to run its
 * device journey (Q365) — files no TypeScript check reads.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const IOS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'ios')
const read = (rel: string) => readFileSync(path.join(IOS, rel), 'utf8')

describe('the iOS project', () => {
  it('raises every pod to the app’s floor, which Xcode 27 requires to build at all', () => {
    // Eight pods declared 9.0–13.4 and Xcode 27 refused them ("supported
    // deployment target versions is 15.0 to 27.2.x").
    const podfile = read('Podfile')
    expect(podfile).toContain("platform :ios, '16.4'")
    expect(podfile).toMatch(/floor = Gem::Version\.new\('16\.4'\)[\s\S]*IPHONEOS_DEPLOYMENT_TARGET/)
  })

  it('copies the Firebase config into the app before Firebase’s own phases read it', () => {
    // After them, every build WITH the config failed: "Could not get
    // GOOGLE_APP_ID in Google Services file from build environment".
    const pbx = read('jojo.xcodeproj/project.pbxproj')
    const phases =
      /buildPhases = \(([^)]*)\);\s*buildRules[\s\S]*?name = jojo;/.exec(pbx)?.[1] ?? ''
    const copy = phases.indexOf('Copy GoogleService-Info.plist if present')
    expect(copy).toBeGreaterThan(-1)
    expect(copy).toBeLessThan(phases.indexOf('[RNFB] Core Configuration'))
    expect(copy).toBeLessThan(phases.indexOf('[RNFB] Crashlytics Configuration'))
  })

  it('tests with the UI test target, in Release so the bundle is inside the app', () => {
    const scheme = read('jojo.xcodeproj/xcshareddata/xcschemes/jojo.xcscheme')
    const test = /<TestAction[\s\S]*?<\/TestAction>/.exec(scheme)?.[0] ?? ''
    expect(test).toContain('buildConfiguration = "Release"')
    expect(test).toContain('BlueprintName = "jojoUITests"')
    expect(read('jojoUITests/RemindersUITests.swift')).toContain(
      'func testRemindersAreAskedForScheduledShownAndOpenJojo()',
    )
  })
})
