/**
 * A decision card's button is live exactly when pressing it opens something.
 *
 * `PriorityActions` decided this on the `<Button>` itself, where no test could
 * run it (D20): with `disabled` inverted, the buttons that open a draft were
 * greyed out and the ones with nothing behind them were clickable and did
 * nothing, and the suite stayed green. The decision is `draftButton` now, run
 * below; the last block reads the one line of JSX that puts its answer on the
 * button.
 */

import { describe, expect, it } from 'vitest'
import { draftButton } from './action-button'
import source from './PriorityActions.tsx?raw'

const NOT_CONNECTED = 'Not connected yet'
const notConnected = () => NOT_CONNECTED

describe('draftButton', () => {
  it('is live, and opens the draft it was given, when the action has one', () => {
    const draft = { applicationId: 'a1', itemId: 'i1' }
    const button = draftButton({ draft }, notConnected)
    expect(button.disabled).toBe(false)
    expect(button.draft).toBe(draft)
    expect(button.title).toBeUndefined()
  })

  it('is greyed out, with the reason on it, when the action states a blocker', () => {
    const button = draftButton({ blocker: 'Not filed under an application' }, notConnected)
    expect(button.disabled).toBe(true)
    expect(button.draft).toBeUndefined()
    expect(button.title).toBe('Not filed under an application')
  })

  it('is greyed out and says so when the action has nothing behind it at all', () => {
    const button = draftButton({}, notConnected)
    expect(button.disabled).toBe(true)
    expect(button.draft).toBeUndefined()
    expect(button.title).toBe(NOT_CONNECTED)
  })

  it('is never both live and without a draft, nor greyed out with one', () => {
    const actions = [
      {},
      { blocker: 'Unfiled' },
      { draft: {} },
      { draft: { itemId: 'i1' } },
      { draft: { applicationId: 'a1' }, blocker: 'Unfiled' },
    ]
    for (const action of actions) {
      const button = draftButton(action, notConnected)
      expect(button.disabled).toBe(button.draft === undefined)
    }
  })

  it('keeps a stated blocker as the tooltip even on a button that can draft', () => {
    const button = draftButton({ draft: { applicationId: 'a1' }, blocker: 'Unfiled' }, notConnected)
    expect(button.disabled).toBe(false)
    expect(button.title).toBe('Unfiled')
  })

  it('does not ask for the not-connected words unless it shows them', () => {
    let asked = 0
    const counted = () => {
      asked += 1
      return NOT_CONNECTED
    }
    draftButton({ draft: { itemId: 'i1' } }, counted)
    draftButton({ blocker: 'Unfiled' }, counted)
    expect(asked).toBe(0)
    draftButton({}, counted)
    expect(asked).toBe(1)
  })
})

describe('the button a decision card draws (source text)', () => {
  const code = source.replace(/\{\/\*[\s\S]*?\*\/\}/g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1')
  const button = /function ActionButton\([\s\S]*?\n\}\n/.exec(code)?.[0] ?? ''

  it('puts the decision on the button as it was made', () => {
    expect(button).toMatch(
      /const \{ disabled, title, draft \} = draftButton\(action, \(\) => t\('priority\.notConnected'\)\)/,
    )
    expect(button).toMatch(
      /<Button[^>]*?\sdisabled=\{disabled\}\s+title=\{title\}\s+onClick=\{draft \? \(\) => open\('draft', draft\) : undefined\}\s*>/,
    )
  })
})
