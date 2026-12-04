/**
 * Export / import of a game save as a portable file (Tahap D — Agent D4).
 *
 * The in-browser save (`saveGame` in `gameSave.ts`) lives only in
 * localStorage: it cannot be backed up, moved to another browser, or
 * recovered when the ~5 MB quota is exhausted. This module is the file
 * side of the same v2 envelope:
 *
 *   exportSave(world, player) -> JSON string of
 *   `{ version: 2, world, player, savedDay: world.day }`
 *
 * — byte-for-byte the same shape `saveGame` writes — so a file export
 * and a localStorage save are interchangeable, and `importSave` accepts
 * anything `saveGame` produced.
 *
 * Coordinator decision (4 Des 2026): the event archive (Agent D3) does
 * NOT live on the envelope as a separate field. It lives INSIDE
 * `WorldState` as the optional field `eventArchive?: EventArchive`,
 * managed by the engine — so it rides along inside `world` on every save
 * path (world-only, gameSave, snapshot) automatically, with no extra
 * envelope field here. This module therefore never mentions the archive:
 * whatever is inside `world` is serialized verbatim, and the size
 * estimate already includes it.
 *
 * All functions here are pure: no DOM, no storage, no clock, no RNG.
 * `exportSave` / `estimateSaveSize` throw `PersistenceError` on invalid
 * input (same contract as `saveGame` — a broken state is never written
 * out as a corrupt file). `importSave` / `saveWithQuotaCheck` NEVER
 * throw: they return result values so the UI can show the failure
 * without crashing the game or losing the in-memory world.
 *
 * Quota: `localStorage.setItem` is atomic per key — a write that throws
 * `QuotaExceededError` leaves the previous value under that key intact.
 * `saveWithQuotaCheck` relies on that (and the test proves it with a
 * stub adapter whose write throws): a failed save never corrupts the
 * old save, and the in-memory world is untouched, so the player can
 * keep playing and export to a file instead.
 */
import type { PlayerState, WorldState } from "../core/types";
import { saveGame, validateGameSave, type StorageAdapter } from "./gameSave";
import { PersistenceError } from "./errors";

/** The v2 game save envelope, exactly as `saveGame` writes it. */
export interface ExportedSave {
  version: 2;
  world: WorldState;
  player: PlayerState;
  savedDay: number;
}

export type ImportSaveResult =
  | { ok: true; world: WorldState; player: PlayerState }
  | { ok: false; error: string };

export type SaveWithQuotaResult =
  | { ok: true; sizeBytes: number }
  | { ok: false; reason: "quota" | "invalid" | "unknown"; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Serialize the v2 envelope for `world` + `player` to a JSON string.
 * The envelope is `{ version: 2, world, player, savedDay: world.day }`
 * — the same shape `saveGame` writes to localStorage, so a file export
 * and a stored save are interchangeable. Any `eventArchive` living
 * inside `world` is serialized along with it, verbatim.
 *
 * @throws PersistenceError when the world/player fail validation, or
 * when the state is not JSON-serializable (cycle, BigInt, ...). A
 * broken state is never emitted as a corrupt file.
 */
export function exportSave(world: WorldState, player: PlayerState): string {
  const savedDay = world.day;
  if (!validateGameSave({ version: 2, world, player, savedDay })) {
    throw new PersistenceError("exportSave: world/player/savedDay failed validation");
  }
  let json: string | undefined;
  try {
    json = JSON.stringify({ version: 2, world, player, savedDay });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new PersistenceError(`exportSave: save is not JSON-serializable: ${detail}`);
  }
  if (json === undefined) {
    throw new PersistenceError("exportSave: save is not JSON-serializable");
  }
  return json;
}

/**
 * Parse a save file's text back into world + player. NEVER throws:
 * every failure — unparsable JSON, non-object, wrong version, bad
 * world/player shape, missing or mismatched `savedDay` — is returned
 * as `{ ok: false, error }` with a human-readable message. An archive
 * stored inside `world.eventArchive` comes back as part of `world` —
 * it is deeply validated by `validateWorld` (via the archive module's
 * `validateArchive`), like every other world field.
 */
export function importSave(json: string): ImportSaveResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `importSave: not valid JSON: ${detail}` };
  }

  if (!isRecord(parsed)) {
    return { ok: false, error: "importSave: save envelope must be a JSON object" };
  }
  if (parsed.version !== 2) {
    return {
      ok: false,
      error: `importSave: unsupported save version ${String(parsed.version)} (expected 2)`,
    };
  }
  const savedDay = parsed.savedDay;
  if (typeof savedDay !== "number" || !Number.isInteger(savedDay) || savedDay < 1) {
    return {
      ok: false,
      error: "importSave: savedDay is missing or not an integer >= 1",
    };
  }
  if (!isRecord(parsed.world)) {
    return { ok: false, error: "importSave: save envelope has no valid world object" };
  }
  if (!isRecord(parsed.player)) {
    return { ok: false, error: "importSave: save envelope has no valid player object" };
  }
  if (!validateGameSave(parsed)) {
    return { ok: false, error: "importSave: world/player failed validation" };
  }
  if (savedDay !== parsed.world.day) {
    return {
      ok: false,
      error: `importSave: savedDay (${savedDay}) does not match world.day (${String(parsed.world.day)})`,
    };
  }
  return {
    ok: true,
    world: parsed.world as unknown as WorldState,
    player: parsed.player as unknown as PlayerState,
  };
}

/**
 * Estimated size in UTF-8 bytes of the JSON `exportSave` would produce
 * for this world + player — computed from the exact same string, so
 * the estimate and the real file can never drift apart. (Archive bytes
 * are included automatically: the archive lives inside `world`.)
 *
 * @throws PersistenceError when the state is invalid or not serializable.
 */
export function estimateSaveSize(world: WorldState, player: PlayerState): number {
  return new TextEncoder().encode(exportSave(world, player)).length;
}

function isQuotaError(err: unknown): boolean {
  if (err === null || typeof err !== "object") return false;
  const name = (err as { name?: unknown }).name;
  if (typeof name === "string" && name.includes("QuotaExceeded")) return true;
  // DOMException code 22 == QUOTA_EXCEEDED_ERR (old browsers / stubs).
  const code = (err as { code?: unknown }).code;
  return code === 22;
}

/**
 * Save through `saveGame`, but with the quota failure handled
 * gracefully instead of thrown. NEVER throws.
 *
 * Order matters: validation first (invalid input returns
 * `{ ok: false, reason: "invalid" }` WITHOUT writing anything), then
 * the size estimate, then the write. A write that fails with a quota
 * error returns `{ ok: false, reason: "quota" }` — the old save under
 * the key is untouched (localStorage `setItem` is atomic per key) and
 * the in-memory world is untouched, so the caller can tell the player
 * to export to a file instead. Any other write error is `"unknown"`.
 */
export async function saveWithQuotaCheck(
  adapter: StorageAdapter,
  world: WorldState,
  player: PlayerState,
): Promise<SaveWithQuotaResult> {
  if (!validateGameSave({ version: 2, world, player, savedDay: world.day })) {
    return {
      ok: false,
      reason: "invalid",
      message: "saveWithQuotaCheck: world/player failed validation; nothing was written",
    };
  }

  let sizeBytes: number;
  try {
    sizeBytes = estimateSaveSize(world, player);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      reason: "invalid",
      message: `saveWithQuotaCheck: save is not serializable: ${detail}`,
    };
  }

  try {
    await saveGame(adapter, world, player);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    if (isQuotaError(err)) {
      return {
        ok: false,
        reason: "quota",
        message: `saveWithQuotaCheck: storage quota exceeded (${detail}); old save untouched, export to a file instead`,
      };
    }
    return { ok: false, reason: "unknown", message: `saveWithQuotaCheck: save failed: ${detail}` };
  }

  return { ok: true, sizeBytes };
}
