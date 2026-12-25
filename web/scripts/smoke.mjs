/**
 * Opens the BUILT web app in a real browser and uses it.
 *
 * Every other check in this repository reads the code or runs a piece of it in
 * Node. None of them opens the app: the suites run with no DOM, so a commit
 * that swaps two providers in `main.tsx` and crashes at boot, or stops the
 * "New application" dialog writing, passed all of them (test-coverage review,
 * 2026-11-29: 17 of 20 deliberate breakages in the screens went unnoticed).
 * This is the check for that. It is a smoke test, not a suite — one journey,
 * the one a person takes on day one:
 *
 *   boot → first run → add an application → find it on the board → move its
 *   stage → undo → reload (is it still there?) → delete → undo → open a deep
 *   link → walk the change log back and forward → stop the server and open it
 *   again
 *
 * and it fails on ANY uncaught exception, `console.error`, or same-origin
 * request that fails, on any step.
 *
 * What it serves is the build output, the way GitHub Pages serves it: static
 * files under the base path, and `404.html` WITH A 404 STATUS for a path that
 * is not a file, which is what a deep link gets there (`spa-fallback.mjs`).
 * A request outside the base path is a 404 too, so a bundle built for the
 * wrong base — the failure that once put the 2D mascot on the sidebar — is a
 * failure here and not on the live site.
 *
 *   JOJO_DIST   the build to serve (default `web/dist`), as the build reads it
 *   BASE_PATH   the path it was built for (default `/`), as the build reads it
 *   JOJO_CHROME the browser, when it is not somewhere usual
 *   JOJO_CHROME_FLAGS  extra browser flags, space-separated (for diagnosing)
 *   JOJO_SMOKE_CPU_SLOWDOWN  slow the tab's CPU N-fold, to reproduce a slow runner
 *   JOJO_SMOKE_OUT  where a failure's screenshot goes (default: the temp dir)
 *
 * No dependency: `cdp.mjs` drives Chrome with Node's own WebSocket.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { byName, findChrome, launch, openPage, sleep } from './cdp.mjs'

const WEB = dirname(dirname(fileURLToPath(import.meta.url)))
const DIST = process.env.JOJO_DIST ? resolve(process.env.JOJO_DIST) : join(WEB, 'dist')
const BASE = normaliseBase(process.env.BASE_PATH ?? '/')
const OUT = process.env.JOJO_SMOKE_OUT ? resolve(process.env.JOJO_SMOKE_OUT) : tmpdir()

/** `/jojo` and `jojo/` are both `/jojo/`. */
export function normaliseBase(base) {
  const trimmed = base.replace(/^\/+|\/+$/g, '')
  return trimmed === '' ? '/' : `/${trimmed}/`
}

const TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.zip': 'application/zip',
}

/**
 * What a static host answers for `path`: a file, or the 404 page.
 *
 * Pure, so it can be reasoned about without a socket: `{ status, file }`,
 * `file` null when there is nothing to send.
 */
export function answerFor(path, { dist, base, exists = isFile }) {
  const notFound = () => {
    const page = join(dist, '404.html')
    return { status: 404, file: exists(page) ? page : null }
  }
  if (!path.startsWith(base)) return notFound()
  const inside = normalize(join(dist, path.slice(base.length)))
  // A path that climbs out of the build is not served, whatever it names.
  if (inside !== dist && !inside.startsWith(dist + sep)) return notFound()
  if (exists(inside)) return { status: 200, file: inside }
  const index = join(inside, 'index.html')
  if (exists(index)) return { status: 200, file: index }
  return notFound()
}

function isFile(path) {
  return existsSync(path) && statSync(path).isFile()
}

function serve() {
  const server = createServer((request, response) => {
    let path
    try {
      path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname)
    } catch {
      response.writeHead(400).end()
      return
    }
    const { status, file } = answerFor(path, { dist: DIST, base: BASE })
    if (file === null) {
      response.writeHead(status).end()
      return
    }
    response.writeHead(status, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-cache',
    })
    response.end(readFileSync(file))
  })
  return new Promise((ready) => {
    server.listen(0, '127.0.0.1', () => ready(server))
  })
}

/*
 * What is reported but does not fail the run, each with its reason. Kept short
 * on purpose: an entry here is a class of error nobody will be told about.
 */
const TOLERATED = [
  // The 3D mascot needs a WebGL context, and a headless runner with no GPU may
  // not give one. The app then draws the SVG mascot, which is the designed
  // fallback, and three.js says so on the console. The machine's, not ours.
  /WebGL|WEBGL|GPU process|GL_|swiftshader/i,
]

const said = (text) => JSON.stringify(text)

/** The journey. Each `step` names itself, so a failure says where. */
async function journey(page, origin, stopServing) {
  const home = origin + BASE
  const steps = []
  const step = async (name, run) => {
    const started = Date.now()
    process.stdout.write(`  ${name} … `)
    await run()
    steps.push(name)
    console.log(`ok (${Date.now() - started} ms)`)
  }

  const dialogOpen = `document.querySelector('[role=dialog]') !== null`
  const heading = (text) =>
    `[...document.querySelectorAll('h1')].some((h) => h.textContent.trim() === ${said(text)})`
  /** The applications listed under a board column, by the column's heading. */
  const column = (stage) => `(() => {
    const h = [...document.querySelectorAll('main h2')].find((x) => x.textContent.trim() === ${said(stage)})
    return h ? [...h.parentElement.parentElement.querySelectorAll('a')].map((a) => a.textContent.trim()) : null
  })()`
  const toastSaying = (text) => `(() => {
    const row = [...document.querySelectorAll('ol li')].filter((li) => li.textContent.includes(${said(text)})).pop()
    return row ?? null
  })()`
  const undoIn = (text) => `(() => {
    const row = ${toastSaying(text)}
    return row ? [...row.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Undo') ?? null : null
  })()`

  const EMPLOYER = 'Smoke Test University'
  const ROLE = 'Assistant Professor'
  const NAME = `${EMPLOYER} — ${ROLE}`

  await step('the app boots and offers the first-run choice', async () => {
    await page.goto(home)
    await page.waitFor('the dashboard heading', heading('Today'))
    await page.waitFor(
      'the first-run dialog',
      `[...document.querySelectorAll('[role=dialog] h2')].some((h) => h.textContent.includes('How would you like to start?'))`,
    )
  })

  await step('first run can be answered: start empty, skip the optional steps', async () => {
    await page.press(
      '"Start empty"',
      byName('[role=dialog] button', 'Start empty', { exact: false }),
    )
    // The optional steps that follow, in whatever order they come. A dialog
    // with none of these buttons is a step this test has not been taught.
    const ways = ['Skip for now', 'Save choices', 'Not now']
    for (let round = 0; round < 12; round += 1) {
      await sleep(400)
      if (!(await page.evaluate(dialogOpen))) break
      const offered = await page.evaluate(
        `[...document.querySelectorAll('[role=dialog] button')].map((b) => b.textContent.trim())`,
      )
      const way = ways.find((name) => offered.includes(name))
      if (way === undefined) {
        throw new Error(
          `A first-run step offers none of ${ways.join(', ')}: ${offered.join(' | ')}`,
        )
      }
      await page.press(`"${way}"`, byName('[role=dialog] button', way))
    }
    await page.waitFor('the first-run dialogs to close', `!(${dialogOpen})`)
    await page.waitFor(
      'the empty dashboard',
      `document.body.textContent.includes('nothing tracked yet')`,
    )
  })

  await step('an application can be added through the dialog', async () => {
    await page.press('"New application"', byName('main button', 'New application'))
    await page.waitFor('the dialog', dialogOpen)
    await page.press(
      'the Organisation field',
      `document.querySelector('[role=dialog] input[placeholder="Employer or institution"]')`,
    )
    await page.type(EMPLOYER)
    await page.press(
      'the Role title field',
      `document.querySelector('[role=dialog] input[placeholder^="e.g. Senior"]')`,
    )
    await page.type(ROLE)
    await page.press('the role tag picker', byName('[role=dialog] button', 'Pick a role tag'))
    await page.press('the role tag', byName('[role=option]', ROLE))
    await page.press(
      '"Add application"',
      byName('[role=dialog] button[type=submit]', 'Add application'),
    )
    await page.waitFor('the dialog to close', `!(${dialogOpen})`)
    await page.waitFor('the "added" toast', `${toastSaying(`${NAME} added`)} !== null`)
  })

  await step('it is on the board under Draft, reached without a page load', async () => {
    await page.evaluate(`window.__smokeSamePage = true`)
    await page.press('"Applications" in the sidebar', byName('a', 'Applications'))
    await page.waitFor('the Applications page', heading('Applications'))
    const where = await page.evaluate(`location.pathname`)
    if (where !== `${BASE}applications`) {
      throw new Error(`The link went to ${where}, not ${BASE}applications.`)
    }
    if ((await page.evaluate(`window.__smokeSamePage === true`)) !== true) {
      throw new Error('Opening Applications reloaded the page instead of routing inside it.')
    }
    await page.waitFor('the card under Draft', `(${column('Draft')} ?? []).includes(${said(NAME)})`)
  })

  const moveTo = async (from, to) => {
    await page.press(
      'the card’s stage button',
      byName('main button', `Stage: ${from}. Change stage`),
    )
    await page.press(
      `"${to}" in the stage menu`,
      byName('[data-radix-popper-content-wrapper] button', to),
    )
    await page.waitFor(
      `the card under ${to}`,
      `(${column(to)} ?? []).includes(${said(NAME)}) && !(${column(from)} ?? []).includes(${said(NAME)})`,
    )
  }

  await step('its stage can be moved, and Undo puts it back', async () => {
    await moveTo('Draft', 'Submitted')
    await page.waitFor('the "moved" toast', `${undoIn('moved to Submitted')} !== null`)
    await page.press('"Undo" on the toast', undoIn('moved to Submitted'))
    await page.waitFor(
      'the card back under Draft',
      `(${column('Draft')} ?? []).includes(${said(NAME)}) && !(${column('Submitted')} ?? []).includes(${said(NAME)})`,
    )
    await moveTo('Draft', 'Submitted')
  })

  await step('it survives a reload, and first run is not asked again', async () => {
    // Give the write queue its turn before the page goes away, as a person's
    // own pause between a click and a reload does.
    await sleep(600)
    await page.reload()
    await page.waitFor('the Applications page', heading('Applications'))
    await page.waitFor(
      'the card under Submitted after the reload',
      `(${column('Submitted')} ?? []).includes(${said(NAME)})`,
    )
    if (await page.evaluate(dialogOpen)) {
      throw new Error('A dialog opened after the reload: first run was asked twice.')
    }
  })

  await step('it can be deleted, and Undo brings it back', async () => {
    await page.press('the Table view', byName('main [role=radio]', 'Table'))
    await page.press('the row’s menu', byName('main button', `More actions for ${NAME}`))
    await page.press('"Delete"', byName('[data-radix-popper-content-wrapper] button', 'Delete'))
    // A confirmation, when the app asks for one.
    await sleep(400)
    if (
      await page.evaluate(`document.querySelector('[role=alertdialog],[role=dialog]') !== null`)
    ) {
      await page.press(
        'the confirmation',
        byName('[role=alertdialog] button, [role=dialog] button', 'Delete', { exact: false }),
      )
    }
    const row = `[...document.querySelectorAll('main a')].some((a) => a.textContent.trim() === ${said(NAME)})`
    await page.waitFor('the row to go', `!(${row})`)
    await page.waitFor('the "deleted" toast', `${undoIn('deleted')} !== null`)
    await page.press('"Undo" on the toast', undoIn('deleted'))
    await page.waitFor('the row to come back', row)
  })

  await step('a deep link opens the page it names', async () => {
    await sleep(600)
    await page.goto(`${home}applications`)
    await page.waitFor('the Applications page', heading('Applications'))
    await page.waitFor(
      'the restored application',
      `document.body.textContent.includes(${said(NAME)})`,
    )
    await page.goto(`${home}settings`)
    await page.waitFor('the Settings page', heading('Settings'))
  })

  await step('the change log takes changes back one by one and adds no row (Q366)', async () => {
    // Settings was just loaded afresh, so this also walks changes the reload
    // left only on disk.
    const panel = `document.querySelector('[data-focus-id="audit"]')`
    const button = (name) => byName('[data-focus-id="audit"] button:not(:disabled)', name)
    const read = () =>
      page.evaluate(`(() => {
        const rows = [...${panel}.querySelectorAll('.divide-y > div')]
        return { rows: rows.length, undone: rows.filter((r) => r.querySelector('.line-through')).length }
      })()`)
    await page.waitFor('an Undo in the change log', `${button('Undo')} !== null`)
    const before = await read()
    const press = async (name, undone) => {
      await page.press(`"${name}" in the change log`, button(name))
      const after = await read()
      if (after.rows !== before.rows || after.undone !== undone) {
        throw new Error(
          `"${name}" left ${after.rows} rows, ${after.undone} undone; expected ${before.rows} and ${undone}.`,
        )
      }
    }
    // Down to the first change: the application itself is gone.
    for (let undone = before.undone + 1; undone <= before.rows; undone += 1) {
      await press('Undo', undone)
    }
    for (let undone = before.rows - 1; undone >= before.undone; undone -= 1) {
      await press('Redo', undone)
    }
    await sleep(600)
  })

  await step('with the server gone, it still opens', async () => {
    await page.waitFor(
      'the service worker to take control',
      `navigator.serviceWorker.ready.then((r) => r.active !== null && navigator.serviceWorker.controller !== null)`,
      30_000,
    )
    // Offline for real: the server stops answering. DevTools' offline switch
    // is per target, and the worker is a different target from the page, so
    // with only the page "offline" the worker still fetched and this step
    // passed against the network.
    await stopServing()
    await page.goto(`${home}applications`)
    await page.waitFor('the Applications page, offline', heading('Applications'))
    await page.waitFor(
      'the application, offline',
      `document.body.textContent.includes(${said(NAME)})`,
    )
  })

  return steps
}

async function main() {
  if (!existsSync(join(DIST, 'index.html'))) {
    console.error(
      `smoke: no build at ${DIST}.\n` +
        '  Build first (`npm -w web run build`), or point JOJO_DIST at a build.',
    )
    return 1
  }
  const chrome = findChrome()
  if (chrome === null) {
    console.error(
      'smoke: no Chrome or Chromium found, so the built app was NOT opened.\n' +
        '  Install one, or set JOJO_CHROME to the browser’s executable.\n' +
        '  This is a failure on purpose: a gate that skips the only check that\n' +
        '  opens the app is green for the wrong reason.',
    )
    return 1
  }

  const server = await serve()
  const origin = `http://127.0.0.1:${server.address().port}`
  // GitHub's Ubuntu runners restrict the user namespaces Chrome's sandbox
  // needs. The profile is a throwaway and the only page is this build.
  const browser = await launch(chrome, {
    sandbox: process.env.CI !== 'true',
    flags: (process.env.JOJO_CHROME_FLAGS ?? '').split(' ').filter(Boolean),
  })
  const page = await openPage(browser, { origin })
  // A shared CI runner is many times slower than a laptop, and a race that
  // never shows here shows there. `JOJO_SMOKE_CPU_SLOWDOWN=6` slows this tab's
  // CPU six-fold, to reproduce a CI failure locally.
  const slowdown = Number(process.env.JOJO_SMOKE_CPU_SLOWDOWN ?? '1')
  if (slowdown > 1) await page.send('Emulation.setCPUThrottlingRate', { rate: slowdown })
  console.log(
    `smoke: ${DIST} at ${origin}${BASE}${slowdown > 1 ? ` (CPU ${slowdown}× slower)` : ''}`,
  )

  const stopServing = () =>
    new Promise((stopped) => {
      server.close(() => stopped())
      server.closeAllConnections()
    })

  let failure = null
  try {
    await journey(page, origin, stopServing)
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error)
    console.log('FAILED')
  }

  const tolerated = page.problems.filter((p) => TOLERATED.some((rule) => rule.test(p)))
  const problems = page.problems.filter((p) => !tolerated.includes(p))
  for (const p of tolerated) console.log(`  tolerated: ${p.slice(0, 200)}`)

  if (failure !== null || problems.length > 0) {
    // What was on screen, as text: CI keeps the screenshot only as an
    // artifact, and the log is what is read first.
    try {
      const seen = await page.evaluate(`(() => {
        const clean = (t) => (t ?? '').replace(/\\s+/g, ' ').trim()
        const shown = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
        return {
          path: location.pathname,
          headings: [...document.querySelectorAll('h1, h2')].filter(shown).map((h) => clean(h.textContent)).slice(0, 12),
          dialogs: [...document.querySelectorAll('[role=dialog],[role=alertdialog]')].filter(shown).map((d) => clean(d.textContent).slice(0, 200)),
          toasts: [...document.querySelectorAll('ol li')].filter(shown).map((li) => clean(li.textContent).slice(0, 200)),
          rows: [...document.querySelectorAll('main a')].filter(shown).map((a) => clean(a.textContent)).slice(0, 20),
        }
      })()`)
      console.error(`smoke: on screen at the failure — ${JSON.stringify(seen, null, 1)}`)
    } catch {
      // The page may be gone.
    }
    mkdirSync(OUT, { recursive: true })
    const shot = join(OUT, 'jojo-smoke-failure.png')
    try {
      writeFileSync(shot, await page.screenshot())
      console.error(`smoke: the screen at the failure is in ${shot}`)
    } catch {
      // The page may be gone; the message below is still the finding.
    }
    if (failure !== null) console.error(`smoke: ${failure}`)
    for (const p of problems) console.error(`smoke: the page reported — ${p.slice(0, 600)}`)
  }
  await browser.close()
  if (server.listening) await stopServing()
  if (failure === null && problems.length === 0) {
    console.log('smoke: the built app boots, saves, undoes, reloads and opens with no server.')
    return 0
  }
  return 1
}

// Run as a script; importable (for `answerFor`) without starting a browser.
if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main()
}
