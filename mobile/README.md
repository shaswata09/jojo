# jojo — mobile

The same agentic job-search assistant as `web/`, as an Android and iOS app —
the same tracker, the same records, and the same assistant working on them once
you point it at a model. Bare React Native — no Expo, no framework wrapper, no
tool that has to run before the project can be opened.

Everything runs on the device. There is no server and no account, and nothing is
sent to us — there is no "us" to send it to. What the app _can_ reach is only
what you point it at, and all of it is optional: a model server and a document
reader, both at addresses you type into Settings; a job posting, fetched by that
reader when you add an application from a link, or loaded in the in-app browser
when you open one; and your other device over the local network during a
Transfer. With none of that configured it makes no network call at all.

Records are saved on the device and survive closing the app; a
first launch asks whether to start from the same twelve applications, timeline,
vault and profile the web prototype ships with, or from nothing. Settings is
where you change your mind later.

---

## Building it

`android/` and `ios/` are real, committed native projects. Open `android/` in
Android Studio or `ios/jojo.xcworkspace` in Xcode and build them the way you
would build any other app. Nothing about the build goes through Expo Go, EAS, or
a dev server.

**What you need**

| For     | Install                                                                 |
| ------- | ----------------------------------------------------------------------- |
| Both    | Node 22.22+ (the floor the root `package.json` declares)                |
| Android | Android SDK platform 36, build-tools 36 (the JDK is pinned — see below) |
| iOS     | Xcode 15+ with an iOS 16.4 SDK, and CocoaPods                           |

```bash
cd mobile
npm install

# Android needs to know where the SDK is. `android/local.properties` is not
# committed, so set this once on a fresh clone or Gradle stops with
# "SDK location not found".
export ANDROID_HOME="$HOME/Library/Android/sdk"

# Android — a signed, installable APK with the JS bundled in
(cd android && ./gradlew assembleRelease)
# → android/app/build/outputs/apk/release/app-release.apk
adb install -r android/app/build/outputs/apk/release/app-release.apk

# iOS — resolve pods once, then build from Xcode or the command line
(cd ios && pod install)
(cd ios && xcodebuild -workspace jojo.xcworkspace -scheme jojo -configuration Release)
```

Each build line is in its own subshell so the block can be pasted whole — the
previous version left the shell inside `android/` and then looked for
`android/ios`.

`npm run android` and `npm run ios` do the same build and then install and
launch it with Metro attached, which is usually what you want while developing.
They are `react-native run-android` / `run-ios`, thin wrappers around Gradle and
`xcodebuild` — not a different build path.

| Script                            | Does                                                            |
| --------------------------------- | --------------------------------------------------------------- |
| `npm run android` / `npm run ios` | Native debug build, installed and launched, with Metro attached |
| `npm start`                       | Metro on its own, for reloading JS into an installed build      |
| `npm run typecheck`               | `tsc --noEmit` — the check that actually matters                |
| `npm run lint`                    | oxlint, same plugins and rules as `web/` plus no-unused-vars    |
| `npm run format` / `format:check` | Prettier, configured to match `web/`                            |
| `npm run make-app-icons`          | Redraws both launcher icons from the favicon — see below        |

Before committing, run `./gate.sh` from the repo root: it type-checks, lints, tests and checks the
formatting of all three workspaces. `npm run format` fixes what the format check reports.

### The release APK is signed with the debug key

`assembleRelease` is configured — by React Native's own template — to sign with
`android/app/debug.keystore`. That is fine for putting a build on your own
phone and **not** fine for distribution: everyone who builds this repo produces
an APK with the same key. Before shipping anywhere real, generate a keystore and
point the `release` signing config at it.

### The JDK is pinned, so `JAVA_HOME` does not matter

Gradle 8.14.3 and **Java 17** are the pairing React Native 0.81 ships and tests
against. The build used to take whatever JVM launched it, and both
JVMs commonly present on a Mac are wrong:

| JVM in `JAVA_HOME`                     | What you got                                                          |
| -------------------------------------- | --------------------------------------------------------------------- |
| Java 11 (a common system default)      | `Android Gradle plugin requires Java 17 to run.`                      |
| Java 25 (Android Studio's bundled JBR) | `Error resolving plugin [id: 'com.facebook.react.settings'] > 25.0.2` |

The second is the nastier one: Gradle 8.14.3 does not know Java 25, and the
error it produces names neither Java nor anything a reader would recognise as a
version number.

Both are fixed by pinning the daemon rather than by asking everyone to export
the right `JAVA_HOME`:

- **`android/gradle/gradle-daemon-jvm.properties`** requires Java 17 for the
  Gradle daemon. Generated by `./gradlew updateDaemonJvm --jvm-version=17`; do
  not hand-edit it.
- **`org.gradle.toolchains.foojay-resolver-convention`** in `settings.gradle`
  lets Gradle download a JDK 17 if the machine has none, so a fresh clone builds
  without installing anything first.

The launcher JVM is then irrelevant — `./gradlew --version` will report Java 11
as the launcher and `Compatible with Java 17 ... (from
gradle/gradle-daemon-jvm.properties)` as the daemon, and the build is the
daemon's. Verified building `assembleRelease` with `JAVA_HOME` unset, and with
it pointed at Android Studio's JBR 25.

Both of those live in `settings.gradle` and `android/gradle/`, which used to be
regenerable files and are now hand-maintained ones. Nothing rewrites them any
more, which is the point — but it also means nothing puts them back.

### The native projects are the source, not an output

`android/` and `ios/` were generated once, long ago, by `expo prebuild`. They are
now ordinary hand-maintained native projects: there is no `app.json`, no config
plugin, and nothing that regenerates them. A native change goes in the native
file, gets committed, and gets reviewed as a diff like any other.

What that buys is reviewability — every line in those directories is one somebody
chose. What it costs is that a few things are now nobody's job but yours, and
none of them announces itself:

| Now hand-maintained     | Was                                                                                                                                                                                                      |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AndroidManifest.xml`   | Permissions, `<queries>`, the `jojo://` filter and `enableOnBackInvokedCallback` were prebuild-injected. Adding a native module that needs a permission is now something you have to notice.             |
| `Info.plist`            | Same, plus the URL types and `RCTRootViewBackgroundColor`.                                                                                                                                               |
| Splash resources        | Five `splashscreen_logo` drawables, generated from `assets/splash-icon.png`. That PNG is still the human source; regenerating from it is manual. The launcher icons no longer work this way — see below. |
| Font linking            | `expo-font` loaded five TTFs at runtime. They are build-time assets now — see `docs/mobile-fonts.md`, because the filenames are load-bearing on both platforms.                                          |
| `PrivacyInfo.xcprivacy` | Synthesised at `pod install`. It is a committed file now; `use_react_native!` merges pod-required reasons into it rather than replacing it.                                                              |
| The SDK floors          | `expo-build-properties`. See **Platform floor** below for where they live.                                                                                                                               |
| React Native upgrades   | `expo upgrade`. Now: diff the RN template by hand, every version, across two native projects.                                                                                                            |

### The launcher icons are drawn by a script, from the favicon

Both platforms shipped with the icon their template came with — React Native's
default on Android, an Expo-generated 1024 on iOS — so the home screen showed a
stranger's logo for an app whose browser tab, extension button and in-app mascot
are all the same robot.

`npm run make-app-icons` draws them from `scripts/jojo-mark.mjs` at the root of
the repo, which is the same file the browser extension's toolbar icons come from
and holds the favicon's own geometry. Run it by hand and commit the output; it is
deliberately not a Gradle or Xcode step, because a native build would then need
Node on the machine doing it to regenerate files that change roughly never. The
old Expo sources under `assets/` are gone — a second place the icon could be
edited is a second icon waiting to happen.

Android gets **two layers**, not finished icons: `ic_launcher_foreground` and
`ic_launcher_monochrome`, stacked by `mipmap-anydpi-v26/ic_launcher.xml` over
`@color/iconBackground`. Three things about that are worth knowing before
touching it:

- **The background is a colour, not five PNGs.** It is one flat `#171717` — the
  favicon's plate, not the app's near-black `#0a0a0a`, which reads as a hole
  rather than a plate against a wallpaper.
- **There are no legacy `ic_launcher.png` rasters,** and the first draft wrote
  them. `minSdkVersion 31` puts every device above the `-v26` qualifier, so
  nothing resolves `@mipmap/ic_launcher` to anything but the adaptive XML — which
  made them a second copy of the mark that nothing renders, and one nobody would
  notice going stale.
- **The mark is smaller than it looks like it should be.** A launcher crops the
  outer 18dp of the 108dp canvas, and on a round mask that leaves a 72dp circle,
  so the size is set by the ear's outer corner rather than by the robot's width.
  It sits on a 60dp circle. At the 68dp that "fits inside 72" works out to, the
  ears cleared the crop by 1.1dp and rendered visibly grazing the edge.

One rendering oddity, recorded so the next person does not go looking for a bug:
in the Pixel launcher's **dock**, jojo is drawn at about 80% size on a tinted disc
the launcher mixes from the icon's own colours. It is not the icon — the same
bitmap renders at exactly the diameter of Maps and Messages in the app drawer,
and correctly in Settings — and removing the legacy rasters, which was the first
suspect, did not change it.

iOS gets **one file**, `App-Icon-1024x1024@1x.png`, square and with no alpha
channel. Both halves are requirements rather than choices: iOS rounds the corners
itself, and App Store Connect rejects an icon that arrives carrying an alpha
channel at all.

### Expo is gone, and what replaced each piece

Expo was ten packages here, each an ordinary native module rather than a
workflow. They were replaced one at a time, each swap verified on a device
against a still-working build, so that a failure had one candidate cause instead
of two:

| Was                     | Is now                                                                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `expo`                  | `AppRegistry.registerComponent('main', …)` in `index.ts`                                                                                    |
| `@expo/vector-icons`    | `@react-native-vector-icons/feather`, the `/static` entry point                                                                             |
| `expo-font`             | Five TTFs in `android/app/src/main/assets/fonts/`, linked at build time; iOS references those same files and registers them in `UIAppFonts` |
| `expo-clipboard`        | `@react-native-clipboard/clipboard`                                                                                                         |
| `expo-status-bar`       | React Native's own `StatusBar`                                                                                                              |
| `expo-system-ui`        | The window background in `styles.xml`                                                                                                       |
| `expo-build-properties` | `buildscript { ext { … } }` in `android/build.gradle`                                                                                       |
| `expo-document-picker`  | `@react-native-documents/picker`, with `keepLocalCopy()`                                                                                    |
| `expo-file-system`      | `react-native-blob-util`, which brings its own `FileProvider`                                                                               |
| `expo-intent-launcher`  | `ReactNativeBlobUtil.android.actionViewIntent`                                                                                              |
| `expo-sharing`          | React Native's own `Share`                                                                                                                  |

Two things Expo was doing invisibly, that are now written down:

- **The bundler's workspace wiring.** Expo's Metro computed `watchFolders`,
  `nodeModulesPaths` and `serverRoot` from the root `workspaces` globs, which is
  how `@jojo/service` resolved for free. Bare Metro defaults to none of that.
  `metro.config.js` says it explicitly now, and it also carries the `@/` alias
  shim that replaces the tsconfig-paths resolver `@expo/cli` used to wrap Metro
  with.
- **Runtime globals.** `Expo.fx` installed a spec-compliant `URL` and a
  `structuredClone` before any app code ran. `src/lib/polyfills.ts` is where
  that happens now — see the caveat further down, because the `URL` one is not
  a missing global but a wrong one.

`expo-font` is no longer in `node_modules` either. It used to be:
`@react-native-vector-icons/common` declares it as an optional peer and npm 7+
installs optional peers regardless of whether anything wants them. The root
`.npmrc` now sets `legacy-peer-deps=true`, which stops that and took the last
forty-odd Expo packages out of the workspace with it — they were arriving
through `@react-three/fiber`, a **web** dependency, which is exactly the kind of
coupling this app should not have.

The stub in `metro.config.js` stays, and is now load-bearing rather than
tidying: the import edge is still in the icon package's source, and an
unresolvable `require` is a build error rather than a missing feature. That file
explains it at length.

### Platform floor

**Android 12 (API 31)** and **iOS 16.4**, compiled against Android SDK 36.
Anything older is out of support; do not spend time testing on it.

The Android floor lives in the `buildscript { ext { … } }` block at the top of
`android/build.gradle` and nowhere else. It used to be three lines in
`gradle.properties` that the `expo-root-project` plugin read into
`rootProject.ext`; deleting that plugin without writing the block by hand would
have dropped the floor to React Native's default with no error anywhere. The iOS
floor is `platform :ios, '16.4'` in the Podfile, hardcoded rather than
`min_ios_version_supported`, which is 15.1 — plus `IPHONEOS_DEPLOYMENT_TARGET`
in the pbxproj, on both the target's configurations _and_ the project's. The
project-level pair still read 15.1 after the ejection: the app built at 16.4
anyway, because the one target overrides them, so a second target would have
inherited a floor below the supported one with no error. They are 16.4 now.
Nothing enforces any of this.

### iOS is built but unproven

Everything under `ios/` was written against the React Native 0.81 template. It
has since been compiled: pods resolve, and a debug build runs in the simulator.
Neither the pods nor the build products are committed — `mobile/.gitignore`
excludes `ios/Pods/` and `ios/build/` — so a fresh clone still starts from
`pod install`, and this section used to say, wrongly, that none of it had ever
happened.

What is still true is the important half: **nothing here has run on a device, no
Share Extension exists, and no release build has been signed or archived.** A
simulator build proves the project compiles and links. It does not prove the
camera works, that the local-network prompt appears with the right wording, or
that Transfer can bind a socket — which are exactly the features iOS gates
behind entitlements and purpose strings the simulator does not enforce.

Since Q365 one journey HAS run, on a simulator and in CI: `ios/jojoUITests/
RemindersUITests.swift` takes a fresh install through first run, the system's
notification question, two reminders made in the app's form, and iOS showing
each at its minute — tapped with jojo in the background and with jojo not
running. CI's `ios-compile` job runs it on a wiped simulator. Building on Xcode 27
needed two fixes in this project, both pinned by `src/lib/ios-project.test.ts`:
every pod raised to the 16.4 floor (Xcode 27 refuses targets below 15), and the
Firebase config copied into the app before Firebase's phases read it.

The first person with a Mac and Xcode should expect to spend real time here, and
should start with `cd ios && pod install` — that step is not optional in a new
way: `react_native_post_install` is what writes `REACT_NATIVE_PATH` into the
project, and the **Bundle React Native code and images** phase reads it.

### Android and iOS: one logic layer, platform files at the edge

Both phones run the same JavaScript for everything that decides anything — the
service layer, `src/lib`, the screens. Where a phone needs its own code, it is
a **platform file**: `x.android.ts` beside `x.ios.ts` beside a base `x.ts`. Metro
builds each phone's own file in place of the base, so a feature that does not
apply to a phone is not switched off at run time on it; it is never compiled
into that app. Reminder notifications (Q364/Q365) are the worked example:

| Layer                                                                 | Android                                                              | iOS                                                |
| --------------------------------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------- |
| What to notify, when (`service/kg/core/reminder-plan.ts`)             | shared                                                               | shared                                             |
| When to ask, what Settings says (`src/lib/reminder-notifications.ts`) | shared                                                               | shared                                             |
| Device port (`src/lib/reminder-device.*.ts`)                          | `.android.ts` — AlarmManager module, POST_NOTIFICATIONS, exact times | `.ios.ts` — UNUserNotificationCenter module        |
| Native (`android/…/reminders/`, `ios/jojo/Reminders/`)                | Kotlin: one chained alarm, boot/zone receivers                       | Swift: iOS holds the schedule, floating local time |
| "Exact times" row (`src/components/settings/ExactTimesRow.*`)         | `.android.tsx`                                                       | not built (base renders nothing)                   |
| Cold-start tap address (`src/lib/notification-launch.*`)              | not needed (a view intent)                                           | `.ios.ts`                                          |

The rules, and where they are enforced:

- A platform file has a base, exports the same names, and is never imported by
  its platform name — `src/lib/platform-files.test.ts`.
- No `*.android.*` file of ours is in the iOS bundle and no `*.ios.*` in the
  Android one, a platform file replaces its base, and every other module is in
  both bundles or neither — `npm run check:platforms`
  (`scripts/platform-bundles.mjs`), in `gate.sh` and CI's gate job. It reads the
  release bundles' source maps, so it measures what ships.
- The Swift compiles and the reminders work — CI's `ios-compile` job, an
  unsigned Release build for the simulator that runs `RemindersUITests`: always
  on main and tags, and on a pull request that changes native iOS code. The
  signed `ios` job still runs only on a tag, and needs it.

Prefer a platform file to `Platform.OS` for anything one phone has and the other
does not. `Platform.OS` is right for a value that differs (a scroll physics
flag, a style); it is wrong for a feature, because both apps then carry it.

---

## The store is `@jojo/service`, imported

`src/kg/` holds **two files** — `storage/rn-driver.ts` and its test. Everything
else the graph needs is `@jojo/service`, the workspace package both apps depend
on, and `service/scripts/check-no-copies.mjs` fails the build if a third file
appears in this directory.

It was not always. This app carried a copy of the whole layer — 59 files taken
from `web/src/kg` without a line changed, which compiled here on the first try
bar three imports because nothing under `core`, `repo`, `tools` or `react`
touches a browser API. By the time the copy was deleted it had drifted from the
original by 813 substantive lines, in 79 of its 81 files. That is the argument
the package exists on, and this README described the copy as the end state for
long enough to be worth saying plainly.

Three adapters are the entire cost of running the shared layer here:

| File                      | What it supplies                                                             |
| ------------------------- | ---------------------------------------------------------------------------- |
| `kg/storage/rn-driver.ts` | Persistence. Wraps the memory driver and mirrors it to AsyncStorage.         |
| `lib/host.ts`             | `AppState` for suspend/resume, so a backgrounded app flushes its queue.      |
| `lib/store.tsx`           | The composition root — the one place a driver, a host and a clock are named. |

`lib/store-context.ts` is a 32-line shim that re-exports seven hooks from
`@jojo/service/react/*`. It could be, because the 962-line reducer it replaced
had been written against the same hook surface — `all`, `byId`, `add`, `update`,
`remove`, `setStage`, name for name — so **not one screen changed**.

### What changed for the user

**Records survive.** A restart was the reset button; it is not any more. Verified
by ticking a reminder off, killing the process, and reopening to find it still
ticked.

**The clock is real.** `TODAY` was `'2026-10-12'` in the fixtures, and sixty call
sites imported it. It now lives in `lib/today.ts` and reads the device, with the
seed's authored dates shifted by a whole number of days at seed time — so a
record created on Tuesday says "today" rather than being measured against an
October that never moves.

**Every write goes through a named tool** (`application.stage.set`,
`vault.file.move`, …) with a before-image, which is what makes undo and the
journal real rather than per-screen bookkeeping.

### Two things this makes possible, not yet built

The audit log and its undo-the-newest were once impossible here, because this app
had no journal. It has one — `repo/journal.ts` is in the package — so the
Settings panel web has is a UI job rather than an architectural one. Same for the
first-run "demo or empty" choice: `boot()` reports `first-run` and takes a
`dataSet`, and nothing reads it yet.

Redo has one door here. `runtime.redo()` is reached only through the host's undo
channel, `lib/host.ts` returns nothing there on purpose (there is no ⌘Z on a
phone), and no toast offers a Redo. The change log in Settings does: every row
has its own Undo, which becomes Redo once that change is taken back
(`service/kg/repo/journal-log.ts`, the same as the web).

### Two caveats worth stating

`lib/polyfills.ts` supplies two browser globals, and is imported before anything
in `@jojo/service` evaluates. `structuredClone` is simply absent from Hermes, and
the storage layer clones every row through it — a guarded JSON round-trip covers
it. `URL` is the harder one: React Native ships a regex-based implementation that
**never throws**, and the posting parser's validation is built entirely on the
throw, so `react-native-url-polyfill/auto` replaces it outright. Neither is
visible to any test in this repo, because vitest runs on Node where both already
exist and are correct.

The graph layer's **tests run once, in `service/`**, over the same source this
app imports. What runs here is what only exists here: `lib/fit.ts`,
`lib/documents.ts`, `lib/vault-empty.ts`, and `kg/storage/rn-driver.ts` — the
last through the shared `Driver` contract plus the round trip the contract cannot
express, because it needs two driver instances over one store.

---

## What is shared with the web app, and what is not

**Imported from `@jojo/service`** — the graph, the fixtures, and every rule
neither platform owns, which is why the two apps cannot disagree about a date, a
rate or a stage:

```
core/    model · dates · calendar · statistics · frequency · timeline-view
         files · parse-posting · address · project
react/   use-applications · use-timeline · use-vault · use-scout · use-profile
         use-admin · use-keywords · use-priority · kg · toast · undo · status
repo/    boot · repository (through `boot`, not directly)
storage/ driver · memory-driver · idb-errors · driver-conformance
data/    seed · timeline · vault · scout · profile · labels · statistics
tools/   support (the deadline sentinel and its urgency thresholds)
```

`core/statistics.ts` in particular is why the funnel here and the funnel on the
web report the same numbers: both count the same records with the same
`reachedOf` test rather than each deriving its own.

### Drift, stated plainly

`src/data/` is gone and `src/kg/` holds only the driver — `check-no-copies.mjs`
forbids both from growing back. What is left in `src/lib` that also exists on the
web is a set of **near-twins, not copies**: `ids.ts`, `host.ts`, `today.ts` and
`labels.tsx` each answer the same question with the same rules against a
different platform. `check-no-copies.mjs` catches whole-file identity only and
says so, so a file that is 90% shared and 10% edited is a fork it cannot see —
which is how `priority.ts`, `files.ts`, `timeline-visuals.ts`, `deadline.ts` and
`draft-from.ts` each came to hold a second copy of a rule that had already moved
into the package. Those five are repointed; the guard did not find them and would
not have.

Two divergences are deliberate and should survive any change:

- `data/seed.ts` carried a Tailwind class per stage (`dot: 'bg-stage-draft'`).
  There are no class names on this platform, so stage colour is a palette lookup
  and `STAGE_LABEL` moved into the package. (That file is gone: the stage
  vocabulary is `@jojo/service/core/model`, and web keeps its classes in its own
  `lib/stage-visuals.ts`.)
- The priority deck's actions carry a record id where the web's carry a route
  string. That is the one field `@jojo/service/react/use-priority` takes as an
  argument, for exactly this reason.
- `lib/graph.ts` is a smaller model than the web's, laid out by type rather than
  by a force simulation — see below.

**Written for this platform:**

```
src/theme/        the design tokens from web/src/index.css, as objects
src/components/   the UI kit — Panel, Chip, Button, Field, Segment, Sheet, Menu…
src/screens/      one file per screen; the Vault is a folder, one per tool
src/sheets/       the three create/edit forms, plus the stage transition
src/navigation/   bottom tabs + a native stack
```

---

## The shape of the app

```
Tabs        Today · Applications · Calendar · Vault · More
Stack       Application detail · Search · Job scout · Statistics · Graph
            Transfer · My profile · Assistant · Settings · How to use
Sheets      New/edit application · New/edit reminder or event · Draft a message
            Stage transition · Confirm · every overflow menu and picker
```

Five tabs is the ceiling on a phone and the four besides More are what a job
search touches daily. Job scout and Statistics move under More with the account
pages — the class of destination you visit occasionally rather than as part of
the work, which is where the web sidebar puts them too (its top bar, not its
nav rail).

Every tab badge counts something visible on the screen it points at: flagged
applications, the next seven days, reminders past their date, matches nobody has
promoted yet.

---

## What changed for touch, and why

The web prototype is pointer-first in four places. None of them survives a
phone unaltered, and in each case the mobile answer is a control the web app
already offers rather than a new idea:

| Web                                   | Mobile                                      | Why                                                                                                                                                                                  |
| ------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Drag a card between board columns     | Long-press, then drag — plus the stage menu | See below. The drag is real; the menu stays because a drag is unavailable to a screen reader.                                                                                        |
| Drag a chip onto another calendar day | Reschedule from the day list                | Landing a 4px drop target on a 44pt cell is not a gesture a thumb can aim.                                                                                                           |
| `⌘K` command palette                  | A Search screen behind the header           | Same haystack — applications, dates, the vault, the scout — reached by a button rather than a chord.                                                                                 |
| Centred modal dialogs                 | Bottom sheets                               | The thumb is at the bottom, and a form holding a keyboard needs the room above it rather than around it.                                                                             |
| Tooltips on disabled controls         | A line under the button                     | There is no hover, so the reason a control is dead has to be rendered. `Button` takes a `blocker` and renders it; a disabled button with no reason is not reachable through the API. |

Two things the phone gets that the web version does not need: every tap target
is drawn at 44pt rather than reaching it with invisible catch areas, and the
type scale is one step up throughout — the ratios are unchanged, so the
hierarchy reads identically, but 13px table rows are not a thing you hold in
your hand.

### Dragging a board card

A drag inside a horizontal scroller is two gestures competing for one finger.
The long press is what separates them: hold a card still for 220ms and the board
takes the touch; move before that and the scroller keeps it. So a flick still
scrolls the board and never picks a card up by accident.

Three consequences, all load-bearing:

- The **page** scroller is frozen while a card is in the air. Otherwise the
  board slides out from under the drag and the floating card, positioned against
  the board's measured origin, parts company with the finger.
- Near either edge the board **scrolls itself**, on the UI thread. A column four
  to the right is otherwise unreachable without letting go.
- The drop calls the same `onMoveStage` the stage menu calls — so a dragged move
  gets the same confirmation sheet where the target stage needs details, and the
  same undo toast. A drag is a new way to ask for a move, not a second
  implementation of one.

The stage menu stays on every card. Drag is an addition, not a replacement: it
is unavailable to anyone driving the app with a switch or a screen reader, and
removing the menu would have taken the feature away from them to save a tap for
everyone else.

### Rotation

The app is unlocked in both orientations and the activity handles the config
change rather than restarting. `src/lib/use-layout.ts` is the only place that
reads the current size, and it reads it with `useWindowDimensions` —
`Dimensions.get` answers with whatever was true at module-evaluation time and is
the classic way a rotated app draws a portrait layout on a landscape screen.
Nothing in this codebase may call it.

Turning the phone changes two things. The notch moves to the side, so the safe
area insets fold into the horizontal gutter. And lines get too long to read past
~720dp, so the extra width is absorbed into the gutters rather than into longer
lines — content stays centred and every percentage- and flex-based layout inside
it keeps working untouched. Sheets stop pretending to be sheets in landscape,
where there is too little height for one, and become centred cards.

### Tablets

There are two layouts, and the switch is at **900dp**:

| Width                                             | Layout                                  |
| ------------------------------------------------- | --------------------------------------- |
| < 900dp — phones either way, tablets held upright | One column, capped at 720dp and centred |
| ≥ 900dp — a tablet on its side                    | **Two columns**, capped at 1200dp       |

900dp is chosen so a phone in landscape (~850dp) and a 10" tablet upright
(~800dp) both stay on the phone layout, which is right: neither has the width to
run two useful columns.

The second column is **opt-in per screen**, via `<Columns>` in
`components/ui/Screen.tsx`. That is not laziness — "the children of this screen"
and "the panels of this screen" are different sets. Applications leads with a
toolbar, a search field and a row of filters before its list, and cutting that
lot down the middle would put the search box beside the results. Six screens are
genuinely a stack of independent panels and opt in: Today, More, Settings,
Statistics, Profile, How to use.

The split alternates — index 0, 2, 4 left; 1, 3, 5 right — rather than measuring
and balancing. Real balancing needs heights, heights need a layout pass, and a
layout pass means the columns visibly reshuffle after first paint. On a stack of
panels of roughly similar size, alternating lands close enough.

Everything else gets the width for free by way of the raised cap: the calendar
grid draws 1200dp-wide cells, and the board shows nearly five stage columns
instead of under three.

---

## Journey parity with the web app

Audited screen by screen against `web/` on 2026-08-11. Every destination the web
app has, this has: the same five tab-bar screens, the same five Vault tools, the
same stack behind More, the same dashboard panels, the same application-detail
sections, and the same per-page option switches.

Four journeys the web app had and this did not, now closed:

| Journey                      | What was missing                                                                                                                            |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| **Go to a screen by name**   | The ⌘K palette ends with a "Go to" group. Search had records but no destinations, so typing "statistics" found nothing.                     |
| **Open a document**          | Tapping a file went straight into the edit form — there was no way to _look at_ one. Now a viewer, with editing beside it.                  |
| **Ask the graph a question** | Only the fixed examples. Now a pattern builder — kind, has/missing, which link, other end — the same four parts the web builder has.        |
| **The guide is four pages**  | One screen against the web's overview / screens / graph / built-with. Now the same four, behind a segmented control rather than a nav rail. |

Two the web app has that this does not:

- **The PDF editor.** Under the web Vault's Tools tab, beside the calculator:
  merging documents, reordering and turning pages, highlighting text and pinning
  comments. It is web-only because of what it is built on — `pdf.js` draws a
  page into a `<canvas>` and lays selectable DOM text over it, and React Native
  has neither. The operations themselves (`web/src/lib/pdf/`) are ordinary
  TypeScript and would port; the renderer is the whole of the difference, and
  replacing it means a native PDF view per platform rather than a shared one.
  Not a gap anybody has asked to close: the phone is where a posting is read,
  and the desktop is where the application is assembled.

- **Storage diagnostics.** They report on _browser_ storage — quota, what was
  recovered from a failed open, what was pruned. This app persists too, into
  AsyncStorage by way of `kg/storage/rn-driver.ts`, but the questions are not
  the same ones: there is no quota API to ask and no eviction to report. The
  Runtime panel under More says what there is to say instead.

The audit log used to be listed here as a deliberate gap, on the grounds that
this app's store was "a reducer with no journal". Both halves stopped being true
when mobile moved onto `@jojo/service`: it is the same repository the web app
uses, journal and all, and `Settings` renders the same panel.

And one difference of shape rather than coverage: the web app drags calendar
chips between days. That is still a stage menu and a date picker here, for the
reason in the table above — a 4px drop target on a 44pt cell is not a gesture a
thumb can aim. The board's drag exists because a 250pt column is.

---

### Sharing into jojo, and links out of it

A job found in the browser reaches this app through the share sheet: jojo
registers `ACTION_SEND` for `text/plain`, and `MainActivity` rewrites the intent
into `jojo://applications?shared=…` before React starts. Everything after that is
JavaScript — the linking config in `src/navigation/linking.ts` turns it into a
route parameter and the Applications screen opens the create sheet on it.

The rewrite is what avoids a native module. `EXTRA_TEXT` is not something React
Native's `Linking` exposes, and the usual answer is a bridge or a third-party
package; converting the share into the deep link the app already understands
needs neither.

`draftFromShare` rather than `draftFromUrl` parses what arrives, and the
difference is not cosmetic: Chrome shares the page **title and the URL together**,
and the URL parser handed that pair finds no link, falls through to the text
parser, and files the job under an employer named after the entire share. That is
what the first build of this did.

The `jojo://` scheme itself now resolves — every tab, every stack screen, and
`jojo://application/<slug-or-id>` for one record. It had been declared in both
native projects since they were generated and listened to by nothing, which is
worse than not claiming it: a link that silently does nothing reads as a broken
app rather than a missing feature.

**iOS gets the deep links and not the share sheet.** Receiving a share there
needs a Share Extension, which is a second Xcode target with its own bundle id,
entitlements and app group. The old reason given here — that the repo had never
built for iOS — no longer holds (see **iOS is built but unproven**). The reason
that does hold is narrower: a Share Extension cannot be verified in a simulator,
because the share sheet it registers with is a device behaviour. It stays an
honest gap until somebody has a device to test it on, not because it cannot be
written.

---

## What is honest about being unfinished

Three things that used to be listed here are no longer placeholders, and the
copy on every screen that claimed otherwise has been corrected:

- **The assistant answers, and acts.** Point it at any OpenAI-compatible server
  in Settings — Ollama, LM Studio, vLLM, one tap each — and it becomes a
  threaded, agentic chat: the model is handed the app's own tools and can read
  and write records to answer you, every call it makes is listed in the reply as
  it happens, and each thread is saved on this device and can be filed under an
  application. Without a server it still falls back to the five worked examples,
  still badged. A failed request says what failed; it never substitutes a canned
  answer for a real one silently.
- **The scout scores.** Fit percentages are computed on the device against the
  match terms, target roles and regions on your profile, weighted in that order,
  and every row says what it matched on. A profile with nothing in it produces
  "not scored" rather than a confident number over nothing.
- **Documents are real files.** Choosing one copies it into the app's own
  storage and the record keeps the path, so a row opens in whatever handles the
  type. Nothing reads what is inside it. Typing a record by hand still works and
  is not a lesser path — a document on a laptop is a real thing to track, and the
  viewer tells the two kinds apart rather than treating one as a broken version
  of the other.

What is still honestly absent:

- **Nothing here notifies you.** The app has no local notifications, so a
  deadline reaches you only when you open it. The Calendar's export is the
  answer that exists today: it writes every date — the timeline and each offer's
  respond-by — as an `.ics` with a reminder on each, and hands it to whatever
  opens a calendar file on this phone, so the alert comes from the calendar you
  already carry. It is a copy taken now, so it needs re-exporting when the dates
  change. Real notifications would remove that step and are not built.
- **The scout finds nothing on its own.** It scores what is in front of it;
  nothing goes out and crawls a board, so the feed holds only what you put in it.
- **The localhost bridge is not built.** It was designed and then deleted, and
  there is no `server/` directory any more (`docs/NO-SERVER.md` says why).
  Nothing tries to reach it.
- **Transfer works both ways between this phone and a computer** on the same
  local network. The phone always listens and the computer connects, because a
  browser cannot accept an inbound connection; to send, the computer pulls the
  phone's backup and restores it behind the same confirmation as a backup file.
  Receiving has run on a device; sending (the pull) is tested below the socket
  but has not yet run on a device.

The graph is a smaller model than the web's: the same node types and
relationships, laid out by type rather than by a force simulation. The visual
query builder is here now, alongside the six canned questions. A force solver on
a 390pt canvas with 120 nodes settles into a hairball.

---

## Where the rules live

The point of the layout is that a rule exists once. If you find yourself about
to write one of these a second time, it is already here:

| Module                            | The rule it owns                                                                |
| --------------------------------- | ------------------------------------------------------------------------------- |
| `theme/tokens.ts`                 | Every colour, size and radius. The single source of design truth.               |
| `lib/marks.ts`                    | The colour law — red is past due, amber is inside 48 hours, done outranks both. |
| `lib/use-item-actions.ts`         | Every write a dated row can make, and the undo toast each one owes.             |
| `lib/urls.ts`                     | The three readings of a URL: openable, host only, path included.                |
| `lib/search.ts`                   | Accent-folded matching, so "Andre" finds "André".                               |
| `lib/text.ts`                     | `plural`, `listJoin`, `sentence` — the prose helpers.                           |
| `lib/create-actions.ts`           | What can be created, read by both the + menu and Search.                        |
| `service/kg/core/stage-policy.ts` | Whether a stage move has anything to ask about (shared with the web).           |
| `components/common/recordMenu.ts` | The row-menu order: Edit · Duplicate · Move to · Delete.                        |
| `components/common/ItemMenus.tsx` | The snooze and overflow sheets every dated row uses.                            |
| `theme/styles.ts`                 | The style fragments that are genuinely cross-cutting.                           |
| `lib/use-layout.ts`               | How wide the app is right now, and the only module allowed to ask.              |
| `components/ui/Screen.tsx`        | The page frame, its gutters, and `<Columns>` for tablets.                       |
| `screens/applications/Board.tsx`  | The stage board and its long-press drag.                                        |

Providers follow the web's split: `*-context.ts` holds the context and its
hooks, `*.tsx` holds the provider. A module that exports both a component and a
hook loses Fast Refresh for everything importing it, which `npm run lint`
enforces.

`theme/styles.ts` is the one worth policing. Its whole reason to exist is that
`{ flex: 1, minWidth: 0 }` was being retyped in every file, and it had drifted
back: twenty-five local styles were byte-identical to `s.fill`, `s.row`,
`s.chipRow` or `s.struck` and have been folded back into them. Before adding a
style, check whether it is already one of the six fragments there.

## Conventions

**`src/theme/tokens.ts` is the single source of design truth**, the way
`web/src/index.css` is over there. The two palettes are the same hex values,
measured for WCAG contrast on the surfaces they land on and validated for
colour-blind separation across the six pipeline stages. Retheming means editing
those two blocks and nothing else.

**Colour law**, unchanged from the web app: red means past due and nothing else,
amber means inside 48 hours and nothing else. Everything further out is neutral
however important it is. Chart series live in their own namespace so a red
segment is never ambiguous between "overdue" and "series 4", and the loud
coloured pills belong to the user's own keywords.

**Undo over confirmation.** Anything the store can restore raises an undo toast;
only the three writes the reducer cannot walk back — clear, reseed, and deleting
an application — get a confirmation sheet, and deleting gets both because the
two guards catch different mistakes.

**Never invent a number.** A count that cannot be derived is not rendered. Panels
with nothing to show say what would fill them and leave something to press.
