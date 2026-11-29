import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { applyFills, fillsFor } from '@jojo/service/core/template'
import type { Application } from '@jojo/service/core/model'
import * as shared from '@jojo/service/core/url'
import {
  displayUrl,
  hostOf,
  hostOrNothing,
  hrefOf,
  isOpenableUrl,
  normalizeUrl,
  openHref,
} from './urls'

/**
 * What the open button beside a URL field is allowed to navigate to.
 *
 * `openHref` is `@jojo/service/core/url`'s now, re-exported by `urls.ts`, and
 * these cases run again here on purpose: this is the phone's import of it, and
 * the phone is where its `URL` differs.
 *
 * The refusals are the interesting half. This runs on a value the user is still
 * typing, so it is asked about half-written nonsense far more often than about a
 * finished address, and every case below is a string that reaches it. It runs on
 * Node here and on `react-native-url-polyfill` on the phone — `polyfills.ts`
 * explains why the difference matters, and it is the throwing behaviour of `new
 * URL` that both the refusals below depend on.
 */
describe('openHref', () => {
  it('opens a full address unchanged, query string and all', () => {
    expect(openHref('https://scholar.google.com/citations?user=drsx2nkAAAAJ&hl=en')).toBe(
      'https://scholar.google.com/citations?user=drsx2nkAAAAJ&hl=en',
    )
  })

  it('fills in the scheme people leave off', () => {
    expect(openHref('github.com/shaswata09')).toBe('https://github.com/shaswata09')
    expect(openHref('  linkedin.com/in/shaswatamitra  ')).toBe(
      'https://linkedin.com/in/shaswatamitra',
    )
  })

  it('offers nothing for an empty or half-typed field', () => {
    expect(openHref('')).toBeUndefined()
    expect(openHref('   ')).toBeUndefined()
    expect(openHref('htt')).toBeUndefined()
    expect(openHref('my site')).toBeUndefined()
  })

  it('refuses a host with no dot in it', () => {
    // Which is what keeps the button off the Settings endpoint field, where the
    // value is `http://localhost:11434` and a browser is not the point.
    expect(openHref('http://localhost:11434')).toBeUndefined()
    expect(openHref('notes')).toBeUndefined()
  })

  it('refuses a scheme that is not http', () => {
    expect(openHref('javascript:alert(1)')).toBeUndefined()
    expect(openHref('ftp://files.rice.edu')).toBeUndefined()
    expect(openHref('data:text/html,hi')).toBeUndefined()
  })

  it('refuses an email rather than normalising it into a website', () => {
    // The trap: `normalizeUrl` only looks for `scheme://`, so this would become
    // `https://mailto:mockemail@email.com` — which parses, as username `mailto`
    // on host `email.com`, and offers to open a site nobody named.
    expect(openHref('mailto:mockemail@email.com')).toBeUndefined()
    expect(openHref('tel:+15550100')).toBeUndefined()
  })

  it('still normalises a host that carries a port', () => {
    // `jobs.rice.edu:8080` looks like an opaque scheme to a careless regex.
    expect(openHref('jobs.rice.edu:8080/postings')).toBe('https://jobs.rice.edu:8080/postings')
  })
})

/**
 * One host rule, for both apps.
 *
 * This file was a second copy of the web's URL module, and the copy had
 * drifted: `hostOrNothing` read `new URL().host`, so the phone's draft sheet
 * filled `[PORTAL]` with `www.jobs.rice.edu` where the web's dialog wrote
 * `jobs.rice.edu` for the same application. The rules are
 * `@jojo/service/core/url` now and the template engine is
 * `@jojo/service/core/template`; these cases hold the phone to them.
 */
describe('the host the phone shows is the host the web shows', () => {
  const RICE = 'https://www.jobs.rice.edu/postings/1/'
  const app = { id: 'app:1', org: 'Rice', role: 'Statistics', url: RICE } as Application

  it('drafts [PORTAL] without www., exactly as the shared engine fills it', () => {
    // Failed before the move: 'www.jobs.rice.edu' on the phone.
    expect(hostOrNothing(RICE)).toBe('jobs.rice.edu')
    expect(hostOrNothing(RICE)).toBe(fillsFor(app).PORTAL)
    expect(applyFills('Sent through [PORTAL].', fillsFor(app))).toBe('Sent through jobs.rice.edu.')
  })

  it('drops a port from the portal too, which `.host` kept', () => {
    expect(hostOrNothing('https://www.jobs.rice.edu:8443/postings/1')).toBe('jobs.rice.edu')
  })

  it('says nothing, rather than guessing, when there is no address to read', () => {
    expect(hostOrNothing(undefined)).toBeUndefined()
    expect(hostOrNothing('')).toBeUndefined()
    expect(hostOrNothing('see the email')).toBeUndefined()
  })

  it('reads the same host on the application page, and falls back to the raw string', () => {
    expect(hostOf(RICE)).toBe(shared.hostOf(RICE))
    expect(hostOf('jobs.rice.edu/postings/29411')).toBe('jobs.rice.edu')
    // The fallback is the one thing the phone adds: its screens show what was
    // typed when it is not an address, where the web writes `?? url` per site.
    expect(hostOf('see the email')).toBe('see the email')
  })

  it('carries no second copy of the shared rules', () => {
    expect(normalizeUrl).toBe(shared.normalizeUrl)
    expect(openHref).toBe(shared.openHref)
    expect(isOpenableUrl).toBe(shared.isOpenableUrl)
    expect(displayUrl).toBe(shared.pathLabel)
  })

  it('keeps hrefOf, the one reading only the phone needs', () => {
    expect(hrefOf('jobs.rice.edu/postings/29411')).toBe('https://jobs.rice.edu/postings/29411')
    expect(hrefOf('http://jobs.rice.edu')).toBe('http://jobs.rice.edu')
  })

  it('leaves the draft sheet no template engine of its own', () => {
    // Source read: the sheet is a React Native component this runner does not
    // render, and the drift was a private copy of four declarations inside it.
    const sheet = readFileSync(
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'sheets', 'DraftSheet.tsx'),
      'utf8',
    )
    expect(sheet).toContain("from '@jojo/service/core/template'")
    expect(sheet).not.toMatch(/\b(?:const|function)\s+(?:BLANK|fillsFor|applyFills|blanksIn)\b/)
    expect(sheet).not.toContain('hostOrNothing')
  })
})
