/**
 * Synchronous key/value storage, confined to the persistence layer.
 *
 * The quality gate (tests/quality-gates.test.ts) requires the browser
 * storage global to appear ONLY under src/persistence — this module is
 * the single sync key/value path for small UI state (settings, tutorial
 * flag) that cannot go through the async world-save adapters. All access
 * is best-effort: missing or full storage never throws.
 */

/** Read the string stored under `key`, or null when absent/unavailable. */
export function kvGet(key: string): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Store `value` under `key`. A failure is swallowed (best-effort). */
export function kvSet(key: string, value: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(key, value);
  } catch {
    // Full / unavailable storage must never crash the game.
  }
}

/** Delete whatever is stored under `key`, if anything. */
export function kvRemove(key: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.removeItem(key);
  } catch {
    // Best-effort.
  }
}
