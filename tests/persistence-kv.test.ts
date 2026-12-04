/**
 * Tests for the sync key/value store (src/persistence/kv.ts).
 *
 * The store is the single sync storage path for small UI state (settings,
 * tutorial flag). It must be best-effort: missing or throwing storage
 * never crashes the caller. The node test env has no storage by default;
 * these tests install the same in-memory Storage stand-in the settings
 * tests use.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { kvGet, kvSet, kvRemove } from "../src/persistence/kv";

/** Minimal in-memory Storage stand-in for the node test env. */
function installLocalStorageStub(): Map<string, string> {
  const store = new Map<string, string>();
  const stub: Storage = {
    get length(): number {
      return store.size;
    },
    key(index: number): string | null {
      return [...store.keys()][index] ?? null;
    },
    getItem(key: string): string | null {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      store.set(key, String(value));
    },
    removeItem(key: string): void {
      store.delete(key);
    },
    clear(): void {
      store.clear();
    },
  };
  vi.stubGlobal("localStorage", stub);
  return store;
}

describe("persistence kv store", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("round-trips set then get", () => {
    installLocalStorageStub();
    kvSet("k", "v");
    expect(kvGet("k")).toBe("v");
  });

  it("get of a missing key returns null", () => {
    installLocalStorageStub();
    expect(kvGet("nope")).toBeNull();
  });

  it("set overwrites, remove deletes", () => {
    installLocalStorageStub();
    kvSet("k", "a");
    kvSet("k", "b");
    expect(kvGet("k")).toBe("b");
    kvRemove("k");
    expect(kvGet("k")).toBeNull();
  });

  it("remove of a missing key does not throw", () => {
    installLocalStorageStub();
    expect(() => kvRemove("nope")).not.toThrow();
  });

  it("without storage everything is a silent no-op", () => {
    // No stub installed: node env has no localStorage at all.
    expect(() => kvSet("k", "v")).not.toThrow();
    expect(kvGet("k")).toBeNull();
    expect(() => kvRemove("k")).not.toThrow();
  });

  it("a throwing storage is swallowed", () => {
    const stub: Storage = {
      get length(): number {
        return 0;
      },
      key(): string | null {
        return null;
      },
      getItem(): string | null {
        throw new Error("denied");
      },
      setItem(): void {
        throw new Error("full");
      },
      removeItem(): void {
        throw new Error("denied");
      },
      clear(): void {
        throw new Error("denied");
      },
    };
    vi.stubGlobal("localStorage", stub);
    expect(kvGet("k")).toBeNull();
    expect(() => kvSet("k", "v")).not.toThrow();
    expect(() => kvRemove("k")).not.toThrow();
  });
});
