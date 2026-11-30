/**
 * The writes behind the Scout screen, driven without a renderer.
 *
 * `useScout` is a hook and nothing in this package renders (D20), so while its
 * callbacks held the logic, none of it ran in any suite: a posting saved and then
 * refused its link could be left behind, a refused switch could be hidden behind
 * the edit that followed it, and a remove's Undo could stop putting the record
 * back — all with every test green. `addPostingWith`, `updatePipelineWith` and
 * `restoreOf` are those bodies as plain functions.
 *
 * The store is a real repository and tool runtime over the memory driver: "no
 * posting was left behind" and "the record came back" are claims about a graph.
 */

import { describe, expect, it } from 'vitest'
import { MutableSnapshot } from '../core/snapshot'
import { freshMeta } from '../repo/meta'
import { createRepository } from '../repo/repository'
import { createMemoryDriver } from '../storage/memory-driver'
import { createToolRuntime } from '../tools/runtime'
import type { ToolResult, ToolRuntime } from '../tools/runtime'
import { nothingToRestore } from './patch'
import { createProjections } from './projections'
import { addPostingWith, restoreOf, updatePipelineWith } from './use-scout'

const START = Date.parse('2026-10-12T15:00:00.000Z')

const must = <T>(result: ToolResult<T>): T => {
  if (!result.ok) throw new Error(result.errors.map((e) => e.message).join('; '))
  return result.output
}

/** A real store and tool runtime, and the reads the Scout screen makes of it. */
function world() {
  let tick = 0
  const now = () => new Date(START + tick++ * 1000).toISOString()
  const repo = createRepository({
    driver: createMemoryDriver(),
    snapshot: new MutableSnapshot(),
    meta: freshMeta(new Date(START).toISOString(), 'empty'),
    now,
  })
  const runtime = createToolRuntime({ repo, now })
  const projections = createProjections('2026-10-12')

  /** Every tool the code under test asked for, in order. */
  const called: string[] = []
  const run = ((name, input) => {
    called.push(name)
    return runtime.run(name, input)
  }) as ToolRuntime['run']

  return {
    repo,
    runtime,
    run,
    called,
    postings: () => projections.postings(repo.getSnapshot()),
    pipelines: () => projections.pipelines(repo.getSnapshot()),
    /** What `useReadBack` over `projections.postings` hands the hook. */
    readBack: (id: string) => {
      const found = projections.postings(repo.getSnapshot()).find((p) => p.id === id)
      if (!found) throw new Error('The record was created and could not be read back.')
      return found
    },
    application: () =>
      must(
        runtime.run('application.create', {
          org: 'Rice',
          role: 'Assistant professor',
          roleTag: 'Assistant Professor',
          stage: 'draft',
        }),
      ),
    pipeline: () =>
      must(
        runtime.run('scout.pipeline.create', {
          name: 'Rust jobs',
          source: 'https://jobs.example.edu',
          schedule: 'daily',
          filter: '',
        }),
      ),
  }
}

const POSTING = { url: 'https://jobs.example.edu/4012', title: 'Research engineer', size: '' }

describe('saving a posting from the Scout screen', () => {
  it('saves it and hands back the record as the screen will show it', () => {
    const w = world()

    const saved = addPostingWith(w.run, w.readBack, POSTING)

    expect(saved).toMatchObject({ url: POSTING.url, title: POSTING.title, linked: false })
    expect(w.postings().map((p) => p.id)).toEqual([saved.id])
    expect(w.called).toEqual(['scout.posting.save'])
  })

  it('links it to the application the draft names, as a second write', () => {
    const w = world()
    const applicationId = w.application()

    const saved = addPostingWith(w.run, w.readBack, { ...POSTING, applicationId })

    expect(saved).toMatchObject({ linked: true, applicationId })
    expect(w.called).toEqual(['scout.posting.save', 'scout.posting.update'])
  })

  it('leaves no posting behind when the link is refused, and says why', () => {
    const w = world()
    // An application deleted in another tab while the dialog was open.
    const applicationId = w.application()
    must(w.runtime.run('application.delete', { id: applicationId }))

    expect(() => addPostingWith(w.run, w.readBack, { ...POSTING, applicationId })).toThrow()

    // Retrying would otherwise make a duplicate of a posting the person never saw saved.
    expect(w.repo.getSnapshot().ofType('posting')).toEqual([])
  })

  it('throws the tool’s refusal when the save itself is refused, and writes nothing', () => {
    const w = world()

    expect(() => addPostingWith(w.run, w.readBack, { ...POSTING, url: '' })).toThrow()

    expect(w.repo.getSnapshot().ofType('posting')).toEqual([])
    expect(w.called).toEqual(['scout.posting.save'])
  })
})

describe('editing a pipeline from the Scout screen', () => {
  it('flicks the switch first, as its own tool, then edits the fields', () => {
    const w = world()
    const id = w.pipeline()

    const result = updatePipelineWith(w.run, id, { enabled: false, name: 'Go jobs' })

    expect(result?.ok).toBe(true)
    expect(w.called).toEqual(['scout.pipeline.enable.set', 'scout.pipeline.update'])
    expect(w.pipelines()[0]).toMatchObject({ enabled: false, name: 'Go jobs' })
  })

  it('stops at a refused switch, so the refusal is what the caller hears', () => {
    const w = world()
    const id = w.pipeline()
    must(w.runtime.run('scout.pipeline.delete', { id }))

    const result = updatePipelineWith(w.run, id, { enabled: true, name: 'Go jobs' })

    expect(result?.ok).toBe(false)
    expect(w.called).toEqual(['scout.pipeline.enable.set'])
  })

  it('hands back the switch alone when only the switch changed', () => {
    const w = world()
    const id = w.pipeline()

    const result = updatePipelineWith(w.run, id, { enabled: false })

    expect(result?.ok).toBe(true)
    expect(w.called).toEqual(['scout.pipeline.enable.set'])
  })

  it('edits the fields without touching the switch when the switch was not changed', () => {
    const w = world()
    const id = w.pipeline()

    updatePipelineWith(w.run, id, { schedule: 'hourly' })

    expect(w.called).toEqual(['scout.pipeline.update'])
    expect(w.pipelines()[0]).toMatchObject({ enabled: true, schedule: 'hourly' })
  })

  it('writes nothing for an edit that changes nothing', () => {
    const w = world()
    const id = w.pipeline()

    expect(updatePipelineWith(w.run, id, {})).toBeUndefined()
    expect(w.called).toEqual([])
  })
})

describe('what a remove hands back to put the record back', () => {
  it('puts a deleted posting back', () => {
    const w = world()
    const saved = addPostingWith(w.run, w.readBack, POSTING)

    const restore = restoreOf(w.runtime.run('scout.posting.delete', { id: saved.id }))
    expect(w.postings()).toEqual([])

    restore()

    expect(w.postings()).toEqual([saved])
  })

  it('puts a deleted pipeline back', () => {
    const w = world()
    const id = w.pipeline()
    const before = w.pipelines()

    const restore = restoreOf(w.runtime.run('scout.pipeline.delete', { id }))
    expect(w.pipelines()).toEqual([])

    restore()

    expect(w.pipelines()).toEqual(before)
  })

  it('hands back the shared no-op when the delete was refused', () => {
    const w = world()

    const restore = restoreOf(w.runtime.run('scout.posting.delete', { id: 'posting:gone' }))

    // The same function every time, so a remove that found nothing does not
    // re-run every effect that depends on what it returned.
    expect(restore).toBe(nothingToRestore)
  })
})
