/**
 * What the browser will say about keeping jojo's records — and what jojo must
 * not make up when it will not say.
 *
 * Three answers, and the third is the point: `null` is "this platform will not
 * tell me", never "no". Settings prints the answer verbatim, so a `false` in
 * place of a `null` is a warning about a danger nobody reported, and a `true`
 * in place of either is a promise of durability the browser never made — the
 * one that ends with somebody's records evicted after a week away.
 *
 * `navigator` is stubbed: Node has one, with no `storage` on it.
 *
 * Here rather than beside `kg/storage/probe.ts`: `check-no-copies` lists the
 * files that may live under `web/src/kg`, and a test of this one is not on it.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { estimateStorage, isStoragePersisted, requestPersistentStorage } from '@/kg/storage/probe'

const withStorage = (storage: unknown) => {
  vi.stubGlobal('navigator', { storage })
}

/** The platforms that have nothing to ask. */
const SILENT: [string, () => void][] = [
  ['no navigator at all', () => vi.stubGlobal('navigator', undefined)],
  ['a navigator with no Storage API', () => vi.stubGlobal('navigator', {})],
  ['a Storage API without the method', () => withStorage({})],
]

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('whether storage is persistent', () => {
  it('passes on the browser’s yes and its no', async () => {
    withStorage({ persisted: async () => true })
    expect(await isStoragePersisted()).toBe(true)
    withStorage({ persisted: async () => false })
    expect(await isStoragePersisted()).toBe(false)
  })

  it('says "not known", never "no", where the platform cannot be asked', async () => {
    for (const [what, arrange] of SILENT) {
      arrange()
      expect(await isStoragePersisted(), what).toBeNull()
    }
  })

  it('says "not known" when asking fails', async () => {
    withStorage({
      persisted: async () => {
        throw new DOMException('denied', 'SecurityError')
      },
    })
    expect(await isStoragePersisted()).toBeNull()
  })

  it('only asks: it does not request persistence as a side effect', async () => {
    const persist = vi.fn(async () => true)
    withStorage({ persisted: async () => false, persist })
    await isStoragePersisted()
    expect(persist).not.toHaveBeenCalled()
  })
})

describe('asking the browser not to evict jojo', () => {
  it('asks once and passes on what the browser decided', async () => {
    const persist = vi.fn(async () => true)
    withStorage({ persist })
    expect(await requestPersistentStorage()).toBe(true)
    expect(persist).toHaveBeenCalledTimes(1)

    withStorage({ persist: async () => false })
    // A refusal is an answer, and is reported as one.
    expect(await requestPersistentStorage()).toBe(false)
  })

  it('says "not known" where there is nobody to ask, and when asking fails', async () => {
    for (const [what, arrange] of SILENT) {
      arrange()
      expect(await requestPersistentStorage(), what).toBeNull()
    }
    withStorage({
      persist: async () => {
        throw new Error('no')
      },
    })
    expect(await requestPersistentStorage()).toBeNull()
  })
})

describe('how much room there is', () => {
  it('reports the browser’s numbers as they are', async () => {
    withStorage({ estimate: async () => ({ usage: 1_234, quota: 5_000_000 }) })
    expect(await estimateStorage()).toEqual({ usage: 1_234, quota: 5_000_000 })
    // Zero is a number the browser reported, and stays zero.
    withStorage({ estimate: async () => ({ usage: 0, quota: 0 }) })
    expect(await estimateStorage()).toEqual({ usage: 0, quota: 0 })
  })

  it('reports a figure the browser left out as not reported, not as zero', async () => {
    withStorage({ estimate: async () => ({ usage: 1_234 }) })
    expect(await estimateStorage()).toEqual({ usage: 1_234, quota: null })
    withStorage({ estimate: async () => ({}) })
    expect(await estimateStorage()).toEqual({ usage: null, quota: null })
  })

  it('reports nothing at all where it cannot be asked, or the asking fails', async () => {
    for (const [what, arrange] of SILENT) {
      arrange()
      expect(await estimateStorage(), what).toBeNull()
    }
    withStorage({
      estimate: async () => {
        throw new Error('no')
      },
    })
    expect(await estimateStorage()).toBeNull()
  })
})
