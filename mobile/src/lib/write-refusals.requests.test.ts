/**
 * A screen that announces a write asks first whether the write happened.
 *
 * The data hooks hand back the tool's result so "a caller can tell a refusal
 * from a save" (`service/kg/react/use-applications.ts`), and most of the
 * phone's screens dropped it: `updateLink(...)` then a "filed under" toast, a
 * note field marked saved whatever the tool said. The two places that did
 * look each did it their own way — one toasted the tool's message as a bare
 * title (an empty title when the refusal carried none), the other branched on
 * `result.ok` inline under a catalog key of its own.
 *
 * There is one helper now, and one implementation of it: the rule is
 * `@jojo/service/react/write-result`, and `lib/write-result.ts` here and
 * `web/src/components/common/write-result.ts` bind their own two sentences to
 * it. The rule and both bindings are run in their own `write-result.test.ts`
 * files. This file is the part that can only be read: that the screens CALL
 * it before their success line. Nothing is mounted (these files import React
 * Native, which this runner does not load), comments removed before matching.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const strip = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1')
const read = (rel: string) => strip(readFileSync(path.join(SRC, rel), 'utf8'))

/** `if (announceRefusal(<call>(…), toast)) return`, for a hook's update. */
const gated = (call: string, args: string) =>
  new RegExp(`if \\(announceRefusal\\(${call}\\(${args}\\), toast\\)\\) return`)

describe('one implementation of the refusal rule', () => {
  it('is the service’s, and each app’s file only binds its words to it', () => {
    const web = strip(
      readFileSync(path.join(SRC, '../../web/src/components/common/write-result.ts'), 'utf8'),
    )
    for (const [name, text] of [
      ['mobile', read('lib/write-result.ts')],
      ['web', web],
    ] as const) {
      expect(text, name).toMatch(
        /import \{ announceRefusalWith, refusalToastWith \} from '@jojo\/service\/react\/write-result'/,
      )
      expect(text, name).toMatch(/return refusalToastWith\(result, WORDS\)/)
      expect(text, name).toMatch(/return announceRefusalWith\(result, toast, WORDS\)/)
      // The decision itself — what counts as refused — is written once, below.
      expect(text, name).not.toMatch(/result\.ok|errors\[0\]/)
    }
  })
})

describe('the Vault says a refused change was refused', () => {
  it('on a link: filing, moving and editing', () => {
    const text = read('screens/vault/LinksTool.tsx')
    expect(text).toMatch(gated('updateLink', 'record\\.id, \\{ applicationIds \\}'))
    expect(text).toMatch(gated('updateLink', 'l\\.id, \\{ category: next \\}'))
    expect(text).toMatch(gated('updateLink', 'editing\\.id, draft'))
  })

  it('on a snippet: filing, moving and editing', () => {
    const text = read('screens/vault/SnippetsTool.tsx')
    expect(text).toMatch(gated('updateSnippet', 'record\\.id, \\{ applicationIds \\}'))
    expect(text).toMatch(gated('updateSnippet', 'snippet\\.id, \\{ tag: next \\}'))
    expect(text).toMatch(gated('updateSnippet', 'editing\\.id, draft'))
  })

  it('on a file: filing, moving, editing, and from its viewer', () => {
    const tool = read('screens/vault/FilesTool.tsx')
    expect(tool).toMatch(gated('updateFile', 'f\\.id, \\{ applicationIds \\}'))
    expect(tool).toMatch(gated('updateFile', 'f\\.id, \\{ bucket: next \\}'))
    expect(tool).toMatch(gated('updateFile', 'editing\\.id, draft'))
    const viewer = read('screens/vault/FileViewer.tsx')
    expect(viewer).toMatch(gated('updateFile', 'file\\.id, \\{ applicationIds \\}'))
    expect(viewer).toMatch(
      gated('updateFile', 'file\\.id, \\{ note: note\\.trim\\(\\) \\|\\| undefined \\}'),
    )
  })

  it('on a person being edited', () => {
    expect(read('screens/vault/PeopleTool.tsx')).toMatch(
      gated('updatePerson', 'editing\\.id, draft'),
    )
  })

  it('leaves no update in those screens whose answer is thrown away before a toast', () => {
    for (const file of ['LinksTool', 'SnippetsTool', 'FilesTool', 'FileViewer', 'PeopleTool']) {
      const text = read(`screens/vault/${file}.tsx`)
      // A bare statement `updateX(…)` directly followed by `toast(` or a
      // `const chosen` that builds one: the shape every site above had.
      expect(text, file).not.toMatch(
        /\n\s*update(Link|Snippet|File|Person)\([^\n]*\)\n\s*(toast\(|const chosen\b|setEditingNote\()/,
      )
    }
  })
})

describe('the application record says a refused change was refused', () => {
  it('does not mark the note saved when the tool refused it', () => {
    expect(read('screens/ApplicationDetailScreen.tsx')).toMatch(
      /if \(announceRefusal\(setNoteField\(a\.id, next\), toast\)\) return\s*setNoteSaved\(true\)/,
    )
  })

  it('shows a refused stage date through the helper, never as an empty title', () => {
    const text = read('components/applications/StageDatesPanel.tsx')
    expect(text).toMatch(/if \(announceRefusal\(value, toast\)\) return/)
    expect(text).not.toMatch(/errors\[0\]/)
  })

  it('shows a refused background entry through the helper, on all three writes', () => {
    const text = read('components/profile/BackgroundPanel.tsx')
    expect(
      text.match(/if \(!result\.ok\) \{\s*announceRefusal\(result, toast\)\s*return\s*\}/g),
    ).toHaveLength(3)
    // The inline branch it replaced, and the catalog key that was its title.
    expect(text).not.toMatch(/result\.ok\s*\?/)
    expect(text).not.toMatch(/background\.notSaved/)
    expect(text).not.toMatch(/errors\[0\]/)
  })
})
