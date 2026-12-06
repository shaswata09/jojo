/**
 * The Settings screen is a file per panel (structure review, mob-5).
 *
 * `screens/SettingsScreen.tsx` was 1,600 lines: one 1,000-line component that
 * owned three unrelated groups of state — the model connection, the document
 * reader, and the data export / import / reset — with four more components
 * under it in the same file. It is now layout, and each panel holds its own
 * state, handlers and sheets in a file here.
 *
 * What this pins is the shape, because that is what quietly comes back: a
 * `useState` added to the screen "just for now", a panel reaching for another
 * panel's state, the test-button block written out a second time. The panels
 * are React Native and are not rendered here (see `vitest.config.mts`), so
 * they are read as text with comments removed, the way
 * `lib/search-places.requests.test.ts` reads them.
 */
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { connectionAt, isConnected } from '@jojo/service/core/model-connection'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const strip = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1')
const read = (file: string) => strip(readFileSync(path.join(HERE, file), 'utf8'))

const SCREEN = '../../screens/SettingsScreen.tsx'
/** The screen and every source file beside this test, tests excluded. */
const FILES = [
  SCREEN,
  ...readdirSync(HERE).filter((f) => /\.tsx?$/.test(f) && !f.includes('.test.')),
]
const count = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].length
/** How many times a pattern is written across the screen and its panels. */
const everywhere = (pattern: RegExp) =>
  FILES.reduce((sum, file) => sum + count(read(file), pattern), 0)

/**
 * The state each panel owns, by the name `useState` gives it.
 *
 * The model panel's is short on purpose: the connection form itself — the
 * address, the model, the saved name, `testing`, `failure` and the verdict —
 * is `useModelConnection` from the shared service, the one copy the web panel
 * also calls. What is left is what only this screen has: the context-window
 * edit buffer and its two sheets.
 */
const STATE = {
  'ModelPanel.tsx': ['windowEdit', 'picking', 'choosing'],
  'ReaderPanel.tsx': ['readerAt', 'readerTesting', 'readerFailure', 'readerOk'],
  'DataPanel.tsx': ['pending', 'importing', 'restoring'],
  'KeywordManager.tsx': ['editing', 'draftName', 'adding', 'newName', 'deleting'],
} as const
const declares = (name: string) =>
  new RegExp(`const \\[${name}, set[A-Z]\\w*\\] = useState\\b`, 'g')

describe('the Settings screen, a file per panel (mob-5)', () => {
  it('leaves the screen as layout: no state, no handler, no sheet, no component but itself', () => {
    const screen = read(SCREEN)
    expect(screen).not.toMatch(/\buseState\b/)
    expect(screen).not.toMatch(/\bconst on[A-Z]\w* = /)
    expect(screen).not.toMatch(/<(Sheet|ConfirmSheet|MenuSheet|ProviderPicker|SavedServers)\b/)
    expect(screen).not.toMatch(/StyleSheet/)
    // The stores the panels read; the screen reads none of them.
    expect(screen).not.toMatch(
      /\buse(ModelSettings|StoreAdmin|Vault|Graph|Kg|Labels|Toast|Domain|Colors)\(/,
    )
    expect([...screen.matchAll(/^(?:export )?function (\w+)/gm)].map((m) => m[1])).toEqual([
      'SettingsScreen',
    ])
    // What it still is: the panels in reading order, the tour marks around the
    // two the tour stops at, and the search arrival.
    expect(
      [...screen.matchAll(/^\s*<(\w+Panel|KeywordManager|AuditLog) \/>/gm)].map((m) => m[1]),
    ).toEqual([
      'ModelPanel',
      'ReaderPanel',
      'RemindersPanel',
      'DataPanel',
      'KeywordManager',
      'CrashPanel',
      'AuditLog',
    ])
    expect(screen).toMatch(/<TourTarget id="model">\s*<ModelPanel \/>\s*<\/TourTarget>/)
    expect(screen).toMatch(/<TourTarget id="reader">\s*<ReaderPanel \/>\s*<\/TourTarget>/)
    expect(screen).toMatch(/focus=\{route\.params\?\.focus\}/)
  })

  it('gives every moved component a file of its own, declared once', () => {
    for (const name of [
      'ModelPanel',
      'ReaderPanel',
      'DataPanel',
      'KeywordManager',
      'SavedServers',
      'ProviderPicker',
      'CloudTerms',
      'ConnectionTestRow',
    ]) {
      expect(read(`${name}.tsx`), name).toMatch(new RegExp(`^export function ${name}\\(`, 'm'))
      expect(everywhere(new RegExp(`\\bfunction ${name}\\(`, 'g')), name).toBe(1)
    }
  })

  it('keeps each panel’s state in that panel’s file, and nowhere else', () => {
    for (const [file, names] of Object.entries(STATE)) {
      const text = read(file)
      for (const name of names) {
        expect(count(text, declares(name)), `${file}: ${name}`).toBe(1)
        expect(everywhere(declares(name)), `${name}, in all of Settings`).toBe(1)
      }
      // And no state the table above does not name: a `useState` added to a
      // panel belongs in this list, where its owner is written down.
      expect(count(text, /\buseState\b[<(]/g), file).toBe(names.length)
    }
    // The handlers went with the state they write. The connection form's come
    // from the shared hook, in this file and no other, and none is written
    // out here a second time.
    const model = read('ModelPanel.tsx')
    const taken = /const \{([^}]*)\} = useModelConnection\(\{/.exec(model)?.[1] ?? ''
    for (const handler of ['onEndpointChange', 'onProvider', 'onLoad', 'onTest', 'onRename']) {
      expect(taken, handler).toMatch(new RegExp(`\\b${handler}\\b`))
      expect(model, handler).not.toMatch(new RegExp(`const ${handler} = `))
    }
    expect(everywhere(/\buseModelConnection\(/g)).toBe(1)
    expect(model).toMatch(
      /const \{ settings, servers, save, remember, rename, forget \} = useModelSettings\(\)/,
    )
    // Lent to the hook as they are: this app's storage and this app's `fetch`.
    expect(model).toMatch(
      /useModelConnection\(\{\s*settings,\s*servers,\s*save,\s*remember,\s*rename,\s*listModels,\s*onConnected:/,
    )
    const reader = read('ReaderPanel.tsx')
    expect(reader).toMatch(/const \{ reader, setReader \} = useModelSettings\(\)/)
    expect(reader).toMatch(/const onTestReader = async \(\) =>/)
    const data = read('DataPanel.tsx')
    for (const handler of ['onExport', 'onImportFile', 'onPasteBackup']) {
      expect(data, handler).toMatch(new RegExp(`const ${handler} = `))
    }
    expect(data).toMatch(/const applyImport = \(plan: RestorePlan\) =>/)
    expect(data).toMatch(/const applyPending = \(\) =>/)
    // No panel reads another's: the reader knows nothing of the model form,
    // and the data panel nothing of either connection.
    expect(reader).not.toMatch(/\b(endpoint|servers|remember|listModels|providerMeta)\b/)
    expect(model).not.toMatch(/\b(readerAt|setReader|testReader)\b/)
    expect(data).not.toMatch(/useModelSettings|listModels|testReader/)
  })

  it('draws each sheet inside the panel that opens it', () => {
    const model = read('ModelPanel.tsx')
    expect(model).toMatch(/<ProviderPicker\s+open=\{choosing\}/)
    expect(model).toMatch(/<SavedServers\s+open=\{picking\}/)
    const data = read('DataPanel.tsx')
    expect(data).toMatch(/<ConfirmSheet\s+open=\{pending !== null\}/)
    expect(data).toMatch(/<ConfirmSheet\s+open=\{importing !== null\}/)
    // Inside the panel, not beside it: the last thing a panel file returns is
    // its own `</Panel>`, so no sheet is a child of the screen's `Columns`.
    for (const file of [
      'ModelPanel.tsx',
      'ReaderPanel.tsx',
      'DataPanel.tsx',
      'KeywordManager.tsx',
    ]) {
      const text = read(file)
      expect(text, file).toMatch(/return \(\s*<Panel focusId="settings\.\w+">/)
      expect(text, file).toMatch(/<\/Panel>\s*\)\s*\}/)
      expect(count(text, /<Panel\b/g), file).toBe(1)
    }
  })

  it('writes the test button, its three-state chip and the failure line once', () => {
    const row = read('ConnectionTestRow.tsx')
    for (const key of ['testing', 'again', 'test', 'connected', 'noAnswer', 'notConnected']) {
      const asked = new RegExp(`t\\('settings\\.test\\.${key}'\\)`, 'g')
      expect(count(row, asked), key).toBe(1)
      expect(everywhere(asked), `${key}, in all of Settings`).toBe(1)
    }
    // Green before red on the chip, the reason before the reassurance on the
    // line. (No panel hands in both `ok` and a failure any more.)
    expect(row).toMatch(
      /\{ok \? \(\s*<Chip tone="green">[\s\S]*?\) : failure \? \(\s*<Chip tone="red">/,
    )
    expect(row).toMatch(/\{failure \? \(\s*<Txt size="xs" tone="danger"[\s\S]*?\) : ok \? \(/)

    // Each panel draws it once, with its own meaning of "connected" and its
    // own words. The row decides neither.
    const model = read('ModelPanel.tsx')
    const reader = read('ReaderPanel.tsx')
    expect(count(model, /<ConnectionTestRow\b/g)).toBe(1)
    expect(count(reader, /<ConnectionTestRow\b/g)).toBe(1)
    expect(everywhere(/<ConnectionTestRow\b/g)).toBe(2)
    // The model panel's rule is the web's, adopted (it was "a filled Model
    // field"): a test succeeded for what is in the boxes now. The rule is the
    // shared form's — `isConnected` in `@jojo/service/core/model-connection`,
    // run in that file's tests — so the panel takes `connected` from the hook
    // and works out no verdict of its own, and the Model field is typeable
    // whatever the verdict.
    expect(/const \{([^}]*)\} = useModelConnection\(\{/.exec(model)?.[1]).toMatch(/\bconnected\b/)
    expect(model).not.toMatch(/const connected =/)
    expect(model).not.toMatch(/model\.trim\(\)\.length > 0/)
    expect(model).not.toMatch(/editable=\{connected\}/)
    expect(
      isConnected(connectionAt({ provider: 'ollama', endpoint: 'http://a', model: 'm' })),
    ).toBe(false)
    // The failure is the typed one the web holds; the row prints its reason.
    expect(model).toMatch(
      /<ConnectionTestRow\s+focusId="settings\.model\.test"\s+testing=\{testing\}\s+ok=\{connected\}\s+failure=\{failure\?\.reason \?\? null\}/,
    )
    expect(model).toMatch(
      /blocker=\{endpoint\.trim\(\)\.length === 0 \? t\('settings\.model\.endpointFirst'\) : undefined\}/,
    )
    expect(model).toMatch(/okNote=\{t\('settings\.model\.kept'\)\}/)
    expect(reader).toMatch(
      /<ConnectionTestRow\s+testing=\{readerTesting\}\s+ok=\{readerOk\}\s+failure=\{readerFailure\}/,
    )
    expect(reader).toMatch(
      /blocker=\{readerAt\.trim\(\)\.length === 0 \? t\('settings\.reader\.addressFirst'\) : undefined\}/,
    )
    expect(reader).toMatch(/okNote=\{t\('settings\.reader\.ok'\)\}/)
    expect(row).not.toMatch(/settings\.(model|reader)\./)
  })

  it('binds each control on the model panel to the shared connection form', () => {
    // No renderer presses these (see the head of this file), and a handler the
    // hook returns but no control calls is a rule that silently does nothing —
    // a key field still writing through `save` would keep "Connected" up for a
    // key nothing has tried. So each binding is read off the panel.
    const model = read('ModelPanel.tsx')
    const field = (id: string) =>
      new RegExp(`<TextField\\s+focusId="settings\\.model\\.${id}"[^]*?/>`).exec(model)?.[0] ?? ''
    expect(field('endpoint')).toMatch(/onChangeText=\{onEndpointChange\}/)
    expect(field('apiKey')).toMatch(/onChangeText=\{onKeyChange\}/)
    expect(field('id')).toMatch(/onChangeText=\{onModelChange\}\s+onBlur=\{onModelBlur\}/)
    expect(field('savedAs')).toMatch(/onChangeText=\{onNameChange\}\s+onBlur=\{onRename\}/)
    expect(model).toMatch(/<ProviderPicker[^]*?onPick=\{onProvider\}/)
    expect(model).toMatch(
      /<SavedServers[^]*?onLoad=\{\(server\) => \{\s*setPicking\(false\)\s*onLoad\(server\)\s*\}\}/,
    )
    expect(model).toMatch(/<ConnectionTestRow[^]*?onTest=\{onTest\}/)
    // Nothing on the panel writes the connection's settings behind the form's
    // back: the only `save(` left is the context window's and the reasoning
    // mode's, neither of which a test is about.
    expect(count(model, /\bsave\(/g)).toBe(2)
    expect(model).not.toMatch(/\b(remember|rename|listModels)\(/)

    // The Model field is typeable before any test, says so, and suggests the
    // provider's own shape of id; the Saved-as field waits for a pass.
    expect(field('id')).not.toMatch(/\beditable=/)
    expect(field('id')).toMatch(
      /hint=\{connected \? t\('settings\.model\.modelHint'\) : t\('settings\.model\.modelHintUntested'\)\}/,
    )
    expect(field('id')).toMatch(
      /connected \? '' : provider\.modelLooksLike \|\| t\('settings\.model\.modelPlaceholder'\)/,
    )
    expect(model).toMatch(/\{connected \? \(\s*<TextField\s+focusId="settings\.model\.savedAs"/)
  })

  it('says in every language that a model id can be typed before a test', () => {
    const LOCALES = path.join(HERE, '../../i18n/locales')
    const hint = (locale: string) =>
      (
        JSON.parse(readFileSync(path.join(LOCALES, locale, 'screens.json'), 'utf8')) as {
          settings: { model: Record<string, string> }
        }
      ).settings.model['modelHintUntested']
    const english = hint('en')
    expect(english).toBe(
      'Test the connection to fill this from the server, or type the id yourself.',
    )
    const locales = readdirSync(LOCALES)
    expect(locales).toHaveLength(20)
    for (const locale of locales) {
      expect(hint(locale), locale).toMatch(/\S/)
      // A translation, not the English sentence copied in.
      if (locale !== 'en') expect(hint(locale), locale).not.toBe(english)
    }
  })

  it('defines every style once, in the file that uses it, and uses every style it defines', () => {
    /** The top-level keys of a file's `StyleSheet.create({ … })`. */
    const defined = (text: string) => {
      const block = /StyleSheet\.create\(\{\n([\s\S]*?)\n\}\)/.exec(text)?.[1] ?? ''
      return [...block.matchAll(/^ {2}(\w+):/gm)].map((m) => m[1]!).sort()
    }
    const used = (text: string, sheet: string) =>
      [
        ...new Set([...text.matchAll(new RegExp(`\\b${sheet}\\.(\\w+)`, 'g'))].map((m) => m[1]!)),
      ].sort()

    const shared = defined(read('settings-styles.ts'))
    expect(shared).toEqual(['warning'])
    const all: string[] = [...shared]
    const sharers: string[] = []
    for (const file of FILES.filter((f) => f.endsWith('.tsx'))) {
      const text = read(file)
      // A file's own sheet: every key drawn, and nothing drawn that is not a key.
      expect(used(text, 'styles'), file).toEqual(defined(text))
      all.push(...defined(text))
      const borrowed = used(text, 'settingsStyles')
      for (const key of borrowed) expect(shared, `${file}: ${key}`).toContain(key)
      if (borrowed.length > 0) sharers.push(file)
    }
    // Shared means shared: more than one panel, or it belongs in that panel.
    expect(sharers.sort()).toEqual(['DataPanel.tsx', 'ModelPanel.tsx'])
    // And no entry copied into two sheets.
    expect(all.filter((key, i) => all.indexOf(key) !== i)).toEqual([])
  })
})
