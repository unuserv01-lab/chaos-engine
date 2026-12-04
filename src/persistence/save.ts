/**
 * P0 synchronous save/load API — kept for `main.ts`.
 *
 * Same key (`chaos-engine-world-v1`), same JSON format, same behaviour as
 * P0: `saveWorld` writes the whole world, `loadWorld` returns the world or
 * `null` (nothing saved, or the save is corrupt / wrong version — never a
 * crash), `clearSave` removes the save.
 *
 * The implementation now delegates to the P1 modules (`snapshot.ts` /
 * `adapter.ts`): saves are validated before writing and strictly validated
 * on load, so a P0 save still loads, and a damaged save is rejected safely.
 * New code should use the async `PersistenceAdapter` instead; this module
 * is the compatibility shim until Muse rewires `main.ts`.
 */
import type { WorldState } from "../core/types";
import { SAVE_KEY } from "./adapter";
import { createSnapshot, restoreSnapshot } from "./snapshot";

export function saveWorld(world: WorldState): void {
  localStorage.setItem(SAVE_KEY, createSnapshot(world));
}

export function loadWorld(): WorldState | null {
  const raw = localStorage.getItem(SAVE_KEY);
  if (!raw) return null;
  const result = restoreSnapshot(raw);
  return result.ok ? result.world : null;
}

export function clearSave(): void {
  localStorage.removeItem(SAVE_KEY);
}
