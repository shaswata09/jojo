/**
 * What a decision card's button does when it is not a link: opens a draft, or
 * is greyed out with the reason on it.
 *
 * An action is a destination, a dialog, or a stated blocker. Anything added
 * without one of the first two greys out with the reason on it rather than
 * shipping as a button that swallows the click.
 *
 * That rule was three expressions on a `<Button>` in `PriorityActions`, which a
 * test cannot mount (D20). With `disabled` inverted the suite stayed green:
 * every button with a draft behind it was greyed out, and every button with
 * nothing behind it was live and did nothing. It is one function of the action
 * now, run in `action-button.test.ts`.
 */
import type { PriorityAction } from '@jojo/service/react/use-priority'

type Action = PriorityAction['actions'][number]

export type DraftButton = {
  /** True when pressing it could do nothing. */
  disabled: boolean
  /** The tooltip: the stated blocker, or why a button with nothing behind it is off. */
  title: string | undefined
  /** What the draft dialog opens on; absent when the button is off. */
  draft: Action['draft']
}

/**
 * `notConnected` is asked for only when it is shown — a button that neither
 * drafts nor states a blocker.
 */
export function draftButton(
  action: Pick<Action, 'draft' | 'blocker'>,
  notConnected: () => string,
): DraftButton {
  return {
    disabled: !action.draft,
    title: action.blocker ?? (action.draft ? undefined : notConnected()),
    draft: action.draft,
  }
}
