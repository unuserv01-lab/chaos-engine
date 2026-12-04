/**
 * CHAOS ENGINE — adversarial persistence tests (Agent 07, QA — INDEPENDENT).
 *
 * Angle: Agent 06's own tests (tests/persistence.test.ts) verify the NEW
 * snapshot/adapter API. These tests attack the WIRED path instead — the P0
 * sync API in src/persistence/save.ts that main.ts actually calls.
 *
 * HISTORY (important): this file was first written against the ORIGINAL
 * P0 save.ts (shallow validation: only version + Array.isArray). The two
 * ATTACK tests below then FAILED — because Agent 06 had ALREADY rewritten
 * save.ts (14:30 UTC, 2 Dec) to delegate to strict snapshot validation
 * (src/persistence/validate.ts). The hole I came to prove was already
 * closed. The tests below now VERIFY the closure: tampered saves are
 * rejected. If strict validation is ever weakened, these tests turn red.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createWorld } from "../src/world/generator/createWorld";
import { SimulationEngine } from "../src/simulation/engine";
import { clearSave, loadWorld, saveWorld } from "../src/persistence/save";

/** Minimal in-memory Storage stand-in (own implementation, independent). */
function makeStorageStub(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => [...store.keys()][index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
  };
}

const SAVE_KEY = "chaos-engine-world-v1";
const stub = makeStorageStub();

afterEach(() => {
  vi.unstubAllGlobals();
  stub.clear();
});

describe("persistence (wired P0 API) — adversarial", () => {
  it("save writes plain JSON under the P0 key; load restores it exactly", () => {
    vi.stubGlobal("localStorage", stub);
    const world = createWorld(731942);
    new SimulationEngine(world).stepDay();
    saveWorld(world);

    const raw = stub.getItem(SAVE_KEY);
    expect(raw).toBe(JSON.stringify(world));
    expect(JSON.parse(raw as string).day).toBe(2);

    expect(loadWorld()).toEqual(world);
  });

  it("a loaded world continues identically to the never-saved control run", () => {
    vi.stubGlobal("localStorage", stub);
    const control = createWorld(731942);
    const controlEngine = new SimulationEngine(control);
    for (let i = 0; i < 20; i++) controlEngine.stepDay();

    const world = createWorld(731942);
    const engine = new SimulationEngine(world);
    for (let i = 0; i < 10; i++) engine.stepDay();
    saveWorld(world);

    const loaded = loadWorld();
    expect(loaded).not.toBeNull();
    const loadedEngine = new SimulationEngine(loaded!);
    for (let i = 0; i < 10; i++) loadedEngine.stepDay();
    expect(loaded).toEqual(control);
  });

  it("returns null when nothing was ever saved, and after clearSave", () => {
    vi.stubGlobal("localStorage", stub);
    expect(loadWorld()).toBeNull();
    saveWorld(createWorld(1));
    expect(loadWorld()).not.toBeNull();
    clearSave();
    expect(loadWorld()).toBeNull();
    expect(stub.getItem(SAVE_KEY)).toBeNull();
  });

  it("rejects corrupt JSON, wrong version, and non-array npcs/events", () => {
    vi.stubGlobal("localStorage", stub);
    stub.setItem(SAVE_KEY, "garbage{{{");
    expect(loadWorld()).toBeNull();
    stub.setItem(SAVE_KEY, '{"version":2,"seed":1,"npcs":[],"events":[]}');
    expect(loadWorld()).toBeNull();
    stub.setItem(SAVE_KEY, '{"version":"1","seed":1,"npcs":[],"events":[]}');
    expect(loadWorld()).toBeNull();
    stub.setItem(SAVE_KEY, '{"version":1,"seed":1,"npcs":"nope","events":[]}');
    expect(loadWorld()).toBeNull();
    stub.setItem(SAVE_KEY, '{"version":1,"seed":1,"npcs":[],"events":null}');
    expect(loadWorld()).toBeNull();
  });

  it("ATTACK (hole CLOSED): malformed inner objects are now rejected by strict validation", () => {
    vi.stubGlobal("localStorage", stub);
    // The ORIGINAL P0 loadWorld only checked version + Array.isArray, so
    // these loaded fine. Agent 06's rewrite (save.ts -> validate.ts)
    // strictly validates every inner field — both must now be rejected.
    const world = createWorld(731942);
    const tamperedEvents = { ...world, events: [{}] };
    stub.setItem(SAVE_KEY, JSON.stringify(tamperedEvents));
    expect(loadWorld()).toBeNull();

    const tamperedNpcs = { ...world, npcs: [{}] };
    stub.setItem(SAVE_KEY, JSON.stringify(tamperedNpcs));
    expect(loadWorld()).toBeNull();
  });

  it("ATTACK (hole CLOSED): a tampered string day is now rejected, not silently loaded", () => {
    vi.stubGlobal("localStorage", stub);
    const world = createWorld(731942);
    stub.setItem(SAVE_KEY, JSON.stringify({ ...world, day: "not-a-day" }));
    // Strict validation requires day to be an integer >= 1.
    expect(loadWorld()).toBeNull();
  });
});
