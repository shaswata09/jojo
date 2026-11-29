/**
 * The app's one skin for a native `<select>`.
 *
 * `components/ui` has `Input` and `Textarea`, and a bare `select` inherits
 * neither: it needs the same height, border and focus ring written onto it or
 * it sits beside a field looking like a different control. That string was
 * declared as `SELECT_CLASS` in five files and typed out a sixth time — one of
 * them commented "matches `SELECT_CLASS` in `graph/query/QueryFields.tsx`",
 * which is a copy saying it is a copy. A change to the focus ring had six
 * places to be made in and nothing to say when one was missed.
 *
 * A class string rather than a `<Select>` component, because the six call
 * sites differ in everything but the skin — ids, labels, option lists, a
 * `disabled` here and an `aria-label` there — and a wrapper would only forward
 * all of that. A `.ts` file rather than `select.tsx` for the same reason
 * `button-variants.ts` is one: it exports no component.
 *
 * Two widths, because that is the one thing the copies disagreed on, on
 * purpose. A select in a form row fills its field; one in a toolbar (the graph
 * view bar, the PDF source picker) is as wide as its longest option.
 */

/** As wide as its content — for a select sitting inline in a toolbar. */
export const SELECT_CLASS =
  'h-8 cursor-pointer rounded-lg border border-input bg-transparent px-2 text-sm text-text-1 transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'

/** Filling its container — for a select that is a form field. */
export const SELECT_CLASS_FULL = `w-full ${SELECT_CLASS}`
