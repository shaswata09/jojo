/**
 * Boot, and the decisions that are only wrong once.
 *
 * D24 is the one to read first: first run is the ABSENCE of the meta row, never
 * "the node store is empty". Get it backwards and Settings → Records → Empty
 * reseeds the demo fixtures on every reload, which makes the button impossible
 * to use and buries whatever the user typed in between. There is a test for it
 * below and it is the reason this file exists.
 *
 * Against `MemoryDriver` rather than IndexedDB, deliberately. The question here
 * is what boot DECIDES — reseed or not, corrupt or not, prune or not — and the
 * memory driver is a faithful stand-in for a store: it clones every row in and
 * out and returns them in ascending key order, exactly as `getAll` does. The
 * question of whether IndexedDB itself keeps them is `storage/idb-driver.test.ts`,
 * and the two of them meeting is `src/lib/kg-durability.test.ts`.
 */

import { describe, expect, it } from 'vitest'
import { createMemoryDriver } from '../storage/memory-driver'
import type { MemoryDriver } from '../storage/memory-driver'
import { driverFail, driverOk } from '../storage/driver'
import type { Rows } from '../storage/driver'
import type { MetaRow, StoredRow } from '../storage/schema'
import { boot, resetBoot } from './boot'
import type { BootResult, DurableBootOptions, Session } from './boot'
import { AUDIT_CAP } from './journal'

const NOW = '2026-10-12T12:00:00.000Z'
const LATER = '2026-10-13T09:30:00.000Z'

const at = (instant: string) => () => instant

/** Every test boots from scratch; the module keeps its promise for the process. */
async function bootWith(driver: MemoryDriver, options: Omit<DurableBootOptions, 'driver'>) {
  resetBoot()
  return boot({ ...options, driver })
}

const sessionOf = (result: BootResult): Session => {
  if (result.outcome === 'corrupt') throw new Error(`unexpected corrupt boot: ${result.detail}`)
  return result.session
}

/**
 * Every node and every edge, order-independent.
 *
 * Sorted because `nodes()` returns index order, which is insertion order, and
 * insertion order legitimately differs between a graph compiled from the seed
 * (application, then its employer, then the next) and one read back off disk
 * (every `app:` key, then every `org:` key). Asserting on it would be asserting
 * that a store returns rows in the order they were written, which no store
 * promises and this one deliberately does not.
 */
const graphOf = (session: Session) => {
  const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1)
  const m = session.repo.getSnapshot()
  return { nodes: [...m.nodes()].sort(byId), edges: [...m.edges()].sort(byId) }
}

const readRows = async (driver: MemoryDriver): Promise<Rows> => {
  const read = await driver.readAll()
  if (!read.ok) throw new Error('the memory driver failed to read')
  return read.value
}

const metaRowIn = (rows: Rows): Record<string, unknown> => {
  const row = rows.meta.find((r) => r.key === 'store')
  if (!row || typeof row.value !== 'object' || row.value === null) {
    throw new Error('no readable meta row')
  }
  return row.value as Record<string, unknown>
}

/**
 * Whether boot closed the driver on its way out.
 *
 * Every refusal to hand back a session has to: a connection left open is the
 * one a later tab's upgrade waits on forever. A closed memory driver answers
 * every call with this, ahead of any fault it was built with.
 */
const closedBy = async (driver: MemoryDriver): Promise<boolean> => {
  const refusal = await driver.destroy()
  return !refusal.ok && refusal.error.message.startsWith('driver is closed')
}

/* -------------------------------- first run ------------------------------- */

describe('the first run', () => {
  it('seeds the demo fixtures and writes the meta row with them', async () => {
    const driver = createMemoryDriver()
    const result = await bootWith(driver, { now: at(NOW) })

    expect(result.outcome).toBe('first-run')
    const session = sessionOf(result)
    expect(session.durable).toBe(true)
    expect(session.problems).toEqual([])
    expect(session.repo.getSnapshot().ofType('application').length).toBeGreaterThan(0)

    const rows = await readRows(driver)
    expect(rows.nodes.length).toBe(session.repo.getSnapshot().nodes().length)
    expect(metaRowIn(rows)).toMatchObject({ dataSet: 'demo', seededAt: NOW, createdAt: NOW })

    session.dispose()
  })

  /**
   * R-11's other half: the tab that LOSES the seed race has to read the winner's
   * store, not keep the one it compiled.
   *
   * `seedIfPristine` writes nothing when a meta row appeared between our read
   * and our write, and answers `false`. Every id in the store is then one the
   * other process minted — ours were minted by `newNodeId` moments earlier and
   * exist nowhere but this tab's memory. Keeping them means every route
   * resolution, every edge endpoint and every deep link is against ids the store
   * has never held: the app looks perfectly healthy until the first reload, and
   * then it is a different set of records with the same names.
   */
  it('reads back the store another tab seeded, rather than keeping its own ids', async () => {
    const theirs = createMemoryDriver()
    const won = sessionOf(await bootWith(theirs, { now: at(NOW) }))
    const theirRows = await readRows(theirs)
    const theirIds = won.repo
      .getSnapshot()
      .ofType('application')
      .map((a) => a.id)
    won.dispose()

    // Pristine when we read it, seeded by the time we write.
    const base = createMemoryDriver()
    const driver: MemoryDriver = {
      ...base,
      seedIfPristine: async () => {
        await base.replace(theirRows)
        return base.seedIfPristine(theirRows)
      },
    }

    const result = await bootWith(driver, { now: at(LATER) })

    expect(result.outcome).toBe('ready')
    const session = sessionOf(result)
    expect(
      session.repo
        .getSnapshot()
        .ofType('application')
        .map((a) => a.id),
    ).toEqual(theirIds)
    session.dispose()
  })

  it('starts empty when asked to, and records that the user asked', async () => {
    const driver = createMemoryDriver()
    const session = sessionOf(await bootWith(driver, { now: at(NOW), dataSet: 'empty' }))

    expect(session.repo.getSnapshot().nodes()).toEqual([])
    const rows = await readRows(driver)
    // `seededAt: null` is what carries "the user chose this" across the reload.
    // A store that claimed to have been seeded is a store boot would offer to
    // reseed.
    expect(metaRowIn(rows)).toMatchObject({ dataSet: 'empty', seededAt: null })

    session.dispose()
  })
})

/* ------------------------------- reopening -------------------------------- */

describe('reopening', () => {
  it('hands back the same graph, node for node and edge for edge', async () => {
    const first = createMemoryDriver()
    const one = sessionOf(await bootWith(first, { now: at(NOW) }))
    const before = graphOf(one)
    const carried = await readRows(first)
    one.dispose()

    const second = createMemoryDriver({ rows: carried })
    const result = await bootWith(second, { now: at(LATER) })

    expect(result.outcome).toBe('ready')
    const two = sessionOf(result)
    expect(graphOf(two)).toEqual(before)
    expect(two.skipped).toEqual([])

    // `nodes()` is compared sorted above because its order is an implementation
    // detail of the index; `ofType` is not — "id-ascending = creation order" is
    // what every list in the app renders in, so it is checked as written.
    const applications = (session: Session) =>
      session.repo
        .getSnapshot()
        .ofType('application')
        .map((a) => a.id)
    expect(applications(two)).toEqual(applications(one))

    two.dispose()
  })

  it('does NOT reseed a store the user emptied — D24, and the reason it exists', async () => {
    const first = createMemoryDriver()
    const one = sessionOf(await bootWith(first, { now: at(NOW), dataSet: 'empty' }))
    const carried = await readRows(first)
    one.dispose()

    // Zero nodes and a meta row. "The node store is empty" would say first run
    // here and load 91 demo records over the user's deliberate choice, on every
    // single reload.
    expect(carried.nodes).toEqual([])
    expect(carried.meta).toHaveLength(1)

    const second = createMemoryDriver({ rows: carried })

    /*
     * The spy is what makes this test pin the branch it is named for.
     *
     * Everything below it passed with `if (stored === null)` replaced by
     * `if (true)` — because `firstRun` then runs, `seedIfPristine` refuses
     * (the meta row exists), and the boot falls through to `ready` with the
     * same records and the same meta. Identical output, so the assertions
     * could not tell the two paths apart, and a test carrying D24's name was
     * pinning something else.
     *
     * `seedIfPristine` NOT BEING CALLED is the difference. The atomic refusal
     * is the real protection and is tested on its own; this branch is what
     * stops a returning boot attempting a write it must not make, on every
     * single launch.
     */
    const seedCalls: number[] = []
    const watched = {
      ...second,
      seedIfPristine: (rows: Parameters<typeof second.seedIfPristine>[0]) => {
        seedCalls.push(1)
        return second.seedIfPristine(rows)
      },
    }
    const result = await bootWith(watched as typeof second, { now: at(LATER) })

    expect(seedCalls).toEqual([])
    expect(result.outcome).toBe('ready')
    const two = sessionOf(result)
    expect(two.repo.getSnapshot().nodes()).toEqual([])
    expect(two.meta.dataSet).toBe('empty')
    two.dispose()
  })

  it('stamps lastOpenedAt without touching createdAt or seededAt', async () => {
    const first = createMemoryDriver()
    const one = sessionOf(await bootWith(first, { now: at(NOW) }))
    const carried = await readRows(first)
    one.dispose()

    const second = createMemoryDriver({ rows: carried })
    const two = sessionOf(await bootWith(second, { now: at(LATER) }))

    expect(metaRowIn(await readRows(second))).toMatchObject({
      createdAt: NOW,
      seededAt: NOW,
      lastOpenedAt: LATER,
    })
    two.dispose()
  })
})

/* -------------------------------- the audit ------------------------------- */

describe('the audit log', () => {
  const journalRow = (index: number): StoredRow => ({
    id: `entry-${String(index).padStart(4, '0')}`,
    at: `2026-10-${String((index % 28) + 1).padStart(2, '0')}T0${index % 10}:00:00.000Z`,
    tool: 'application.note.set',
    input: {},
    label: `Change ${index}`,
    calls: [],
    nodes: [],
    edges: [],
  })

  it('prunes to the cap on open and renumbers what is left', async () => {
    const meta: MetaRow = {
      key: 'store',
      value: {
        schemaVersion: 1,
        createdAt: NOW,
        lastOpenedAt: NOW,
        dataSet: 'user',
        seededAt: NOW,
      },
    }
    const overflowing = Array.from({ length: AUDIT_CAP + 50 }, (_, i) => journalRow(i))
    const driver = createMemoryDriver({
      rows: { nodes: [], edges: [], meta: [meta], ops: overflowing },
    })

    const session = sessionOf(await bootWith(driver, { now: at(LATER) }))
    expect(session.repo.audit).toHaveLength(AUDIT_CAP)

    // Written back, not merely trimmed in memory: an unpruned `ops` store grows
    // without bound, and every boot after this one would re-read the rows it
    // had already decided to drop.
    const rows = await readRows(driver)
    expect(rows.ops).toHaveLength(AUDIT_CAP)

    // The sequence continues from the pruned count rather than the original, so
    // the next commit appends rather than overwriting entry 201.
    session.repo.commit({
      tool: 't',
      input: {},
      label: 'after the prune',
      calls: [],
      nodes: [],
      edges: [],
    })
    await session.repo.flush()
    expect((await readRows(driver)).ops).toHaveLength(AUDIT_CAP + 1)

    session.dispose()
  })

  /**
   * The prune for a driver that cannot name its keys.
   *
   * `Rows.opsKeys` is optional, and without it there is nothing to delete row
   * by row: the only prune left is to clear the store and write back what was
   * kept, in one batch with the meta stamp. Both shipped drivers supply the
   * keys, so this is the path the next driver takes on its first long-lived
   * store — and a clear that lost its rewrite is an audit log emptied on open.
   */
  it('prunes by clearing and rewriting when the driver cannot say which keys it read', async () => {
    const meta: MetaRow = {
      key: 'store',
      value: {
        schemaVersion: 1,
        createdAt: NOW,
        lastOpenedAt: NOW,
        dataSet: 'user',
        seededAt: NOW,
      },
    }
    const overflowing = Array.from({ length: AUDIT_CAP + 50 }, (_, i) => journalRow(i))
    const base = createMemoryDriver({
      rows: { nodes: [], edges: [], meta: [meta], ops: overflowing },
    })
    const driver: MemoryDriver = {
      ...base,
      readAll: async () => {
        const read = await base.readAll()
        if (!read.ok) return read
        const { nodes, edges, meta: metaRows, ops } = read.value
        return driverOk({ nodes, edges, meta: metaRows, ops })
      },
    }

    const session = sessionOf(await bootWith(driver, { now: at(LATER) }))
    expect(session.repo.audit).toHaveLength(AUDIT_CAP)

    // Read through `base`, which still says where each row sits.
    const rows = await readRows(base)
    expect(rows.opsKeys).toEqual(Array.from({ length: AUDIT_CAP }, (_, i) => i + 1))
    // The rows kept in memory, oldest first, and no others.
    expect(rows.ops.map((row) => row['id'])).toEqual(
      session.repo.audit.map((entry) => entry.id).reverse(),
    )
    // The stamp rides in the same batch as the rewrite.
    expect(metaRowIn(rows)).toMatchObject({ lastOpenedAt: LATER })

    session.dispose()
  })

  it('drops an unreadable journal row without failing the boot', async () => {
    const meta: MetaRow = {
      key: 'store',
      value: {
        schemaVersion: 1,
        createdAt: NOW,
        lastOpenedAt: NOW,
        dataSet: 'user',
        seededAt: NOW,
      },
    }
    const driver = createMemoryDriver({
      rows: {
        nodes: [],
        edges: [],
        meta: [meta],
        ops: [journalRow(1), { id: 'broken' }, journalRow(2)],
      },
    })

    const session = sessionOf(await bootWith(driver, { now: at(LATER) }))
    // A lost audit note is a lost note about a change, not a lost change — so it
    // is dropped rather than escalated to the corrupt path, which would hide the
    // user's records behind a recovery panel over a broken log entry.
    expect(session.repo.audit).toHaveLength(2)
    session.dispose()
  })
})

/* --------------------------------- failure -------------------------------- */

describe('when the store cannot be trusted', () => {
  it('never reseeds over a meta row it cannot read', async () => {
    const driver = createMemoryDriver({
      rows: {
        nodes: [{ id: 'app:1', type: 'application', props: {}, createdAt: NOW, updatedAt: NOW }],
        meta: [{ key: 'store', value: 'this is not a meta row' }],
      },
    })

    const result = await bootWith(driver, { now: at(NOW) })

    expect(result.outcome).toBe('corrupt')
    if (result.outcome === 'corrupt') {
      // The rows come back so the recovery panel can offer *Download what we
      // could read* before anything else.
      expect(result.rescued?.nodes).toHaveLength(1)
    }

    // And nothing was written. Reseeding to make the app look healthy is the
    // single worst outcome available on this path: it turns a recoverable
    // problem into a permanent one while looking like a successful boot.
    expect(driver.counts().nodes).toBe(1)
  })

  /**
   * The three ways boot can fail to read a store it must not then touch.
   *
   * Each is `corrupt`, and each hands back NO session: the app renders the
   * recovery panel instead of itself, so nothing can write over what is on
   * disk before the user has been offered a copy of it. Read as `unavailable`
   * the same failure opens an empty in-memory app with a "nothing is saved"
   * banner; read as a first run it seeds twelve demo applications over records
   * that are still there.
   */
  it('reports a database that says it is corrupt on open as corrupt, with nothing to rescue', async () => {
    const driver = createMemoryDriver({
      rows: {
        nodes: [{ id: 'app:1', type: 'application', props: {}, createdAt: NOW, updatedAt: NOW }],
      },
      fault: (call) =>
        call === 'open' ? { code: 'storage/corrupt', message: 'the database is damaged' } : null,
    })

    const result = await bootWith(driver, { now: at(NOW) })

    // The whole value: an `unavailable` here would carry a `session` key.
    expect(result).toEqual({
      outcome: 'corrupt',
      detail: 'the database is damaged',
      rescued: null,
    })
    expect(driver.counts()).toMatchObject({ nodes: 1, meta: 0 })
    expect(await closedBy(driver)).toBe(true)
  })

  it('reports a store it opened and could not read as corrupt, and writes nothing to it', async () => {
    const first = createMemoryDriver()
    const one = sessionOf(await bootWith(first, { now: at(NOW) }))
    const carried = await readRows(first)
    one.dispose()

    const calls: string[] = []
    const driver = createMemoryDriver({
      rows: carried,
      fault: (call) => {
        calls.push(call)
        return call === 'readAll'
          ? { code: 'storage/unavailable', message: 'the read was aborted' }
          : null
      },
    })
    const before = driver.counts()

    const result = await bootWith(driver, { now: at(LATER), dataSet: 'demo' })

    expect(result).toEqual({ outcome: 'corrupt', detail: 'the read was aborted', rescued: null })
    // Opened, read once, and left: no seed, no stamp, no second look.
    expect(calls).toEqual(['open', 'readAll'])
    expect(driver.counts()).toEqual(before)
    expect(await closedBy(driver)).toBe(true)
  })

  /**
   * Losing the seed race, and then not being able to read the winner's store.
   *
   * `seedIfPristine` answered `false`, so every id we compiled is one the store
   * has never held and the rows on disk are the only truth there is. If those
   * cannot be read back, or carry no meta row we can read, there is no graph to
   * show — and the one we compiled must not be shown in its place.
   */
  it('reports corrupt when another tab seeded first and its store cannot be read back', async () => {
    const base = createMemoryDriver()
    let seeded = false
    const driver: MemoryDriver = {
      ...base,
      seedIfPristine: async () => {
        seeded = true
        return driverOk(false)
      },
      readAll: () =>
        seeded
          ? Promise.resolve(driverFail<Rows>('storage/unavailable', 'the read was aborted'))
          : base.readAll(),
    }

    const result = await bootWith(driver, { now: at(NOW) })

    expect(result).toEqual({
      outcome: 'corrupt',
      detail: 'another tab seeded the store and it could not be read back',
      rescued: null,
    })
    expect(base.counts()).toEqual({ nodes: 0, edges: 0, meta: 0, ops: 0 })
    expect(await closedBy(base)).toBe(true)
  })

  it('hands back the rows for rescue when the store another tab seeded has no meta row it can read', async () => {
    const theirNode = {
      id: 'app:theirs',
      type: 'application',
      props: {},
      createdAt: NOW,
      updatedAt: NOW,
    }
    for (const meta of [[], [{ key: 'store', value: 'this is not a meta row' }]] as MetaRow[][]) {
      const base = createMemoryDriver()
      const driver: MemoryDriver = {
        ...base,
        // Their rows are there by the time we look again; a meta row we can
        // read is not.
        seedIfPristine: async () => {
          await base.replace({ nodes: [theirNode], edges: [], meta, ops: [] })
          return driverOk(false)
        },
      }

      const result = await bootWith(driver, { now: at(NOW) })

      expect(result).toEqual({
        outcome: 'corrupt',
        detail: 'another tab seeded the store and it could not be read back',
        rescued: expect.objectContaining({ nodes: [theirNode], meta }),
      })
      // Theirs, untouched: nothing of ours was written over it.
      expect(base.counts()).toMatchObject({ nodes: 1, meta: meta.length })
      expect(await closedBy(base)).toBe(true)
    }
  })

  /**
   * The one failure on this path that is NOT escalated.
   *
   * A store we can read and cannot write is still a store the user can look
   * at, and the write queue's health says the rest. Sending them to the
   * recovery panel here would hide every record behind a message about a
   * timestamp.
   */
  it('still opens the records when the stamp on open cannot be written', async () => {
    const first = createMemoryDriver()
    const one = sessionOf(await bootWith(first, { now: at(NOW) }))
    const before = graphOf(one)
    const carried = await readRows(first)
    one.dispose()

    const second = createMemoryDriver({
      rows: carried,
      fault: (call) =>
        call === 'commit' ? { code: 'storage/unavailable', message: 'locked' } : null,
    })
    const result = await bootWith(second, { now: at(LATER) })

    expect(result.outcome).toBe('ready')
    const two = sessionOf(result)
    expect(two.durable).toBe(true)
    expect(graphOf(two)).toEqual(before)
    expect(two.skipped).toEqual([])
    // The disk still says when it was last opened before: that write is the
    // one that failed, and nothing else was attempted in its place.
    expect(metaRowIn(await readRows(second))).toMatchObject({ lastOpenedAt: NOW, seededAt: NOW })
    expect(second.counts()).toEqual(first.counts())
    two.dispose()
  })

  it('falls back to an in-memory session when the store will not open', async () => {
    const driver = createMemoryDriver({
      fault: (call) =>
        call === 'open' ? { code: 'storage/unavailable', message: 'private browsing' } : null,
    })

    const result = await bootWith(driver, { now: at(NOW) })

    expect(result.outcome).toBe('unavailable')
    if (result.outcome !== 'unavailable') return
    expect(result.reason).toBe('unsupported')
    // The app still runs. It just cannot promise anything, and `durable: false`
    // is how the banner knows to say so.
    expect(result.session.durable).toBe(false)
    // And it runs EMPTY. A failed open means we do not know what is on disk —
    // for `storage/blocked` we know something is — so seeding the fixtures here
    // would put twelve fabricated applications on screen where the user has
    // their own records, under a banner that only mentions saving.
    expect(result.session.repo.getSnapshot().ofType('application')).toHaveLength(0)
    result.session.dispose()
  })

  it('never fabricates records when a blocked store falls back to memory', async () => {
    // The old-tab-after-a-deploy path: the store on disk is fine and holds the
    // user's work, this build just cannot open it. Showing the demo fixtures
    // here was indistinguishable, on screen, from showing their job search.
    const driver = createMemoryDriver({
      fault: (call) =>
        call === 'open' ? { code: 'storage/blocked', message: 'a newer build wrote it' } : null,
    })

    const result = await bootWith(driver, { now: at(NOW), dataSet: 'demo' })

    expect(result.outcome === 'unavailable' && result.reason).toBe('blocked')
    if (result.outcome !== 'unavailable') return
    expect(result.session.repo.getSnapshot().nodes()).toHaveLength(0)
    expect(result.session.meta.dataSet).toBe('empty')
    result.session.dispose()
  })

  it('runs empty rather than seeded when the first-run write itself fails', async () => {
    const driver = createMemoryDriver({
      fault: (call) =>
        call === 'seedIfPristine' ? { code: 'storage/quota', message: 'no room' } : null,
    })

    const result = await bootWith(driver, { now: at(NOW), dataSet: 'demo' })

    expect(result.outcome).toBe('unavailable')
    if (result.outcome !== 'unavailable') return
    expect(result.session.repo.getSnapshot().nodes()).toHaveLength(0)
    result.session.dispose()
  })

  /**
   * The same distinction as the open above, on the write — and this is the door
   * a user actually arrives through after a deploy.
   *
   * 'unsupported' and 'blocked' are two different sentences with two different
   * remedies: "this browser cannot store anything" is permanent and tells the
   * user to give up, while "another tab is open with an older version" is fixed
   * by closing a tab. Reporting the first for the second sends someone away from
   * a working app, and the store they were told does not exist is sitting on
   * their disk.
   */
  it('reports a blocked first-run write as blocked, not as unsupported', async () => {
    const driver = createMemoryDriver({
      fault: (call) =>
        call === 'seedIfPristine'
          ? { code: 'storage/blocked', message: 'an older tab holds it' }
          : null,
    })

    const result = await bootWith(driver, { now: at(NOW), dataSet: 'demo' })

    expect(result.outcome === 'unavailable' && result.reason).toBe('blocked')
    if (result.outcome === 'unavailable') result.session.dispose()
  })

  it('reports a blocked open as blocked, not as unsupported', async () => {
    const driver = createMemoryDriver({
      fault: (call) =>
        call === 'open' ? { code: 'storage/blocked', message: 'an older tab holds it' } : null,
    })
    const result = await bootWith(driver, { now: at(NOW) })
    expect(result.outcome === 'unavailable' && result.reason).toBe('blocked')
    if (result.outcome === 'unavailable') result.session.dispose()
  })
})

/* -------------------------------- cross-tab ------------------------------- */

describe('another tab', () => {
  it('adopts a remote change and clears the undo stack', async () => {
    const first = createMemoryDriver()
    const one = sessionOf(await bootWith(first, { now: at(NOW) }))
    const carried = await readRows(first)
    one.dispose()

    let told = 0
    const driver = createMemoryDriver({ rows: carried })
    const session = sessionOf(
      await bootWith(driver, { now: at(LATER), onRemoteChange: () => (told += 1) }),
    )

    const [mine, theirs] = session.repo.getSnapshot().ofType('application')
    if (!mine || !theirs) throw new Error('the demo store should have applications')

    session.repo.commit({
      tool: 'application.note.set',
      input: {},
      label: 'A local edit',
      calls: [],
      nodes: [
        { id: mine.id, before: mine, after: { ...mine, props: { ...mine.props, note: 'mine' } } },
      ],
      edges: [],
    })
    expect(session.repo.undoable).toHaveLength(1)
    await session.repo.flush()

    // The other tab deletes a different record and announces it.
    await driver.commit([{ kind: 'delete', store: 'nodes', key: theirs.id }])
    driver.emitRemoteCommit({ kind: 'commit', at: LATER, entryId: 'theirs' })
    await new Promise<void>((resolve) => setTimeout(resolve, 80))

    expect(told).toBe(1)
    expect(session.repo.getSnapshot().node(theirs.id)).toBeUndefined()
    // Our own edit survived, because the flush happens BEFORE the rehydrate.
    // The other way round, our queued rows would drain over their fresh ones and
    // the other tab's change would appear to undo itself a moment after landing.
    expect(session.repo.getSnapshot().node(mine.id, 'application')?.props.note).toBe('mine')
    // Every before-image in the stack was captured against a record that tab may
    // since have changed, so keeping it would offer to restore a version of the
    // store that has never existed.
    expect(session.repo.undoable).toEqual([])

    session.dispose()
  })

  /**
   * The browser that cannot be told: no BroadcastChannel, so no remote commits.
   *
   * `createMemoryDriver` reports `crossTab: false`, which is exactly what a
   * browser without BroadcastChannel reports, so this drives the real branch.
   * Without the resume catch-up, this tab goes on showing a record another tab
   * deleted and keeps an undo stack that would put it back.
   */
  it('catches up on resume when the store cannot hear other tabs', async () => {
    const first = createMemoryDriver()
    const one = sessionOf(await bootWith(first, { now: at(NOW) }))
    const carried = await readRows(first)
    one.dispose()

    let resume: (() => void) | null = null
    let told = 0
    const driver = createMemoryDriver({ rows: carried })
    const session = sessionOf(
      await bootWith(driver, {
        now: at(LATER),
        onRemoteChange: () => (told += 1),
        onResume: (fn) => {
          resume = fn
          return () => {
            resume = null
          }
        },
      }),
    )

    const [theirs, mine] = session.repo.getSnapshot().ofType('application')
    if (!theirs || !mine) throw new Error('the demo store should have applications')

    // A local edit first, so that the undo assertion below is about an undo
    // stack that had something in it. Without one it passed either way, which is
    // how B2 survived this file.
    session.repo.commit({
      tool: 'application.note.set',
      input: {},
      label: 'A local edit',
      calls: [],
      nodes: [
        { id: mine.id, before: mine, after: { ...mine, props: { ...mine.props, note: 'mine' } } },
      ],
      edges: [],
    })
    expect(session.repo.undoable).toHaveLength(1)

    // The other tab deletes a record and writes its journal row. Nothing
    // announces it, because there is no channel to announce it on.
    await driver.commit([
      { kind: 'delete', store: 'nodes', key: theirs.id },
      {
        kind: 'put',
        store: 'ops',
        key: null,
        value: { id: 'theirs', at: LATER, tool: 't', label: 'Theirs', calls: [], nodes: [] },
      },
    ])
    expect(session.repo.getSnapshot().node(theirs.id)).toBeDefined()

    if (!resume) throw new Error('boot did not subscribe to resume')
    ;(resume as () => void)()
    await new Promise<void>((resolve) => setTimeout(resolve, 20))

    expect(session.repo.getSnapshot().node(theirs.id)).toBeUndefined()
    expect(session.repo.undoable).toEqual([])
    // Announced, because the newest journal row on disk is not one of ours.
    expect(told).toBe(1)

    session.dispose()
  })

  /**
   * B2, and the reason this case is worth two assertions rather than one.
   *
   * It used to assert only that the toast stayed quiet, which it did — while the
   * undo stack was emptied underneath it on every single resume. On a browser
   * with no BroadcastChannel `visibilitychange` fires on every alt-tab, so ⌘Z
   * was dead from the first tab switch on and nothing said why. `undoable` is
   * the assertion that would have caught it; `told` on its own never could.
   *
   * Note where the emptying actually happened, because it is not where the name
   * suggests: `repo.rehydrate` clears the undo and redo rings itself, so gating
   * the `clearHistory()` call that follows it would have left this red.
   */
  it('neither announces nor forgets on a resume that found nothing', async () => {
    let resume: (() => void) | null = null
    let told = 0
    const session = sessionOf(
      await bootWith(createMemoryDriver(), {
        now: at(NOW),
        onRemoteChange: () => (told += 1),
        onResume: (fn) => {
          resume = fn
          return () => {}
        },
      }),
    )

    const [mine] = session.repo.getSnapshot().ofType('application')
    if (!mine) throw new Error('the demo store should have applications')
    session.repo.commit({
      tool: 'application.note.set',
      input: {},
      label: 'A local edit',
      calls: [],
      nodes: [
        { id: mine.id, before: mine, after: { ...mine, props: { ...mine.props, note: 'mine' } } },
      ],
      edges: [],
    })
    expect(session.repo.undoable).toHaveLength(1)

    if (!resume) throw new Error('boot did not subscribe to resume')
    ;(resume as () => void)()
    ;(resume as () => void)()
    await new Promise<void>((resolve) => setTimeout(resolve, 20))

    // A toast on every alt-tab is a notification about nothing.
    expect(told).toBe(0)
    // And the user can still undo what they just did. Our own write is on disk
    // by now — the resume flushes first — so the store looks different from the
    // one we booted; "different from boot" is not "somebody else wrote".
    expect(session.repo.undoable).toHaveLength(1)
    expect(session.repo.getSnapshot().node(mine.id, 'application')?.props.note).toBe('mine')
    session.dispose()
  })

  /**
   * The case that makes the gate above safe, and the one that refutes the
   * one-word version of this fix.
   *
   * The other tab commits, and then THIS tab flushes a queued write of its own
   * on the way through the resume — so the newest journal row on disk is ours,
   * and any signal shaped "is the newest row ours?" reports that nothing
   * happened. It did: our before-image was captured against a record their write
   * has moved, and replaying it would put their work back the way it was.
   */
  it('adopts a resume where another tab wrote and our own flush landed on top', async () => {
    const first = createMemoryDriver()
    const one = sessionOf(await bootWith(first, { now: at(NOW) }))
    const carried = await readRows(first)
    one.dispose()

    let resume: (() => void) | null = null
    let told = 0
    const driver = createMemoryDriver({ rows: carried })
    const session = sessionOf(
      await bootWith(driver, {
        now: at(LATER),
        onRemoteChange: () => (told += 1),
        onResume: (fn) => {
          resume = fn
          return () => {}
        },
      }),
    )

    const [mine, theirs] = session.repo.getSnapshot().ofType('application')
    if (!mine || !theirs) throw new Error('the demo store should have applications')

    // Their edit: a note on a record we are not touching. No node is created or
    // removed, so the row counts stay identical and the journal row is the only
    // trace of it — which is the point of this case.
    await driver.commit([
      {
        kind: 'put',
        store: 'nodes',
        key: theirs.id,
        value: { ...theirs, props: { ...theirs.props, note: 'theirs' } } as never,
      },
      {
        kind: 'put',
        store: 'ops',
        key: null,
        value: {
          id: 'theirs',
          at: LATER,
          tool: 'application.note.set',
          input: {},
          label: 'Theirs',
          calls: [],
          nodes: [],
          edges: [],
        },
      },
    ])

    // Ours, still in the write queue when the tab comes back: the resume's own
    // flush is what puts it on disk after theirs.
    session.repo.commit({
      tool: 'application.note.set',
      input: {},
      label: 'A local edit',
      calls: [],
      nodes: [
        { id: mine.id, before: mine, after: { ...mine, props: { ...mine.props, note: 'mine' } } },
      ],
      edges: [],
    })
    expect(session.repo.undoable).toHaveLength(1)

    if (!resume) throw new Error('boot did not subscribe to resume')
    ;(resume as () => void)()
    await new Promise<void>((resolve) => setTimeout(resolve, 20))

    expect(session.repo.getSnapshot().node(theirs.id, 'application')?.props.note).toBe('theirs')
    // Ours survived, because the flush happens before the rehydrate.
    expect(session.repo.getSnapshot().node(mine.id, 'application')?.props.note).toBe('mine')
    expect(session.repo.undoable).toEqual([])
    expect(told).toBe(1)

    session.dispose()
  })

  /**
   * A stranded queue is not another tab, and adopting on one costs real work.
   *
   * `flush()` settles on a failed attempt, so the resume used to walk straight
   * past a queue that had saved nothing. Our own unsaved rows are in memory and
   * not on disk, so the row counts differ, `changedElsewhere` reads that as
   * somebody else's write, and the user was told "Updated from another tab"
   * with no other tab in existence. The toast was the visible half; the
   * expensive half is that `adopt` takes the disk rows wholesale, so it would
   * have overwritten the graph with the version missing exactly the writes the
   * queue could not save.
   */
  it('neither announces nor adopts when it is our own queue that is stranded', async () => {
    let broken = false
    const base = createMemoryDriver()
    const driver: MemoryDriver = {
      ...base,
      commit: (ops) =>
        broken ? Promise.resolve(driverFail<void>('storage/corrupt', 'stuck')) : base.commit(ops),
    }

    let resume: (() => void) | null = null
    let told = 0
    const session = sessionOf(
      await bootWith(driver, {
        now: at(NOW),
        onRemoteChange: () => (told += 1),
        onResume: (fn) => {
          resume = fn
          return () => {}
        },
      }),
    )

    const [mine] = session.repo.getSnapshot().ofType('application')
    if (!mine) throw new Error('the demo store should have applications')

    // From here the disk takes nothing, so what follows exists only in memory.
    // It has to CREATE a node rather than edit one: `changedElsewhere` compares
    // row counts, so an edit to an existing record leaves the counts equal and
    // the resume returns before reaching the adopt whether the guard is there or
    // not — a test built on one passes with the fix removed.
    broken = true
    const added = { ...mine, id: 'app:only-in-memory' }
    session.repo.commit({
      tool: 'application.create',
      input: {},
      label: 'A local create',
      calls: [],
      nodes: [{ id: added.id, before: null, after: added }],
      edges: [],
    })

    const before = session.repo.getSnapshot().nodes().length

    if (!resume) throw new Error('boot did not subscribe to resume')
    ;(resume as () => void)()
    await new Promise<void>((resolve) => setTimeout(resolve, 20))

    expect(told).toBe(0)
    // The record is still on screen. Without the guard the adopt replaced the
    // graph with the disk rows, which never received it.
    expect(session.repo.getSnapshot().node(added.id, 'application')).toBeTruthy()
    expect(session.repo.getSnapshot().nodes()).toHaveLength(before)
    expect(session.repo.undoable).toHaveLength(1)

    session.dispose()
  })

  /** Long enough for the 50 ms debounce and the re-reads behind it. */
  const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 120))

  /** A local edit to one application's note, as a tool would commit it. */
  const editNote = (session: Session, id: string, note: string) => {
    const node = session.repo.getSnapshot().node(id, 'application')
    if (!node) throw new Error(`no application ${id}`)
    session.repo.commit({
      tool: 'application.note.set',
      input: {},
      label: 'A local edit',
      calls: [],
      nodes: [{ id: node.id, before: node, after: { ...node, props: { ...node.props, note } } }],
      edges: [],
    })
  }

  const noteOnDisk = async (driver: MemoryDriver, id: string): Promise<unknown> => {
    const row = (await readRows(driver)).nodes.find((r) => r['id'] === id)
    return (row?.['props'] as Record<string, unknown> | undefined)?.['note']
  }

  /** A seeded store, booted, with two applications picked out of it. */
  const seededTab = async (wrap: (base: MemoryDriver) => MemoryDriver = (base) => base) => {
    const base = createMemoryDriver()
    const heard = { told: 0 }
    const session = sessionOf(
      await bootWith(wrap(base), { now: at(NOW), onRemoteChange: () => (heard.told += 1) }),
    )
    const [mine, theirs] = session.repo.getSnapshot().ofType('application')
    if (!mine || !theirs) throw new Error('the demo store should have applications')
    return { base, session, heard, mine, theirs }
  }

  /**
   * The other tab caught mid-Empty, or mid-import.
   *
   * What is on disk at that instant is whatever rows it has got to, and no meta
   * row we can read. Adopting it would reset this tab to those rows — possibly
   * none — drop its meta and its audit log, and announce "Updated from another
   * tab" over an app that now looks like it lost everything, with a first run
   * waiting on the next reload. Our own reading is stale, which a reload fixes.
   */
  it('keeps its own reading when it catches the other tab with no meta row on disk', async () => {
    const { base, session, heard, mine } = await seededTab()
    editNote(session, mine.id, 'mine')
    await session.repo.flush()
    const before = graphOf(session)
    const meta = session.repo.meta
    const audit = session.repo.audit.map((entry) => entry.id)
    expect(audit).toHaveLength(1)

    const { nodes } = await readRows(base)
    await base.replace({ nodes: nodes.slice(0, 1), edges: [], meta: [], ops: [] })
    base.emitRemoteCommit({ kind: 'commit', at: LATER, entryId: 'theirs' })
    await settled()

    expect(heard.told).toBe(0)
    expect(graphOf(session)).toEqual(before)
    expect(session.repo.meta).toEqual(meta)
    expect(session.meta).toEqual(meta)
    expect(session.repo.audit.map((entry) => entry.id)).toEqual(audit)

    session.dispose()
  })

  it('keeps its own reading when the meta row on disk is one it cannot read', async () => {
    const { base, session, heard, theirs } = await seededTab()
    const before = graphOf(session)
    const meta = session.repo.meta

    const rows = await readRows(base)
    await base.replace({
      ...rows,
      nodes: rows.nodes.filter((row) => row['id'] !== theirs.id),
      meta: [{ key: 'store', value: 'this is not a meta row' }],
    })
    base.emitRemoteCommit({ kind: 'commit', at: LATER, entryId: 'theirs' })
    await settled()

    expect(heard.told).toBe(0)
    expect(graphOf(session)).toEqual(before)
    expect(session.repo.getSnapshot().node(theirs.id)).toBeDefined()
    expect(session.repo.meta).toEqual(meta)

    session.dispose()
  })

  /**
   * This tab writing while it is catching up with the other one.
   *
   * `commit` is synchronous and the re-read is not, so an edit can land between
   * asking for the rows and getting them. Those rows do not hold it. Adopting
   * them takes the edit off the screen while the queue puts it on the disk, and
   * the two disagree until a reload. So the write is held for the length of the
   * read, flushed, and the store read again.
   *
   * `during` is that edit: it runs inside the read, after the rows were taken.
   */
  const interrupted = () => {
    const state: { reads: number; during: (() => void) | null } = { reads: 0, during: null }
    const wrap = (base: MemoryDriver): MemoryDriver => ({
      ...base,
      readAll: async () => {
        state.reads += 1
        const rows = await base.readAll()
        state.during?.()
        return rows
      },
    })
    return { state, wrap }
  }

  it('adopts both tabs’ work when this one writes while the store is being re-read', async () => {
    const { state, wrap } = interrupted()
    const { base, session, heard, mine, theirs } = await seededTab(wrap)
    expect(state.reads).toBe(1)

    state.during = () => {
      state.during = null
      editNote(session, mine.id, 'mine, mid-read')
    }
    await base.commit([{ kind: 'delete', store: 'nodes', key: theirs.id }])
    base.emitRemoteCommit({ kind: 'commit', at: LATER, entryId: 'theirs' })
    await settled()

    // Read twice: once into rows that predate our edit, once after flushing it.
    expect(state.reads).toBe(3)
    expect(heard.told).toBe(1)
    expect(session.repo.getSnapshot().node(theirs.id)).toBeUndefined()
    // On screen AND on disk. Without the second read it is on disk only.
    expect(session.repo.getSnapshot().node(mine.id, 'application')?.props.note).toBe(
      'mine, mid-read',
    )
    expect(await noteOnDisk(base, mine.id)).toBe('mine, mid-read')

    // And the hold is gone: the next write goes to the queue like any other.
    editNote(session, mine.id, 'mine, afterwards')
    await session.repo.flush()
    expect(await noteOnDisk(base, mine.id)).toBe('mine, afterwards')

    session.dispose()
  })

  it('gives up after three re-reads when this tab will not stop writing, and loses none of it', async () => {
    const { state, wrap } = interrupted()
    const { base, session, heard, mine, theirs } = await seededTab(wrap)

    let edits = 0
    state.during = () => {
      // Capped well past the limit, so a catch-up that never gives up ends in a
      // failed assertion rather than a test that never returns.
      if (edits === 12) return
      edits += 1
      editNote(session, mine.id, `edit ${String(edits)}`)
    }
    await base.commit([{ kind: 'delete', store: 'nodes', key: theirs.id }])
    base.emitRemoteCommit({ kind: 'commit', at: LATER, entryId: 'theirs' })
    await settled()
    state.during = null

    // The first read and three more, each interrupted; then it stops.
    expect(state.reads).toBe(1 + 4)
    expect(edits).toBe(4)
    expect(heard.told).toBe(0)
    // Our own reading, stale and whole: their delete is not adopted, and the
    // last thing typed here is still what is on screen.
    expect(session.repo.getSnapshot().node(theirs.id)).toBeDefined()
    expect(session.repo.getSnapshot().node(mine.id, 'application')?.props.note).toBe('edit 4')

    // Every held write was released to the queue, the last one included.
    await session.repo.flush()
    expect(await noteOnDisk(base, mine.id)).toBe('edit 4')
    editNote(session, mine.id, 'afterwards')
    await session.repo.flush()
    expect(await noteOnDisk(base, mine.id)).toBe('afterwards')

    session.dispose()
  })

  it('keeps its own reading when the re-read fails, and adopts on the next change that can be read', async () => {
    let failing = false
    const { base, session, heard, mine, theirs } = await seededTab((inner) => ({
      ...inner,
      readAll: () =>
        failing
          ? Promise.resolve(driverFail<Rows>('storage/unavailable', 'the read was aborted'))
          : inner.readAll(),
    }))
    editNote(session, mine.id, 'mine')
    await session.repo.flush()
    const before = graphOf(session)
    const meta = session.repo.meta
    const audit = session.repo.audit.map((entry) => entry.id)

    await base.commit([{ kind: 'delete', store: 'nodes', key: theirs.id }])
    failing = true
    base.emitRemoteCommit({ kind: 'commit', at: LATER, entryId: 'theirs' })
    await settled()

    expect(heard.told).toBe(0)
    expect(graphOf(session)).toEqual(before)
    expect(session.repo.meta).toEqual(meta)
    expect(session.repo.audit.map((entry) => entry.id)).toEqual(audit)

    // Nothing was left held or half-adopted by the failure.
    failing = false
    base.emitRemoteCommit({ kind: 'commit', at: LATER, entryId: 'theirs' })
    await settled()

    expect(heard.told).toBe(1)
    expect(session.repo.getSnapshot().node(theirs.id)).toBeUndefined()
    expect(session.repo.getSnapshot().node(mine.id, 'application')?.props.note).toBe('mine')

    session.dispose()
  })

  it('tells the app when it has been closed for another tab to upgrade', async () => {
    const driver = createMemoryDriver()
    let told = 0
    const session = sessionOf(
      await bootWith(driver, { now: at(NOW), onBlocking: () => (told += 1) }),
    )
    driver.emitBlocking()
    expect(told).toBe(1)
    session.dispose()
  })
})
