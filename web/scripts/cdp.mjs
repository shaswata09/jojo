/**
 * A headless Chrome, driven over the DevTools protocol, with nothing installed.
 *
 * The smoke test (`smoke.mjs`) is the only automated check that opens the built
 * web app and uses it, and it has to run in the gate on any machine and in CI
 * without a download step. So there is no Playwright and no Puppeteer here:
 * Node 22 has a WebSocket, a Chrome is already on the developer's machine and
 * on GitHub's runners, and the protocol is a few JSON messages.
 *
 * What this file is careful about, each learnt by a test that lied:
 *
 *  - A click is a real pointer at a point, and it first checks that the point
 *    hits the element. `element.click()` skips hit-testing, so it "works"
 *    through a dialog's veil and proves nothing about what a person can press.
 *  - Text is matched on what is rendered, trimmed and whitespace-collapsed.
 *  - Every wait names what it waited for, so a timeout says which step.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Where a Chrome usually is. `JOJO_CHROME` wins, for anywhere else. */
const CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
]

/** The Chrome to drive, or null when this machine has none. */
export function findChrome(env = process.env, exists = existsSync) {
  const named = env.JOJO_CHROME ?? env.CHROME_PATH
  if (named !== undefined && named !== '') return exists(named) ? named : null
  return CANDIDATES.find((path) => exists(path)) ?? null
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Starts Chrome headless on a throwaway profile and connects to it.
 *
 * `--no-sandbox` only where the caller says the sandbox cannot start (GitHub's
 * Ubuntu runners restrict the user namespaces it needs); the profile is fresh
 * and the only page loaded is the bundle under test.
 */
export async function launch(
  chromePath,
  { sandbox = true, width = 1440, height = 900, flags = [] } = {},
) {
  const profile = mkdtempSync(join(tmpdir(), 'jojo-smoke-'))
  const child = spawn(
    chromePath,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      `--window-size=${width},${height}`,
      '--lang=en-US',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-sync',
      '--hide-scrollbars',
      ...(sandbox ? [] : ['--no-sandbox']),
      ...flags,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  )
  let stderr = ''
  const endpoint = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Chrome did not open its DevTools port in 30 s.\n${stderr}`)),
      30_000,
    )
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk)
      const found = /DevTools listening on (ws:\/\/\S+)/.exec(stderr)
      if (found) {
        clearTimeout(timer)
        resolve(found[1])
      }
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`Chrome exited (${code}) before it was ready.\n${stderr}`))
    })
  })

  const socket = new WebSocket(endpoint)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', () => reject(new Error('Could not reach Chrome.')), {
      once: true,
    })
  })

  let nextId = 0
  const waiting = new Map()
  const listeners = new Set()
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data))
    if (message.id !== undefined) {
      const entry = waiting.get(message.id)
      if (!entry) return
      waiting.delete(message.id)
      if (message.error) entry.reject(new Error(`${entry.method}: ${message.error.message}`))
      else entry.resolve(message.result)
      return
    }
    for (const listener of listeners) listener(message)
  })

  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = ++nextId
      waiting.set(id, { resolve, reject, method })
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })

  const close = async () => {
    try {
      await Promise.race([send('Browser.close'), sleep(2000)])
    } catch {
      // Already gone.
    }
    socket.close()
    child.kill('SIGKILL')
    await sleep(100)
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 })
  }

  return { send, close, on: (listener) => listeners.add(listener) }
}

/**
 * One tab, with what went wrong in it collected as it happens.
 *
 * `problems` holds every uncaught exception, every `console.error`, and every
 * same-origin request that failed or answered 4xx/5xx. The smoke test fails on
 * any of them, whatever step it was on.
 */
export async function openPage(browser, { origin }) {
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true })
  const send = (method, params) => browser.send(method, params, sessionId)
  const problems = []
  const requests = new Map()

  browser.on((message) => {
    if (message.sessionId !== sessionId) return
    const { method, params } = message
    if (method === 'Runtime.exceptionThrown') {
      const d = params.exceptionDetails
      problems.push(`uncaught: ${d.exception?.description ?? d.text}`)
    } else if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
      const text = params.args.map((a) => a.value ?? a.description ?? a.type).join(' ')
      problems.push(`console.error: ${text}`)
    } else if (method === 'Network.requestWillBeSent') {
      requests.set(params.requestId, params.request.url)
    } else if (method === 'Network.responseReceived') {
      // A DOCUMENT may answer 404 and be right: a static host serves the app's
      // own page with that status for a deep link (`spa-fallback.mjs`), and the
      // journey then checks what rendered. Anything else the page asked for —
      // a script, a stylesheet, an image, a font — must be there.
      const { url, status } = params.response
      if (url.startsWith(origin) && status >= 400 && params.type !== 'Document') {
        problems.push(`HTTP ${status}: ${url}`)
      }
    } else if (method === 'Network.loadingFailed' && !params.canceled) {
      const url = requests.get(params.requestId) ?? ''
      if (url.startsWith(origin)) problems.push(`failed to load (${params.errorText}): ${url}`)
    }
  })

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Network.enable')

  /** Runs `expression` in the page and returns its JSON value. */
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
    }
    return result.value
  }

  /** Polls `expression` until it is truthy; the error names `what`. */
  const waitFor = async (what, expression, timeout = 15_000) => {
    const deadline = Date.now() + timeout
    let last
    for (;;) {
      last = await evaluate(expression)
      if (last) return last
      if (Date.now() > deadline)
        throw new Error(`Timed out after ${timeout} ms waiting for ${what}.`)
      await sleep(100)
    }
  }

  const goto = async (url) => {
    await send('Page.navigate', { url })
    await waitFor(`${url} to load`, `document.readyState === 'complete'`, 30_000)
  }

  const reload = async () => {
    await send('Page.reload')
    await sleep(200)
    await waitFor('the page to reload', `document.readyState === 'complete'`, 30_000)
  }

  const key = async (name, code = name, keyCode = 0) => {
    const base = { key: name, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode }
    await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
  }

  const screenshot = async () => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' })
    return Buffer.from(data, 'base64')
  }

  /**
   * Presses the element `find` returns, as a pointer would.
   *
   * `find` is page-side JavaScript evaluating to an element (or null). The
   * press is refused unless the middle of the element is what a pointer there
   * would hit — a veil, a toast or another dialog over it is a failure the
   * person would have, and `element.click()` would hide.
   */
  const press = async (what, find, { timeout = 15_000 } = {}) => {
    const deadline = Date.now() + timeout
    let state
    for (;;) {
      // Two frames apart, the element must be where it was: a toast sliding in
      // or a dialog still growing moves between the reading and the press. On a
      // slow CI runner the toast was still moving when the click landed, so the
      // click hit where the Undo button had been and nothing was undone.
      state = await evaluate(`(async () => {
        const el = ${find}
        if (!el) return { missing: true }
        el.scrollIntoView({ block: 'center', inline: 'center' })
        const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()))
        const before = el.getBoundingClientRect()
        await frame()
        await frame()
        const r = el.getBoundingClientRect()
        const still =
          r.left === before.left && r.top === before.top &&
          r.width === before.width && r.height === before.height
        const x = r.left + r.width / 2
        const y = r.top + r.height / 2
        const hit = document.elementFromPoint(x, y)
        const ok = hit !== null && (hit === el || el.contains(hit) || hit.contains(el))
        const over = hit ? hit.tagName + '.' + String(hit.className).slice(0, 60) : 'nothing'
        return { x, y, ok, still, over, disabled: el.disabled === true }
      })()`)
      if (state.missing !== true && state.ok && state.still && !state.disabled) break
      if (Date.now() > deadline) {
        const why = state.missing
          ? 'it is not on the page'
          : state.disabled
            ? 'it is disabled'
            : state.still === false
              ? 'it never stopped moving'
              : `it is covered by ${state.over}`
        throw new Error(`Could not press ${what}: ${why}.`)
      }
      await sleep(100)
    }
    const at = { x: state.x, y: state.y, button: 'left', clickCount: 1 }
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: state.x, y: state.y })
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at, buttons: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, buttons: 0 })
  }

  /** Types into whatever has focus. */
  const type = (text) => send('Input.insertText', { text })

  return { send, evaluate, waitFor, goto, reload, key, press, type, screenshot, problems }
}

/**
 * Page-side JavaScript that finds a visible element by its role and name.
 *
 * The name is what a person reads or a screen reader says: the `aria-label`
 * when there is one, the text otherwise. `scope` is a selector the element has
 * to be inside (a dialog, say).
 */
export function byName(selector, name, { scope = 'document', exact = true } = {}) {
  const root =
    scope === 'document' ? 'document' : `document.querySelector(${JSON.stringify(scope)})`
  return `(() => {
    const root = ${root}
    if (!root) return null
    const want = ${JSON.stringify(name)}
    const clean = (s) => (s ?? '').replace(/\\s+/g, ' ').trim()
    const shown = (el) => {
      const r = el.getBoundingClientRect()
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'
    }
    return [...root.querySelectorAll(${JSON.stringify(selector)})].find((el) => {
      const said = clean(el.getAttribute('aria-label')) || clean(el.textContent)
      return shown(el) && (${exact ? 'said === want' : 'said.includes(want)'})
    }) ?? null
  })()`
}

export { sleep }
