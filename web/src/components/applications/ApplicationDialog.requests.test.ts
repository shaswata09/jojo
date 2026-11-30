/**
 * Q249: adding an application that is already on file stops at a confirm
 * dialog that shows the ORIGINAL posting, where the person keeps or discards
 * the new one.
 *
 * The order of the check — posting ID, then URL, then title and employer, then
 * the model judge — is held by
 * `service/kg/react/use-duplicate-check.requests.test.ts`. What only exists in
 * the JSX is the confirm stage, so D20 leaves a narrow source read.
 */

import { describe, expect, it } from 'vitest'
import dialog from './ApplicationDialog.tsx?raw'
import en from '@/i18n/locales/en/applications.json'

const confirmThenCreate =
  /async function confirmThenCreate\(\) \{[\s\S]*?\n {2}\}\n/.exec(dialog)?.[0] ?? ''
const duplicateConfirm = /function DuplicateConfirm\([\s\S]*$/.exec(dialog)?.[0] ?? ''

describe('Q249 — a duplicate stops at a dialog showing the original', () => {
  it('runs the duplicate check at Save, with the posting ID and the URL', () => {
    expect(confirmThenCreate).toMatch(/check: \(\) =>\s*checkDuplicate\(\{/)
    expect(confirmThenCreate).toMatch(/postingId: form\.postingId/)
    expect(confirmThenCreate).toMatch(/url: form\.url/)
  })

  it('holds the save on a hit and shows the confirm stage instead', () => {
    // The hold itself — a hit is shown and nothing is written — is run in
    // `dialog/dialog-flow.test.ts`; what is here is that the dialog's confirm
    // stage is what a hit is handed to.
    expect(confirmThenCreate).toMatch(/await checkThenCreate\(\{/)
    expect(confirmThenCreate).toMatch(/hold: setConfirm\b/)
    expect(dialog).toMatch(/\{confirm \? \(\s*<DuplicateConfirm\s+found=\{confirm\}/)
    expect(dialog).toContain('<form onSubmit={onSubmit} noValidate hidden={confirm !== null}>')
  })

  it('shows the original record, its posting ID and its URL', () => {
    expect(duplicateConfirm).toContain('const original = found.record')
    expect(duplicateConfirm).toContain('{displayName(original)}')
    expect(duplicateConfirm).toContain(
      "t('dialog.duplicate.postingId', { id: original.postingId })",
    )
    expect(en.dialog.duplicate.postingId).toBe('Posting ID {{id}}')
    expect(duplicateConfirm).toContain('{original.url}')
  })

  it('lets the person discard the new one or keep it', () => {
    expect(duplicateConfirm).toMatch(
      /onClick=\{onDiscard\}>\s*\{t\('dialog\.duplicate\.discard'\)\}/,
    )
    expect(en.dialog.duplicate.discard).toBe('Discard this one')
    expect(duplicateConfirm).toContain("t('dialog.duplicate.addAnyway')")
    expect(en.dialog.duplicate.addAnyway).toBe('Add anyway')
    expect(dialog).toContain('onDiscard={() => onOpenChange(false)}')
    expect(dialog).toContain('onAddAnyway={addAnyway}')
  })
})

describe('the fields while the duplicate check runs (web-5)', () => {
  it('freezes them, so what was checked is what is saved', () => {
    // `create` is closed over the render that handled Save; an edit made while
    // a model judge ran was dropped from the saved record.
    expect(dialog).toMatch(/<div inert=\{checking\}[^>]*>\s*<ApplicationFields\b/)
  })
})

/**
 * The sequences are `dialog/dialog-flow.ts` and its test runs them. What only
 * exists in the component is which of its own things each is handed, read as
 * source (D20) with comments stripped — text pins, not executed tests.
 */
const code = dialog.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1')
const save = /async function confirmThenCreate\(\) \{[\s\S]*?\n {2}\}\n/.exec(code)?.[0] ?? ''
const dismiss =
  /const onDismiss = \(\) =>\s*dismissDialog\(\{[\s\S]*?\n {4}\}\)\n/.exec(code)?.[0] ?? ''

describe('what the dialog hands the save and the close', () => {
  it('gives the save the signal of the check it started, and the close the same check to stop', () => {
    expect(save).toMatch(/const stop = new AbortController\(\)\s*checkAbort\.current = stop\b/)
    expect(save).toMatch(/signal: stop\.signal,\s*check:/)
    expect(dismiss).toMatch(/abort: \(\) => checkAbort\.current\?\.abort\(\),/)
  })

  it('writes through the create that reports a refusal, and closes only after it', () => {
    expect(save).toMatch(/create: \(\) => settled\(create\(\)\),/)
    expect(save).toMatch(/close: \(\) => onOpenChange\(false\),/)
  })

  it('sends Escape, the backdrop and Cancel through the one dismissal', () => {
    expect(code).toMatch(
      /onOpenChange=\{\(next\) => \{\s*if \(next\) onOpenChange\(true\)\s*else onDismiss\(\)\s*\}\}/,
    )
  })

  it('measures unsaved text with the form, and hands back the form on Undo', () => {
    expect(code).toMatch(
      /const dirty = hasUnsaved\(form, keywords, initial, keywordsOf\(initial, labelIdsOf\)\)/,
    )
    expect(dismiss).toMatch(/\n\s*dirty,\n/)
    expect(dismiss).toMatch(/draft: \(\) => draftOf\(form, keywords, initial\),/)
    expect(dismiss).toMatch(
      /reopen: \(draft\) => openDialog\('application', \{ mode, id, initial: draft \}\),/,
    )
  })
})
