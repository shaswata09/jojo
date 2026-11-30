/**
 * A board drag moves the card that was dragged.
 *
 * `onDragEnd` picked the application with a `find` nothing could run, and
 * turning it to match every card but the dragged one passed the whole gate.
 * The choice is `dropMove` now. What that move then writes — and that a drop
 * on the card's own column writes nothing — is `row-actions.test.ts`, against
 * a real repository.
 *
 * What is left in the board is the handler passing the drag's two ids and
 * acting on the answer; that is read as source at the end — a text pin, not
 * an executed test (D20).
 */

import { describe, expect, it } from 'vitest'
import type { Application, Stage } from '@jojo/service/core/model'
import { dropMove } from './drop-move'
import board from './ApplicationsBoard.tsx?raw'

const app = (id: string, stage: Stage): Application => ({
  id,
  slug: id,
  org: id,
  role: 'Assistant professor',
  roleTag: 'Assistant Professor',
  stage,
  note: '',
  lastAction: 'Draft created',
  daysAgo: 0,
})

const rice = app('app:rice', 'draft')
const duke = app('app:duke', 'screen')
const yale = app('app:yale', 'offer')
const apps = [rice, duke, yale]

describe('what a finished board drag means', () => {
  it('moves the dragged card to the column it was dropped on', () => {
    expect(dropMove(apps, 'app:duke', 'interview')).toEqual({ app: duke, stage: 'interview' })
    // Whichever card it is — first, middle or last in the pool.
    expect(dropMove(apps, 'app:rice', 'submitted')).toEqual({ app: rice, stage: 'submitted' })
    expect(dropMove(apps, 'app:yale', 'closed')).toEqual({ app: yale, stage: 'closed' })
  })

  it('hands back the very record the board was given, not a copy', () => {
    expect(dropMove(apps, 'app:duke', 'interview').app).toBe(duke)
  })

  it('means nothing when the card is let go over no column', () => {
    expect(dropMove(apps, 'app:duke', null)).toEqual({})
    expect(dropMove(apps, 'app:duke', undefined)).toEqual({})
  })

  it('means nothing when the dragged card is not in the pool', () => {
    expect(dropMove(apps, 'app:gone', 'interview')).toEqual({})
    expect(dropMove([], 'app:duke', 'interview')).toEqual({})
  })

  it('names the column even when it is the one the card came from', () => {
    // Not dropped here: the one rule that a same-stage move writes nothing is
    // `moveRowStage`, which the stage pill and the table chip go through too.
    expect(dropMove(apps, 'app:duke', 'screen')).toEqual({ app: duke, stage: 'screen' })
  })
})

/** Comments stripped, so a paragraph about the wiring cannot stand in for it. */
const code = board.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1')

describe('the board’s drop handler', () => {
  it('asks with the dragged card’s id and the id of what it landed on, in that order', () => {
    const handler = /const onDragEnd = \(event: DragEndEvent\) => \{[\s\S]*?\n {2}\}\n/.exec(
      code,
    )?.[0]
    expect(handler).toMatch(
      /const \{ app, stage \} = dropMove\(apps, event\.active\.id, event\.over\?\.id\)\s*if \(stage && app\) moveStage\(app, stage\)/,
    )
    expect(code).toContain('onDragEnd={onDragEnd}')
  })
})
