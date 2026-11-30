/**
 * A stage move's Undo on the phone is the journal's, on all three paths.
 *
 * The board/list move (`use-row-actions.tsx`) and the record screen's stage
 * form and offer buttons (`ApplicationDetailScreen.tsx`) each undid with a
 * patch built from the record the screen was holding — `{ stage, lastAction,
 * daysAgo }`, or the patch's own keys read back off `before`. The tool writes
 * more than the screen sends on a stage change: it stamps `stageDates` and
 * `submittedOn`, and ticks the application's deadline off or reopens it. None
 * of that was in the patch, and the "undo" was a second stage move that got
 * stamped in its turn. Measured on the service
 * (`service/kg/react/stage-move-undo.test.ts`, which owns the behaviour): a
 * Draft → Submitted → Undo record came back as a draft still carrying a
 * submitted date.
 *
 * What that test cannot see is whether the screens USE the path it proves.
 * Nothing is mounted here (these files import React Native, which this runner
 * does not load), so each assertion is a narrow read of the line that makes
 * the decision, comments removed.
 *
 * The board and list move is the exception since its handler body moved to
 * `lib/application-actions.ts` (`moveStage`): that one is RUN, in
 * `application-actions.test.ts`. What is read here for it is the hand-off —
 * the hook giving `moveStage` its own `setStage` and the journal's `undoable`
 * — and the lines in their new home.
 *
 * The last block is the other half of the same tidy-up: the phone kept its own
 * copy of core's `stageNeedsDetails` (`lib/stage-transition.ts`, the same four
 * stages and the same three lines) and typed the plain move's patch out three
 * times, where core has had `plainStageMove` since the web's three copies were
 * folded into it. A second copy of a rule is only the same rule until one of
 * them is edited.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel: string) =>
  readFileSync(path.join(SRC, rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')

function sources(dir: string): [string, string][] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return sources(full)
    return /\.tsx?$/.test(name) && !name.includes('.test.')
      ? [[path.relative(SRC, full), read(path.relative(SRC, full))] as [string, string]]
      : []
  })
}

/** The toast's Undo: the journal's `restore`, and no button when nothing was committed. */
const JOURNAL_UNDO =
  /\.\.\.\(restore\s*\? \{ action: \{ label: t\('shared\.undo'\), onPress: \(\) => void restore\(\) \} \}\s*: \{\}\)/g

describe('a stage move on the phone undoes through the journal', () => {
  const rowActions = read('screens/applications/use-row-actions.tsx')
  /** `moveStage`: the body `onMoveStage` had, now a plain function the hook calls. */
  const moves = read('lib/application-actions.ts')
  const detail = read('screens/ApplicationDetailScreen.tsx')

  it('captures the board and list move, and offers the journal entry back', () => {
    expect(rowActions).toMatch(/const undoable = useUndoable\(\)/)
    expect(rowActions).toMatch(/moveStage\(a, stage, \{\s*setStage,\s*undoable,\s*toast,/)
    expect(moves).toMatch(
      /const \{ value: moved, restore \} = undoable\(\(\) => setStage\(a\.id, stage\)\)/,
    )
    // The same button as `JOURNAL_UNDO`, with the label handed in already said.
    expect(moves).toMatch(
      /\.\.\.\(restore \? \{ action: \{ label: undo, onPress: \(\) => void restore\(\) \} \} : \{\}\)/,
    )
    expect(rowActions).toMatch(/undo: t\('shared\.undo'\),/)
  })

  it('captures the stage form’s write together with the timeline row it mints', () => {
    expect(detail).toMatch(
      /undoable\(\(\) => \{\s*const written = update\(a\.id, patch\)\s*if \(written\.ok && extraItem\) addItem\(extraItem\)\s*return written\s*\}\)/,
    )
  })

  it('captures Accept and Decline on an offer the same way', () => {
    expect(detail).toMatch(
      /const \{ value: closed, restore \} = undoable\(\(\) =>\s*update\(a\.id, \{\s*stage: 'closed',\s*outcome: decision,/,
    )
    // The stage form's toast and the offer's.
    expect(detail.match(JOURNAL_UNDO)).toHaveLength(2)
  })

  it('builds no revert of its own from the record on screen', () => {
    expect(rowActions).not.toMatch(/update\(a\.id, before\)/)
    expect(moves).not.toMatch(/update\(a\.id, before\)/)
    expect(detail).not.toMatch(/revertOf/)
    // The minted row left through `removeItem` by hand; it leaves with the entry now.
    expect(detail).not.toMatch(/removeItem/)
  })

  it('says a refused move was refused instead of announcing it', () => {
    expect(moves).toMatch(/if \(announceRefusal\(moved, toast\)\) return/)
    expect(detail).toMatch(/if \(announceRefusal\(moved, toast\)\) return/)
    expect(detail).toMatch(/if \(announceRefusal\(closed, toast\)\) return/)
  })
})

describe('the stage rules the phone takes from core', () => {
  const files = sources(SRC)
  const naming = (pattern: RegExp) => files.filter(([, text]) => pattern.test(text)).map(([f]) => f)

  it('asks core whether a move has anything to ask about', () => {
    expect(existsSync(path.join(SRC, 'lib/stage-transition.ts'))).toBe(false)
    expect(naming(/function stageNeedsDetails\b/)).toEqual([])
    for (const file of ['screens/ApplicationDetailScreen.tsx', 'sheets/StageTransitionSheet.tsx']) {
      expect(read(file), file).toMatch(
        /import \{[^}]*\bstageNeedsDetails\b[^}]*\} from '@jojo\/service\/core\/stage-policy'/,
      )
    }
  })

  it('writes a plain move as core’s patch, nowhere by hand', () => {
    expect(naming(/lastAction: `Moved to \$\{/)).toEqual([])
    expect(read('screens/ApplicationDetailScreen.tsx')).toContain(
      'applyStageMove(plainStageMove(stage))',
    )
    expect(
      read('sheets/StageTransitionSheet.tsx').match(/onApply\(plainStageMove\(target\),/g),
    ).toHaveLength(2)
  })
})

/*
 * A delete's Undo. What it brings back is RUN in `application-actions.test.ts`
 * (`deleteWithUndo`, the record and the links filed under it). What is read
 * here is that both delete handlers go through it, handing it the store's own
 * `remove` — a toast raised beside it by hand could again be one with no Undo.
 */
describe('a delete on the phone offers the record back', () => {
  it('deletes through deleteWithUndo from the list and from the detail screen', () => {
    for (const file of [
      'screens/applications/use-row-actions.tsx',
      'screens/ApplicationDetailScreen.tsx',
    ]) {
      const source = read(file)
      expect(source.match(/deleteWithUndo\(\s*a,\s*\{ remove, toast \},/g), file).toHaveLength(1)
      expect(source, file).not.toMatch(/\bremove\(a\.id\)/)
    }
  })
})
