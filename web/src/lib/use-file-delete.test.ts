import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { VaultFile } from '@jojo/service/core/model'

/** What each of the four hooks hands `useFileDelete`; a test fills these in. */
const hooks = vi.hoisted(() => ({
  vault: {} as Record<string, unknown>,
  labels: {} as Record<string, unknown>,
  toast: {} as Record<string, unknown>,
  blobs: {} as Record<string, unknown>,
}))

vi.mock('@jojo/service/react/use-vault', () => ({ useVault: () => hooks.vault }))
vi.mock('@/lib/labels-context', () => ({ useLabels: () => hooks.labels }))
vi.mock('@/lib/toast-context', () => ({ useToast: () => hooks.toast }))
vi.mock('@/lib/vault-blobs', () => ({ useVaultBlobs: () => hooks.blobs }))
// No renderer (D20): `useCallback` hands the function straight back, which is
// all it does for a caller that invokes the hook once.
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useCallback: (fn: unknown) => fn,
}))

// The hook under another name: it is called from a plain function below, on
// purpose, and its `use` prefix is what the rules-of-hooks lint goes by.
const { undoDocument, useFileDelete: fileDeleteHook } = await import('./use-file-delete')
const { i18next } = await import('@/i18n/i18n')

describe('undoDocument', () => {
  it('asks the store even when nothing was known to be stored', async () => {
    // The delete ran before the index hydrated: `has` said false, yet bytes
    // were trashed. The Undo has to ask for them back.
    const restore = vi.fn(async () => true)
    expect(await undoDocument(Promise.resolve(true), restore)).toBe('back')
    expect(restore).toHaveBeenCalled()
  })

  it('reports a loss only when bytes were taken and could not come back', async () => {
    expect(await undoDocument(Promise.resolve(true), async () => false)).toBe('lost')
  })

  it('says nothing for a record that never had a document', async () => {
    expect(await undoDocument(Promise.resolve(false), async () => false)).toBe('none')
  })
})

/*
 * The delete itself, run. A document is four things — the record, its
 * keywords, the bytes, and whatever is showing it — and the rule is that all
 * four go together or none does, and that Undo either brings all of it back or
 * says what it could not.
 */
describe('deleting a document', () => {
  type Toast = {
    title: string
    description?: string
    tone?: string
    action?: { label: string; onClick: () => void }
  }

  const FILE = { id: 'file:cv', name: 'cv.pdf' } as VaultFile

  /**
   * A vault holding one record, as the four hooks would present it.
   *
   * `refuse`: the tool will not delete the record. `bytes`: a stored copy
   * exists. `ready`: the document index has loaded. `unrecoverable`: the trash
   * no longer has the bytes when Undo asks.
   */
  function vault({
    refuse = false,
    bytes = true,
    ready = true,
    keywords = ['label:a', 'label:b'],
    unrecoverable = false,
  } = {}) {
    const state = {
      records: new Set([FILE.id]),
      keywords: new Map<string, string[]>(keywords.length > 0 ? [[FILE.id, keywords]] : []),
      stored: new Set(bytes ? [FILE.id] : []),
      trash: new Set<string>(),
      toasts: [] as Toast[],
      gone: [] as string[],
      setRecord: vi.fn((id: string, ids: string[]) => void state.keywords.set(id, ids)),
    }
    hooks.vault = {
      removeFile: (id: string) => {
        if (refuse)
          return { ok: false, refusal: 'It is attached to an application.', restore: () => {} }
        state.records.delete(id)
        return { ok: true, refusal: undefined, restore: () => void state.records.add(id) }
      },
    }
    hooks.labels = {
      labelIdsOf: (id: string) => state.keywords.get(id) ?? [],
      setRecord: state.setRecord,
      removeRecord: (id: string) => void state.keywords.delete(id),
    }
    hooks.blobs = {
      ready,
      has: (id: string) => state.stored.has(id),
      remove: async (id: string) => {
        if (!state.stored.delete(id)) return false
        state.trash.add(id)
        return true
      },
      restore: async (id: string) => {
        if (unrecoverable || !state.trash.delete(id)) return false
        state.stored.add(id)
        return true
      },
    }
    hooks.toast = { toast: (toast: Toast) => void state.toasts.push(toast) }
    const remove = fileDeleteHook()
    return {
      state,
      remove: () => {
        remove(FILE, (id) => state.gone.push(id))
      },
      undo: async () => {
        state.toasts.at(-1)?.action?.onClick()
        // The document comes back on a promise the click does not wait for.
        for (let i = 0; i < 5; i++) await Promise.resolve()
      },
    }
  }

  const said = (key: string, options: Record<string, unknown> = {}) =>
    i18next.t(`messages:fileDelete.${key}`, options)

  beforeEach(() => {
    hooks.vault = {}
    hooks.labels = {}
    hooks.toast = {}
    hooks.blobs = {}
  })

  it('takes the record, its keywords and its stored copy together, and tells whoever was showing it', async () => {
    const v = vault()
    v.remove()
    await Promise.resolve()

    expect(v.state.records.has(FILE.id)).toBe(false)
    expect(v.state.keywords.has(FILE.id)).toBe(false)
    // Without this the record disappears and its bytes stay for good.
    expect(v.state.stored.has(FILE.id)).toBe(false)
    expect(v.state.gone).toEqual([FILE.id])
    expect(v.state.toasts).toHaveLength(1)
    expect(v.state.toasts[0]).toMatchObject({
      title: said('deletedTitle', { name: 'cv.pdf' }),
      description: said('deletedWithCopy'),
      action: { label: said('undo') },
    })
  })

  it('takes nothing at all when the record would not go, and says why', async () => {
    const v = vault({ refuse: true })
    v.remove()
    await Promise.resolve()

    expect(v.state.records.has(FILE.id)).toBe(true)
    expect(v.state.keywords.get(FILE.id)).toEqual(['label:a', 'label:b'])
    expect(v.state.stored.has(FILE.id)).toBe(true)
    expect(v.state.trash.size).toBe(0)
    // Whatever is showing it is still showing something real.
    expect(v.state.gone).toEqual([])
    expect(v.state.toasts).toEqual([
      {
        title: said('refusedTitle'),
        description: 'It is attached to an application.',
        tone: 'danger',
      },
    ])
  })

  it('brings the record, its document and its keywords back on Undo', async () => {
    const v = vault()
    v.remove()
    await v.undo()

    expect(v.state.records.has(FILE.id)).toBe(true)
    expect(v.state.stored.has(FILE.id)).toBe(true)
    expect(v.state.keywords.get(FILE.id)).toEqual(['label:a', 'label:b'])
    // Nothing more to say: it all came back.
    expect(v.state.toasts).toHaveLength(1)
  })

  it('says so when Undo brings the record back without its document', async () => {
    const v = vault({ unrecoverable: true })
    v.remove()
    await v.undo()

    expect(v.state.records.has(FILE.id)).toBe(true)
    expect(v.state.stored.has(FILE.id)).toBe(false)
    expect(v.state.toasts).toHaveLength(2)
    expect(v.state.toasts[1]).toEqual({
      title: said('lostTitle', { name: 'cv.pdf' }),
      description: said('lostDescription'),
      tone: 'danger',
    })
  })

  it('warns of no lost document on Undo for a record that never had one', async () => {
    const v = vault({ bytes: false })
    v.remove()
    expect(v.state.toasts[0]?.description).toBe(said('deletedNoCopy'))
    await v.undo()

    expect(v.state.records.has(FILE.id)).toBe(true)
    expect(v.state.toasts).toHaveLength(1)
  })

  it('asks for the bytes back even when the delete ran before the documents had loaded', async () => {
    // `has` answers false for everything until the index is ready, so the
    // delete cannot know — and must neither claim "no copy" nor skip the Undo.
    const v = vault({ ready: false })
    v.remove()
    expect(v.state.toasts[0]?.description).toBe(said('deletedUnknown'))
    expect(v.state.stored.has(FILE.id)).toBe(false)
    await v.undo()
    expect(v.state.stored.has(FILE.id)).toBe(true)
  })

  it('does not file a record under "no keywords" when it had none to put back', async () => {
    const v = vault({ keywords: [] })
    v.remove()
    await v.undo()
    expect(v.state.setRecord).not.toHaveBeenCalled()
    expect(v.state.keywords.has(FILE.id)).toBe(false)
  })

  it('words the three outcomes differently, so the toast can be told apart', () => {
    const lines = [said('deletedWithCopy'), said('deletedNoCopy'), said('deletedUnknown')]
    expect(new Set(lines).size).toBe(3)
    for (const line of lines) expect(line).not.toContain('fileDelete.')
  })
})
