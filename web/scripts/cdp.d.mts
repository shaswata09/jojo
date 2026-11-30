/** Types for `cdp.mjs`, which `smoke.mjs` drives Chrome with and the test imports. */
export declare function findChrome(
  env?: Record<string, string | undefined>,
  exists?: (path: string) => boolean,
): string | null
export declare function byName(
  selector: string,
  name: string,
  options?: { scope?: string; exact?: boolean },
): string
