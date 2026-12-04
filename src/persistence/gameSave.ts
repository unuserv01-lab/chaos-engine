/**
 * Game save envelope v2 (Tahap A — Playable Core).
 *
 * P1 saved the world alone (`SAVE_KEY`, version 1, bare `WorldState`).
 * Tahap A saves the world AND the player together:
 *
 *   GameSave { version: 2, world: WorldState, player: PlayerState, savedDay: number }
 *
 * stored as one JSON string under `GAME_SAVE_KEY` through the adapter's
 * raw key/value path (`RawStorage`). The P1 world API is untouched — the
 * v1 key is never written by this module, only read as a fallback.
 *
 * Load precedence (see `loadGame`):
 * 1. v2 envelope under `GAME_SAVE_KEY` (validated strictly).
 * 2. v2-shaped envelope with `version: 1` under `GAME_SAVE_KEY`
 *    (world-only; the player is rebuilt as a default).
 * 3. v1 world-only save under `SAVE_KEY` (bare `WorldState`; the player
 *    is rebuilt as a default).
 * A present-but-corrupt v2 file returns `null` and SHADOWS the v1
 * fallback on purpose: a damaged current save must never silently
 * resurrect a stale legacy world.
 *
 * Nothing here throws on read: `loadGame` returns `null` for anything
 * missing, corrupt, wrong-version, or wrong-shaped. `saveGame` throws
 * `PersistenceError` on invalid input (same contract as `createSnapshot`),
 * so a broken state is never silently persisted.
 */
import type { PlayerState, WorldState } from "../core/types";
import { defaultPlayerState } from "../core/types";
import { SAVE_KEY, type PersistenceAdapter, type RawStorage } from "./adapter";
import { PersistenceError } from "./errors";
import { validateWorld } from "./validate";

/** Storage key for the v2 game envelope. Distinct from the P1 world key — old saves live under `SAVE_KEY` and are never overwritten. */
export const GAME_SAVE_KEY = "chaos-engine-game-v2";

/** Autosave interval in simulation days (see `maybeAutosave`). */
export const AUTOSAVE_INTERVAL_DAYS = 10;

/**
 * What `saveGame` / `loadGame` / `maybeAutosave` accept: an adapter that
 * can store a whole world (P1 API) AND raw key/value strings (envelopes).
 * Both shipped adapters (`LocalStorageAdapter`, `InMemoryAdapter`)
 * implement both interfaces.
 */
export type StorageAdapter = PersistenceAdapter & RawStorage;

/** The v2 game save envelope: world + player + the day it was written. */
export interface GameSave {
  version: 2;
  world: WorldState;
  player: PlayerState;
  savedDay: number;
}

const RESOURCES = ["food", "wood", "stone", "iron", "water", "gold", "tools", "medicine"] as const;
const WEAPONS = ["wooden sword", "iron sword", "steel sword"] as const;
const ARMORS = ["leather armor", "iron armor", "steel armor"] as const;
const PROFESSIONS = ["farmer", "merchant", "hunter", "miner", "guard", "craftsman"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

/** Strict shape check for a `PlayerState` (mirrors `validate.ts` style). Returns the player on success, `null` on any bad field. */
function validatePlayer(value: unknown): PlayerState | null {
  if (!isRecord(value)) return null;
  if (!isNonEmptyString(value.npcId)) return null;
  if (!isRecord(value.inventory)) return null;
  for (const [key, amount] of Object.entries(value.inventory)) {
    if (!(RESOURCES as readonly string[]).includes(key)) return null;
    if (!isFiniteNumber(amount)) return null;
  }
  if (!isFiniteNumber(value.gold)) return null;
  if (!isRecord(value.reputation)) return null;
  for (const amount of Object.values(value.reputation)) {
    if (!isFiniteNumber(amount)) return null;
  }
  // Optional cooldown fields (Agent 09, §11.2): validated when present.
  if (value.lastWorkDay !== undefined && !isInteger(value.lastWorkDay)) return null;
  if (value.takeLedgerDay !== undefined && !isInteger(value.takeLedgerDay)) return null;
  if (value.takeLedger !== undefined) {
    if (!isRecord(value.takeLedger)) return null;
    for (const amount of Object.values(value.takeLedger)) {
      if (!isFiniteNumber(amount)) return null;
    }
  }
  // Optional Tahap C fields (D1): validated only when present; undefined
  // means an old save and still passes.
  if (value.equipment !== undefined) {
    if (!isRecord(value.equipment)) return null;
    if (value.equipment.weapon !== undefined) {
      if (
        typeof value.equipment.weapon !== "string" ||
        !(WEAPONS as readonly string[]).includes(value.equipment.weapon)
      ) {
        return null;
      }
    }
    if (value.equipment.armor !== undefined) {
      if (
        typeof value.equipment.armor !== "string" ||
        !(ARMORS as readonly string[]).includes(value.equipment.armor)
      ) {
        return null;
      }
    }
  }
  if (value.skills !== undefined) {
    if (!isRecord(value.skills)) return null;
    for (const [key, amount] of Object.entries(value.skills)) {
      if (!(PROFESSIONS as readonly string[]).includes(key)) return null;
      if (!isFiniteNumber(amount) || amount < 0 || amount > 100) return null;
    }
  }
  return value as unknown as PlayerState;
}

/**
 * Strict shape check for a v2 `GameSave`: `version === 2`, `savedDay` a
 * day number (>= 1), `world` passing the existing world validation, and
 * `player` passing the player shape check above. Unknown extra fields are
 * allowed (forward compatibility).
 */
export function validateGameSave(data: unknown): data is GameSave {
  if (!isRecord(data)) return false;
  if (data.version !== 2) return false;
  if (!isInteger(data.savedDay) || data.savedDay < 1) return false;
  try {
    validateWorld(data.world);
  } catch {
    return false;
  }
  return validatePlayer(data.player) !== null;
}

/** Id of the first living NPC — the player in a fresh Mortal game. Falls back to the first NPC (dead or alive), then "" when the world has no NPCs at all. */
function firstLivingNpcId(world: WorldState): string {
  const living = world.npcs.find((npc) => npc.alive);
  if (living) return living.id;
  return world.npcs.length > 0 ? world.npcs[0].id : "";
}

/**
 * Persist `{ version: 2, world, player, savedDay: world.day }` under
 * `GAME_SAVE_KEY`. The world and the player are validated first; invalid
 * input throws `PersistenceError` instead of writing a broken save.
 * The P1 key (`SAVE_KEY`) is left untouched.
 */
export async function saveGame(
  adapter: StorageAdapter,
  world: WorldState,
  player: PlayerState
): Promise<void> {
  validateWorld(world);
  if (validatePlayer(player) === null) {
    throw new PersistenceError("saveGame: invalid player state");
  }
  const save: GameSave = { version: 2, world, player, savedDay: world.day };
  await adapter.saveRaw(GAME_SAVE_KEY, JSON.stringify(save));
}

/**
 * Load the saved game, or `null` when nothing is saved or the save is
 * corrupt. Accepts: a v2 envelope under `GAME_SAVE_KEY`; a v2-shaped
 * envelope with `version: 1` under the same key; and a v1 world-only save
 * under `SAVE_KEY`. v1 loads rebuild the player as
 * `defaultPlayerState(first living NPC id)`. Never throws, never returns
 * partial state.
 */
export async function loadGame(
  adapter: StorageAdapter
): Promise<{ world: WorldState; player: PlayerState } | null> {
  const rawV2 = await adapter.loadRaw(GAME_SAVE_KEY);
  if (rawV2 !== null) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawV2);
    } catch {
      return null;
    }
    if (!isRecord(parsed)) return null;
    if (parsed.version === 2) {
      return validateGameSave(parsed) ? { world: parsed.world, player: parsed.player } : null;
    }
    if (parsed.version === 1 && "world" in parsed) {
      // v2-shaped envelope carrying a v1 world: world-only, default player.
      try {
        const world = validateWorld(parsed.world);
        return { world, player: defaultPlayerState(firstLivingNpcId(world)) };
      } catch {
        return null;
      }
    }
    return null;
  }

  const rawV1 = await adapter.loadRaw(SAVE_KEY);
  if (rawV1 === null) return null;
  let parsedV1: unknown;
  try {
    parsedV1 = JSON.parse(rawV1);
  } catch {
    return null;
  }
  try {
    const world = validateWorld(parsedV1);
    return { world, player: defaultPlayerState(firstLivingNpcId(world)) };
  } catch {
    return null;
  }
}

/**
 * Autosave helper for the tick loop (Muse wires the call): when at least
 * `AUTOSAVE_INTERVAL_DAYS` simulation days have passed since
 * `lastAutosaveDay`, saves the game and returns `world.day`; otherwise
 * returns `lastAutosaveDay` unchanged (no write). A `world.day` that moved
 * backwards (e.g. an older save was loaded) never triggers a save.
 * Save errors propagate — the tick loop should catch and log them, not
 * crash the game.
 */
export async function maybeAutosave(
  adapter: StorageAdapter,
  world: WorldState,
  player: PlayerState,
  lastAutosaveDay: number
): Promise<number> {
  if (world.day - lastAutosaveDay >= AUTOSAVE_INTERVAL_DAYS) {
    await saveGame(adapter, world, player);
    return world.day;
  }
  return lastAutosaveDay;
}
