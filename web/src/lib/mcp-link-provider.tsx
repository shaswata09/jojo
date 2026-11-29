import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { ToolHost } from '@jojo/service/agent/execute'
import { mcpAllowed } from '@jojo/service/agent/mcp'
import { useToolHost } from '@jojo/service/react/use-tool-host'
import { i18next } from '@/i18n/i18n'
import { relayToBridge } from '@/lib/capture-bridge'
import { BRIDGE_ADDRESS, directTransport, mintToken, runElected, runLink } from '@/lib/mcp-link'
import { McpLinkContext } from '@/lib/mcp-link-context'
import { withdrawOnPageHide } from '@/lib/tab-leader'
import type { McpLink } from '@/lib/mcp-link-context'
import type { LinkStatus, LinkTransport } from '@/lib/mcp-link'
import { useReadDocument } from '@/lib/read-document'
import { readStored, writeStored } from '@/lib/storage'

/**
 * The MCP link, switched on or off, and kept running while jojo is open.
 *
 * ## Why above the router
 *
 * Mounted beside `PipelinesProvider`, for the same reason it is up there: a link
 * that lived in the Settings page would stop answering Claude Code the moment
 * the person went to another page to look at what it had just done.
 *
 * ## What is stored, and where
 *
 * The switch and the token, in this browser's storage — beside the model
 * settings rather than in the graph, because both describe this machine rather
 * than the person's records. A token that travelled with a Transfer to a phone
 * would be a credential for a bridge on a computer the phone has never seen.
 *
 * ## Which road the requests take
 *
 * A page served from this machine — the development server — can call the
 * bridge itself. A page served from the web cannot: it is https, and Chrome's
 * Local Network Access gate keeps it away from 127.0.0.1. That page asks the
 * jojo extension to carry each request instead, which is what the extension
 * already does for the document reader and for model providers without CORS.
 */

const STORAGE_KEY = 'jojo/mcp-link/v1'

type Stored = { enabled: boolean; token: string }

function load(): Stored {
  try {
    const parsed = JSON.parse(readStored(STORAGE_KEY) ?? '{}') as Partial<Stored>
    return {
      enabled: parsed.enabled === true,
      token: typeof parsed.token === 'string' ? parsed.token : '',
    }
  } catch {
    return { enabled: false, token: '' }
  }
}

/** Pages served from this machine; only they may call the bridge without the extension. */
const servedLocally = () => ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)

const throughExtension: LinkTransport = (request, signal) => relayToBridge(request, signal)

export function McpLinkProvider({ children }: { children: ReactNode }) {
  const [stored, setStored] = useState(load)
  const [status, setStatus] = useState<LinkStatus>({ state: 'searching' })
  const [served, setServed] = useState(0)
  const [lastMethod, setLastMethod] = useState<string | null>(null)

  /*
   * The same host the assistant runs against — `useToolHost` — with the same
   * document reader, so a client asking to read a CV gets exactly what the
   * assistant would.
   */
  const readDocument = useReadDocument()
  const host = useToolHost({ convert: readDocument })
  const hostRef = useRef(host)
  useEffect(() => {
    hostRef.current = host
  }, [host])

  /*
   * Stable for the life of the provider, so the loop is not torn down and
   * re-attached every time the reader address changes. Every call reads the
   * current host through the ref, which is the property `useToolHost` exists
   * to keep: a getter, never a captured value.
   */
  const live = useMemo<ToolHost>(
    () => ({
      memory: () => hostRef.current.memory(),
      today: () => hostRef.current.today(),
      check: (name, input) => hostRef.current.check(name, input),
      run: (name, input) => hostRef.current.run(name, input),
      convert: (fileId) =>
        hostRef.current.convert?.(fileId) ??
        Promise.resolve({ ok: false as const, reason: 'No document reader is connected.' }),
    }),
    [],
  )

  const on = stored.enabled && stored.token !== ''
  const local = servedLocally()
  /** Bumped when the page comes back from the back/forward cache, to ask for the lock again. */
  const [shown, setShown] = useState(0)

  useEffect(() => {
    if (!on) return
    const controller = new AbortController()
    // One tab of this browser runs the link at a time; see `runElected`.
    void runElected(
      controller.signal,
      () =>
        runLink({
          address: BRIDGE_ADDRESS,
          token: stored.token,
          transport: local ? directTransport() : throughExtension,
          host: live,
          // Everything except the two tools that cannot be undone. See `mcpAllowed`.
          allow: mcpAllowed,
          signal: controller.signal,
          onStatus: setStatus,
          onServed: (method) => {
            setServed((n) => n + 1)
            setLastMethod(method)
          },
        }),
      () => {
        setStatus({
          state: 'searching',
          reason: i18next.t('messages:mcpLink.otherTab'),
        })
      },
    )
    // Out of line when the page is hidden for navigation, back in line when it
    // is restored — the trap `useTabLeader` measured (review 3, multitab-2).
    const stopListening = withdrawOnPageHide(
      () => {
        controller.abort()
      },
      () => {
        setShown((n) => n + 1)
      },
    )
    return () => {
      stopListening()
      controller.abort()
    }
  }, [on, stored.token, local, live, shown])

  /*
   * Another tab's switch or new token, taken in here.
   *
   * Only one tab runs the link (`runElected`), and it is rarely the one the
   * person is looking at. Read once at mount, a switch turned off in tab B left
   * tab A holding the lock and answering Claude Code with the old token —
   * consent withdrawn on screen and still in force behind it. The `storage`
   * event reaches every OTHER tab of this origin, so the holder's `on` goes
   * false (its effect aborts, the lock is released) or its token changes (the
   * loop restarts with the new one). `key === null` is a cleared storage.
   */
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY || event.key === null) setStored(load())
    }
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  const save = useCallback((next: Stored) => {
    setStored(next)
    writeStored(STORAGE_KEY, JSON.stringify(next))
  }, [])

  const setEnabled = useCallback(
    (enabled: boolean) => {
      // Minted on first use rather than on every load, so a person who never
      // turns this on never has a credential sitting in their storage.
      save({ enabled, token: stored.token === '' ? mintToken() : stored.token })
    },
    [save, stored.token],
  )

  const regenerate = useCallback(() => {
    save({ enabled: stored.enabled, token: mintToken() })
    setServed(0)
    setLastMethod(null)
  }, [save, stored.enabled])

  const value = useMemo<McpLink>(
    () => ({
      enabled: stored.enabled,
      token: stored.token,
      status: on ? status : { state: 'off' },
      served,
      lastMethod,
      viaExtension: !local,
      setEnabled,
      regenerate,
    }),
    [stored, on, status, served, lastMethod, local, setEnabled, regenerate],
  )

  return <McpLinkContext.Provider value={value}>{children}</McpLinkContext.Provider>
}
