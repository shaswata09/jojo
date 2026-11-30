/**
 * When a download's blob URL is let go.
 *
 * Next-task revokes (`setTimeout(…, 0)`) were the rule in four files; Firefox
 * resolves a download's blob URL asynchronously, so a large backup could be
 * revoked before it was read and arrive empty while `lastBackupAt` said the
 * person was safe. One helper now, and it waits.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { REVOKE_AFTER_MS, revokeLater, saveFile } from './save-file'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('revokeLater', () => {
  it('keeps the URL alive well past the next task, then releases it', () => {
    vi.useFakeTimers()
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    revokeLater('blob:x')
    vi.advanceTimersByTime(1000)
    expect(revoke).not.toHaveBeenCalled()
    vi.advanceTimersByTime(REVOKE_AFTER_MS)
    expect(revoke).toHaveBeenCalledWith('blob:x')
  })

  it('waits at least thirty seconds by default', () => {
    expect(REVOKE_AFTER_MS).toBeGreaterThanOrEqual(30_000)
  })
})

/*
 * Every backup and every export leaves the browser through `saveFile`, and the
 * caller stamps "backed up" on its say-so. So it has to throw when no download
 * started, and must not let go of the bytes while one is starting.
 */
describe('saveFile', () => {
  /** A page that can make an anchor, and a browser that mints blob URLs. */
  function browser({ refuses = false, clickFails = false } = {}) {
    const anchors: { href: string; download: string; clicks: number; click: () => void }[] = []
    const blobs: Blob[] = []
    vi.stubGlobal('document', {
      createElement: (tag: string) => {
        if (tag !== 'a') throw new Error(`unexpected <${tag}>`)
        const anchor = {
          href: '',
          download: '',
          clicks: 0,
          click() {
            if (clickFails) throw new Error('the click was blocked')
            this.clicks += 1
          },
        }
        anchors.push(anchor)
        return anchor
      },
    })
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      if (refuses) throw new DOMException('the blob store is full', 'QuotaExceededError')
      blobs.push(blob as Blob)
      return `blob:jojo-${String(blobs.length)}`
    })
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    return { anchors, blobs, revoke }
  }

  it('hands the browser those bytes, under that name and type, with one click', async () => {
    const b = browser()
    saveFile('{"records":1}', 'jojo-backup-2026-11-29.json', 'application/json')

    expect(b.anchors).toHaveLength(1)
    expect(b.anchors[0]).toMatchObject({
      href: 'blob:jojo-1',
      download: 'jojo-backup-2026-11-29.json',
      clicks: 1,
    })
    expect(b.blobs[0]?.type).toBe('application/json')
    expect(await b.blobs[0]?.text()).toBe('{"records":1}')
  })

  it('keeps the bytes reachable while the download starts, and lets go of them later', () => {
    vi.useFakeTimers()
    const b = browser()
    saveFile('x', 'a.txt', 'text/plain')

    // Not in the same task, and not in the next one: a revoke that races the
    // click is a file that arrives empty.
    expect(b.revoke).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1_000)
    expect(b.revoke).not.toHaveBeenCalled()
    vi.advanceTimersByTime(REVOKE_AFTER_MS)
    expect(b.revoke).toHaveBeenCalledTimes(1)
    expect(b.revoke).toHaveBeenCalledWith('blob:jojo-1')
  })

  it('throws when the browser will not take the bytes, so nobody is told a file was saved', () => {
    vi.useFakeTimers()
    const b = browser({ refuses: true })
    expect(() => {
      saveFile('x', 'a.txt', 'text/plain')
    }).toThrow('the blob store is full')
    expect(b.anchors).toEqual([])
    vi.advanceTimersByTime(REVOKE_AFTER_MS * 2)
    expect(b.revoke).not.toHaveBeenCalled()
  })

  it('throws when the click itself fails, and lets go of the bytes at once', () => {
    vi.useFakeTimers()
    const b = browser({ clickFails: true })
    expect(() => {
      saveFile('x', 'a.txt', 'text/plain')
    }).toThrow('the click was blocked')
    // No download was started to race, so nothing is held for a minute.
    expect(b.revoke).toHaveBeenCalledTimes(1)
    expect(b.revoke).toHaveBeenCalledWith('blob:jojo-1')
    vi.advanceTimersByTime(REVOKE_AFTER_MS * 2)
    expect(b.revoke).toHaveBeenCalledTimes(1)
  })
})
