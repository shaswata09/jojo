/**
 * L3 — the Model Context Protocol, as a pure function from request to response.
 *
 * MCP is JSON-RPC 2.0 over some transport. The protocol is the part with rules
 * worth testing; the transport is a socket, a pipe, or — here — a function call
 * inside the same process. Keeping them apart is what lets this be tested
 * without either, and is the same split `model-server.ts` makes for the LLM
 * client: `check-platform` bans the network from this layer, so the protocol is
 * data and whoever carries it lives in the app.
 *
 * WHY AN IN-PROCESS MCP SERVER IS NOT A CONTRADICTION. jojo itself opens no
 * port: it is a browser tab and a phone app, and a local-first app that listened
 * on a socket would be a different promise. What MCP buys without a socket is
 * the interface — one tool list, one call shape, one error convention, generated
 * from the registry rather than written twice.
 *
 * The transport, when a person wants one, lives outside this package and
 * outside the app. `web/public/jojo-bridge.mjs` is a small program they run
 * themselves, which listens on 127.0.0.1 for a client such as Claude Code; the
 * tab keeps a line open to it (`web/src/lib/mcp-link.ts`) and answers every
 * message by calling `handleMcp` below against the live records. The tab stays
 * the server. Nothing in here changed to allow that, which was the point of
 * keeping the protocol a function.
 *
 * The `isError` convention is the part people get wrong. A tool that refuses is
 * NOT a JSON-RPC error: the call succeeded, the tool said no, and the model has
 * to see the reason as content it can act on. JSON-RPC errors are reserved for
 * the protocol going wrong — unknown method, malformed request — which is a bug
 * in the client rather than something a model can recover from.
 */

import { CATALOG, IRREVERSIBLE, mcpSpecs, resolveEntry, toMcpSpec } from './catalog'
import { callTool, renderOutcome } from './execute'
import type { ToolHost } from './execute'

/** The revision this speaks. Sent back on initialize so a client can refuse. */
export const MCP_PROTOCOL_VERSION = '2025-06-18'

export const MCP_SERVER_INFO = {
  name: 'jojo',
  title: 'jojo — your job search, on your device',
  version: '1',
} as const

export type JsonRpcId = string | number | null

export type McpRequest = {
  jsonrpc: '2.0'
  id?: JsonRpcId
  method: string
  params?: unknown
}

export type McpResponse =
  | { jsonrpc: '2.0'; id: JsonRpcId; result: unknown }
  | { jsonrpc: '2.0'; id: JsonRpcId; error: { code: number; message: string } }

/**
 * What a particular connection may reach.
 *
 * `allow` takes a REGISTRY name — `memory.reset`, never `memory_reset` — so a
 * policy is written once, in the spelling the rest of the app uses, whichever
 * spelling the client sends.
 */
export type McpOptions = {
  /**
   * Defaults to `mcpAllowed`, never to "everything". It used to fail open: a
   * caller that forgot it handed a client `memory.reset` and `memory.clear`.
   * Exposing the withheld pair takes an explicit `allow: () => true`.
   */
  allow?: (toolName: string) => boolean
}

/**
 * The two tools an outside client is never offered.
 *
 * Not "the destructive ones". Deletes are journalled like any other write, so
 * Undo in the tab reverses them, and the client already asks before running one
 * because the catalog marks it `destructiveHint`. These two are different in
 * kind: `memory.reset` and `memory.clear` replace the store rather than editing
 * it, and nothing can take them back. They are also the two the retriever
 * already strips unless asked for by name — the same judgement, applied at a
 * different door.
 *
 * The same LIST as well, since both are the catalog's `IRREVERSIBLE`: derived
 * from `destructive && !undoable` rather than written out here, so a third tool
 * that nothing can take back is withheld from the day it is added.
 */
export const MCP_WITHHELD: readonly string[] = IRREVERSIBLE

/** The policy the MCP link applies: everything except `MCP_WITHHELD`. */
export const mcpAllowed = (toolName: string): boolean => !MCP_WITHHELD.includes(toolName)

/** JSON-RPC's reserved codes. Only the three that can actually happen here. */
const METHOD_NOT_FOUND = -32601
const INVALID_PARAMS = -32602
const INVALID_REQUEST = -32600

const ok = (id: JsonRpcId, result: unknown): McpResponse => ({ jsonrpc: '2.0', id, result })
const err = (id: JsonRpcId, code: number, message: string): McpResponse => ({
  jsonrpc: '2.0',
  id,
  error: { code, message },
})

/**
 * Handles one message.
 *
 * Async because `tools/call` may be: reading a document goes out to MarkItDown.
 * Every other method resolves immediately and the promise costs a microtask.
 *
 * Returns `null` for a notification — a message with no `id`, which JSON-RPC
 * says must not be answered. `notifications/initialized` is the one that
 * actually arrives, and answering it is a protocol violation that some clients
 * treat as fatal.
 *
 * `options.allow` narrows what this connection can reach. It is applied at BOTH
 * doors — `tools/list` and `tools/call` — and the second is the one that
 * matters: a client that never saw a tool in the list can still send its name,
 * and a policy that only hid it would be the same prompt-only narrowing
 * `loop.ts` was once caught running.
 */
export async function handleMcp(
  host: ToolHost,
  request: unknown,
  options: McpOptions = {},
): Promise<McpResponse | null> {
  if (typeof request !== 'object' || request === null) {
    return err(null, INVALID_REQUEST, 'Request must be a JSON-RPC object.')
  }
  const { id = null, method, params } = request as McpRequest
  if (typeof method !== 'string') {
    return err(id, INVALID_REQUEST, 'Request is missing a method.')
  }

  // Notifications carry no id and get no reply, whatever they say.
  const isNotification = !('id' in (request as object)) || (request as McpRequest).id === undefined
  if (method.startsWith('notifications/')) return isNotification ? null : ok(id, {})

  const allow = options.allow ?? mcpAllowed

  switch (method) {
    case 'initialize':
      return ok(id, {
        protocolVersion: MCP_PROTOCOL_VERSION,
        // Only what is true. No prompts, no resources, no sampling — declaring a
        // capability this server does not implement is how a client hangs
        // waiting for a list that never comes.
        capabilities: { tools: { listChanged: false } },
        serverInfo: MCP_SERVER_INFO,
        instructions:
          'Every record lives on this device. Read before you write: most tools need the id of an existing record, and memory.overview then memory.search is the cheapest way to find one.',
      })

    case 'ping':
      return ok(id, {})

    case 'tools/list':
      // No cursor: ninety-five tools is one page, and paginating a list that
      // never grows past a screen is a second code path with no second caller.
      // The count is pinned in `catalog.test.ts`, so this line is told when it
      // stops being true rather than quietly becoming a different claim.
      return ok(id, {
        tools: CATALOG.filter((entry) => allow(entry.name)).map(toMcpSpec),
      })

    case 'tools/call': {
      const p = params as { name?: unknown; arguments?: unknown } | undefined
      if (!p || typeof p.name !== 'string') {
        return err(id, INVALID_PARAMS, 'tools/call needs a string `name`.')
      }
      // Resolved to the registry name before the policy sees it, so asking for
      // `memory_reset` and `memory.reset` are refused alike. A name that is not
      // a tool at all falls through to `callTool`, which says so in its own
      // words.
      const entry = resolveEntry(p.name)
      if (entry !== undefined && !allow(entry.name)) {
        return ok(id, {
          content: [
            {
              type: 'text',
              text: `Error: ${entry.name} is not available over this connection. It cannot be undone, so it is only offered inside jojo itself, where the person can see what it would do.`,
            },
          ],
          isError: true,
        })
      }
      const outcome = await callTool(host, p.name, p.arguments)
      // A refusal is a RESULT, not a JSON-RPC error. The call succeeded; the
      // tool said no, and the model has to see why as content it can act on.
      return ok(id, {
        content: [{ type: 'text', text: renderOutcome(outcome) }],
        isError: !outcome.ok,
      })
    }

    default:
      return err(id, METHOD_NOT_FOUND, `This server does not implement ${method}.`)
  }
}

/**
 * The manifest a client would fetch, as a value.
 *
 * Exported separately because it is useful without the protocol: a settings
 * screen that wants to show "ninety-five tools are exposed" should not have to
 * hand-roll a JSON-RPC request to find out.
 */
export const mcpManifest = () => ({
  protocolVersion: MCP_PROTOCOL_VERSION,
  serverInfo: MCP_SERVER_INFO,
  tools: mcpSpecs(),
})
