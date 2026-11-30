/**
 * The smoke test's own two decisions (Q358).
 *
 * `scripts/smoke.mjs` opens the built app in Chrome, and what it serves has to
 * be what the static host serves or the check is about some other site. So the
 * rule for "what does this path get" is a plain function, run here: a file, the
 * 404 page for a deep link, and a 404 for anything outside the base path —
 * which is the answer that makes a bundle built for the wrong base fail before
 * it is deployed. The browser half cannot be run in this suite (it needs a
 * Chrome); the gate and CI run it, `service/test/ci.requests.test.ts` holds
 * that they do, and `service/test/smoke-run.test.ts` runs the script's two
 * refusals (no build, no browser), which need Node's own modules.
 */
import { describe, expect, it } from 'vitest'
import { byName, findChrome } from '../../scripts/cdp.mjs'
import { answerFor, normaliseBase } from '../../scripts/smoke.mjs'

// POSIX paths, as on the machines the gate and CI run on.
const DIST = '/srv/dist'
const at = (...parts: string[]) => [DIST, ...parts].join('/')

/** A build holding exactly these files. */
const build = (...files: string[]) => {
  const held = new Set(files.map((file) => at(file)))
  return (file: string) => held.has(file)
}

const SITE = build('index.html', '404.html', 'assets/app.js', 'transfer/index.html')

describe('what the smoke test’s server answers, as a static host would', () => {
  it('serves a file that is in the build', () => {
    expect(answerFor('/assets/app.js', { dist: DIST, base: '/', exists: SITE })).toEqual({
      status: 200,
      file: at('assets', 'app.js'),
    })
  })

  it('serves the index for the base path itself and for a folder that has one', () => {
    expect(answerFor('/', { dist: DIST, base: '/', exists: SITE })).toEqual({
      status: 200,
      file: at('index.html'),
    })
    expect(answerFor('/transfer/', { dist: DIST, base: '/', exists: SITE }).file).toBe(
      at('transfer', 'index.html'),
    )
  })

  it('answers a deep link with the 404 page and a 404 status, as GitHub Pages does', () => {
    expect(answerFor('/applications/rice', { dist: DIST, base: '/', exists: SITE })).toEqual({
      status: 404,
      file: at('404.html'),
    })
  })

  it('finds nothing to send for a missing path when the build has no 404 page', () => {
    const bare = build('index.html')
    expect(answerFor('/applications', { dist: DIST, base: '/', exists: bare })).toEqual({
      status: 404,
      file: null,
    })
  })

  it('serves the build only under its base path', () => {
    const under = { dist: DIST, base: '/jojo/', exists: SITE }
    expect(answerFor('/jojo/assets/app.js', under)).toEqual({
      status: 200,
      file: at('assets', 'app.js'),
    })
    expect(answerFor('/jojo/', under).file).toBe(at('index.html'))
    // A bundle built for `/` asks for this, and must not be given it.
    expect(answerFor('/assets/app.js', under).status).toBe(404)
    expect(answerFor('/', under).status).toBe(404)
  })

  it('never serves a file outside the build, however the path climbs', () => {
    const everything = () => true
    for (const climb of ['/../secret.txt', '/assets/../../secret.txt', '/..%2f..%2fetc/passwd']) {
      const got = answerFor(decodeURIComponent(climb), {
        dist: DIST,
        base: '/',
        exists: everything,
      })
      expect(got.file === null || got.file.startsWith(`${DIST}/`), climb).toBe(true)
      expect(got.file, climb).not.toContain('secret.txt')
    }
    // The folder next door, whose name merely starts the same way.
    expect(
      answerFor('/../dist-old/x.js', { dist: DIST, base: '/', exists: everything }).status,
    ).toBe(404)
  })

  it('reads a base path with or without its slashes', () => {
    expect(normaliseBase('/')).toBe('/')
    expect(normaliseBase('')).toBe('/')
    expect(normaliseBase('jojo')).toBe('/jojo/')
    expect(normaliseBase('/jojo')).toBe('/jojo/')
    expect(normaliseBase('/tools/jojo/')).toBe('/tools/jojo/')
  })
})

describe('which browser the smoke test drives', () => {
  const linux = (file: string) => file === '/usr/bin/google-chrome'

  it('uses the one JOJO_CHROME names, over any it could find', () => {
    const named = '/opt/chrome-for-testing/chrome'
    expect(findChrome({ JOJO_CHROME: named }, (file) => file === named || linux(file))).toBe(named)
  })

  it('reports none, rather than another browser, when the named one is not there', () => {
    expect(findChrome({ JOJO_CHROME: '/nowhere/chrome' }, linux)).toBeNull()
  })

  it('finds a Chrome in a usual place when none is named', () => {
    expect(findChrome({}, linux)).toBe('/usr/bin/google-chrome')
  })

  it('reports none when the machine has no Chrome, so the run can fail instead of skip', () => {
    expect(findChrome({}, () => false)).toBeNull()
  })

  it('looks an element up by the name a person reads, quoted safely', () => {
    const find = byName('button', 'Say "hi" </script>')
    expect(find).toContain(JSON.stringify('Say "hi" </script>'))
    expect(find).toContain('aria-label')
  })
})
