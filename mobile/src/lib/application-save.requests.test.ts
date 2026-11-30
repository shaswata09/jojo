/**
 * Saving the application sheet is one tool call, and the sheet says what the
 * tool answered.
 *
 * The sheet made a save as separate writes: `applications.add` or `.update`,
 * then `setRecord` for the keywords, then timeline writes of its own for the
 * deadline — a private `mintDeadline` and `syncDeadline` carrying a second
 * copy of rules the service's `syncDeadline` owns (the urgency thresholds,
 * the retitle on a rename). The hook has taken `deadline` and `keywords` in
 * the same call since web's dialog moved to it, which makes a save one
 * transaction and one journal entry. What that buys is measured on the
 * service, where it can be run: `service/kg/react/application-save-undo.test.ts`
 * (three entries before, one after; one Undo takes the whole save back).
 *
 * What that test cannot see is whether the sheet USES the path it proves.
 * Nothing is mounted here (the sheet imports React Native, which this runner
 * does not load), so each assertion is a narrow read of the line that makes
 * the decision, comments removed.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sheet = readFileSync(path.join(SRC, 'sheets/ApplicationSheet.tsx'), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/(^|[^:])\/\/[^\n]*/g, '$1')

describe('the application sheet saves in one write', () => {
  it('adds the record with its deadline and keywords in the draft', () => {
    expect(sheet).toMatch(
      /created = applications\.add\(\{\s*\.\.\.fields,\s*lastAction:[^,]+,\s*\.\.\.\(form\.deadline \? \{ deadline: form\.deadline \} : \{\}\),\s*keywords: liveKeywords\(\),\s*\}\)/,
    )
  })

  it('saves an edit with its deadline and keywords in the same update', () => {
    expect(sheet).toMatch(
      /applications\.update\(\s*record\.id,\s*\{ \.\.\.fields, lastAction \},\s*\{ keywords: liveKeywords\(\), \.\.\.\(deadline === undefined \? \{\} : \{ deadline \}\) \},\s*\)/,
    )
  })

  it('writes neither the keywords nor the calendar itself', () => {
    expect(sheet).not.toMatch(/\bsetRecord\b/)
    expect(sheet).not.toMatch(/timeline\.(add|update|remove)\(/)
    expect(sheet).not.toMatch(/function (mintDeadline|syncDeadline)\b/)
    // The rules those two carried are the tool's; the sheet no longer imports them.
    expect(sheet).not.toMatch(/\bdeadlineUrgency\b|\bDEADLINE_DETAIL\b/)
  })

  it('sends only the keywords that still exist, which are the ones the picker draws', () => {
    // A keyword deleted while it was staged would otherwise refuse the whole
    // save, with nothing on the form to fix: the picker does not draw it.
    expect(sheet).toMatch(
      /const liveKeywords = \(\) => \{\s*const known = new Set\(labels\.map\(\(l\) => l\.id\)\)\s*return keywords\.filter\(\(id\) => known\.has\(id\)\)\s*\}/,
    )
  })

  it('makes exactly one application write on each path', () => {
    expect(sheet.match(/applications\.add\(/g)).toHaveLength(1)
    expect(sheet.match(/applications\.update\(/g)).toHaveLength(1)
  })
})

describe('the application sheet’s Undo is the journal’s', () => {
  it('captures the add together with the posting filed under it', () => {
    expect(sheet).toMatch(/const undoable = useUndoable\(\)/)
    expect(sheet).toMatch(
      /const \{ value: added, restore \} = undoable\(\(\) => \{[\s\S]*?applications\.add\([\s\S]*?if \(posting\) \{\s*vault\.updateFile\(posting\.id,[\s\S]*?return \{ ok: true as const, created \}\s*\}\)/,
    )
  })

  it('captures the edit, and offers it back when the save took the deadline off', () => {
    expect(sheet).toMatch(
      /const \{ value: result, restore \} = undoable\(\(\) =>\s*applications\.update\(/,
    )
    expect(sheet).toMatch(/const removed = deadline === null/)
    expect(sheet).toMatch(
      /\.\.\.\(removed && restore\s*\? \{ action: \{ label: t\('common\.undo'\), onPress: \(\) => void restore\(\) \} \}\s*: \{\}\)/,
    )
  })
})

describe('the application sheet says what the tool answered', () => {
  it('does not announce a saved edit the tool refused, and stays open', () => {
    const refusal = sheet.indexOf('if (announceRefusal(result, toast)) return')
    const saved = sheet.indexOf("t('application.toast.saved')")
    expect(refusal).toBeGreaterThan(-1)
    expect(saved).toBeGreaterThan(refusal)
  })

  it('catches the throw from a refused add and shows it as a refusal', () => {
    expect(sheet).toMatch(
      /\} catch \(error\) \{\s*const message = error instanceof Error \? error\.message : String\(error\)\s*return \{ ok: false as const, errors: \[\{ message \}\] \}\s*\}/,
    )
    const refusal = sheet.search(
      /if \(!added\.ok\) \{\s*announceRefusal\(added, toast\)\s*return\s*\}/,
    )
    const added = sheet.indexOf("t('application.toast.added'")
    expect(refusal).toBeGreaterThan(-1)
    expect(added).toBeGreaterThan(refusal)
  })
})

/*
 * The rules themselves — what the form refuses, and that a duplicate found at
 * Save holds the write — are RUN in `application-form.test.ts`. What is left
 * in the sheet is the hand-off, read here as text: Save stops on what
 * `saveBlocked` says, and the check hands a found duplicate to the confirm
 * state and only a clean check to `createNow`.
 */
describe('the application sheet hands Save to the rules that are run', () => {
  it('stops on a refused form, and holds a found duplicate for the answer', () => {
    expect(sheet).toMatch(/if \(saveBlocked\(validate\(form\), blocker\)\) return\n/)
    expect(sheet).toMatch(/confirm: setConfirm,\s*create: createNow,/)
    expect(sheet).toMatch(/if \(mode === 'create'\) \{\s*void confirmThenCreate\(\)\s*return/)
  })
})
