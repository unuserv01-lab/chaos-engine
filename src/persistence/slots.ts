// src/persistence/slots.ts
//
// Save-slot layer on top of the raw gameSave storage.
//
// The game exposes four independent slots: one autosave slot ("auto") and
// three manual slots ("slot-1", "slot-2", "slot-3"). Each slot lives under
// its own storage key. The auto slot keeps the legacy key (GAME_SAVE_KEY)
// so existing autosaves remain readable; manual slots use a suffixed key.
// Manual slots never touch the auto slot and vice versa.
//
// Corrupt slots (unparseable JSON or payloads failing validation) load as
// `null` and are silently skipped by listing, so one bad slot can never
// break the others. Write errors from the adapter are wrapped in a
// PersistenceError and rethrown — they are never swallowed.

import type { PlayerState, WorldState } from "../core/types";
import { GAME_SAVE_KEY, validateGameSave, type StorageAdapter } from "./gameSave";
import { PersistenceError } from "./errors";
import { fnv1a32 } from "./checksum";

/** Identifier of a save slot: the autosave slot or one of the three manual slots. */
export type SaveSlotId = "auto" | "slot-1" | "slot-2" | "slot-3";

/** The manual slots, in display order. */
export const MANUAL_SLOTS: readonly ["slot-1", "slot-2", "slot-3"] = [
  "slot-1",
  "slot-2",
  "slot-3",
];

/** All slots, in canonical listing order (autosave first, then manual slots). */
export const ALL_SLOTS: readonly ["auto", "slot-1", "slot-2", "slot-3"] = [
  "auto",
  "slot-1",
  "slot-2",
  "slot-3",
];

/**
 * Derives the storage key for a slot.
 *
 * The auto slot maps to the legacy GAME_SAVE_KEY unchanged; manual slots
 * append ":<slot>" to it. The mapping is total and stable.
 */
export function slotKey(slot: SaveSlotId): string {
  return slot === "auto" ? GAME_SAVE_KEY : `${GAME_SAVE_KEY}:${slot}`;
}

/** Metadata describing a populated, valid save slot. */
export interface SlotMeta {
  slot: SaveSlotId;
  savedDay: number;
  seed: number;
  alive: number;
  checksum: string;
  sizeBytes: number;
}

/** Encodes a string to UTF-8 bytes for accurate byte-length measurement. */
const utf8Encoder = new TextEncoder();

/** Returns the UTF-8 byte length of a raw string. */
function utf8ByteLength(raw: string): number {
  return utf8Encoder.encode(raw).length;
}

/** Counts NPCs with `alive === true` in the saved world. */
function countAlive(world: WorldState): number {
  let alive = 0;
  for (const npc of world.npcs) {
    if (npc.alive === true) {
      alive += 1;
    }
  }
  return alive;
}

/**
 * Lists all populated, valid slots in canonical order (auto, slot-1,
 * slot-2, slot-3).
 *
 * For each slot with stored data the raw string is parsed and validated;
 * slots that are empty, unparseable, or fail validation are skipped
 * silently. Only valid saves yield a SlotMeta entry (including the FNV-1a
 * checksum of the raw string and its UTF-8 byte size). Returns an empty
 * array when no slot is populated.
 */
export async function listSlots(adapter: StorageAdapter): Promise<SlotMeta[]> {
  const metas: SlotMeta[] = [];
  for (const slot of ALL_SLOTS) {
    const raw = await adapter.loadRaw(slotKey(slot));
    if (raw === null) {
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!validateGameSave(parsed)) {
      continue;
    }
    metas.push({
      slot,
      savedDay: parsed.savedDay,
      seed: parsed.world.seed,
      alive: countAlive(parsed.world),
      checksum: fnv1a32(raw),
      sizeBytes: utf8ByteLength(raw),
    });
  }
  return metas;
}

/**
 * Saves the given world and player into the given slot.
 *
 * Builds a version-2 game save stamped with `world.day`, validates it
 * before writing, and performs a single adapter write per key (atomic per
 * key for localStorage, so a failed write leaves the previous value
 * intact). Throws a PersistenceError when the payload is invalid or the
 * adapter write fails.
 */
export async function saveToSlot(
  adapter: StorageAdapter,
  slot: SaveSlotId,
  world: WorldState,
  player: PlayerState,
): Promise<void> {
  const save = { version: 2 as const, world, player, savedDay: world.day };
  if (!validateGameSave(save)) {
    throw new PersistenceError("saveToSlot: invalid game save");
  }
  const json = JSON.stringify(save);
  try {
    await adapter.saveRaw(slotKey(slot), json);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new PersistenceError(
      `saveToSlot: failed to write slot "${slot}": ${message}`,
    );
  }
}

/**
 * Loads the world and player from the given slot.
 *
 * Returns `null` when the slot is empty, holds unparseable JSON, or fails
 * validation; never throws and never returns partial state. A successful
 * result always contains a complete, validated world/player pair.
 */
export async function loadFromSlot(
  adapter: StorageAdapter,
  slot: SaveSlotId,
): Promise<{ world: WorldState; player: PlayerState } | null> {
  const raw = await adapter.loadRaw(slotKey(slot));
  if (raw === null) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!validateGameSave(parsed)) {
    return null;
  }
  return { world: parsed.world, player: parsed.player };
}

/**
 * Deletes the given slot.
 *
 * Clears only the slot's own key. Adapter errors are wrapped in a
 * PersistenceError and rethrown. Deleting an empty slot is a no-op for
 * adapters that tolerate it.
 */
export async function deleteSlot(
  adapter: StorageAdapter,
  slot: SaveSlotId,
): Promise<void> {
  try {
    await adapter.clearKey(slotKey(slot));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new PersistenceError(
      `deleteSlot: failed to delete slot "${slot}": ${message}`,
    );
  }
}
