/**
 * Types for `lib-imports.mjs`, which is JavaScript because the lint runs it
 * with bare `node` and the test imports the same file the lint does — the
 * arrangement `precache-guard.d.mts` explains.
 */
export type LibImports = {
  /** The module under `lib`, relative to `src`. */
  file: string
  /** What it reaches under `components`, relative to `src`, without an extension. */
  imports: string[]
}

/** The edges that are excused by name. Each entry excuses only what it lists. */
export declare const EXCEPTIONS: LibImports[]

export declare function findLibImports(input: {
  /** Every path to consider, relative to `src`. Anything outside `lib` is ignored. */
  files: readonly string[]
  /** A module's text by its path relative to `src`, or null when there is none. */
  read: (path: string) => string | null
  exceptions?: readonly LibImports[]
}): { checked: number; offenders: LibImports[]; excepted: LibImports[]; stale: LibImports[] }
