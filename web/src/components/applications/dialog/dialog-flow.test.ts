/**
 * The two sequences in the application dialog that still matter after it has
 * closed: the duplicate check between Save and the write, and the way out of a
 * form with text in it.
 *
 * Both were bodies inside `ApplicationDialog.tsx`. The line that stops a
 * create after the person cancelled could be deleted, and the line that
 * decides whether closing offers the draft back could be inverted, with every
 * check green. They are `dialog-flow.ts` now and this runs them — with a
 * duplicate check that answers late, a real `AbortController`, and the form's
 * own `hasUnsaved` and `formFrom` on either side of the Undo.
 */

import { describe, expect, it, vi } from 'vitest'
import type { Application } from '@jojo/service/core/model'
import type { ToastOptions } from '@jojo/service/react/toast'
import { checkThenCreate, dismissDialog, draftOf } from './dialog-flow'
import { formFrom, hasUnsaved } from './form-state'
import type { ApplicationInitial, FormState } from './form-state'

/** A duplicate check that does not answer until told to. */
function heldCheck<Found>() {
  let answer: (found: Found | null) => void = () => {}
  let fail: (error: Error) => void = () => {}
  const held = new Promise<Found | null>((resolve, reject) => {
    answer = resolve
    fail = reject
  })
  return { check: vi.fn(() => held), answer, fail }
}

/** A Save in create mode, up to the point where the check is running. */
function saving(options: { stored?: boolean } = {}) {
  const stop = new AbortController()
  const held = heldCheck<{ record: string }>()
  const order: string[] = []
  const flow = {
    signal: stop.signal,
    check: held.check,
    checked: vi.fn(() => {
      order.push('checked')
    }),
    hold: vi.fn(() => {
      order.push('hold')
    }),
    create: vi.fn(() => {
      order.push('create')
      return options.stored ?? true
    }),
    close: vi.fn(() => {
      order.push('close')
    }),
  }
  const done = checkThenCreate(flow)
  return { stop, held, flow, order, done }
}

describe('Save on a new application, with the duplicate check in between', () => {
  it('writes nothing while the check is still running', async () => {
    const s = saving()
    await Promise.resolve()

    expect(s.held.check).toHaveBeenCalledTimes(1)
    expect(s.flow.create).not.toHaveBeenCalled()
    expect(s.flow.checked).not.toHaveBeenCalled()

    s.held.answer(null)
    await s.done
  })

  it('creates the record and closes when nothing like it is on file', async () => {
    const s = saving()
    s.held.answer(null)
    await s.done

    expect(s.order).toEqual(['checked', 'create', 'close'])
    expect(s.flow.hold).not.toHaveBeenCalled()
  })

  it('creates nothing when the dialog was cancelled while the check ran', async () => {
    const s = saving()

    s.stop.abort()
    s.held.answer(null)
    await s.done

    expect(s.flow.create).not.toHaveBeenCalled()
    expect(s.flow.close).not.toHaveBeenCalled()
    expect(s.flow.hold).not.toHaveBeenCalled()
    // The form still stops saying "Checking", cancelled or not.
    expect(s.flow.checked).toHaveBeenCalledTimes(1)
  })

  it('does not show a duplicate found for a dialog that was cancelled', async () => {
    const s = saving()

    s.stop.abort()
    s.held.answer({ record: 'app:rice' })
    await s.done

    expect(s.flow.hold).not.toHaveBeenCalled()
    expect(s.flow.create).not.toHaveBeenCalled()
  })

  it('holds the save on a duplicate and shows it, without writing', async () => {
    const s = saving()
    s.held.answer({ record: 'app:rice' })
    await s.done

    expect(s.flow.hold.mock.calls).toEqual([[{ record: 'app:rice' }]])
    expect(s.flow.create).not.toHaveBeenCalled()
    expect(s.flow.close).not.toHaveBeenCalled()
    expect(s.order).toEqual(['checked', 'hold'])
  })

  it('still saves when the check itself failed', async () => {
    const s = saving()
    s.held.fail(new Error('the model did not answer'))
    await s.done

    expect(s.order).toEqual(['checked', 'create', 'close'])
  })

  it('still saves when the check threw before it could start', async () => {
    const order: string[] = []
    await checkThenCreate({
      signal: new AbortController().signal,
      check: () => {
        throw new Error('no model configured')
      },
      checked: () => order.push('checked'),
      hold: () => order.push('hold'),
      create: () => {
        order.push('create')
        return true
      },
      close: () => order.push('close'),
    })

    expect(order).toEqual(['checked', 'create', 'close'])
  })

  it('stays open when the store refused the record', async () => {
    const s = saving({ stored: false })
    s.held.answer(null)
    await s.done

    expect(s.flow.create).toHaveBeenCalledTimes(1)
    expect(s.flow.close).not.toHaveBeenCalled()
  })
})

/** `t`, keeping the key and the values so a test can read both. */
const t = (key: string, values?: Record<string, string>) =>
  values ? `${key} ${JSON.stringify(values)}` : key

const record: Application = {
  id: 'app:rice',
  slug: 'rice',
  org: 'Rice University',
  role: 'Lecturer',
  roleTag: 'Lecturer',
  stage: 'draft',
  note: '',
  lastAction: 'Draft created',
  daysAgo: 0,
}

/** The dialog on its way out: what it opened with, and what the form holds now. */
function leaving(options: {
  mode: 'create' | 'edit'
  initial?: ApplicationInitial
  form?: Partial<FormState>
  keywords?: string[]
  opened?: string[]
  record?: Application
}) {
  const initial = options.initial
  const opened = options.opened ?? []
  const keywords = options.keywords ?? opened
  const form = { ...formFrom(initial), ...options.form }
  const order: string[] = []
  const toasts: ToastOptions[] = []
  const reopened: ApplicationInitial[] = []
  const draft = vi.fn(() => draftOf(form, keywords, initial))

  dismissDialog({
    abort: () => order.push('abort'),
    close: () => order.push('close'),
    dirty: hasUnsaved(form, keywords, initial, opened),
    draft,
    reopen: (d) => reopened.push(d),
    toast: (o) => {
      order.push('toast')
      toasts.push(o)
    },
    mode: options.mode,
    record: options.record,
    t,
  })
  return { order, toasts, reopened, draft, form, keywords }
}

describe('closing the application dialog', () => {
  it('closes an untouched form without a word', () => {
    const out = leaving({ mode: 'create' })

    expect(out.order).toEqual(['abort', 'close'])
    expect(out.toasts).toHaveLength(0)
    expect(out.draft).not.toHaveBeenCalled()
  })

  it('closes an untouched edit without a word', () => {
    const out = leaving({ mode: 'edit', initial: { ...record }, record })

    expect(out.order).toEqual(['abort', 'close'])
    expect(out.toasts).toHaveLength(0)
  })

  it('never refuses to close, and offers the draft back when something was typed', () => {
    const out = leaving({ mode: 'create', form: { org: 'Databricks' } })

    expect(out.order).toEqual(['abort', 'close', 'toast'])
    expect(out.toasts[0]?.title).toBe('dialog.draftDiscarded')
    expect(out.toasts[0]?.description).toBe('dialog.draftDiscardedBody')
    expect(out.toasts[0]?.action?.label).toBe('common.undo')
    // Not reopened until asked.
    expect(out.reopened).toHaveLength(0)
  })

  it('reopens on Undo holding what was typed, keywords included, and still counts it as unsaved', () => {
    const typed = {
      org: 'Databricks',
      role: 'Research scientist',
      roleTag: 'Industry',
      stage: 'screen',
      source: 'Referral',
      url: 'https://example.com/jobs/1',
      location: 'Remote',
      comp: '$200k',
      note: 'Ask about the team',
      noteFormat: 'b:0-3',
      deadline: '2026-11-08',
    } as const
    const out = leaving({ mode: 'create', form: typed, keywords: ['k1', 'k2'] })

    out.toasts[0]?.action?.onClick()

    expect(out.reopened).toHaveLength(1)
    const draft = out.reopened[0]
    expect(formFrom(draft)).toEqual(out.form)
    expect(draft?.keywords).toEqual(['k1', 'k2'])
    // A second Escape on the reopened form has to offer it back again.
    expect(hasUnsaved(formFrom(draft), ['k1', 'k2'], draft, ['k1', 'k2'])).toBe(true)
  })

  it('offers a changed keyword set back even when no field was typed in', () => {
    const out = leaving({ mode: 'create', keywords: ['k1'], opened: [] })

    expect(out.toasts).toHaveLength(1)
    out.toasts[0]?.action?.onClick()
    expect(out.reopened[0]?.keywords).toEqual(['k1'])
  })

  it('names the record whose changes were discarded, in edit', () => {
    const out = leaving({
      mode: 'edit',
      initial: { ...record },
      record,
      form: { role: 'Senior lecturer' },
    })

    expect(out.toasts[0]?.title).toBe('dialog.changesDiscarded')
    expect(out.toasts[0]?.description).toBe(
      `dialog.changesDiscardedBody ${JSON.stringify({ name: 'Rice University — Lecturer' })}`,
    )
    out.toasts[0]?.action?.onClick()
    // The record it edits travels with the draft, so the reopened form saves
    // over it rather than beside it.
    expect(out.reopened[0]?.id).toBe('app:rice')
    expect(out.reopened[0]?.role).toBe('Senior lecturer')
  })

  it('says changes were discarded without a name when the record is gone', () => {
    const out = leaving({ mode: 'edit', initial: { ...record }, form: { role: 'Senior lecturer' } })

    expect(out.toasts[0]?.description).toBe('dialog.changesDiscardedBodyNoName')
  })
})

describe('Cancel while the duplicate check is running', () => {
  it('stops the check the dialog started, so its late answer creates nothing', async () => {
    const s = saving()

    dismissDialog({
      abort: () => s.stop.abort(),
      close: s.flow.close,
      dirty: false,
      draft: () => ({}),
      reopen: () => {},
      toast: () => {},
      mode: 'create',
      record: undefined,
      t,
    })
    s.held.answer(null)
    await s.done

    expect(s.stop.signal.aborted).toBe(true)
    expect(s.flow.create).not.toHaveBeenCalled()
    // Closed once, by the dismissal — not a second time by the save.
    expect(s.flow.close).toHaveBeenCalledTimes(1)
  })
})
