/**
 * World snapshots: full-state serialization with safe restore.
 *
 * A snapshot is the complete `WorldState` as one JSON string. The format is
 * intentionally identical to what P0 wrote (`JSON.stringify(world)`), so
 * saves written by P0 load unchanged through this module — there is no
 * breaking format change in P1.
 *
 * - `createSnapshot(world)` validates the world, then serializes it.
 * - `restoreSnapshot(json)` never throws: it returns
 *   `{ ok: true, world }` on success or `{ ok: false, error }` with a
 *   human-readable reason on corrupt JSON, a wrong version, or an invalid
 *   field. Callers use the `ok` flag instead of try/catch.
 * - `snapshotChecksum` / `verifySnapshot` detect corruption or tampering
 *   of a snapshot string (FNV-1a, see `checksum.ts`).
 */
import type { WorldState } from "../core/types";
import { fnv1a32 } from "./checksum";
import { migrateSave } from "./migration";
import { validateWorld } from "./validate";

export type RestoreResult = { ok: true; world: WorldState } | { ok: false; error: string };

/**
 * Serialize a world into a snapshot string. The world is strictly
 * validated first, so only a complete, well-formed state is ever written.
 * @throws PersistenceError when the world fails validation.
 */
export function createSnapshot(world: WorldState): string {
  const valid = validateWorld(world);
  return JSON.stringify(valid);
}

/**
 * Parse and validate a snapshot string. Never throws.
 */
export function restoreSnapshot(json: string): RestoreResult {
  try {
    const parsed: unknown = JSON.parse(json);
    const world = migrateSave(parsed);
    return { ok: true, world };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown restore failure";
    return { ok: false, error: message };
  }
}

/** Checksum of a snapshot string; changes if even one character changes. */
export function snapshotChecksum(snapshot: string): string {
  return fnv1a32(snapshot);
}

/** True when `checksum` matches `snapshot`. */
export function verifySnapshot(snapshot: string, checksum: string): boolean {
  return snapshotChecksum(snapshot) === checksum;
}
