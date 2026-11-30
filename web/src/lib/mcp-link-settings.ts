/**
 * The MCP link's settings and the options it is started with — the provider's
 * decisions, where a test can run them.
 *
 * These were the body of `McpLinkProvider` (`mcp-link-provider.tsx`), which no
 * test executed: it renders, and nothing here mounts (D20). A change could have
 * read a missing `enabled` as on — the link switched on for everyone who never
 * asked — or dropped `allow: mcpAllowed`, handing Claude Code the two tools
 * nothing can take back, with nothing failing. `mcp-link-settings.test.ts`
 * runs these; the provider keeps the React state, the storage and the effects.
 */
import type { ToolHost } from '@jojo/service/agent/execute'
import { mcpAllowed } from '@jojo/service/agent/mcp'
import { BRIDGE_ADDRESS } from '@/lib/mcp-link'
import type { LinkStatus, LinkTransport, runLink } from '@/lib/mcp-link'

/** What this browser keeps: the switch, and the token the bridge was started with. */
export type StoredLink = { enabled: boolean; token: string }

/**
 * The stored link, read. Only `enabled === true` is on, and anything that does
 * not parse is off with no token: the link is opt-in.
 */
export function parseLink(raw: string | null): StoredLink {
  try {
    const parsed = JSON.parse(raw ?? '{}') as Partial<StoredLink>
    return {
      enabled: parsed.enabled === true,
      token: typeof parsed.token === 'string' ? parsed.token : '',
    }
  } catch {
    return { enabled: false, token: '' }
  }
}

/** Whether the link runs: switched on, and with a token to present. */
export function linkIsOn(stored: StoredLink): boolean {
  return stored.enabled && stored.token !== ''
}

/** Pages served from this machine; only they may call the bridge without the extension. */
export function isServedLocally(hostname: string): boolean {
  return ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
}

/**
 * The switch turned. The token is minted on first use rather than on every
 * load, so a person who never turns this on never has a credential sitting in
 * their storage.
 */
export function withEnabled(token: string, enabled: boolean, mint: () => string): StoredLink {
  return { enabled, token: token === '' ? mint() : token }
}

/** A new token, the switch left as it was. */
export function withNewToken(enabled: boolean, mint: () => string): StoredLink {
  return { enabled, token: mint() }
}

/**
 * What `runLink` is started with: the bridge's address, this browser's token,
 * the road the requests take, and the tool policy.
 */
export function linkOptions(
  link: {
    token: string
    /** `isServedLocally`: a page from this machine calls the bridge itself. */
    local: boolean
    host: ToolHost
    signal: AbortSignal
    onStatus: (status: LinkStatus) => void
    onServed: (method: string) => void
  },
  transports: { direct: () => LinkTransport; extension: LinkTransport },
): Parameters<typeof runLink>[0] {
  return {
    address: BRIDGE_ADDRESS,
    token: link.token,
    transport: link.local ? transports.direct() : transports.extension,
    host: link.host,
    // Everything except the two tools that cannot be undone. See `mcpAllowed`.
    allow: mcpAllowed,
    signal: link.signal,
    onStatus: link.onStatus,
    onServed: link.onServed,
  }
}
