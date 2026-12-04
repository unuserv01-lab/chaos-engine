/**
 * Save-version migration interface.
 *
 * P1 only understands save version 1. This module is the single place
 * where a parsed save is dispatched by version, so that a real migration
 * (for example v1 -> v2 when a field is added) can be implemented later
 * without touching the adapters, snapshots, or the game code.
 *
 * Contract:
 * - `migrateSave(value)` returns a validated v1 `WorldState`.
 * - Version 1 passes through strict validation (`validateWorld`).
 * - Any other version (or a missing/non-numeric version) throws a
 *   `PersistenceError` with a clear message. Real migrations are NOT
 *   implemented in P1 — refusing loudly is safer than guessing.
 */
import type { WorldState } from "../core/types";
import { PersistenceError } from "./errors";
import { validateWorld } from "./validate";

/** The only save version P1 can read. Frozen by `src/core/types.ts` (version: 1). */
export const CURRENT_SAVE_VERSION = 1;

/**
 * Dispatch parsed save data by its `version` field and return a valid world.
 * @throws PersistenceError when the data is not an object, has no usable
 * version, or has a version other than {@link CURRENT_SAVE_VERSION}.
 */
export function migrateSave(value: unknown): WorldState {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new PersistenceError("Save data must be an object with a numeric version field");
  }
  const version = (value as Record<string, unknown>).version;
  if (typeof version !== "number" || !Number.isInteger(version)) {
    throw new PersistenceError("Save data is missing a numeric version field and cannot be migrated");
  }
  if (version === CURRENT_SAVE_VERSION) {
    return validateWorld(value);
  }
  throw new PersistenceError(
    `Unsupported save version ${version}; only version ${CURRENT_SAVE_VERSION} is supported in P1. ` +
      `Migration for version ${version} is not implemented yet, so this save cannot be loaded.`
  );
}
