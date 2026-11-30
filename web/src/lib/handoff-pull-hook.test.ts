/**
 * `useHandoffPull`, run: the answer to "Replace everything with what the phone
 * sent?", and what the phone is told about it.
 *
 * `handoff-pull.test.ts` covers the pull and the restore as functions, and
 * `handoff-pull.requests.test.ts` reads this hook's source for the lines that
 * matter. Neither runs it, and its rules are all about ORDER: one answer per
 * plan although the dialog fires two, the phone told what actually happened
 * and not what the screen moved on to, a restore that cannot be called off
 * once begun. A substring cannot see an order.
 *
 * No renderer (D20). React's four hooks used here are replaced by a store of
 * slots that survives between calls, so calling the hook again IS a re-render:
 * state set by one handler is what the next call's handlers close over.
 *
 * The phone is the real phone-side code, as in `handoff-pull.test.ts`; only
 * the wire and the restore's storage are stand-ins.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildBackup } from '@jojo/service/core/backup'
import { encodeAddress, groupCode, type DialAddress } from '@jojo/service/core/dial'
import { pathToken } from '@jojo/service/core/handoff'
import { asciiJsonBytes, createPullServer } from '@jojo/service/core/handoff-pull'
import {
  acceptPairing,
  beginPairing,
  completePairing,
  encodeOffer,
  type PairingState,
} from '@jojo/service/core/pairing'
import { createSecrets } from '@jojo/service/crypto/noble-secrets'

type WireResult = { ok: true; value: Uint8Array } | { ok: false; error: string }

const fake = vi.hoisted(() => {
  /** Hook state by call order, kept across calls of the hook. */
  let slots: unknown[] = []
  let at = 0
  const same = (a: readonly unknown[], b: readonly unknown[]) =>
    a.length === b.length && a.every((value, i) => Object.is(value, b[i]))
  const memo = <T>(make: () => T, deps: readonly unknown[]): T => {
    const i = at++
    const held = slots[i] as { value: T; deps: readonly unknown[] } | undefined
    if (held !== undefined && same(held.deps, deps)) return held.value
    const value = make()
    slots[i] = { value, deps }
    return value
  }
  return {
    react: {
      unmount: () => {
        slots = []
      },
      beginRender: () => {
        at = 0
      },
      useState: (initial: unknown) => {
        const i = at++
        if (!(i in slots)) slots[i] = initial
        return [
          slots[i],
          (next: unknown) => {
            slots[i] = next
          },
        ]
      },
      useRef: (initial: unknown) => {
        const i = at++
        if (!(i in slots)) slots[i] = { current: initial }
        return slots[i]
      },
      useMemo: memo,
      useCallback: <T>(fn: T, deps: readonly unknown[]) => memo(() => fn, deps),
    },
    /** The wire to the phone. */
    wire: {
      fetchPairing: (async () => ({ ok: false, error: 'handoff/unreachable' })) as (
        address: unknown,
        token: string,
      ) => Promise<WireResult>,
      fetchChunk: (async () => ({ ok: false, error: 'handoff/unreachable' })) as (
        address: unknown,
        token: string,
        request: Uint8Array,
      ) => Promise<WireResult>,
      /** Every outcome the phone was told, with the token of the session it was told on. */
      told: [] as { token: string; outcome: string }[],
    },
    repo: {} as Record<string, unknown>,
    blobs: {} as Record<string, unknown>,
    reported: [] as { event: string; params: unknown }[],
  }
})

vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: fake.react.useState,
  useRef: fake.react.useRef,
  useMemo: fake.react.useMemo,
  useCallback: fake.react.useCallback,
}))
vi.mock('@jojo/service/react/kg-context', () => ({ useKg: () => ({ repo: fake.repo }) }))
vi.mock('@/lib/vault-blobs', () => ({ useVaultBlobs: () => fake.blobs }))
vi.mock('@/lib/report-error', () => ({ reportError: () => {} }))
vi.mock('@/lib/analytics', () => ({
  report: (event: string, params: unknown) => void fake.reported.push({ event, params }),
}))
vi.mock('@/lib/handoff-client', async (original) => ({
  ...(await original<typeof import('@/lib/handoff-client')>()),
  fetchPairingResponse: (address: unknown, token: string) => fake.wire.fetchPairing(address, token),
  pullChunk: (address: unknown, token: string, request: Uint8Array) =>
    fake.wire.fetchChunk(address, token, request),
  tellOutcome: async (
    _address: unknown,
    token: string,
    _s: unknown,
    _k: unknown,
    outcome: string,
  ) => void fake.wire.told.push({ token, outcome }),
}))

// Under another name: the hook is called from plain functions here, on
// purpose, and its `use` prefix is what the rules-of-hooks lint goes by.
const { useHandoffPull: handoffPullHook } = await import('./handoff-pull')
type PullHook = typeof import('./handoff-pull').useHandoffPull
const { i18next } = await import('@/i18n/i18n')

const secrets = createSecrets()
const PHONE: DialAddress = { host: [192, 168, 1, 40], port: 8787 }

const node = (id: string) => ({
  id: `app:${id}`,
  type: 'application' as const,
  props: {
    slug: id,
    role: 'Research Engineer',
    note: '',
    roleTag: 'Researcher',
    stage: 'submitted',
    lastAction: 'Submitted',
    lastActionAt: '2026-01-01T00:00:00.000Z',
  },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

/** A phone that read this computer's screen and is serving its backup. */
async function phone() {
  const state: PairingState = await beginPairing(secrets, Date.now())
  const token = await pathToken(secrets, state.offer, 'pull')
  const accepted = await acceptPairing(secrets, encodeOffer(state.offer))
  if (!accepted.ok) throw new Error(accepted.error)
  const server = createPullServer(secrets, accepted.value.keys, async () =>
    asciiJsonBytes(
      JSON.stringify(
        buildBackup({
          exportedAt: '2026-11-15T10:00:00.000Z',
          nodes: [
            node('01a02b14-31db-7278-a6d7-c03d325832ba'),
            node('01a02b14-31db-7278-a6d7-c03d325832bb'),
          ] as never,
          edges: [],
          documents: [],
        }),
      ),
    ),
  )
  fake.wire.fetchPairing = async (_address, t) =>
    t === token
      ? { ok: true, value: accepted.value.response }
      : { ok: false, error: 'handoff/refused' }
  fake.wire.fetchChunk = async (_address, t, request) => {
    if (t !== token) return { ok: false, error: 'handoff/refused' }
    const answer = await server.answer(request)
    return answer.status === 200
      ? { ok: true, value: answer.body ?? new Uint8Array(0) }
      : { ok: false, error: 'handoff/refused' }
  }
  const complete = async (response: Uint8Array) => {
    const done = await completePairing(secrets, state, response, Date.now())
    return done.ok ? done.value : null
  }
  return { token, code: groupCode(encodeAddress(PHONE)), complete }
}

/**
 * This computer's records, as the restore sees them: one `replaceAll` per
 * restore, held open until the test lets it finish — a restore takes a while,
 * and everything worth testing happens while it does.
 */
function storage() {
  const restores: { finish: (ok?: boolean) => void }[] = []
  fake.repo = {
    meta: {
      schemaVersion: 1,
      createdAt: '2026-01-01T00:00:00.000Z',
      lastOpenedAt: '2026-01-01T00:00:00.000Z',
      dataSet: 'user',
      seededAt: null,
      handoverAt: null,
    },
    setMeta: vi.fn(),
    replaceAll: () =>
      new Promise((resolve) => {
        restores.push({
          finish: (ok = true) => {
            resolve(
              ok
                ? { ok: true, value: undefined }
                : { ok: false, error: { userMessage: 'The disk is full.' } },
            )
          },
        })
      }),
  }
  fake.blobs = { replaceAll: async (documents: readonly unknown[]) => documents.length }
  return restores
}

/** Lets a restore that has been allowed to finish run to its end. */
const settled = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0))
}

/** The hook as the panel holds it: every call is a render. */
function mounted(complete: Parameters<PullHook>[0]['complete']) {
  const render = () => {
    fake.react.beginRender()
    return handoffPullHook({ complete })
  }
  return { render }
}

/** A plan pulled from a phone and waiting for the person's answer. */
async function atTheQuestion() {
  const restores = storage()
  const from = await phone()
  const { render } = mounted(from.complete)
  await render().start(from.code, [from.token])
  const asked = render()
  expect(asked.stage).toBe('confirming')
  expect(asked.plan?.nodes).toHaveLength(2)
  expect(restores).toHaveLength(0)
  return { render, restores, from }
}

beforeEach(() => {
  fake.react.unmount()
  fake.wire.told.length = 0
  fake.reported.length = 0
  const map = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  })
  vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('answering "replace everything with what the phone sent?"', () => {
  it('writes nothing until the person agrees', async () => {
    const { restores } = await atTheQuestion()
    await settled()
    expect(restores).toHaveLength(0)
    expect(fake.wire.told).toEqual([])
  })

  it('restores once on yes, and is not then declined by the dialog closing', async () => {
    const { render, restores, from } = await atTheQuestion()
    const asked = render()

    // What `ConfirmDialog` does on its confirm button: `onConfirm()`, then
    // `onOpenChange(false)`, which the panel maps to a decline.
    const agreed = asked.confirm()
    asked.decline()
    // And a second press of the button, for good measure.
    void asked.confirm()

    expect(render().stage).toBe('restoring')
    expect(restores).toHaveLength(1)
    // Nothing said to the phone yet: it is not "applied" until it is.
    expect(fake.wire.told).toEqual([])

    restores[0]?.finish()
    await agreed
    await settled()

    const after = render()
    expect(after.stage).toBe('done')
    expect(after.problem).toBeNull()
    expect(after.outcome).toMatchObject({ held: 2, nodes: 2 })
    expect(restores).toHaveLength(1)
    expect(fake.wire.told).toEqual([{ token: from.token, outcome: 'applied' }])
    expect(fake.reported.map((r) => r.event)).toEqual(['transfer_completed'])
  })

  it('changes nothing on no, tells the phone so once, and cannot then be agreed to', async () => {
    const { render, restores, from } = await atTheQuestion()
    const asked = render()

    asked.decline()
    asked.decline()
    // The same render's confirm — both handlers exist at once in the dialog.
    void asked.confirm()
    await settled()

    const after = render()
    expect(after.stage).toBe('failed')
    expect(after.plan).toBeNull()
    expect(after.problem).toBe(i18next.t('transfer:advice.pull.declined'))
    // A later render has no plan to agree to either.
    void after.confirm()
    await settled()

    expect(restores).toHaveLength(0)
    expect(fake.wire.told).toEqual([{ token: from.token, outcome: 'declined' }])
    expect(fake.reported).toEqual([])
  })

  it('tells the phone the restore failed when it did, and never that it was applied', async () => {
    const { render, restores, from } = await atTheQuestion()
    const agreed = render().confirm()
    restores[0]?.finish(false)
    await agreed
    await settled()

    const after = render()
    expect(after.stage).toBe('failed')
    expect(after.problem).toContain('The disk is full.')
    expect(after.outcome).toBeNull()
    expect(fake.wire.told).toEqual([{ token: from.token, outcome: 'failed' }])
    // No handover stamped, and nothing counted as a transfer.
    expect((fake.repo as { setMeta: ReturnType<typeof vi.fn> }).setMeta).not.toHaveBeenCalled()
    expect(fake.reported).toEqual([])
  })
})

describe('walking away from a pull', () => {
  it('is a no, as far as the phone is concerned, while the question is still open', async () => {
    const { render, restores, from } = await atTheQuestion()
    render().cancel()

    const after = render()
    expect(after.stage).toBe('idle')
    expect(after.plan).toBeNull()
    expect(fake.wire.told).toEqual([{ token: from.token, outcome: 'declined' }])

    // Nothing is left to agree to.
    void after.confirm()
    await settled()
    expect(restores).toHaveLength(0)
  })

  it('does not tell the phone "declined" over a restore that is already replacing the records', async () => {
    const { render, restores, from } = await atTheQuestion()
    const agreed = render().confirm()
    expect(restores).toHaveLength(1)

    // Transfer runs this on every role switch and on unmount.
    render().cancel()
    render().cancel()
    expect(fake.wire.told).toEqual([])
    // The screen is not reset either: the restore still owns it.
    expect(render().stage).toBe('restoring')

    restores[0]?.finish()
    await agreed
    await settled()

    expect(fake.wire.told).toEqual([{ token: from.token, outcome: 'applied' }])
    expect(render().stage).toBe('done')
  })

  it('tells the phone once, however many times it is walked away from', async () => {
    const { render, from } = await atTheQuestion()
    render().cancel()
    render().cancel()
    render().decline()
    expect(fake.wire.told).toEqual([{ token: from.token, outcome: 'declined' }])
  })
})

describe('a restore that outlives its pull', () => {
  it('does not paint its ending over a newer pull that is waiting for an answer', async () => {
    const { render, restores } = await atTheQuestion()
    const agreed = render().confirm()
    expect(restores).toHaveLength(1)

    // A second pull is begun, and reaches its own question, while the first
    // restore is still writing.
    const again = await phone()
    const rerender = () => {
      fake.react.beginRender()
      return handoffPullHook({ complete: again.complete })
    }
    await rerender().start(again.code, [again.token])
    expect(rerender().stage).toBe('confirming')

    restores[0]?.finish()
    await agreed
    await settled()

    // The screen still belongs to the newer pull, and its question is still open.
    const after = rerender()
    expect(after.stage).toBe('confirming')
    expect(after.plan?.nodes).toHaveLength(2)
    expect(after.outcome).toBeNull()
    expect(after.problem).toBeNull()
  })
})

describe('a pull that is not answered by the phone', () => {
  it('fails with the reason and asks the person nothing', async () => {
    const restores = storage()
    const from = await phone()
    fake.wire.fetchPairing = async () => ({ ok: false, error: 'handoff/unreachable' })
    const { render } = mounted(from.complete)

    await render().start(from.code, [from.token])

    const after = render()
    expect(after.stage).toBe('failed')
    expect(after.plan).toBeNull()
    expect(after.problem).not.toBeNull()
    void after.confirm()
    await settled()
    expect(restores).toHaveLength(0)
    expect(fake.wire.told).toEqual([])
  })
})
