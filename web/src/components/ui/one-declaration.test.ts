import { describe, expect, it } from 'vitest'

/**
 * Four small things that were each written out several times (structure
 * review, web-10), and now have one home apiece.
 *
 * None of them was a bug. Each was a value two files agreed on by coincidence
 * of typing: the `<select>` skin in six places, `COPIED_MS = 1600` in five, the
 * reduced-motion query in eight beside a hook that already wrapped it, and
 * `RobotIcon as unknown as LucideIcon` at four call sites. A copy that drifts
 * fails no type-check and no other test — a focus ring changed on five selects
 * out of six simply ships — so the only guard that can exist is the count.
 *
 * The sweep is over `src`, because a seventh copy would not be written in one
 * of the files that held the first six. Sources arrive through
 * `import.meta.glob` rather than `node:fs`, as in `theme-tokens.test.ts`.
 */
const sources = import.meta.glob(['/src/**/*.{ts,tsx}', '!/src/**/*.test.{ts,tsx}'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

/** Comments out: a sentence explaining where a copy went is not the copy. */
const strip = (src: string) =>
  src
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')

const holding = (pattern: RegExp) =>
  Object.entries(sources)
    .filter(([, src]) => pattern.test(strip(src)))
    .map(([file]) => file.replace(/^\//, ''))
    .sort()

describe('a shared UI constant is written once', () => {
  it('read the whole app, so a single hit below means something', () => {
    const files = Object.keys(sources)
    expect(files.length).toBeGreaterThan(300)
    expect(files.some((f) => f.endsWith('/components/graph/query/QueryFields.tsx'))).toBe(true)
    expect(files.some((f) => f.endsWith('/lib/use-media-query.ts'))).toBe(true)
  })

  it('the native select skin lives in ui/select-class.ts', () => {
    // The part of the string no other control shares: a select is the only
    // bordered field that is also `cursor-pointer` at field height.
    expect(holding(/\bh-8 (?:w-full )?cursor-pointer rounded-lg border border-input\b/)).toEqual([
      'src/components/ui/select-class.ts',
    ])
  })

  it('the copied-confirmation time is declared in CopyFeedback', () => {
    expect(holding(/\bconst COPIED_MS\b/)).toEqual(['src/components/common/CopyFeedback.tsx'])
  })

  it('the reduced-motion query is spelled only in use-media-query', () => {
    expect(holding(/['"`]\(prefers-reduced-motion: reduce\)['"`]/)).toEqual([
      'src/lib/use-media-query.ts',
    ])
  })

  it('the robot mark is cast to a Lucide icon only beside its definition', () => {
    expect(holding(/\bas unknown as LucideIcon\b/)).toEqual(['src/components/brand/RobotIcon.tsx'])
  })
})
