/**
 * The MCP link is off until it is switched on, keeps its token, and is started
 * with the tool policy that withholds what cannot be undone.
 *
 * `McpLinkProvider` renders, so nothing here mounts it (D20), and its body was
 * never run: `mcp-link.test.ts` hands `runLink` its own `allow`. The
 * provider's decisions are `mcp-link-settings.ts` now, run below; the last
 * block reads the provider's one call into them.
 */

import { describe, expect, it } from 'vitest'
import type { ToolHost } from '@jojo/service/agent/execute'
import { MCP_WITHHELD, mcpAllowed } from '@jojo/service/agent/mcp'
import { BRIDGE_ADDRESS } from '@/lib/mcp-link'
import type { LinkTransport } from '@/lib/mcp-link'
import providerSource from './mcp-link-provider.tsx?raw'
import {
  isServedLocally,
  linkIsOn,
  linkOptions,
  parseLink,
  withEnabled,
  withNewToken,
} from './mcp-link-settings'

const OFF = { enabled: false, token: '' }

describe('the stored link', () => {
  it('is off, with no token, when nothing or nothing readable is stored', () => {
    for (const raw of [null, '{}', 'not json', 'null', '[]', '"on"']) {
      expect(parseLink(raw), String(raw)).toEqual(OFF)
    }
  })

  it('is on only when the switch was stored as exactly true', () => {
    expect(parseLink('{"enabled":true,"token":"abc"}')).toEqual({ enabled: true, token: 'abc' })
    for (const enabled of ['"true"', '1', 'null', 'false']) {
      expect(parseLink(`{"enabled":${enabled},"token":"abc"}`).enabled, enabled).toBe(false)
    }
  })

  it('keeps a stored token, and drops one that is not text', () => {
    expect(parseLink('{"token":"abc"}')).toEqual({ enabled: false, token: 'abc' })
    expect(parseLink('{"enabled":true,"token":42}')).toEqual({ enabled: true, token: '' })
  })

  it('runs only when switched on and holding a token', () => {
    expect(linkIsOn({ enabled: true, token: 'abc' })).toBe(true)
    expect(linkIsOn({ enabled: true, token: '' })).toBe(false)
    expect(linkIsOn({ enabled: false, token: 'abc' })).toBe(false)
    expect(linkIsOn(parseLink(null))).toBe(false)
  })
})

describe('turning the link on and off', () => {
  const minted = () => {
    let n = 0
    return {
      mint: () => `token-${String(++n)}`,
      count: () => n,
    }
  }

  it('mints a token the first time it is switched on, and stores it with the switch', () => {
    const m = minted()
    const next = withEnabled('', true, m.mint)
    expect(next).toEqual({ enabled: true, token: 'token-1' })
    expect(linkIsOn(next)).toBe(true)
    expect(parseLink(JSON.stringify(next))).toEqual(next)
  })

  it('keeps the token it has when switched off and on again', () => {
    const m = minted()
    expect(withEnabled('kept', false, m.mint)).toEqual({ enabled: false, token: 'kept' })
    expect(withEnabled('kept', true, m.mint)).toEqual({ enabled: true, token: 'kept' })
    expect(m.count()).toBe(0)
  })

  it('replaces the token on Regenerate and leaves the switch as it was', () => {
    const m = minted()
    expect(withNewToken(true, m.mint)).toEqual({ enabled: true, token: 'token-1' })
    expect(withNewToken(false, m.mint)).toEqual({ enabled: false, token: 'token-2' })
  })
})

describe('what the link is started with', () => {
  const host = {} as ToolHost
  const direct: LinkTransport = async () => ({ ok: false, reason: 'direct' }) as never
  const extension: LinkTransport = async () => ({ ok: false, reason: 'extension' }) as never
  const transports = { direct: () => direct, extension }
  const options = (local: boolean) =>
    linkOptions(
      {
        token: 'abc',
        local,
        host,
        signal: new AbortController().signal,
        onStatus: () => {},
        onServed: () => {},
      },
      transports,
    )

  it('passes the policy that withholds the tools nothing can take back', () => {
    const o = options(true)
    expect(o.allow).toBe(mcpAllowed)
    expect(MCP_WITHHELD.length).toBeGreaterThan(0)
    for (const name of MCP_WITHHELD) expect(o.allow?.(name), name).toBe(false)
    expect(o.allow?.('application.create')).toBe(true)
  })

  it('talks to the bridge at its address, with this browser’s token and host', () => {
    const o = options(false)
    expect(o.address).toBe(BRIDGE_ADDRESS)
    expect(o.token).toBe('abc')
    expect(o.host).toBe(host)
  })

  it('calls the bridge itself only from a page served by this machine', () => {
    expect(options(true).transport).toBe(direct)
    expect(options(false).transport).toBe(extension)
    for (const hostname of ['localhost', '127.0.0.1', '[::1]']) {
      expect(isServedLocally(hostname), hostname).toBe(true)
    }
    for (const hostname of ['example.github.io', 'example.org', '127.0.0.2', '']) {
      expect(isServedLocally(hostname), hostname).toBe(false)
    }
  })
})

describe('the provider’s call into them (source text)', () => {
  const code = providerSource.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1')

  it('starts the link from `linkOptions`, reads the switch with `parseLink` and runs only when on', () => {
    expect(code).toMatch(/runLink\(\s*linkOptions\(/)
    expect(code).not.toMatch(/allow:/)
    expect(code).toMatch(/const load = \(\): Stored => parseLink\(readStored\(STORAGE_KEY\)\)/)
    expect(code).toMatch(/const on = linkIsOn\(stored\)/)
    expect(code).toMatch(/if \(!on\) return/)
  })
})
