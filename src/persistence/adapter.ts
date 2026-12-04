/**
 * Persistence adapters: the replaceable storage layer.
 *
 * `PersistenceAdapter` is the production abstraction (see
 * `docs/MODULE_CONTRACTS.md`): async `save` / `load` / `clear`. The
 * simulation and the renderer never touch storage directly — they talk to
 * an adapter, so the backend can be swapped without changing game code:
 *
 * - `LocalStorageAdapter` — the P0 browser backend. Same storage key and
 *   same JSON format as P0 (`save.ts`), so saves written by P0 keep
 *   loading. This is the adapter Muse wires into `main.ts`.
 * - `InMemoryAdapter` — keeps the save in memory. Used by tests and by any
 *   future environment without a storage backend. It runs the exact same
 *   snapshot/restore path as the real adapters, so a round-trip test
 *   through it proves the serialization, not just the storage.
 *
 * `RawStorage` (Tahap A) is the generic key/value path for envelopes that
 * are NOT a bare world — the GameSave v2 envelope (`gameSave.ts`) stores
 * its JSON under its own key through `saveRaw` / `loadRaw` / `clearKey`.
 * The world-shaped `PersistenceAdapter` API is unchanged; both adapters
 * implement both interfaces.
 *
 * Future adapters (IndexedDB, SQLite) implement the same three methods;
 * no other module needs to change. All adapters serialize through
 * `createSnapshot` and restore through `restoreSnapshot`, so validation,
 * version dispatch, and corruption handling are identical everywhere.
 */
import type { WorldState } from "../core/types";
import { PersistenceError } from "./errors";
import { createSnapshot, restoreSnapshot } from "./snapshot";

/** Storage key shared by the P0 sync API (`save.ts`) and this adapter. Do not rename: old saves live under this key. */
export const SAVE_KEY = "chaos-engine-world-v1";

/** Async storage contract for a whole world. */
export interface PersistenceAdapter {
  /** Persist the full world state (validated before writing). */
  save(world: WorldState): Promise<void>;
  /** Load the saved world, or null when nothing is saved or the save is corrupt. */
  load(): Promise<WorldState | null>;
  /** Delete the saved world, if any. */
  clear(): Promise<void>;
}

/**
 * Generic raw key/value storage. The world-shaped `PersistenceAdapter`
 * cannot hold envelopes (GameSave v2 is `{ version, world, player,
 * savedDay }`, not a bare world), so envelope code uses this path instead.
 * Raw values are stored verbatim — no validation, no snapshot — so callers
 * must validate on read (see `gameSave.ts`).
 */
export interface RawStorage {
  /** Persist an arbitrary string (normally a JSON envelope) under `key`. */
  saveRaw(key: string, json: string): Promise<void>;
  /** Read the raw string stored under `key`, or null when nothing is there. */
  loadRaw(key: string): Promise<string | null>;
  /** Delete whatever is stored under `key`, if anything. */
  clearKey(key: string): Promise<void>;
}

function requireLocalStorage(): Storage {
  if (typeof localStorage === "undefined") {
    throw new PersistenceError("localStorage is not available in this environment");
  }
  return localStorage;
}

/**
 * Browser backend on top of `localStorage`. Corrupt or wrong-version saves
 * load as `null` (same behaviour as the P0 sync API) instead of throwing,
 * so a damaged save never crashes the game.
 */
export class LocalStorageAdapter implements PersistenceAdapter, RawStorage {
  constructor(private readonly key: string = SAVE_KEY) {}

  async save(world: WorldState): Promise<void> {
    requireLocalStorage().setItem(this.key, createSnapshot(world));
  }

  async load(): Promise<WorldState | null> {
    const raw = requireLocalStorage().getItem(this.key);
    if (!raw) return null;
    const result = restoreSnapshot(raw);
    return result.ok ? result.world : null;
  }

  async clear(): Promise<void> {
    requireLocalStorage().removeItem(this.key);
  }

  async saveRaw(key: string, json: string): Promise<void> {
    requireLocalStorage().setItem(key, json);
  }

  async loadRaw(key: string): Promise<string | null> {
    return requireLocalStorage().getItem(key);
  }

  async clearKey(key: string): Promise<void> {
    requireLocalStorage().removeItem(key);
  }
}

/** In-memory backend for tests and storage-less environments. */
export class InMemoryAdapter implements PersistenceAdapter, RawStorage {
  private store = new Map<string, string>();

  async save(world: WorldState): Promise<void> {
    this.store.set(SAVE_KEY, createSnapshot(world));
  }

  async load(): Promise<WorldState | null> {
    const stored = this.store.get(SAVE_KEY);
    if (!stored) return null;
    const result = restoreSnapshot(stored);
    return result.ok ? result.world : null;
  }

  async clear(): Promise<void> {
    this.store.delete(SAVE_KEY);
  }

  async saveRaw(key: string, json: string): Promise<void> {
    this.store.set(key, json);
  }

  async loadRaw(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }

  async clearKey(key: string): Promise<void> {
    this.store.delete(key);
  }
}
