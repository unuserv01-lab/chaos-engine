// src/persistence/snapshotStore.ts
//
// Snapshot ring buffer for the Chaos Engine.
//
// The ring keeps the 3 most recent world snapshots in a single storage key
// (SNAPSHOT_RING_KEY), newest-first. Recording a 4th snapshot evicts the
// oldest. Each entry is a full, validated world snapshot string produced by
// createSnapshot. The ring envelope is parsed leniently (bad shape / wrong
// version / non-string entries are tolerated and dropped), but individual
// snapshots are still strictly validated via restoreSnapshot: corrupt entries
// are silently skipped on listSnapshots and reported as errors on
// restoreSnapshotFromRing. Recording is driven by the autosave coordinator in
// main.ts; this module never calls itself from the tick loop.

import type { WorldState } from "../core/types";
import { GAME_SAVE_KEY, type StorageAdapter } from "./gameSave";
import { createSnapshot, restoreSnapshot, snapshotChecksum } from "./snapshot";
import { PersistenceError } from "./errors";

/** Storage key holding the snapshot ring envelope. */
export const SNAPSHOT_RING_KEY = GAME_SAVE_KEY + ":snapshots";

/** Maximum number of snapshots retained in the ring. */
export const SNAPSHOT_RING_MAX = 3;

/** Metadata describing a stored snapshot, derived from its restored world. */
export interface SnapshotMeta {
  day: number;
  seed: number;
  alive: number;
  checksum: string;
  sizeBytes: number;
}

interface SnapshotRingEnvelope {
  version: 1;
  snapshots: string[];
}

/**
 * Leniently parse the raw ring envelope into an array of snapshot strings.
 * Returns [] when raw is null, unparseable, of the wrong shape, or carries an
 * unexpected version. Non-string entries are dropped. This leniency applies to
 * the envelope only; individual snapshots are strictly validated elsewhere.
 */
function parseRing(raw: string | null): string[] {
  if (raw === null) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (typeof parsed !== "object" || parsed === null) {
    return [];
  }
  const envelope = parsed as { version?: unknown; snapshots?: unknown };
  if (envelope.version !== 1) {
    return [];
  }
  if (!Array.isArray(envelope.snapshots)) {
    return [];
  }
  const result: string[] = [];
  for (const entry of envelope.snapshots) {
    if (typeof entry === "string") {
      result.push(entry);
    }
  }
  return result;
}

/** Counts NPCs with `alive === true` in the world. */
function countAlive(world: WorldState): number {
  let alive = 0;
  for (const npc of world.npcs) {
    if (npc.alive === true) {
      alive += 1;
    }
  }
  return alive;
}

function utf8Length(s: string): number {
  return new TextEncoder().encode(s).length;
}

/**
 * Record a new snapshot of `world` at the front of the ring.
 *
 * The snapshot is created and validated via createSnapshot (validation errors
 * propagate as PersistenceError and nothing is written). The current ring is
 * loaded, the new snapshot prepended, and the list truncated to
 * SNAPSHOT_RING_MAX so that a 4th snapshot evicts the oldest. The whole ring is
 * written back in a single saveRaw call. Adapter write failures are wrapped in
 * a PersistenceError and rethrown.
 *
 * This is invoked automatically on every autosave by the coordinator wiring in
 * main.ts; the module does not schedule itself from the tick loop.
 */
export async function recordSnapshot(
  adapter: StorageAdapter,
  world: WorldState,
): Promise<void> {
  const snapshot = createSnapshot(world);
  const existing = parseRing(await adapter.loadRaw(SNAPSHOT_RING_KEY));
  const snapshots = [snapshot, ...existing].slice(0, SNAPSHOT_RING_MAX);
  const envelope: SnapshotRingEnvelope = { version: 1, snapshots };
  try {
    await adapter.saveRaw(SNAPSHOT_RING_KEY, JSON.stringify(envelope));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new PersistenceError(
      `recordSnapshot: failed to write snapshot ring: ${message}`,
    );
  }
}

/**
 * List metadata for all snapshots in the ring, newest-first.
 *
 * Each ring entry is validated via restoreSnapshot; entries that fail to
 * restore are skipped so a single corrupt snapshot never breaks listing.
 * Returns [] when the ring is missing or empty.
 */
export async function listSnapshots(
  adapter: StorageAdapter,
): Promise<SnapshotMeta[]> {
  const snapshots = parseRing(await adapter.loadRaw(SNAPSHOT_RING_KEY));
  const metas: SnapshotMeta[] = [];
  for (const snapshot of snapshots) {
    const restored = restoreSnapshot(snapshot);
    if (!restored.ok) {
      continue;
    }
    const world = restored.world;
    metas.push({
      day: world.day,
      seed: world.seed,
      alive: countAlive(world),
      checksum: snapshotChecksum(snapshot),
      sizeBytes: utf8Length(snapshot),
    });
  }
  return metas;
}

/**
 * Restore the snapshot at newest-first position `index` (0 = newest).
 *
 * Returns ok:true with the restored world, or ok:false with an error string
 * when the index is out of range or the entry at that index is corrupt. Never
 * throws.
 */
export async function restoreSnapshotFromRing(
  adapter: StorageAdapter,
  index: number,
): Promise<{ ok: true; world: WorldState } | { ok: false; error: string }> {
  const snapshots = parseRing(await adapter.loadRaw(SNAPSHOT_RING_KEY));
  if (index < 0 || index >= snapshots.length) {
    return { ok: false, error: `snapshot index ${index} out of range` };
  }
  return restoreSnapshot(snapshots[index]);
}

/**
 * Remove the entire snapshot ring from storage. Adapter failures are wrapped in
 * a PersistenceError and rethrown.
 */
export async function clearSnapshots(adapter: StorageAdapter): Promise<void> {
  try {
    await adapter.clearKey(SNAPSHOT_RING_KEY);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new PersistenceError(
      `clearSnapshots: failed to clear snapshot ring: ${message}`,
    );
  }
}
