import { afterEach, describe, expect, it, vi } from "vitest";
import { createWorld } from "../src/world/generator/createWorld";
import { SimulationEngine } from "../src/simulation/engine";
import type { WorldEvent, WorldState } from "../src/core/types";
import { InMemoryAdapter, LocalStorageAdapter, SAVE_KEY } from "../src/persistence/adapter";
import { PersistenceError } from "../src/persistence/errors";
import { CURRENT_SAVE_VERSION, migrateSave } from "../src/persistence/migration";
import {
  createSnapshot,
  restoreSnapshot,
  snapshotChecksum,
  verifySnapshot
} from "../src/persistence/snapshot";
import {
  eventsInRange,
  ledgerChecksum,
  ledgerSummary,
  verifyLedger
} from "../src/persistence/ledger";
import { clearSave, loadWorld, saveWorld } from "../src/persistence/save";

/** A world played forward `days` days with the real engine. */
function playedWorld(seed = 1234, days = 3): WorldState {
  const world = createWorld(seed);
  const engine = new SimulationEngine(world);
  for (let i = 0; i < days; i++) engine.stepDay();
  return world;
}

/** Deterministic synthetic event (no randomness). */
function syntheticEvent(day: number, index: number): WorldEvent {
  return {
    id: `event_${String(index).padStart(6, "0")}`,
    day,
    type: "NPC_DIED",
    actorId: `npc_${String(index).padStart(4, "0")}`,
    locationId: "village_01",
    data: { cause: "starvation" },
    consequences: []
  };
}

/** Minimal in-memory `Storage` stand-in for the browser `localStorage`. */
function makeLocalStorageStub(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear: () => {
      store.clear();
    },
    getItem: (key: string) => store.get(key) ?? null,
    key: (index: number) => [...store.keys()][index] ?? null,
    removeItem: (key: string) => {
      store.delete(key);
    },
    setItem: (key: string, value: string) => {
      store.set(key, value);
    }
  };
}

describe("persistence: snapshot round-trip", () => {
  it("round-trips a played world identically (day, population, resources, events)", () => {
    const world = playedWorld(1234, 5);
    world.events.push(syntheticEvent(2, 1), syntheticEvent(4, 2), syntheticEvent(5, 3));
    world.nextEventNumber = 4;

    const restored = restoreSnapshot(createSnapshot(world));
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.world).toEqual(world);
    expect(restored.world.day).toBe(world.day);
    expect(restored.world.npcs.filter((n) => n.alive)).toHaveLength(
      world.npcs.filter((n) => n.alive).length
    );
    expect(restored.world.villages[0].stock).toEqual(world.villages[0].stock);
    expect(restored.world.events).toEqual(world.events);
    expect(restored.world.nextEventNumber).toBe(4);
  });

  it("accepts a save written in the exact P0 format (plain JSON.stringify)", () => {
    const world = playedWorld(99, 2);
    const p0Json = JSON.stringify(world); // exactly what P0 saveWorld stored
    const restored = restoreSnapshot(p0Json);
    expect(restored.ok).toBe(true);
    if (restored.ok) expect(restored.world).toEqual(world);
  });
});

describe("persistence: rejection of corrupt data", () => {
  it("rejects non-JSON, truncated JSON, and non-object saves without throwing", () => {
    expect(restoreSnapshot("not json at all").ok).toBe(false);
    expect(restoreSnapshot('{"version":1,"seed":').ok).toBe(false);
    expect(restoreSnapshot("42").ok).toBe(false);
    expect(restoreSnapshot("null").ok).toBe(false);
    expect(restoreSnapshot("[]").ok).toBe(false);
    const bad = restoreSnapshot("not json");
    if (!bad.ok) expect(bad.error.length).toBeGreaterThan(0);
  });

  it("rejects incomplete worlds (missing fields, wrong array types)", () => {
    expect(restoreSnapshot('{"version":1}').ok).toBe(false);
    const world = playedWorld(7, 1);
    const noNpcs = { ...world, npcs: "not-an-array" };
    expect(restoreSnapshot(JSON.stringify(noNpcs)).ok).toBe(false);
    const noEvents = { ...world, events: null };
    expect(restoreSnapshot(JSON.stringify(noEvents)).ok).toBe(false);
    const noSeed = { ...world };
    delete (noSeed as Partial<WorldState>).seed;
    expect(restoreSnapshot(JSON.stringify(noSeed)).ok).toBe(false);
  });

  it("rejects mistyped inner fields (bad profession, bad event data value)", () => {
    const world = playedWorld(7, 1);
    const badProfession = JSON.parse(JSON.stringify(world)) as Record<string, unknown>;
    (badProfession.npcs as Record<string, unknown>[])[0]["profession"] = "wizard";
    expect(restoreSnapshot(JSON.stringify(badProfession)).ok).toBe(false);

    const badEventData = playedWorld(7, 1);
    badEventData.events.push({
      ...syntheticEvent(1, 1),
      data: { cause: { nested: "object-not-allowed" } }
    } as unknown as WorldEvent);
    // NOTE: stringify directly — createSnapshot would (correctly) throw on
    // invalid input before restore is even reached.
    expect(restoreSnapshot(JSON.stringify(badEventData)).ok).toBe(false);
  });
});

describe("persistence: version migration", () => {
  it("accepts version 1 and reports the current version", () => {
    expect(CURRENT_SAVE_VERSION).toBe(1);
    expect(migrateSave(JSON.parse(createSnapshot(playedWorld(5, 1))))).toEqual(playedWorld(5, 1));
  });

  it("rejects other versions with a clear message", () => {
    const world = playedWorld(5, 1);
    const v2 = { ...world, version: 2 };
    expect(() => migrateSave(v2)).toThrow(PersistenceError);
    expect(() => migrateSave(v2)).toThrow(/Unsupported save version 2/);
    expect(restoreSnapshot(JSON.stringify(v2)).ok).toBe(false);
    const v2Result = restoreSnapshot(JSON.stringify(v2));
    if (!v2Result.ok) expect(v2Result.error).toMatch(/Unsupported save version 2/);
  });

  it("rejects saves with a missing or non-numeric version", () => {
    expect(() => migrateSave({})).toThrow(/missing a numeric version/);
    expect(() => migrateSave({ version: "1" })).toThrow(/missing a numeric version/);
    expect(() => migrateSave("not-an-object")).toThrow(PersistenceError);
  });
});

describe("persistence: snapshot checksum", () => {
  it("is stable for the same snapshot and detects any tampering", () => {
    const world = playedWorld(42, 2);
    const snapshot = createSnapshot(world);
    const checksum = snapshotChecksum(snapshot);
    expect(checksum).toMatch(/^[0-9a-f]{8}$/);
    expect(snapshotChecksum(snapshot)).toBe(checksum);
    expect(verifySnapshot(snapshot, checksum)).toBe(true);

    const tampered = snapshot.replace('"day":3', '"day":4');
    expect(tampered).not.toBe(snapshot);
    expect(verifySnapshot(tampered, checksum)).toBe(false);
  });

  it("changes when the world advances", () => {
    const world = playedWorld(42, 2);
    const before = snapshotChecksum(createSnapshot(world));
    new SimulationEngine(world).stepDay();
    const after = snapshotChecksum(createSnapshot(world));
    expect(after).not.toBe(before);
  });
});

describe("persistence: event ledger", () => {
  // Phase B integration note (Muse): these tests pin LEDGER behaviour, not
  // engine output, so the fixture world is built WITHOUT stepping the engine.
  // (Before integration, playedWorld(seed, 1) happened to emit 0 events;
  // since politics was wired in, day 1 emits FACTION_INFLUENCE_CHANGED, so
  // an engine-stepped fixture would carry 1 extra event.)
  function ledgerWorld(): WorldState {
    const world = createWorld(11);
    for (let day = 1; day <= 5; day++) {
      world.events.push(syntheticEvent(day, day));
    }
    world.nextEventNumber = 6;
    return world;
  }

  it("returns events in a day range, inclusive, in world order", () => {
    const world = ledgerWorld();
    expect(eventsInRange(world, 2, 3).map((e) => e.day)).toEqual([2, 3]);
    expect(eventsInRange(world, 1, 5)).toHaveLength(5);
    expect(eventsInRange(world, 4, 4).map((e) => e.id)).toEqual(["event_000004"]);
    expect(eventsInRange(world, 6, 9)).toHaveLength(0);
  });

  it("returns an empty array for an inverted or non-integer range", () => {
    const world = ledgerWorld();
    expect(eventsInRange(world, 5, 2)).toEqual([]);
    expect(eventsInRange(world, 1.5, 3)).toEqual([]);
  });

  it("detects mutation of the event history via checksum", () => {
    const world = ledgerWorld();
    const checksum = ledgerChecksum(world);
    expect(verifyLedger(world, checksum)).toBe(true);
    expect(ledgerSummary(world)).toEqual({
      count: 5,
      firstDay: 1,
      lastDay: 5,
      checksum
    });

    world.events.push(syntheticEvent(6, 6));
    expect(verifyLedger(world, checksum)).toBe(false);
    expect(ledgerChecksum(world)).not.toBe(checksum);
  });

  it("summarizes an empty ledger", () => {
    // Fresh world, no engine steps: the ledger is genuinely empty.
    // (See note on ledgerWorld above — a stepped world now carries
    // politics events from day 1.)
    const world = createWorld(11);
    expect(ledgerSummary(world)).toEqual({
      count: 0,
      firstDay: null,
      lastDay: null,
      checksum: ledgerChecksum(world)
    });
  });
});

describe("persistence: adapters", () => {
  it("round-trips through InMemoryAdapter and clears", async () => {
    const adapter = new InMemoryAdapter();
    await expect(adapter.load()).resolves.toBeNull();

    const world = playedWorld(2024, 4);
    world.events.push(syntheticEvent(3, 1));
    await adapter.save(world);
    const loaded = await adapter.load();
    expect(loaded).toEqual(world);

    await adapter.clear();
    await expect(adapter.load()).resolves.toBeNull();
  });

  it("LocalStorageAdapter fails clearly when localStorage is unavailable", async () => {
    const adapter = new LocalStorageAdapter();
    await expect(adapter.save(playedWorld(1, 1))).rejects.toThrow(PersistenceError);
    await expect(adapter.save(playedWorld(1, 1))).rejects.toThrow(/localStorage is not available/);
    await expect(adapter.load()).rejects.toThrow(/localStorage is not available/);
  });
});

describe("persistence: P0 sync API (save.ts) with stubbed localStorage", () => {
  const stub = makeLocalStorageStub();

  afterEach(() => {
    vi.unstubAllGlobals();
    stub.clear();
  });

  it("round-trips through the same key and format as P0", () => {
    vi.stubGlobal("localStorage", stub);
    const world = playedWorld(77, 3);
    saveWorld(world);
    expect(stub.getItem(SAVE_KEY)).toBe(JSON.stringify(world));

    const loaded = loadWorld();
    expect(loaded).toEqual(world);
    clearSave();
    expect(loadWorld()).toBeNull();
    expect(stub.getItem(SAVE_KEY)).toBeNull();
  });

  it("loads a save written by P0 code (plain JSON under the P0 key)", () => {
    vi.stubGlobal("localStorage", stub);
    const world = playedWorld(77, 2);
    stub.setItem(SAVE_KEY, JSON.stringify(world)); // what P0 saveWorld wrote
    expect(loadWorld()).toEqual(world);
  });

  it("returns null (no crash) for a corrupt save under the P0 key", () => {
    vi.stubGlobal("localStorage", stub);
    stub.setItem(SAVE_KEY, '{"version":2,"seed":1}');
    expect(loadWorld()).toBeNull();
    stub.setItem(SAVE_KEY, "garbage{{{");
    expect(loadWorld()).toBeNull();
  });
});

describe("persistence: performance (loose bounds, foundation stability)", () => {
  it("snapshots and restores a 5000-event world in well under a second each", () => {
    // Fresh world (no engine steps) + exactly 5000 synthetic events, so the
    // count is exact. (A stepped world now carries politics events too.)
    const world = createWorld(3);
    for (let i = 0; i < 5000; i++) {
      world.events.push(syntheticEvent((i % 50) + 1, i + 1));
    }
    world.nextEventNumber = 5001;

    const t0 = Date.now();
    const snapshot = createSnapshot(world);
    const snapshotMs = Date.now() - t0;

    const t1 = Date.now();
    const restored = restoreSnapshot(snapshot);
    const restoreMs = Date.now() - t1;

    expect(restored.ok).toBe(true);
    if (restored.ok) expect(restored.world.events).toHaveLength(5000);
    expect(snapshot.length).toBeGreaterThan(100_000);
    expect(snapshotMs).toBeLessThan(1000);
    expect(restoreMs).toBeLessThan(1000);
  });
});
