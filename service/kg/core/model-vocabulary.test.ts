/**
 * The vocabulary that moved into the model, pinned to what it was.
 *
 * `STAGES` and `PERIODS` were declared in `data/seed.ts`, and `LINK_CATEGORIES`,
 * `FILE_BUCKETS` and `SNIPPET_TAGS` in `data/vault.ts` — the demo fixtures —
 * until 2026-11-29, when they came down beside the value tuples they are built
 * from (`model-application.ts`, `model-vault.ts`). A move is supposed to change
 * where a thing is and nothing about it, and the only way to know that is to
 * hold the moved constant against the value it had before: every literal below
 * was printed from the last commit that still declared it in `data/`, by
 * importing that commit's modules and serialising the five constants.
 *
 * ORDER is the point as much as content. `STAGES` is the order the board
 * columns and the pipeline bar read in, `PERIODS` the order a segmented control
 * renders, and the three vault lists the order the filters render left to
 * right. `toEqual` on arrays is order-sensitive, which is why these are not
 * compared as sets.
 */
import { describe, expect, it } from 'vitest'
import {
  FILE_BUCKETS,
  FILE_BUCKET_VALUES,
  LINK_CATEGORIES,
  LINK_CATEGORY_VALUES,
  PERIODS,
  PERIOD_VALUES,
  SNIPPET_TAGS,
  SNIPPET_TAG_VALUES,
  STAGES,
  STAGE_LABEL,
  STAGE_VALUES,
} from './model'

describe('the vocabulary that moved out of the fixtures', () => {
  it('keeps STAGES as the six stages in funnel order, each with its label', () => {
    expect(STAGES).toEqual([
      { id: 'draft', label: 'Draft' },
      { id: 'submitted', label: 'Submitted' },
      { id: 'screen', label: 'Screening call' },
      { id: 'interview', label: 'Interview' },
      { id: 'offer', label: 'Offer' },
      { id: 'closed', label: 'Closed' },
    ])
  })

  it('keeps PERIODS as week, month, quarter with their labels', () => {
    expect(PERIODS).toEqual([
      { value: 'week', label: 'Week' },
      { value: 'month', label: 'Month' },
      { value: 'quarter', label: 'Quarter' },
    ])
  })

  it('keeps LINK_CATEGORIES in the order the category filter renders', () => {
    expect(LINK_CATEGORIES).toEqual(['Posting', 'Institution', 'Person', 'Guide'])
  })

  it('keeps FILE_BUCKETS in the order the drawer filter renders', () => {
    expect(FILE_BUCKETS).toEqual(['To read', 'Applications', 'Job postings', 'Talks', 'Admin'])
  })

  it('keeps SNIPPET_TAGS in the order the tag picker renders', () => {
    expect(SNIPPET_TAGS).toEqual([
      'Cover letter',
      'Application form',
      'Email',
      'Bio',
      'CV',
      'Research statement',
      'Teaching statement',
    ])
  })
})

describe('each list beside the tuple it is built from', () => {
  it('derives STAGES from STAGE_VALUES and STAGE_LABEL, so there is one list of stages', () => {
    expect(STAGES.map((stage) => stage.id)).toEqual([...STAGE_VALUES])
    for (const stage of STAGES) expect(stage.label).toBe(STAGE_LABEL[stage.id])
  })

  it('lists a PERIODS entry for every PERIOD_VALUES member, in the same order', () => {
    // PERIODS is written out rather than mapped, so this is the check that a
    // period added to the tuple is not silently missing from the control.
    expect(PERIODS.map((period) => period.value)).toEqual([...PERIOD_VALUES])
  })

  it('spreads the three vault orderings from their tuples as arrays of their own', () => {
    for (const [list, tuple] of [
      [LINK_CATEGORIES, LINK_CATEGORY_VALUES],
      [FILE_BUCKETS, FILE_BUCKET_VALUES],
      [SNIPPET_TAGS, SNIPPET_TAG_VALUES],
    ] as const) {
      expect(list).toEqual([...tuple])
      // A copy, not the tuple under a wider type: the tuple is what
      // `validate.ts` checks stored rows against, and a caller sorting the
      // UI's list in place must not reorder it.
      expect(list).not.toBe(tuple)
    }
  })
})
