import { describe, expect, it } from 'vitest'
import type { Application, NodeId } from '@jojo/service/core/model'
import { MutableSnapshot } from '@jojo/service/core/snapshot'
import { createRepository } from '@jojo/service/repo/repository'
import { createToolRuntime } from '@jojo/service/tools/runtime'
import { applicationDeadlineOf } from '@jojo/service/tools/support'
import {
  applicationCreateInput,
  applicationUpdateInput,
} from '@jojo/service/react/use-applications'
import {
  deadlineWrite,
  editInitial,
  formFrom,
  hasUnsaved,
  refusalOf,
  saveWrites,
} from './form-state'

describe('deadlineWrite', () => {
  it('sends nothing when the field still holds what the dialog opened with', () => {
    expect(deadlineWrite({ deadline: '' }, undefined)).toBeUndefined()
    expect(deadlineWrite({ deadline: '2026-11-01' }, { deadline: '2026-11-01' })).toBeUndefined()
  })

  it('sends null when the person emptied it, so the tool deletes the item', () => {
    expect(deadlineWrite({ deadline: '' }, { deadline: '2026-11-01' })).toBeNull()
  })

  it('sends the new date when it moved or was added', () => {
    expect(deadlineWrite({ deadline: '2026-11-08' }, { deadline: '2026-11-01' })).toBe('2026-11-08')
    expect(deadlineWrite({ deadline: '2026-11-08' }, {})).toBe('2026-11-08')
  })
})

describe('refusalOf', () => {
  it('puts a refusal on the field the form has, and leads the toast with it', () => {
    // The probe that found this: `application.update` with org '' answers
    // "Cannot be blank." on `org`, and the form used to say "Changes saved".
    const out = refusalOf([{ message: 'Cannot be blank.', field: 'org' }])
    expect(out).toEqual({ message: 'Cannot be blank.', fields: { org: 'Cannot be blank.' } })
  })

  it('keeps a refusal on a field the form does not show for the toast alone', () => {
    const out = refusalOf([{ message: 'Needs to be a date.', field: 'appliedOn' }])
    expect(out).toEqual({ message: 'Needs to be a date.', fields: {} })
  })

  // Two messages on one field: the field shows the first, which is also the
  // toast's — a later one there would contradict the toast beside it.
  it('keeps the first message per field, the one the toast leads with', () => {
    const out = refusalOf([
      { message: 'Cannot be blank.', field: 'org' },
      { message: 'Too long.', field: 'org' },
      { message: 'Not a link.', field: 'url' },
    ])
    expect(out).toEqual({
      message: 'Cannot be blank.',
      fields: { org: 'Cannot be blank.', url: 'Not a link.' },
    })
  })

  it('still says something when the tool gave no message', () => {
    expect(refusalOf([]).message).not.toBe('')
  })
})

describe('deadlineWrite after a discarded edit is handed back', () => {
  // Edit → change the date → Escape → "Changes discarded · Undo" → Save. The
  // form reopens seeded with the typed date; the calendar still holds the old.
  it('sends the moved date', () => {
    const initial = { deadline: '2026-12-15', storedDeadline: '2026-12-01' }
    expect(deadlineWrite({ deadline: '2026-12-15' }, initial)).toBe('2026-12-15')
  })

  it('sends null for a cleared date', () => {
    const initial = { deadline: '', storedDeadline: '2026-12-01' }
    expect(deadlineWrite({ deadline: '' }, initial)).toBeNull()
  })

  it('still sends nothing when the field ends where the calendar is', () => {
    const initial = { deadline: '2026-12-15', storedDeadline: '2026-12-01' }
    expect(deadlineWrite({ deadline: '2026-12-01' }, initial)).toBeUndefined()
  })
})

describe('editInitial', () => {
  const record = { id: 'app:x', org: 'X', role: 'Lecturer' } as Application

  it('seeds the field from the calendar on a plain open', () => {
    expect(editInitial(record, undefined, '2026-12-01')).toMatchObject({
      deadline: '2026-12-01',
      storedDeadline: '2026-12-01',
    })
  })

  it('a handed-back draft keeps its typed date but saves against the stored one', () => {
    // The draft carries the storedDeadline of the first open; a later change
    // on the calendar must still win.
    const draft = { deadline: '2026-12-15', storedDeadline: '2026-11-20' }
    const initial = editInitial(record, draft, '2026-12-01')
    expect(initial).toMatchObject({ deadline: '2026-12-15', storedDeadline: '2026-12-01' })
    expect(deadlineWrite({ deadline: '2026-12-15' }, initial)).toBe('2026-12-15')
    expect(deadlineWrite({ deadline: '2026-12-01' }, initial)).toBeUndefined()
  })

  it('no deadline on the calendar reads as an empty stored date', () => {
    const initial = editInitial(record, { deadline: '' }, undefined)
    expect(initial.storedDeadline).toBe('')
    expect(deadlineWrite({ deadline: '' }, initial)).toBeUndefined()
  })
})

describe('hasUnsaved', () => {
  const record = { id: 'app:rice', org: 'Rice', role: 'Lecturer', roleTag: 'Lecturer' } as const
  const initial = editInitial(record as unknown as Application, undefined, '2026-12-01')

  it('is clean as opened, and dirty once a field or a keyword changes', () => {
    const form = formFrom(initial)
    expect(hasUnsaved(form, ['k1'], initial, ['k1'])).toBe(false)
    expect(hasUnsaved({ ...form, role: 'Principal scientist' }, ['k1'], initial, ['k1'])).toBe(true)
    expect(hasUnsaved(form, ['k1', 'k2'], initial, ['k1'])).toBe(true)
  })

  // Edit → type → Escape → "Changes discarded · Undo" → Escape. The draft
  // handed back is the new `initial`, so measured against it the restored form
  // read as untouched and the second Escape threw the edits away with no toast.
  it('counts a draft handed back by Undo as unsaved, in edit and in create', () => {
    const draft = { ...initial, role: 'Principal scientist', restored: true }
    expect(hasUnsaved(formFrom(draft), ['k1'], draft, ['k1'])).toBe(true)
    const created = { org: 'Databricks', role: 'Researcher', restored: true }
    expect(hasUnsaved(formFrom(created), [], created, [])).toBe(true)
  })
})

describe('saveWrites', () => {
  it('always sends the keyword set', () => {
    expect(saveWrites(['k1', 'k2'], undefined)).toEqual({ keywords: ['k1', 'k2'] })
    expect(saveWrites([], '2026-11-08').keywords).toEqual([])
  })

  it('leaves the deadline out when it did not change, so the tool leaves the date alone', () => {
    expect(Object.hasOwn(saveWrites(['k1'], undefined), 'deadline')).toBe(false)
  })

  it('sends null for a cleared deadline, because null is the write that deletes it', () => {
    const writes = saveWrites(['k1'], null)
    expect(Object.hasOwn(writes, 'deadline')).toBe(true)
    expect(writes.deadline).toBeNull()
  })

  it('sends a moved or added date as it is', () => {
    expect(saveWrites(['k1'], '2026-11-08')).toEqual({ keywords: ['k1'], deadline: '2026-11-08' })
  })
})

/**
 * The form, the two functions above and the real `application.update`, joined
 * the way `use-application-writes.ts` joins them. `deadlineWrite` returning
 * null proves nothing on its own if the null is dropped before the tool.
 */
describe('a save from the edit form, against the store', () => {
  type Options = Parameters<typeof createRepository>[0]

  const nullDriver = (): Options['driver'] => ({
    open: async () => ({ ok: true, value: { version: 1, from: 0, migrated: [], crossTab: false } }),
    readAll: async () => ({ ok: true, value: { nodes: [], edges: [], meta: [], ops: [] } }),
    commit: async () => ({ ok: true, value: undefined }),
    replace: async () => ({ ok: true, value: undefined }),
    seedIfPristine: async () => ({ ok: true, value: true }),
    destroy: async () => ({ ok: true, value: undefined }),
    onRemoteCommit: () => () => {},
    onBlocking: () => () => {},
    close: () => {},
  })

  const START = Date.parse('2026-10-12T15:00:00.000Z')
  const TODAY = '2026-10-12'

  /** An application on file with a deadline on the calendar. */
  function stored() {
    let tick = 0
    const now = () => new Date(START + tick++ * 1000).toISOString()
    const repo = createRepository({
      driver: nullDriver(),
      snapshot: new MutableSnapshot(),
      meta: {
        schemaVersion: 1,
        createdAt: new Date(START).toISOString(),
        lastOpenedAt: new Date(START).toISOString(),
        dataSet: 'empty',
        seededAt: null,
        handoverAt: null,
      },
      now,
    })
    const runtime = createToolRuntime({ repo, now })
    const created = runtime.run(
      'application.create',
      applicationCreateInput({
        org: 'Rice University',
        role: 'Lecturer',
        roleTag: 'Lecturer',
        stage: 'draft',
        note: '',
        deadline: '2026-12-01',
      }),
    )
    if (!created.ok) throw new Error('create failed')
    const id = created.output as NodeId
    const deadlineOf = () => applicationDeadlineOf(repo.getSnapshot(), id)?.props.date ?? null

    /** `save` in `use-application-writes.ts`: the form's deadline, as the hook sends it. */
    const save = (typed: string) => {
      const initial = { deadline: '2026-12-01', storedDeadline: '2026-12-01' }
      return runtime.run(
        'application.update',
        applicationUpdateInput(
          id,
          { location: 'Houston, TX', lastAction: 'Details edited' },
          TODAY,
          saveWrites([], deadlineWrite({ deadline: typed }, initial)),
        ),
      )
    }
    return { deadlineOf, save }
  }

  it('takes the deadline off the calendar when the field was emptied', () => {
    const s = stored()
    expect(s.deadlineOf()).toBe('2026-12-01')

    expect(s.save('').ok).toBe(true)

    expect(s.deadlineOf()).toBeNull()
  })

  it('leaves the deadline where it is when the field was not touched', () => {
    const s = stored()

    expect(s.save('2026-12-01').ok).toBe(true)

    expect(s.deadlineOf()).toBe('2026-12-01')
  })

  it('moves the deadline when the field holds another date', () => {
    const s = stored()

    expect(s.save('2026-12-15').ok).toBe(true)

    expect(s.deadlineOf()).toBe('2026-12-15')
  })
})
