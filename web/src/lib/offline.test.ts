/**
 * Registering the service worker, and the page's half of the update handshake.
 *
 * `offline.ts` decides which build of jojo a person is looking at. Registered
 * at the wrong path or scope and nobody gets an offline copy; answer the
 * handshake wrongly and a window is either stranded on an old build or has
 * its scripts swapped out from under it. Left registered in development and
 * every edit appears not to take effect. None of it was ever run.
 *
 * No jsdom — D20. `navigator`, `document` and `caches` are stubbed with only
 * what the module touches.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Handler = (event?: unknown) => void

/** What a `<script src>` is to the module: the one element it reads `.src` from. */
class FakeScript {
  readonly src: string
  constructor(src: string) {
    this.src = src
  }
}

function listeners() {
  const held = new Map<string, Handler[]>()
  return {
    add: (type: string, fn: Handler) => void held.set(type, [...(held.get(type) ?? []), fn]),
    fire: (type: string, event?: unknown) => {
      for (const fn of held.get(type) ?? []) fn(event)
    },
    count: (type: string) => (held.get(type) ?? []).length,
  }
}

/** A worker in some state, recording what it is sent. */
function worker(state: string) {
  const on = listeners()
  return {
    state,
    sent: [] as unknown[],
    on,
    addEventListener: on.add,
    postMessage(message: unknown) {
      this.sent.push(message)
    },
  }
}

/** The page: its document, and a browser that does (or does not) have service workers. */
function page({ serviceWorker = true, visible = true } = {}) {
  const order: string[] = []
  const doc = listeners()
  const sw = listeners()
  const registration = {
    waiting: null as ReturnType<typeof worker> | null,
    installing: null as ReturnType<typeof worker> | null,
    on: listeners(),
    addEventListener(type: string, fn: Handler) {
      this.on.add(type, fn)
    },
  }
  const state = {
    order,
    doc,
    sw,
    registration,
    visibility: visible ? 'visible' : 'hidden',
    registered: [] as { url: string; scope: string | undefined }[],
    /** What `register` does; a test swaps it to refuse. */
    register: async (): Promise<unknown> => registration,
    unregistered: [] as string[],
    deletedCaches: [] as string[],
    elements: [
      new FakeScript('https://jojo.test/jojo/assets/index-abc123.js'),
      { href: 'https://jojo.test/jojo/assets/vendor-def456.js' },
      { href: 'https://jojo.test/jojo/assets/index-789abc.css' },
      // Present and empty: not a URL, not part of the build.
      new FakeScript(''),
      { href: '' },
    ] as unknown[],
    selectors: [] as string[],
  }
  vi.stubGlobal('HTMLScriptElement', FakeScript)
  vi.stubGlobal('document', {
    get visibilityState() {
      return state.visibility
    },
    addEventListener: doc.add,
    querySelectorAll: (selector: string) => {
      state.selectors.push(selector)
      return state.elements
    },
  })
  vi.stubGlobal(
    'navigator',
    serviceWorker
      ? {
          serviceWorker: {
            addEventListener: (type: string, fn: Handler) => {
              order.push(`listen:${type}`)
              sw.add(type, fn)
            },
            startMessages: () => void order.push('startMessages'),
            register: (url: string, options?: { scope?: string }) => {
              order.push('register')
              state.registered.push({ url, scope: options?.scope })
              return state.register()
            },
            getRegistrations: async () =>
              ['preview', 'older'].map((name) => ({
                unregister: async () => {
                  state.unregistered.push(name)
                  return true
                },
              })),
          },
        }
      : { userAgent: 'a browser with service workers switched off' },
  )
  vi.stubGlobal('caches', {
    keys: async () => ['jojo-precache-abc123', 'jojo-runtime', 'someone-elses-cache'],
    delete: async (name: string) => {
      state.deletedCaches.push(name)
      return true
    },
  })
  return state
}

const ASSETS = [
  'https://jojo.test/jojo/assets/index-abc123.js',
  'https://jojo.test/jojo/assets/vendor-def456.js',
  'https://jojo.test/jojo/assets/index-789abc.css',
]

/** Everything `startOffline` started has run: the registration and its `then`. */
const settled = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0))
}

async function start(build: 'production' | 'development', base = '/jojo/') {
  vi.stubEnv('DEV', build === 'development')
  vi.stubEnv('BASE_URL', base)
  vi.resetModules()
  const { startOffline } = await import('./offline')
  startOffline()
  await settled()
}

beforeEach(() => {
  vi.unstubAllEnvs()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('starting offline support', () => {
  it('does nothing at all in a browser without service workers', async () => {
    const p = page({ serviceWorker: false })
    await expect(start('production')).resolves.toBeUndefined()
    expect(p.order).toEqual([])
    expect(p.doc.count('visibilitychange')).toBe(0)
  })

  it('registers the worker under the app’s own base path, with that scope', async () => {
    const pages = page()
    await start('production', '/jojo/')
    expect(pages.registered).toEqual([{ url: '/jojo/sw.js', scope: '/jojo/' }])

    const local = page()
    await start('production', '/')
    expect(local.registered).toEqual([{ url: '/sw.js', scope: '/' }])
  })

  it('is listening for the worker’s question before it registers', async () => {
    const p = page()
    await start('production')
    expect(p.order).toEqual(['listen:message', 'startMessages', 'register'])
  })

  it('leaves a working app when the browser refuses the registration', async () => {
    const p = page()
    p.register = async () => {
      throw new Error('The operation is insecure.')
    }
    // An unhandled rejection would fail the run: the refusal has to be swallowed.
    await start('production')
    await settled()
    expect(p.registered).toHaveLength(1)
    // No handshake was set up against a registration that never happened.
    expect(p.doc.count('visibilitychange')).toBe(0)
  })
})

describe('in development', () => {
  it('registers nothing, and takes away a worker and the caches a preview left behind', async () => {
    const p = page()
    await start('development')

    expect(p.registered).toEqual([])
    expect(p.order).toEqual([])
    expect(p.unregistered).toEqual(['preview', 'older'])
    // jojo's own caches only: another local project's cache is not ours to clear.
    expect(p.deletedCaches).toEqual(['jojo-precache-abc123', 'jojo-runtime'])
  })
})

describe('the update handshake', () => {
  it('tells a worker that asks which build this window is running, on the port it sent', async () => {
    const p = page()
    await start('production')
    const answers: unknown[] = []
    const port = { postMessage: (message: unknown) => void answers.push(message) }

    p.sw.fire('message', { data: { type: 'jojo:which-build' }, ports: [port] })
    expect(answers).toEqual([{ assets: ASSETS }])
    expect(p.selectors.at(-1)).toBe(
      'script[src], link[rel="modulepreload"][href], link[rel="stylesheet"][href]',
    )
  })

  it('answers nothing else a worker sends, and survives a question with no port', async () => {
    const p = page()
    await start('production')
    const answers: unknown[] = []
    const port = { postMessage: (message: unknown) => void answers.push(message) }

    p.sw.fire('message', { data: { type: 'jojo:take-over' }, ports: [port] })
    p.sw.fire('message', { data: 'jojo:which-build', ports: [port] })
    p.sw.fire('message', { data: null, ports: [port] })
    expect(answers).toEqual([])
    expect(() => {
      p.sw.fire('message', { data: { type: 'jojo:which-build' }, ports: [] })
    }).not.toThrow()
  })

  it('offers its build to a worker found waiting when the page loads', async () => {
    const p = page()
    const waiting = worker('installed')
    p.registration.waiting = waiting
    await start('production')
    expect(waiting.sent).toEqual([{ type: 'jojo:take-over', assets: ASSETS }])
  })

  it('offers it once a worker that was installing has finished, and not before', async () => {
    const p = page()
    const installing = worker('installing')
    p.registration.installing = installing
    await start('production')
    expect(installing.sent).toEqual([])

    // Still installing: a state change that is not the one that matters.
    installing.on.fire('statechange')
    expect(installing.sent).toEqual([])

    // Nor does an install that came to nothing prompt an offer to whatever
    // else is waiting.
    const other = worker('installed')
    p.registration.waiting = other
    installing.state = 'redundant'
    installing.on.fire('statechange')
    expect(other.sent).toEqual([])

    installing.state = 'installed'
    p.registration.waiting = installing
    installing.on.fire('statechange')
    expect(installing.sent).toEqual([{ type: 'jojo:take-over', assets: ASSETS }])
  })

  it('watches an update that is found later, too', async () => {
    const p = page()
    await start('production')

    const update = worker('installing')
    p.registration.installing = update
    p.registration.on.fire('updatefound')
    update.state = 'installed'
    p.registration.waiting = update
    update.on.fire('statechange')

    expect(update.sent).toEqual([{ type: 'jojo:take-over', assets: ASSETS }])
  })

  it('offers again when the tab comes back into view, and not while it is hidden', async () => {
    const p = page()
    const waiting = worker('installed')
    p.registration.waiting = waiting
    await start('production')
    waiting.sent.length = 0

    p.visibility = 'hidden'
    p.doc.fire('visibilitychange')
    expect(waiting.sent).toEqual([])

    p.visibility = 'visible'
    p.doc.fire('visibilitychange')
    expect(waiting.sent).toEqual([{ type: 'jojo:take-over', assets: ASSETS }])
  })
})
