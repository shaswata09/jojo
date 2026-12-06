package dev.jojo.tracker

import android.content.Intent
import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.StaleObjectException
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import com.facebook.react.ReactApplication
import dev.jojo.tracker.reminders.Notice
import dev.jojo.tracker.reminders.ReminderReceiver
import dev.jojo.tracker.reminders.ReminderSchedule
import java.util.regex.Pattern
import org.junit.Assert.assertNotNull
import org.junit.Before
import org.junit.FixMethodOrder
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.MethodSorters

/**
 * What has to be true of the phone app on a real device, checked on one.
 *
 * ## Why these tests exist at all
 *
 * The Vitest suites cover the logic and cannot cover the thing most likely to
 * break: whether the app STARTS. React Native fails at launch for reasons no
 * unit test can see — a missing JS bundle, a native module that did not link, a
 * Hermes mismatch, a permission the manifest stopped declaring. Every one of
 * those ships green and opens to a blank screen or a red box.
 *
 * The release build is the one under test, deliberately. It is the artifact CI
 * publishes, it is the only variant with the JS bundle embedded, and it is the
 * variant whose manifest differs from debug's — which is exactly where the
 * cleartext and permission defects lived.
 *
 * ## Why UI Automator and not Espresso
 *
 * React Native renders the whole app into one host view. There are no widget ids
 * for Espresso to match, so it can assert almost nothing. UI Automator matches
 * on what is actually on screen — text and content descriptions — which is what
 * a person sees and what TalkBack reads. A test that fails here is a test that
 * failed for a user.
 *
 * ## Ordering
 *
 * `MethodSorters.NAME_ASCENDING` and numbered names, because these share one
 * app process and one store: `t1` establishes that the app launched and gets
 * past first-run, and everything after it depends on that having happened. The
 * alternative — a fresh process per test — costs React Native's entire startup
 * each time for isolation this suite does not need.
 *
 * ## The journeys (t6 to t9)
 *
 * The first five tests establish that the app starts and its screens draw. None
 * of them typed into a field or checked a stored record, so a release build in
 * which saving an application failed, or in which records were gone after a
 * restart, passed all five (test-coverage review, 2026-11-29). `t6` to `t9` are
 * one person's first day, in order, on the same record: add an application,
 * move its stage and undo, delete it and undo, and find it again after the
 * JavaScript side of the app has been restarted. They depend on each other on
 * purpose — each starts from the state the last one left — and all four assert
 * on the row's own accessible name ("Stage of … : Draft. Change stage"), which
 * is what TalkBack reads and what a renamed stage or a lost write changes.
 */
@RunWith(AndroidJUnit4::class)
@FixMethodOrder(MethodSorters.NAME_ASCENDING)
class JojoUiTest {

  private lateinit var device: UiDevice

  /** Generous: a cold React Native start on a Test Lab device is not quick. */
  private val launchTimeout = 60_000L
  private val settleTimeout = 15_000L

  @Before
  fun setUp() {
    device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
  }

  /** Bring the app up from wherever the previous test left it. */
  private fun launch(uri: String? = null) {
    val context = InstrumentationRegistry.getInstrumentation().targetContext
    val intent =
      if (uri == null) {
        requireNotNull(context.packageManager.getLaunchIntentForPackage(PACKAGE)) {
          "No launch intent for $PACKAGE — the manifest has no LAUNCHER activity."
        }
      } else {
        Intent(Intent.ACTION_VIEW, Uri.parse(uri)).setPackage(PACKAGE)
      }
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(intent)
    check(
      "jojo did not come to the foreground within ${launchTimeout / 1000}s.",
      device.wait(Until.hasObject(By.pkg(PACKAGE).depth(0)), launchTimeout),
    )
  }

  /**
   * What jojo has on screen, as the names TalkBack would read: the part of a
   * failure message that says what was there instead of what was expected.
   */
  private fun onScreen(): String =
    device
      .findObjects(By.pkg(PACKAGE))
      .flatMap {
        // A node replaced while this reads it is skipped, not allowed to hide
        // the failure being reported.
        try {
          listOfNotNull(it.contentDescription, it.text)
        } catch (_: StaleObjectException) {
          emptyList()
        }
      }
      .map { it.trim() }
      .filter { it.isNotEmpty() && it.length > 1 }
      .distinct()
      .take(40)
      .joinToString(" | ")
      .ifEmpty { "nothing from jojo (foreground: ${device.currentPackageName})" }

  /** `assertTrue`, with what was on screen when it failed. */
  private fun check(message: String, ok: Boolean) {
    if (!ok) throw AssertionError("$message\nOn screen: ${onScreen()}")
  }

  /** Wait for a thing to appear, returning whether it did. */
  private fun appears(selector: BySelector, timeout: Long = settleTimeout): Boolean =
    device.wait(Until.hasObject(selector), timeout)

  /**
   * Get past first run, if this device has never opened jojo.
   *
   * Written as "answer whatever is in the way" rather than as a scripted walk
   * through the exact sequence: the store persists across tests in one process,
   * so only the first test that runs ever sees onboarding, and a test that
   * asserted the sequence would fail for every subsequent run on a warm device.
   *
   * It presses BUTTONS, found by the name TalkBack reads. It used to look for
   * text containing "Explore" or "Skip", and the first match for that is the
   * card's heading, which is not pressable — so the sheet was tapped six times
   * and never answered, and every later test ran with it still open. "Start
   * empty" rather than the demo records: the journeys below add their own
   * application and must be able to tell it from twelve that were already there.
   */
  private fun dismissFirstRun() {
    val ways = listOf("Start empty", "Skip for now", "Not now", "Save choices")
    val anyWay = By.clazz(BUTTON).desc(Pattern.compile(ways.joinToString("|")))
    repeat(10) {
      // Give a sheet that is still sliding in the chance to arrive.
      if (!device.wait(Until.hasObject(anyWay), 1_500)) return
      // The first of them on screen, looked up fresh at the moment of the press.
      val way = ways.firstOrNull { device.hasObject(By.clazz(BUTTON).desc(it)) } ?: return
      press(By.clazz(BUTTON).desc(way), "the first-run '$way' button")
    }
  }

  /**
   * Acts on what `selector` finds NOW, looking it up again if the screen redraws
   * it in between.
   *
   * A `UiObject2` is a handle on one accessibility node, and React Native
   * replaces nodes freely: a sheet finishing its slide, a list re-rendering, a
   * toast arriving. On CI's emulator the first-run sheet redrew between finding
   * "Start empty" and clicking it, and the click threw `StaleObjectException`
   * (the v0.1.0 release run). So nothing here holds a handle across a wait: every
   * action finds its target and uses it in one step, and a stale handle means
   * "find it again", up to five times.
   */
  private fun <T> fresh(what: String, selector: BySelector, act: (UiObject2) -> T): T {
    repeat(5) {
      val target = device.wait(Until.findObject(selector), settleTimeout)
      check("There is no $what on screen.", target != null)
      try {
        return act(target!!)
      } catch (_: StaleObjectException) {
        device.waitForIdle(500)
      }
    }
    throw AssertionError("$what was redrawn under every attempt to use it.\nOn screen: ${onScreen()}")
  }

  /** Presses what `selector` finds, as a person would, and lets the screen settle. */
  private fun press(selector: BySelector, what: String = "the control asked for") {
    fresh(what, selector) { it.click() }
    device.waitForIdle(2_000)
  }

  /** Types into a field by setting its text, which raises no keyboard to cover the screen. */
  private fun fill(selector: BySelector, value: String, what: String) {
    fresh(what, selector) { it.text = value }
  }

  /** A thing a person can press, by the name TalkBack reads; fails naming it. */
  private fun button(name: String, timeout: Long = settleTimeout): BySelector {
    val selector = By.clazz(BUTTON).desc(name)
    check("There is no '$name' button on screen.", appears(selector, timeout))
    return selector
  }

  /** The same, for a name that carries an icon or a sentence around the words. */
  private fun buttonMatching(pattern: String, timeout: Long = settleTimeout): BySelector {
    val selector = By.clazz(BUTTON).desc(Pattern.compile(pattern, Pattern.DOTALL))
    check("There is no button named like /$pattern/ on screen.", appears(selector, timeout))
    return selector
  }

  private fun openTab(tab: String) {
    val selector = By.desc(Pattern.compile("(.*, )?" + Pattern.quote(tab)))
    check("The '$tab' tab is not on screen.", appears(selector))
    press(selector, "the '$tab' tab")
  }

  /** The row for the application the journeys share, in the stage given. */
  private fun rowIn(stage: String): BySelector =
    By.clazz(BUTTON).desc(Pattern.compile(Pattern.quote("Stage of $NAME: $stage.") + ".*"))

  /* ------------------------------------------------------------------ tests */

  /**
   * The app starts, and what it draws is jojo rather than a crash dialog.
   *
   * The single most valuable assertion here. Everything below is a variation on
   * a theme; this one catches the class of failure that a green Vitest run
   * cannot see at all.
   */
  @Test
  fun t1_launches() {
    launch()
    dismissFirstRun()

    check(
      "Android showed a 'jojo keeps stopping' dialog — the app crashed on launch.",
      !appears(By.textContains("keeps stopping"), 2_000) &&
        !appears(By.textContains("has stopped"), 2_000),
    )
    check(
      "React Native's red box is on screen — the JS bundle failed to load. " +
        "In a release build that means the bundle was not embedded.",
      !appears(By.textContains("Unable to load script"), 2_000),
    )
    assertNotNull(
      "Nothing from $PACKAGE is on screen after launch.",
      device.findObject(By.pkg(PACKAGE).depth(0)),
    )
  }

  /**
   * The five tabs are reachable and each draws its own screen.
   *
   * Asserted by NAME, which is what the tab bar labels and what the screen's own
   * heading says. The heading is an `accessibilityRole="header"` element, so
   * this is checking the same string a screen reader would announce.
   */
  @Test
  fun t2_tabsNavigate() {
    launch()
    dismissFirstRun()

    for (tab in listOf("Applications", "Calendar", "Vault", "Today")) {
      openTab(tab)
      // The screen's own heading, not the tab's label. The label is on screen
      // on every tab, so "some text says Applications" passed with a blank
      // screen behind it; the heading is an `android.view.View` carrying the
      // name, and only the screen that drew can put it there.
      check(
        "Tapping '$tab' did not bring up the $tab screen: its heading is not there.",
        appears(By.clazz("android.view.View").text(tab)),
      )
    }
  }

  /**
   * `jojo://` addresses open the app rather than being swallowed.
   *
   * The scheme has been declared in the manifest since the project was
   * generated, and for a long time nothing listened — firing a deep link
   * delivered the intent and left the user where they were, which teaches people
   * the app is broken rather than that a feature is missing. This is the
   * regression test for that.
   */
  @Test
  fun t3_deepLinkOpensTheApp() {
    // Statistics, because nothing on a tab says it: the old target was
    // jojo://applications asserted by text containing "Application", which the
    // tab bar's own "Applications" label satisfied on every screen, so the test
    // passed when the link was ignored.
    launch(uri = "jojo://statistics")
    assertNotNull(
      "jojo://statistics did not bring jojo to the foreground.",
      device.findObject(By.pkg(PACKAGE).depth(0)),
    )
    check(
      "The Statistics screen did not appear after the deep link.",
      appears(By.clazz("android.view.View").text("Statistics")),
    )
    device.pressBack()
    device.waitForIdle(2_000)
  }

  /**
   * Settings opens and names the model providers.
   *
   * Chosen over the prettier screens because it is where the two things that
   * differ between debug and release live — the model endpoint and the document
   * reader address. A release build that cannot render Settings is a release
   * build where those cannot be configured.
   */
  @Test
  fun t4_settingsOpens() {
    launch()
    dismissFirstRun()

    openTab("More")
    // Waited for, not looked up once: on a cold emulator or a CI runner the
    // More screen had not drawn two seconds after the tap, and the lookup
    // found nothing on a screen that was about to show it.
    val settings = By.textContains("Settings")
    check("'Settings' is not listed under More.", appears(settings))
    press(settings, "'Settings' under More")

    check(
      "Settings opened but does not mention a model — the connections panel did not render.",
      appears(By.textContains("Model")) || appears(By.textContains("model")),
    )
  }

  /**
   * The app survives being sent to the background and brought back.
   *
   * A React Native app that loses its bridge on resume comes back blank, and it
   * does it on the path every user takes several times a day. Cheap to check and
   * invisible to every other kind of test here.
   */
  @Test
  fun t5_survivesBackgrounding() {
    launch()
    dismissFirstRun()

    device.pressHome()
    device.waitForIdle(2_000)
    launch()

    assertNotNull(
      "jojo did not come back after being backgrounded.",
      device.findObject(By.pkg(PACKAGE).depth(0)),
    )
    check(
      "The app came back to a red box — the bridge did not survive resume.",
      !appears(By.textContains("Unable to load script"), 2_000),
    )
  }

  /**
   * An application can be added, and it is in the list afterwards.
   *
   * The fields are set, not typed: typing raises the keyboard, the keyboard
   * covers "Add application", and the press lands on a key. Setting the text
   * still goes through React Native's own change event, so the form's state is
   * what a person's typing would have made it.
   */
  @Test
  fun t6_anApplicationCanBeAdded() {
    launch()
    dismissFirstRun()
    openTab("Applications")

    press(button("Create"))
    press(buttonMatching(".*, New application"))

    val organisation = By.clazz(EDIT_TEXT).desc("Organisation")
    check("The new-application sheet did not open.", appears(organisation))
    fill(organisation, EMPLOYER, "the Organisation field")
    fill(By.clazz(EDIT_TEXT).desc("Role title"), ROLE, "the Role title field")
    press(buttonMatching(".*Pick a role tag"))
    press(button("Postdoc"))
    press(button("Add application"))

    check(
      "The sheet did not close after 'Add application' — the application was not saved.",
      device.wait(Until.gone(organisation), settleTimeout),
    )
    check(
      "'$NAME' is not in the applications list under Draft after it was added.",
      appears(rowIn("Draft")),
    )
  }

  /** Its stage can be moved, the move can be undone, and it can be moved again. */
  @Test
  fun t7_itsStageMovesAndUndoPutsItBack() {
    launch()
    openTab("Applications")
    check("'$NAME' is not in the list — t6 did not leave it there.", appears(rowIn("Draft")))

    press(rowIn("Draft"), "the row in Draft")
    press(button("Submitted"))
    check("The application did not move to Submitted.", appears(rowIn("Submitted")))
    check(
      "No message said it had moved, so there was nothing to undo with.",
      appears(By.textContains("moved to Submitted")),
    )

    press(button("Undo"))
    check("Undo did not put the application back in Draft.", appears(rowIn("Draft")))

    press(rowIn("Draft"), "the row in Draft")
    press(button("Submitted"))
    check("The application did not move to Submitted the second time.", appears(rowIn("Submitted")))
  }

  /** It can be deleted — after being asked — and Undo brings it back. */
  @Test
  fun t8_itCanBeDeletedAndUndoBringsItBack() {
    launch()
    openTab("Applications")
    check("'$NAME' is not in the list under Submitted.", appears(rowIn("Submitted")))

    press(button("More actions for $NAME"))
    press(buttonMatching(".*, Delete"))
    check(
      "Delete did not ask first: there is no 'Delete $NAME?' question.",
      appears(By.text("Delete $NAME?")),
    )
    // Nothing is gone until the question is answered.
    press(button("Delete"))
    check(
      "The application is still in the list after its delete was confirmed.",
      device.wait(Until.gone(rowIn("Submitted")), settleTimeout),
    )

    press(button("Undo"))
    check("Undo did not bring the deleted application back.", appears(rowIn("Submitted")))
  }

  /**
   * The record is still there after the app's JavaScript has been started again.
   *
   * Everything a person saved lives in the JavaScript runtime until it is
   * written to the device. This throws that runtime away and starts a new one,
   * so the only place the application can come from is the device's storage —
   * the check for a storage module that did not link in the release build, or a
   * write that never left memory. It is not a kill of the whole process: an
   * instrumentation test runs inside the app's process, so killing it would
   * kill the test.
   */
  @Test
  fun t9_itIsStillThereAfterTheAppRestarts() {
    launch()
    openTab("Applications")
    check("'$NAME' is not in the list before the restart.", appears(rowIn("Submitted")))
    // The write queue's turn, as a person's own pause before closing the app.
    Thread.sleep(2_000)

    val app =
      InstrumentationRegistry.getInstrumentation().targetContext.applicationContext
        as ReactApplication
    val host = requireNotNull(app.reactHost) { "The app has no React host to restart." }
    InstrumentationRegistry.getInstrumentation().runOnMainSync { host.reload("JojoUiTest t9") }
    check(
      "The list was still on screen after the reload — the JavaScript side did not restart.",
      device.wait(Until.gone(rowIn("Submitted")), settleTimeout),
    )

    launch()
    check(
      "First run was offered again after the restart: the store was not read back.",
      !appears(By.text("How would you like to start?"), 5_000),
    )
    openTab("Applications")
    check(
      "'$NAME' is gone after the restart — it was never written to the device.",
      appears(rowIn("Submitted"), launchTimeout),
    )
  }

  /**
   * A reminder notification is armed with the system, posted when its alarm
   * goes off, and opens jojo when tapped (Q364).
   *
   * The alarm's own moment is not waited for: an inexact alarm may be deferred
   * by an hour, which is right for a reminder and wrong for a test. So the test
   * checks the halves: the system holds jojo's reminder alarm once a notice is
   * scheduled, and what that alarm wakes posts every notice that is due. Then it
   * taps what was posted, from the home screen — jojo is not running in front
   * until the tap, so "jojo opened" means the tap opened it, and the app's own
   * re-plan cannot replace the test's notice before the checks are made. What
   * notices the records call for is `reminder-plan.test.ts`; that the app hands
   * them over is `reminder-notifications.test.ts`.
   *
   * First in the run (`t0` sorts before `t1`) and self-contained: a fresh
   * install opened from a notification still asks how to start, and the test
   * answers it before looking for the calendar.
   */
  @Test
  fun t0_aReminderIsArmedPostedAndOpensJojo() {
    val instrumentation = InstrumentationRegistry.getInstrumentation()
    val context = instrumentation.targetContext
    if (android.os.Build.VERSION.SDK_INT >= 33) {
      instrumentation.uiAutomation.grantRuntimePermission(PACKAGE, "android.permission.POST_NOTIFICATIONS")
    }
    device.pressHome()
    val title = "jojo device-test reminder"
    val later =
      Notice(
        key = "t0#reminder",
        at = System.currentTimeMillis() + 30 * 60 * 1000L,
        title = title,
        body = "Reminder · device test",
        url = "jojo://calendar",
      )
    try {
      check("The schedule did not keep the notice.", ReminderSchedule.replace(context, listOf(later), "Reminders") == 1)
      check(
        "The system holds no reminder alarm for jojo after scheduling.",
        device.executeShellCommand("dumpsys alarm").contains("dev.jojo.tracker.REMINDER"),
      )

      // The same notice, now due, and the alarm going off: it is posted, once.
      val due = later.copy(at = System.currentTimeMillis() + 500)
      ReminderSchedule.replace(context, listOf(due), "Reminders")
      Thread.sleep(1_000)
      ReminderReceiver().onReceive(context, android.content.Intent(ReminderSchedule.ACTION))
      check(
        "A posted notice stayed in the list, so it could be posted again.",
        ReminderSchedule.stored(context).none { it.key == due.key },
      )

      // Due already when the app hands it over — a 9:00 notice Android was still
      // holding back when jojo was opened at 9:20 — is posted at once. Handed
      // over again, it is not posted a second time.
      val late = Notice("t0#late", System.currentTimeMillis() - 60_000L, "jojo device-test late", "Reminder", "jojo://calendar")
      ReminderSchedule.replace(context, listOf(late), "Reminders")
      ReminderSchedule.replace(context, listOf(late), "Reminders")

      device.openNotification()
      check("A notice already due when handed over was not posted.", appears(By.text("jojo device-test late"), settleTimeout))
      check(
        "A notice handed over twice was posted twice.",
        device.findObjects(By.text("jojo device-test late")).size == 1,
      )
      check("The reminder is not in the notification shade.", appears(By.text(title), settleTimeout))
      press(By.text(title), "the reminder notification")
      check(
        "Tapping the reminder did not open jojo.",
        device.wait(Until.hasObject(By.pkg(PACKAGE).depth(0)), launchTimeout),
      )
      dismissFirstRun()
      check("Tapping the reminder did not open the calendar it links to.", appears(By.clazz("android.view.View").text("Calendar")))
    } finally {
      ReminderSchedule.replace(context, emptyList(), "Reminders")
    }
  }

  private companion object {
    const val PACKAGE = "dev.jojo.tracker"
    const val BUTTON = "android.widget.Button"
    const val EDIT_TEXT = "android.widget.EditText"
    const val EMPLOYER = "Smoke Test University"
    const val ROLE = "Assistant Professor"
    const val NAME = "$EMPLOYER — $ROLE"
  }
}
