/** Types for `smoke.mjs`, which the gate and CI run and the test imports. */
export declare function normaliseBase(base: string): string
export declare function answerFor(
  path: string,
  options: { dist: string; base: string; exists?: (path: string) => boolean },
): { status: number; file: string | null }
