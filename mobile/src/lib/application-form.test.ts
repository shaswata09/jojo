/**
 * The application sheet's rules, run: what the form starts from, what it
 * refuses, when Save stops, what counts as unsaved, what an edit sends for the
 * deadline, and that a duplicate found at Save holds the write.
 *
 * The deadline and unsaved cases are the web's (`web/src/components/
 * applications/dialog/form-state.test.ts`), restated in the phone's terms: the
 * stored date comes from the calendar here, not from `initial`. The duplicate
 * check is the shared one (`duplicateCheckWith`) with no model configured, so
 * the arithmetic alone decides, as it does on a phone without a model.
 */

import { describe, expect, it, vi } from 'vitest'
import type { Application } from '@jojo/service/core/model'
import type { ModelSettings } from '@jojo/service/core/provider'
import { duplicateCheckWith } from '@jojo/service/react/use-duplicate-check'
import type { DuplicateFound } from '@jojo/service/react/use-duplicate-check'
import {
  checkThenCreate,
  deadlineAgainst,
  formFrom,
  isDirty,
  keywordsOf,
  saveBlocked,
  validate,
} from './application-form'
import type { FormState } from './application-form'

// The key is what a case reads, and the real module pulls in twenty locales.
vi.mock('@/i18n/i18n', () => ({ i18next: { t: (key: string) => key } }))

const filled: FormState = {
  ...formFrom(),
  org: 'Rice University',
  role: 'Lecturer',
  roleTag: 'Lecturer',
}

describe('formFrom', () => {
  it('starts an empty form as a draft with no source and no role type', () => {
    expect(formFrom()).toEqual({
      org: '',
      role: '',
      roleTag: '',
      stage: 'draft',
      source: 'none',
      url: '',
      postingId: '',
      location: '',
      comp: '',
      deadline: '',
      note: '',
    })
  })

  it('carries what it was opened with', () => {
    const form = formFrom({
      org: 'Rice',
      role: 'Lecturer',
      roleTag: 'Lecturer',
      stage: 'interview',
      source: 'Referral',
      url: 'https://jobs.rice.edu/postings/1',
      deadline: '2026-12-01',
    })
    expect(form).toMatchObject({
      org: 'Rice',
      stage: 'interview',
      source: 'Referral',
      url: 'https://jobs.rice.edu/postings/1',
      deadline: '2026-12-01',
    })
  })
})

describe('validate', () => {
  it('lets a form with an employer, a role and a role type through', () => {
    expect(validate(filled)).toEqual({})
    expect(validate({ ...filled, url: 'https://jobs.rice.edu/postings/1' })).toEqual({})
  })

  it('refuses a blank employer or role, spaces counting as blank', () => {
    expect(validate({ ...filled, org: '  ' })).toEqual({
      org: 'sheets:application.errors.org',
    })
    expect(validate({ ...filled, role: '' })).toEqual({
      role: 'sheets:application.errors.role',
    })
  })

  it('refuses a form with no role type picked', () => {
    expect(validate({ ...filled, roleTag: '' })).toEqual({
      roleTag: 'sheets:application.errors.roleTag',
    })
  })

  it('refuses a link that cannot be opened, and says nothing of an empty one', () => {
    expect(validate({ ...filled, url: 'javascript:alert(1)' })).toEqual({
      url: 'sheets:application.errors.url',
    })
    expect(validate({ ...filled, url: 'not a link' }).url).toBe('sheets:application.errors.url')
    expect(validate({ ...filled, url: '   ' })).toEqual({})
  })

  it('says every refusal at once', () => {
    expect(Object.keys(validate(formFrom()))).toEqual(['org', 'role', 'roleTag'])
  })
})

describe('saveBlocked', () => {
  it('stops a save the form refuses', () => {
    expect(saveBlocked(validate({ ...filled, org: '' }), undefined)).toBe(true)
  })

  it('stops a save the sheet cannot make, however good the form', () => {
    expect(saveBlocked(validate(filled), 'That record is no longer here.')).toBe(true)
  })

  it('lets a clean form with nothing in the way through', () => {
    expect(saveBlocked(validate(filled), undefined)).toBe(false)
  })
})

describe('keywordsOf', () => {
  const store: Record<string, string[]> = { 'app:app:1': ['k1'], 'app:1': ['k1', 'k2'] }
  const labelIdsOf = (key: string) => store[key] ?? []

  it('takes the keywords a draft was handed back with over the store', () => {
    expect(keywordsOf({ id: 'app:1', keywords: ['k9'] }, labelIdsOf)).toEqual(['k9'])
  })

  it('reads the record under both spellings, once each', () => {
    expect(keywordsOf({ id: 'app:1' }, labelIdsOf)).toEqual(['k1', 'k2'])
  })

  it('has none for a form with no record behind it', () => {
    expect(keywordsOf(undefined, labelIdsOf)).toEqual([])
    expect(keywordsOf({ org: 'Rice' }, labelIdsOf)).toEqual([])
  })
})

describe('isDirty', () => {
  const initial = { id: 'app:1', org: 'Rice', role: 'Lecturer', roleTag: 'Lecturer' } as const
  const labelIdsOf = (key: string) => (key === 'app:1' ? ['k1'] : [])

  it('is clean as opened, and dirty once a field or a keyword changes', () => {
    const form = formFrom(initial)
    expect(isDirty(form, ['k1'], initial, labelIdsOf)).toBe(false)
    expect(isDirty({ ...form, role: 'Principal scientist' }, ['k1'], initial, labelIdsOf)).toBe(
      true,
    )
    expect(isDirty(form, ['k1', 'k2'], initial, labelIdsOf)).toBe(true)
    expect(isDirty(form, [], initial, labelIdsOf)).toBe(true)
  })

  it('does not care what order the keywords were ticked in', () => {
    const opened = { ...initial, keywords: ['k1', 'k2'] }
    expect(isDirty(formFrom(opened), ['k2', 'k1'], opened, labelIdsOf)).toBe(false)
  })
})

describe('deadlineAgainst', () => {
  it('sends nothing when the field holds what the calendar holds', () => {
    expect(deadlineAgainst({ deadline: '' }, undefined)).toBeUndefined()
    expect(deadlineAgainst({ deadline: '2026-11-01' }, '2026-11-01')).toBeUndefined()
  })

  it('sends null when the person emptied it, so the tool deletes the item', () => {
    expect(deadlineAgainst({ deadline: '' }, '2026-11-01')).toBeNull()
  })

  it('sends the new date when it moved or was added', () => {
    expect(deadlineAgainst({ deadline: '2026-11-08' }, '2026-11-01')).toBe('2026-11-08')
    expect(deadlineAgainst({ deadline: '2026-11-08' }, undefined)).toBe('2026-11-08')
  })

  // Edit → change the date → close → "Changes discarded · Undo" → Save. The
  // sheet reopens seeded with the typed date; the calendar still holds the old.
  it('sends the moved date after a discarded edit is handed back', () => {
    const reopened = formFrom({ deadline: '2026-12-15' })
    expect(deadlineAgainst(reopened, '2026-12-01')).toBe('2026-12-15')
    expect(deadlineAgainst({ deadline: '2026-12-01' }, '2026-12-01')).toBeUndefined()
  })
})

describe('checkThenCreate', () => {
  const NO_MODEL: ModelSettings = { provider: 'openai-compatible', endpoint: '', model: '' }
  const tracked = [
    { id: 'app:rice', org: 'Rice University', role: 'Statistics', url: 'https://jobs.rice.edu/1' },
  ] as Application[]
  /** The shared check, with no model: the arithmetic alone decides. */
  const check = duplicateCheckWith<AbortSignal>(async () => {
    throw new Error('no model is configured, so no turn is taken')
  })

  function run(
    candidate: { org: string; role: string; url: string },
    over?: (signal: AbortSignal) => Promise<DuplicateFound<Application> | null>,
  ) {
    const calls: string[] = []
    const confirmed: DuplicateFound<Application>[] = []
    let stop: AbortController | undefined
    const done = checkThenCreate(
      over ??
        ((signal) =>
          check({
            existing: tracked,
            candidate: { ...candidate, postingId: '', location: '' },
            settings: NO_MODEL,
            signal,
          })),
      {
        started: (s) => {
          stop = s
          calls.push('started')
        },
        settled: () => calls.push('settled'),
        confirm: (found) => {
          confirmed.push(found)
          calls.push('confirm')
        },
        create: () => calls.push('create'),
      },
    )
    return { done, calls, confirmed, abort: () => stop?.abort() }
  }

  it('holds a posting already tracked for the person’s answer, and creates nothing', async () => {
    const r = run({ org: 'Rice University', role: 'Statistics', url: 'https://jobs.rice.edu/1' })
    await r.done
    expect(r.calls).toEqual(['started', 'settled', 'confirm'])
    expect(r.confirmed).toHaveLength(1)
    expect(r.confirmed[0].record.id).toBe('app:rice')
  })

  it('creates a posting nothing matches, once', async () => {
    const r = run({ org: 'Stripe', role: 'ML engineer', url: '' })
    await r.done
    expect(r.calls).toEqual(['started', 'settled', 'create'])
  })

  it('creates when the check itself fails, rather than leaving Save hanging', async () => {
    const r = run({ org: 'Stripe', role: 'ML engineer', url: '' }, async () => {
      throw new Error('offline')
    })
    await r.done
    expect(r.calls).toEqual(['started', 'settled', 'create'])
  })

  it('does neither when the sheet was closed while the check ran', async () => {
    let answer: (found: DuplicateFound<Application> | null) => void = () => {}
    const r = run(
      { org: 'Stripe', role: 'ML engineer', url: '' },
      () => new Promise((resolve) => (answer = resolve)),
    )
    r.abort()
    answer(null)
    await r.done
    expect(r.calls).toEqual(['started', 'settled'])
  })

  it('hands the check the signal the sheet can abort', async () => {
    let seen: AbortSignal | undefined
    const r = run({ org: 'Stripe', role: 'ML engineer', url: '' }, async (signal) => {
      seen = signal
      return null
    })
    r.abort()
    await r.done
    expect(seen?.aborted).toBe(true)
  })
})
