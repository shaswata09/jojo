/**
 * Two transfers in a row onto one phone, through the real restore.
 *
 * Transfer audit, 2026-11-16, reproduced: a first push carried the documents,
 * a second sent records only (the default), and the second deleted every
 * document the first had brought — the folder was cleared wholesale and the
 * records lost their uris. `react-native-blob-util` is a map here; everything
 * else is the code the phone runs.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildBackup } from '@jojo/service/core/backup'
import { blobPath } from '@jojo/service/core/blob-path'
import { fail } from '@jojo/service/core/result'
import { bootInMemory } from '@jojo/service/repo/boot'
import { forgetUris } from './restore-documents'
import { applyPlan, planReceived } from './restore-received'

const DIR = '/data/user/0/dev.jojo/files'
let disk = new Map<string, string>()

vi.mock('react-native-blob-util', () => ({
  default: {
    fs: {
      dirs: { DocumentDir: '/data/user/0/dev.jojo/files' },
      exists: (path: string) =>
        Promise.resolve(disk.has(path) || [...disk.keys()].some((k) => k.startsWith(`${path}/`))),
      ls: (dir: string) =>
        Promise.resolve(
          [...disk.keys()]
            .filter((k) => k.startsWith(`${dir}/`))
            .map((k) => k.slice(dir.length + 1)),
        ),
      unlink: (path: string) => {
        for (const k of disk.keys()) if (k === path || k.startsWith(`${path}/`)) disk.delete(k)
        return Promise.resolve()
      },
      mkdir: () => Promise.resolve(),
      writeFile: (path: string, data: string) => {
        disk.set(path, data)
        return Promise.resolve(1)
      },
    },
  },
}))

// The real module, with the one function that deletes a held document watched:
// the cases below need to say it was never reached, not only that the map came
// out the same.
vi.mock('./restore-documents', async (importOriginal) => {
  const real = await importOriginal<typeof import('./restore-documents')>()
  return { ...real, forgetUris: vi.fn(real.forgetUris) }
})

beforeEach(() => {
  disk = new Map()
  vi.mocked(forgetUris).mockClear()
})

const now = () => '2026-11-16T10:00:00.000Z' as never
const computer = bootInMemory({ now, dataSet: 'demo' })
const files = computer.repo.getSnapshot().ofType('file')

/** What the computer sends: every record, and the documents only when asked. */
function sent(withDocuments: boolean): Uint8Array {
  const snapshot = computer.repo.getSnapshot()
  const backup = buildBackup({
    exportedAt: '2026-11-16T10:00:00.000Z',
    nodes: snapshot.nodes(),
    edges: snapshot.edges(),
    documents: withDocuments
      ? files.map((f, i) => ({
          path: blobPath(f.id, f.props.name),
          data: new Uint8Array([i, 1, 2]),
        }))
      : [],
  })
  return new TextEncoder().encode(JSON.stringify(backup))
}

async function receive(phone: ReturnType<typeof bootInMemory>, withDocuments: boolean) {
  const read = planReceived(sent(withDocuments))
  if (!read.ok) throw new Error(read.message)
  return applyPlan(phone.repo, read.plan, '2026-11-16T10:00:00.000Z', { handover: true })
}

const uris = (phone: ReturnType<typeof bootInMemory>) =>
  phone.repo
    .getSnapshot()
    .ofType('file')
    .map((f) => (f.props as { uri?: string }).uri)
    .filter(Boolean)

describe('a phone that receives twice', () => {
  it('keeps the documents of the first transfer when the second sends records only', async () => {
    const phone = bootInMemory({ now, dataSet: 'empty' })
    expect((await receive(phone, true)).ok).toBe(true)
    expect(disk.size).toBe(files.length)
    expect(uris(phone)).toHaveLength(files.length)

    const second = await receive(phone, false)
    expect(second.ok).toBe(true)
    // Every document still on disk, and every record still pointing at it.
    expect(disk.size).toBe(files.length)
    expect(uris(phone)).toHaveLength(files.length)
    for (const uri of uris(phone)) {
      expect(disk.has(decodeURIComponent(uri!.slice('file://'.length)))).toBe(true)
    }
  })

  it('still replaces documents whose records are gone', async () => {
    const phone = bootInMemory({ now, dataSet: 'empty' })
    await receive(phone, true)
    disk.set(`${DIR}/restored/file:gone__old.pdf`, 'x')
    await receive(phone, false)
    expect(disk.has(`${DIR}/restored/file:gone__old.pdf`)).toBe(false)
  })
})

/**
 * The records this phone is asked to take in the cases below: the computer's,
 * without one file among them — so every document the phone holds would be an
 * orphan IF the restore went through. `nodes: []` is the backup of a device
 * that was only just set up, which `restoreBackup` refuses outright.
 */
function sentWithoutFiles(nodes = computer.repo.getSnapshot().nodes()): Uint8Array {
  const backup = buildBackup({
    exportedAt: '2026-11-16T10:00:00.000Z',
    nodes: nodes.filter((n) => n.type !== 'file'),
    edges: [],
    documents: [],
  })
  return new TextEncoder().encode(JSON.stringify(backup))
}

function planOf(payload: Uint8Array) {
  const read = planReceived(payload)
  if (!read.ok) throw new Error(read.message)
  return read.plan
}

/** Later than the clock the stores were booted with, so a stamp can be told from it. */
const AT = '2026-11-17T09:30:00.000Z'

describe('a restore that fails', () => {
  /** A phone holding every document a first transfer brought, and nothing deleted since. */
  async function holding() {
    const phone = bootInMemory({ now, dataSet: 'empty' })
    expect((await receive(phone, true)).ok).toBe(true)
    expect(disk.size).toBe(files.length)
    vi.mocked(forgetUris).mockClear()
    return phone
  }

  it('deletes no document the phone holds when the records could not be written', async () => {
    const phone = await holding()
    const before = new Map(disk)
    const pointing = uris(phone)
    // The store refuses the swap: the old records stay, and so must what they point at.
    vi.spyOn(phone.repo, 'replaceAll').mockResolvedValueOnce(
      fail('storage/unavailable', 'Some of your changes have not reached the disk yet.'),
    )

    const outcome = await applyPlan(phone.repo, planOf(sentWithoutFiles()), AT, { handover: true })

    expect(outcome.ok).toBe(false)
    expect(disk).toEqual(before)
    expect(forgetUris).not.toHaveBeenCalled()
    // Every record still there, and still pointing at a document that exists.
    expect(uris(phone)).toEqual(pointing)
    expect(pointing).toHaveLength(files.length)
    for (const uri of pointing) {
      expect(disk.has(decodeURIComponent(uri!.slice('file://'.length)))).toBe(true)
    }
  })

  it('deletes no document the phone holds when the backup is refused for holding no records', async () => {
    const phone = await holding()
    const before = new Map(disk)

    const outcome = await applyPlan(phone.repo, planOf(sentWithoutFiles([])), AT, {
      handover: false,
    })

    expect(outcome.ok).toBe(false)
    expect(disk).toEqual(before)
    expect(forgetUris).not.toHaveBeenCalled()
    expect(uris(phone)).toHaveLength(files.length)
  })
})

describe('the handed-over stamp', () => {
  it('is set by a transfer from another device', async () => {
    const phone = bootInMemory({ now, dataSet: 'empty' })
    expect(phone.repo.meta.handoverAt).toBeNull()

    const outcome = await applyPlan(phone.repo, planOf(sent(false)), AT, { handover: true })

    expect(outcome.ok).toBe(true)
    expect(phone.repo.meta.handoverAt).toBe(AT)
  })

  it('is not set by an import of a backup the person kept themselves', async () => {
    const phone = bootInMemory({ now, dataSet: 'empty' })

    const outcome = await applyPlan(phone.repo, planOf(sent(false)), AT, { handover: false })

    // The records went in — only the claim that another device holds a copy did not.
    expect(outcome.ok).toBe(true)
    expect(phone.repo.meta.dataSet).toBe('user')
    expect(phone.repo.meta.handoverAt).toBeNull()
  })

  it('is not set by a transfer that failed', async () => {
    const phone = bootInMemory({ now, dataSet: 'empty' })

    const outcome = await applyPlan(phone.repo, planOf(sentWithoutFiles([])), AT, {
      handover: true,
    })

    expect(outcome.ok).toBe(false)
    expect(phone.repo.meta.handoverAt).toBeNull()
  })
})
