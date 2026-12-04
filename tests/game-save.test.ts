import { describe, expect, it, vi } from "vitest";
import { createWorld } from "../src/world/generator/createWorld";
import { SimulationEngine } from "../src/simulation/engine";
import type { PlayerState, WorldState } from "../src/core/types";
import { defaultPlayerState } from "../src/core/types";
import {
  GAME_SAVE_KEY,
  AUTOSAVE_INTERVAL_DAYS,
  loadGame,
  maybeAutosave,
  saveGame,
  validateGameSave
} from "../src/persistence/gameSave";
import { InMemoryAdapter, LocalStorageAdapter, SAVE_KEY } from "../src/persistence/adapter";

/** A world played forward `days` days with the real engine. */
function playedWorld(seed = 1234, days = 3): WorldState {
  const world = createWorld(seed);
  const engine = new SimulationEngine(world);
  for (let i = 0; i < days; i++) engine.stepDay();
  return world;
}

/** A rich player state: inventory, gold, reputation, and all cooldown fields (Agent 09, §11.2). */
function makePlayer(world: WorldState): PlayerState {
  const firstLiving = world.npcs.find((npc) => npc.alive) ?? world.npcs[0];
  return {
    npcId: firstLiving.id,
    inventory: { food: 3, water: 2, tools: 1 },
    gold: 42,
    reputation: { [world.factions[0].id]: 10, [world.factions[1].id]: -5 },
    lastWorkDay: 2,
    takeLedgerDay: 3,
    takeLedger: { [world.villages[0].id]: 2 }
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

describe("game save: round-trip", () => {
  it("round-trips world + player deep-equal, including inventory/gold/reputation/cooldown fields", async () => {
    const adapter = new InMemoryAdapter();
    const world = playedWorld(1234, 3);
    const player = makePlayer(world);

    await saveGame(adapter, world, player);

    const raw = await adapter.loadRaw(GAME_SAVE_KEY);
    expect(raw).not.toBeNull();
    const envelope = JSON.parse(raw as string) as Record<string, unknown>;
    expect(envelope.version).toBe(2);
    expect(envelope.savedDay).toBe(world.day);

    const loaded = await loadGame(adapter);
    expect(loaded).not.toBeNull();
    expect(loaded?.world).toEqual(world);
    expect(loaded?.player).toEqual(player);
    expect(loaded?.player.inventory).toEqual({ food: 3, water: 2, tools: 1 });
    expect(loaded?.player.gold).toBe(42);
    expect(loaded?.player.lastWorkDay).toBe(2);
    expect(loaded?.player.takeLedgerDay).toBe(3);
    expect(loaded?.player.takeLedger).toEqual({ [world.villages[0].id]: 2 });
  });

  it("returns null on an empty adapter", async () => {
    const adapter = new InMemoryAdapter();
    await expect(loadGame(adapter)).resolves.toBeNull();
  });

  it("prefers the v2 envelope when both v1 and v2 saves exist", async () => {
    const adapter = new InMemoryAdapter();
    const oldWorld = playedWorld(111, 2); // v1 save, earlier day
    const newWorld = playedWorld(222, 7); // v2 save, later day
    const player = makePlayer(newWorld);

    await adapter.save(oldWorld); // P1 path, under SAVE_KEY
    await saveGame(adapter, newWorld, player);

    const loaded = await loadGame(adapter);
    expect(loaded?.world).toEqual(newWorld);
    expect(loaded?.player).toEqual(player);
    // The v1 save is still intact underneath (never overwritten by v2).
    const stillThere = await adapter.load();
    expect(stillThere).toEqual(oldWorld);
  });

  it("does not disturb the v1 key when no v1 save exists", async () => {
    const adapter = new InMemoryAdapter();
    const world = playedWorld(1234, 1);
    await saveGame(adapter, world, makePlayer(world));
    expect(await adapter.loadRaw(SAVE_KEY)).toBeNull();
    await expect(adapter.load()).resolves.toBeNull(); // P1 load sees nothing
  });
});

describe("game save: v1 compatibility", () => {
  it("loads a v1 world-only save (P1 adapter path) with a default player", async () => {
    const adapter = new InMemoryAdapter();
    const world = playedWorld(1234, 4);
    await adapter.save(world); // writes the bare v1 world under SAVE_KEY

    const loaded = await loadGame(adapter);
    expect(loaded).not.toBeNull();
    expect(loaded?.world).toEqual(world);
    const firstLiving = world.npcs.find((npc) => npc.alive) ?? world.npcs[0];
    expect(loaded?.player).toEqual(defaultPlayerState(firstLiving.id));
  });

  it("loads a v1 world-only save written as plain JSON (what P0 wrote)", async () => {
    const adapter = new InMemoryAdapter();
    const world = playedWorld(99, 2);
    await adapter.saveRaw(SAVE_KEY, JSON.stringify(world));

    const loaded = await loadGame(adapter);
    expect(loaded?.world).toEqual(world);
    expect(loaded?.player.npcId).toBe((world.npcs.find((n) => n.alive) ?? world.npcs[0]).id);
    expect(loaded?.player.inventory).toEqual({});
    expect(loaded?.player.gold).toBe(0);
  });

  it("loads a v2-shaped envelope with version 1 as world-only (default player, embedded player ignored)", async () => {
    const adapter = new InMemoryAdapter();
    const world = playedWorld(42, 2);
    const embeddedPlayer: PlayerState = {
      npcId: "npc_someone_else",
      inventory: { food: 99 },
      gold: 999,
      reputation: { faction_01: 50 }
    };
    await adapter.saveRaw(
      GAME_SAVE_KEY,
      JSON.stringify({ version: 1, world, player: embeddedPlayer, savedDay: world.day })
    );

    const loaded = await loadGame(adapter);
    expect(loaded).not.toBeNull();
    expect(loaded?.world).toEqual(world);
    const firstLiving = world.npcs.find((npc) => npc.alive) ?? world.npcs[0];
    expect(loaded?.player).toEqual(defaultPlayerState(firstLiving.id));
    expect(loaded?.player.gold).toBe(0); // NOT the embedded 999
  });
});

describe("game save: corruption and wrong versions", () => {
  it("returns null for corrupt JSON under the v2 key (and does not fall back to v1)", async () => {
    const adapter = new InMemoryAdapter();
    const world = playedWorld(1234, 2);
    await adapter.save(world); // valid v1 underneath
    await adapter.saveRaw(GAME_SAVE_KEY, "garbage{{{");
    await expect(loadGame(adapter)).resolves.toBeNull();
    await adapter.saveRaw(GAME_SAVE_KEY, '{"version":2,"world":');
    await expect(loadGame(adapter)).resolves.toBeNull();
  });

  it("returns null for corrupt JSON under the v1 key", async () => {
    const adapter = new InMemoryAdapter();
    await adapter.saveRaw(SAVE_KEY, "not json at all");
    await expect(loadGame(adapter)).resolves.toBeNull();
    await adapter.saveRaw(SAVE_KEY, '{"version":1,"seed":');
    await expect(loadGame(adapter)).resolves.toBeNull();
  });

  it("returns null for wrong envelope versions", async () => {
    const adapter = new InMemoryAdapter();
    const world = playedWorld(1234, 2);
    const player = makePlayer(world);
    for (const version of [0, 1, 3, 99, "2"]) {
      await adapter.saveRaw(
        GAME_SAVE_KEY,
        JSON.stringify({ version, world, player, savedDay: world.day })
      );
      // version 1 with a `world` field is the documented v1-envelope case
      // and DOES load (default player) — every other version must not.
      if (version === 1) {
        expect(await loadGame(adapter)).not.toBeNull();
      } else {
        await expect(loadGame(adapter)).resolves.toBeNull();
      }
    }
  });

  it("returns null when the v2 envelope wraps a wrong-version world", async () => {
    const adapter = new InMemoryAdapter();
    const world = playedWorld(1234, 2);
    const badWorld = { ...world, version: 2 };
    await adapter.saveRaw(
      GAME_SAVE_KEY,
      JSON.stringify({ version: 2, world: badWorld, player: makePlayer(world), savedDay: world.day })
    );
    await expect(loadGame(adapter)).resolves.toBeNull();
  });

  it("returns null for a v1 save with an invalid world", async () => {
    const adapter = new InMemoryAdapter();
    const world = playedWorld(1234, 2);
    const noNpcs = { ...world, npcs: "not-an-array" };
    await adapter.saveRaw(SAVE_KEY, JSON.stringify(noNpcs));
    await expect(loadGame(adapter)).resolves.toBeNull();
  });
});

describe("game save: validateGameSave", () => {
  it("accepts a good v2 envelope", () => {
    const world = playedWorld(7, 1);
    const save = { version: 2, world, player: makePlayer(world), savedDay: world.day };
    expect(validateGameSave(save)).toBe(true);
    expect(validateGameSave(JSON.parse(JSON.stringify(save)))).toBe(true);
  });

  it("rejects bad shapes", () => {
    const world = playedWorld(7, 1);
    const player = makePlayer(world);
    const good = { version: 2, world, player, savedDay: world.day };
    const bad: unknown[] = [
      null,
      "string",
      42,
      [],
      { ...good, version: 1 },
      { ...good, version: 3 },
      { ...good, version: "2" },
      { version: 2, player, savedDay: world.day }, // missing world
      { version: 2, world, savedDay: world.day }, // missing player
      { ...good, savedDay: 0 },
      { ...good, savedDay: 1.5 },
      { ...good, savedDay: "4" },
      { ...good, world: { ...world, seed: "x" } },
      { ...good, player: { ...player, npcId: 7 } },
      { ...good, player: { ...player, npcId: "" } },
      { ...good, player: { ...player, gold: "42" } },
      { ...good, player: { ...player, gold: Number.NaN } },
      { ...good, player: { ...player, inventory: ["food"] } },
      { ...good, player: { ...player, inventory: { food: "3" } } },
      { ...good, player: { ...player, inventory: { wizardry: 1 } } },
      { ...good, player: { ...player, reputation: { faction_01: "high" } } },
      { ...good, player: { ...player, reputation: [] } },
      { ...good, player: { ...player, lastWorkDay: 2.5 } },
      { ...good, player: { ...player, takeLedger: { village_01: "2" } } }
    ];
    for (const candidate of bad) {
      expect(validateGameSave(candidate)).toBe(false);
    }
    // NOTE: an empty-npcs world is structurally valid per validateWorld
    // (it only requires arrays); it is a degenerate world, not a corrupt
    // save — validateGameSave accepts it. Asserted separately here.
    expect(validateGameSave({ ...good, world: { ...world, npcs: [] } })).toBe(true);
  });
});

describe("game save: maybeAutosave", () => {
  it(`saves exactly every ${AUTOSAVE_INTERVAL_DAYS} days and not in between`, async () => {
    const adapter = new InMemoryAdapter();
    const world = playedWorld(1234, 1);
    const player = makePlayer(world);
    let lastAutosaveDay = 0;
    const savedOn: number[] = [];

    for (let day = 1; day <= 30; day++) {
      world.day = day;
      const before = await adapter.loadRaw(GAME_SAVE_KEY);
      const returned = await maybeAutosave(adapter, world, player, lastAutosaveDay);
      const after = await adapter.loadRaw(GAME_SAVE_KEY);
      if (after !== before) savedOn.push(day);
      if (day - lastAutosaveDay >= AUTOSAVE_INTERVAL_DAYS) {
        expect(returned).toBe(day);
        lastAutosaveDay = returned;
      } else {
        expect(returned).toBe(lastAutosaveDay);
      }
    }

    expect(savedOn).toEqual([10, 20, 30]);
    expect(lastAutosaveDay).toBe(30);
    const loaded = await loadGame(adapter);
    expect(loaded?.world.day).toBe(30);
  });

  it("does not save when fewer than 10 days passed, or when the day moved backwards", async () => {
    const adapter = new InMemoryAdapter();
    const world = playedWorld(1234, 1);
    const player = makePlayer(world);
    expect(await maybeAutosave(adapter, world, player, world.day)).toBe(world.day);
    expect(await adapter.loadRaw(GAME_SAVE_KEY)).toBeNull();

    world.day = 10;
    expect(await maybeAutosave(adapter, world, player, 1)).toBe(1); // 9 days: no save
    expect(await adapter.loadRaw(GAME_SAVE_KEY)).toBeNull();

    world.day = 11;
    expect(await maybeAutosave(adapter, world, player, 1)).toBe(11); // 10 days: save
    expect(await adapter.loadRaw(GAME_SAVE_KEY)).not.toBeNull();

    world.day = 5; // loaded an older save: day went backwards
    expect(await maybeAutosave(adapter, world, player, 11)).toBe(11);
  });
});

describe("game save: simulated browser reload", () => {
  it("survives a fresh adapter instance (serialise -> new adapter -> load)", async () => {
    const adapterA = new InMemoryAdapter();
    const world = playedWorld(1234, 5);
    const player = makePlayer(world);
    await saveGame(adapterA, world, player);

    // The "reload": only the persisted bytes survive; the adapter is new.
    const persisted = await adapterA.loadRaw(GAME_SAVE_KEY);
    expect(persisted).not.toBeNull();
    const adapterB = new InMemoryAdapter();
    await adapterB.saveRaw(GAME_SAVE_KEY, persisted as string);

    const loaded = await loadGame(adapterB);
    expect(loaded?.world).toEqual(world);
    expect(loaded?.player).toEqual(player);
  });

  it("survives a fresh adapter instance for a v1 save too", async () => {
    const adapterA = new InMemoryAdapter();
    const world = playedWorld(99, 3);
    await adapterA.save(world);

    const persisted = await adapterA.loadRaw(SAVE_KEY);
    const adapterB = new InMemoryAdapter();
    await adapterB.saveRaw(SAVE_KEY, persisted as string);

    const loaded = await loadGame(adapterB);
    expect(loaded?.world).toEqual(world);
    const firstLiving = world.npcs.find((npc) => npc.alive) ?? world.npcs[0];
    expect(loaded?.player).toEqual(defaultPlayerState(firstLiving.id));
  });

  it("round-trips through LocalStorageAdapter with stubbed localStorage", async () => {
    const stub = makeLocalStorageStub();
    vi.stubGlobal("localStorage", stub);
    try {
      const adapter = new LocalStorageAdapter();
      const world = playedWorld(77, 2);
      const player = makePlayer(world);
      await saveGame(adapter, world, player);

      // Reload: a NEW adapter instance over the same localStorage.
      const adapterAfterReload = new LocalStorageAdapter();
      const loaded = await loadGame(adapterAfterReload);
      expect(loaded?.world).toEqual(world);
      expect(loaded?.player).toEqual(player);
      expect(stub.getItem(GAME_SAVE_KEY)).not.toBeNull();
      expect(stub.getItem(SAVE_KEY)).toBeNull(); // v1 key untouched
    } finally {
      vi.unstubAllGlobals();
      stub.clear();
    }
  });
});

describe("game save: save validation", () => {
  it("refuses to write an invalid player (throws, writes nothing)", async () => {
    const adapter = new InMemoryAdapter();
    const world = playedWorld(1234, 1);
    const badPlayer = { ...makePlayer(world), gold: "lots" } as unknown as PlayerState;
    await expect(saveGame(adapter, world, badPlayer)).rejects.toThrow();
    expect(await adapter.loadRaw(GAME_SAVE_KEY)).toBeNull();
  });

  it("refuses to write an invalid world (throws, writes nothing)", async () => {
    const adapter = new InMemoryAdapter();
    const world = playedWorld(1234, 1);
    const badWorld = { ...world, day: 0 } as unknown as WorldState;
    await expect(saveGame(adapter, badWorld, makePlayer(world))).rejects.toThrow();
    expect(await adapter.loadRaw(GAME_SAVE_KEY)).toBeNull();
  });
});
