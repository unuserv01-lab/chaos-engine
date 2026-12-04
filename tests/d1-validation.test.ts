/**
 * D1 — Tahap D validation hardening (Tahap B/C optional fields).
 *
 * `validateWorld` must reject corrupt new optional fields (chronicle,
 * quests, NPC lastInteractionDay / stamina / wounds / equipment / skills)
 * while still accepting old saves that lack them entirely, and
 * `validatePlayer` (via saveGame/loadGame) must do the same for player
 * equipment/skills. Unknown extra fields stay allowed everywhere.
 * Corruption cases go through a JSON round-trip (`corruptWorld`) so the
 * bad value is untyped, exactly as hostile save data would arrive.
 */
import { describe, expect, it } from "vitest";
import { createWorld } from "../src/world/generator/createWorld";
import type { PlayerState, WorldState } from "../src/core/types";
import { defaultPlayerState } from "../src/core/types";
import { validateWorld } from "../src/persistence/validate";
import { PersistenceError } from "../src/persistence/errors";
import { createSnapshot, restoreSnapshot } from "../src/persistence/snapshot";
import { loadGame, saveGame } from "../src/persistence/gameSave";
import { InMemoryAdapter } from "../src/persistence/adapter";

function freshWorld(): WorldState {
  return createWorld(1234);
}

function richWorld(): WorldState {
  const w = freshWorld();
  w.chronicle = [
    { day: 1, year: 1, season: "spring", text: "A child was born in Ashford." },
    { day: 31, year: 1, season: "summer", text: "A famine struck Mossreach." },
  ];
  w.quests = [
    {
      id: "q1",
      giverId: w.npcs[0].id,
      title: "Bring food",
      objective: { kind: "deliver", resource: "food", amount: 5 },
      reward: { gold: 10 },
      deadlineDay: 30,
      status: "offered",
      createdDay: 1,
    },
  ];
  const npc = w.npcs[0];
  npc.lastInteractionDay = { [w.npcs[1].id]: 3 };
  npc.stamina = 80;
  npc.wounds = 1;
  npc.equipment = { weapon: "iron sword", armor: "leather armor" };
  npc.skills = { farmer: 40, guard: 10 };
  return w;
}

function richPlayer(w: WorldState): PlayerState {
  const p = defaultPlayerState(w.npcs[0].id);
  p.equipment = { weapon: "steel sword", armor: "iron armor" };
  p.skills = { hunter: 55 };
  return p;
}

function corruptWorld(mutator: (w: Record<string, unknown>) => void): WorldState {
  const raw = JSON.parse(JSON.stringify(richWorld())) as Record<string, unknown>;
  mutator(raw);
  return raw as unknown as WorldState;
}

describe("D1 chronicle validation", () => {
  it("accepts a valid chronicle", () => {
    expect(() => validateWorld(richWorld())).not.toThrow();
  });

  it("rejects day 0", () => {
    const bad = corruptWorld((w) => {
      (w.chronicle as Array<Record<string, unknown>>)[0].day = 0;
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects year 0", () => {
    const bad = corruptWorld((w) => {
      (w.chronicle as Array<Record<string, unknown>>)[0].year = 0;
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects empty season", () => {
    const bad = corruptWorld((w) => {
      (w.chronicle as Array<Record<string, unknown>>)[0].season = "";
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects empty text", () => {
    const bad = corruptWorld((w) => {
      (w.chronicle as Array<Record<string, unknown>>)[0].text = "";
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects non-string text", () => {
    const bad = corruptWorld((w) => {
      (w.chronicle as Array<Record<string, unknown>>)[0].text = 42;
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects 201 entries", () => {
    const bad = corruptWorld((w) => {
      w.chronicle = Array.from({ length: 201 }, (_, i) => ({
        day: 1,
        year: 1,
        season: "spring",
        text: `entry ${i}`,
      }));
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects chronicle that is not an array", () => {
    const bad = corruptWorld((w) => {
      w.chronicle = { day: 1 };
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("accepts absent chronicle", () => {
    expect(() => validateWorld(freshWorld())).not.toThrow();
  });
});

describe("D1 quest validation", () => {
  it("accepts a valid quest", () => {
    expect(() => validateWorld(richWorld())).not.toThrow();
  });

  it("rejects objective.kind fetch", () => {
    const bad = corruptWorld((w) => {
      const q = (w.quests as Array<Record<string, unknown>>)[0];
      (q.objective as Record<string, unknown>).kind = "fetch";
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects missing title", () => {
    const bad = corruptWorld((w) => {
      delete (w.quests as Array<Record<string, unknown>>)[0].title;
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects empty title", () => {
    const bad = corruptWorld((w) => {
      (w.quests as Array<Record<string, unknown>>)[0].title = "";
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects reward as string", () => {
    const bad = corruptWorld((w) => {
      (w.quests as Array<Record<string, unknown>>)[0].reward = "gold";
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects deadlineDay 0", () => {
    const bad = corruptWorld((w) => {
      (w.quests as Array<Record<string, unknown>>)[0].deadlineDay = 0;
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects status done", () => {
    const bad = corruptWorld((w) => {
      (w.quests as Array<Record<string, unknown>>)[0].status = "done";
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects createdDay 0", () => {
    const bad = corruptWorld((w) => {
      (w.quests as Array<Record<string, unknown>>)[0].createdDay = 0;
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects empty id", () => {
    const bad = corruptWorld((w) => {
      (w.quests as Array<Record<string, unknown>>)[0].id = "";
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects numeric giverId", () => {
    const bad = corruptWorld((w) => {
      (w.quests as Array<Record<string, unknown>>)[0].giverId = 123;
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });
});

describe("D1 NPC optional fields", () => {
  it("accepts valid optional fields", () => {
    expect(() => validateWorld(richWorld())).not.toThrow();
  });

  it("rejects lastInteractionDay value -1", () => {
    const bad = corruptWorld((w) => {
      const npc = (w.npcs as Array<Record<string, unknown>>)[0];
      const lid = npc.lastInteractionDay as Record<string, unknown>;
      const k = Object.keys(lid)[0];
      lid[k] = -1;
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects lastInteractionDay value 1.5", () => {
    const bad = corruptWorld((w) => {
      const npc = (w.npcs as Array<Record<string, unknown>>)[0];
      const lid = npc.lastInteractionDay as Record<string, unknown>;
      const k = Object.keys(lid)[0];
      lid[k] = 1.5;
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects lastInteractionDay not an object", () => {
    const bad = corruptWorld((w) => {
      (w.npcs as Array<Record<string, unknown>>)[0].lastInteractionDay = 3;
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects stamina 101", () => {
    const bad = corruptWorld((w) => {
      (w.npcs as Array<Record<string, unknown>>)[0].stamina = 101;
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects stamina -1", () => {
    const bad = corruptWorld((w) => {
      (w.npcs as Array<Record<string, unknown>>)[0].stamina = -1;
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects stamina high", () => {
    const bad = corruptWorld((w) => {
      (w.npcs as Array<Record<string, unknown>>)[0].stamina = "high";
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects wounds -1", () => {
    const bad = corruptWorld((w) => {
      (w.npcs as Array<Record<string, unknown>>)[0].wounds = -1;
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects wounds 1.5", () => {
    const bad = corruptWorld((w) => {
      (w.npcs as Array<Record<string, unknown>>)[0].wounds = 1.5;
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects equipment.weapon bronze sword", () => {
    const bad = corruptWorld((w) => {
      const npc = (w.npcs as Array<Record<string, unknown>>)[0];
      (npc.equipment as Record<string, unknown>).weapon = "bronze sword";
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects equipment.armor plate armor", () => {
    const bad = corruptWorld((w) => {
      const npc = (w.npcs as Array<Record<string, unknown>>)[0];
      (npc.equipment as Record<string, unknown>).armor = "plate armor";
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects equipment not an object", () => {
    const bad = corruptWorld((w) => {
      (w.npcs as Array<Record<string, unknown>>)[0].equipment = "sword";
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects skills key blacksmith", () => {
    const bad = corruptWorld((w) => {
      (w.npcs as Array<Record<string, unknown>>)[0].skills = { blacksmith: 50 };
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects skills value 101", () => {
    const bad = corruptWorld((w) => {
      (w.npcs as Array<Record<string, unknown>>)[0].skills = { farmer: 101 };
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects skills value -5", () => {
    const bad = corruptWorld((w) => {
      (w.npcs as Array<Record<string, unknown>>)[0].skills = { farmer: -5 };
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("rejects skills value high", () => {
    const bad = corruptWorld((w) => {
      (w.npcs as Array<Record<string, unknown>>)[0].skills = { farmer: "high" };
    });
    expect(() => validateWorld(bad)).toThrow(PersistenceError);
  });

  it("accepts boundary values", () => {
    const w = corruptWorld((raw) => {
      const npc = (raw.npcs as Array<Record<string, unknown>>)[0];
      npc.stamina = 100;
      npc.wounds = 0;
      npc.skills = { farmer: 0, craftsman: 100 };
    });
    expect(() => validateWorld(w)).not.toThrow();
    const w0 = corruptWorld((raw) => {
      const npc = (raw.npcs as Array<Record<string, unknown>>)[0];
      npc.stamina = 0;
    });
    expect(() => validateWorld(w0)).not.toThrow();
  });
});

describe("D1 old saves", () => {
  it("accepts freshWorld without new fields", () => {
    expect(() => validateWorld(freshWorld())).not.toThrow();
  });

  it("accepts a world with all new fields deleted", () => {
    const raw = JSON.parse(JSON.stringify(richWorld())) as Record<string, unknown>;
    delete raw.chronicle;
    delete raw.quests;
    const npcs = raw.npcs as Array<Record<string, unknown>>;
    for (const npc of npcs) {
      delete npc.lastInteractionDay;
      delete npc.stamina;
      delete npc.wounds;
      delete npc.equipment;
      delete npc.skills;
    }
    expect(() => validateWorld(raw as unknown as WorldState)).not.toThrow();
  });

  it("allows unknown extra fields", () => {
    const raw = JSON.parse(JSON.stringify(richWorld())) as Record<string, unknown>;
    raw.extraFutureField = { anything: true };
    (raw.npcs as Array<Record<string, unknown>>)[0].futureFlag = 1;
    expect(() => validateWorld(raw as unknown as WorldState)).not.toThrow();
  });
});

describe("D1 round-trip", () => {
  it("round-trips a rich world via snapshot", () => {
    const world = richWorld();
    const json = createSnapshot(world);
    const result = restoreSnapshot(json);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.world).toEqual(world);
    }
  });

  it("round-trips rich world and player via saveGame/loadGame", async () => {
    const world = richWorld();
    const player = richPlayer(world);
    const adapter = new InMemoryAdapter();
    await saveGame(adapter, world, player);
    const loaded = await loadGame(adapter);
    expect(loaded).not.toBeNull();
    if (loaded) {
      expect(loaded.world).toEqual(world);
      expect(loaded.player).toEqual(player);
    }
  });

  it("saveGame throws on corrupt player equipment", async () => {
    const world = richWorld();
    const player = richPlayer(world);
    player.equipment = { weapon: "bronze sword", armor: "iron armor" };
    const adapter = new InMemoryAdapter();
    await expect(saveGame(adapter, world, player)).rejects.toThrow(PersistenceError);
  });

  it("saveGame throws on corrupt player skills", async () => {
    const world = richWorld();
    const player = richPlayer(world);
    (player as unknown as Record<string, unknown>).skills = { blacksmith: 50 };
    const adapter = new InMemoryAdapter();
    await expect(saveGame(adapter, world, player)).rejects.toThrow(PersistenceError);
  });

  it("loadGame returns null for corrupt player equipment written raw", async () => {
    const world = richWorld();
    const player = richPlayer(world);
    player.equipment = { weapon: "bronze sword", armor: "iron armor" };
    const adapter = new InMemoryAdapter();
    const envelope = { version: 2, world, player, savedDay: world.day };
    await adapter.saveRaw("chaos-engine-game-v2", JSON.stringify(envelope));
    await expect(loadGame(adapter)).resolves.toBeNull();
  });

  it("loadGame returns null for corrupt player skills written raw", async () => {
    const world = richWorld();
    const player = richPlayer(world);
    (player as unknown as Record<string, unknown>).skills = { blacksmith: 50 };
    const adapter = new InMemoryAdapter();
    const envelope = { version: 2, world, player, savedDay: world.day };
    await adapter.saveRaw("chaos-engine-game-v2", JSON.stringify(envelope));
    await expect(loadGame(adapter)).resolves.toBeNull();
  });
});
