/**
 * L4 — the model connection form, held in a component.
 *
 * Deliberately almost nothing. The form's rules are `core/model-connection`:
 * `connectionStep` is the reducer and `connectionActions` builds the handlers,
 * and both run in `core/model-connection.test.ts` without a renderer (D20).
 * What is left for a hook is the one thing only React can do — keep the form
 * between renders — so there is nothing in this file a test would need to
 * mount a component to reach.
 *
 * Both apps call it from their settings panel with the same five things from
 * `useModelSettings()` and their own `listModels`; see `ConnectionPorts`. The
 * JSX, the provider picker, the saved-servers list and the context-window edit
 * buffer stay in each panel, because those are where the two platforms really
 * differ.
 */

import { useReducer, useRef } from 'react'
import {
  connectionActions,
  connectionAt,
  connectionStep,
  isConnected,
} from '../core/model-connection'
import type { ConnectionActions, ConnectionPorts } from '../core/model-connection'
import type { ModelFailure } from '../core/model-server'

/** What a panel draws from: the fields, the verdict, and the handlers. */
export type ModelConnectionForm = ConnectionActions & {
  readonly endpoint: string
  readonly model: string
  readonly testing: boolean
  readonly failure: ModelFailure | null
  /** A test succeeded for what is in the boxes now. See `ModelConnection.tested`. */
  readonly connected: boolean
}

export function useModelConnection(ports: ConnectionPorts): ModelConnectionForm {
  // Seeded from the stored settings once, at mount: the boxes are an edit
  // buffer over them from then on, and every write goes back through `save`.
  const [form, send] = useReducer(connectionStep, ports.settings, connectionAt)
  // The form as of the latest render, for a test's answer to read when it
  // arrives: the handler that awaited it closed over the render it was pressed
  // in, and has to know whether the boxes have changed since.
  const latest = useRef(form)
  latest.current = form
  return {
    endpoint: form.endpoint,
    model: form.model,
    testing: form.testing,
    failure: form.failure,
    connected: isConnected(form),
    ...connectionActions(form, ports, send, () => latest.current),
  }
}
