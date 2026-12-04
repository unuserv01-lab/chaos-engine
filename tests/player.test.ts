import { describe, it, expect, vi, beforeEach } from "vitest";
import type { NPC, Village, WorldState } from "../src/core/types";
import { createWorld } from "../src/world/generator/createWorld";
import { getBiomeAt } from "../src/world/terrain/biomes";
import { createPlayer, getPlayerNpc, movePlayer, reselectPlayer } from "../src/player/player";
import { addItem, removeItem, hasItem, inventoryTotal } from "../src/player/inventory";
import {
  talkTo,
  workAtVillage,
  takeFromVillage,
  giveToNpc,
  eatFromInventory,
  drinkFromInventory,
  WORK_GOLD_EARNED,
} from "../src/player/actions";
import { getRelationship } from "../src/simulation/agents/relationships";

vi.mock("../src/simulation/dialogue/dialogue", async (importOriginal) => {
  // B6: spread the real module so the ENEMY_REFUSAL_REASON constant stays
  // the single source of truth; only the two functions are mocked.
  const actual = await importOriginal<typeof import("../src/simulation/dialogue/dialogue")>();
  return {
    ...actual,
    generateDialogueLines: vi.fn((_world: WorldState, npc: NPC, playerNpc: NPC) => [
      { speakerId: npc.id, text: `Hello, ${playerNpc.name}.`, topic: "greet" },
    ]),
    applyTalkEffects: vi.fn(
      (_world: WorldState, _npcId: string, _playerNpcId: string) => ({ applied: true }),
    ),
  };
});

import { applyTalkEffects, generateDialogueLines } from "../src/simulation/dialogue/dialogue";

function makeNPC(overrides: Partial<NPC> = {}): NPC {
  return {
    id: "npc_test",
    name: "Test A.",
    age: 30,
    x: 17,
    y: 19,
    villageId: "village_01",
    factionId: "faction_01",
    profession: "farmer",
    needs: { hunger: 10, thirst: 10, health: 100, safety: 100 },
    inventory: {},
    relationships: {},
    memories: [],
    alive: true,
    ...overrides,
  };
}

function makeVillage(overrides: Partial<Village> = {}): Village {
  return {
    id: "village_01",
    name: "Ashford",
    x: 17,
    y: 19,
    population: 50,
    stock: {
      food: 100,
      wood: 100,
      stone: 70,
      iron: 35,
      water: 180,
      gold: 90,
      tools: 25,
      medicine: 12,
    },
    foodCapacity: 300,
    ...overrides,
  };
}

function makeWorld(npcs: NPC[], villages: Village[]): WorldState {
  return {
    version: 1,
    seed: 731942,
    day: 1,
    tick: 0,
    mode: "mortal",
    paused: false,
    mapWidth: 64,
    mapHeight: 64,
    npcs,
    villages,
    factions: [],
    events: [],
    nextEventNumber: 1,
  };
}

function findWaterNeighbour(): { water: { x: number; y: number }; land: { x: number; y: number } } {
  for (let x = 1; x <= 62; x++) {
    for (let y = 1; y <= 62; y++) {
      if (getBiomeAt(731942, x, y) === "water" && getBiomeAt(731942, x + 1, y) !== "water") {
        return { water: { x, y }, land: { x: x + 1, y } };
      }
    }
  }
  throw new Error("no water neighbour found");
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("createPlayer", () => {
  it("picks the first living NPC", () => {
    const world = createWorld();
    const player = createPlayer(world);
    expect(player.npcId).toBe("npc_0001");
    expect(player.gold).toBe(0);
    // The player starts with the first NPC's pockets (copied at spawn).
    expect(player.inventory).toEqual({ ...world.npcs[0].inventory });
  });

  it("skips dead NPCs", () => {
    const world = createWorld();
    world.npcs[0].alive = false;
    expect(createPlayer(world).npcId).toBe("npc_0002");
  });
});

describe("movePlayer", () => {
  it("moves one tile on plains", () => {
    const world = makeWorld([makeNPC()], [makeVillage()]);
    const player = createPlayer(world);
    expect(movePlayer(world, player, 1, 0)).toBe(true);
    expect(getPlayerNpc(world, player)?.x).toBe(18);
    expect(getPlayerNpc(world, player)?.y).toBe(19);
  });

  it("rejects diagonal moves", () => {
    const world = makeWorld([makeNPC()], [makeVillage()]);
    const player = createPlayer(world);
    expect(movePlayer(world, player, 1, 1)).toBe(false);
    expect(getPlayerNpc(world, player)?.x).toBe(17);
    expect(getPlayerNpc(world, player)?.y).toBe(19);
  });

  it("rejects zero and out-of-range deltas", () => {
    const world = makeWorld([makeNPC()], [makeVillage()]);
    const player = createPlayer(world);
    expect(movePlayer(world, player, 0, 0)).toBe(false);
    expect(movePlayer(world, player, 2, 0)).toBe(false);
    expect(getPlayerNpc(world, player)?.x).toBe(17);
    expect(getPlayerNpc(world, player)?.y).toBe(19);
  });

  it("rejects moving into water", () => {
    const { water, land } = findWaterNeighbour();
    const world = makeWorld([makeNPC({ x: land.x, y: land.y })], [makeVillage()]);
    const player = createPlayer(world);
    const dx = water.x - land.x;
    const dy = water.y - land.y;
    expect(movePlayer(world, player, dx, dy)).toBe(false);
    expect(getPlayerNpc(world, player)?.x).toBe(land.x);
    expect(getPlayerNpc(world, player)?.y).toBe(land.y);
  });

  it("rejects moving out of bounds", () => {
    const world = makeWorld([makeNPC({ x: 0, y: 0 })], [makeVillage()]);
    const player = createPlayer(world);
    expect(movePlayer(world, player, -1, 0)).toBe(false);
    expect(movePlayer(world, player, 0, -1)).toBe(false);
    expect(getPlayerNpc(world, player)?.x).toBe(0);
    expect(getPlayerNpc(world, player)?.y).toBe(0);
  });

  it("rejects moving a dead player NPC", () => {
    const world = makeWorld([makeNPC({ alive: false })], [makeVillage()]);
    const player = createPlayer(world);
    expect(movePlayer(world, player, 1, 0)).toBe(false);
  });
});

describe("reselectPlayer", () => {
  it("returns the same player when the current NPC is alive", () => {
    const world = makeWorld([makeNPC()], [makeVillage()]);
    const player = createPlayer(world);
    expect(reselectPlayer(world, player)).toBe(player);
  });

  it("picks the next living NPC after death and keeps belongings", () => {
    const world = makeWorld(
      [
        makeNPC({ id: "npc_a" }),
        makeNPC({ id: "npc_b", x: 20, y: 20 }),
      ],
      [makeVillage()],
    );
    const player = createPlayer(world);
    player.gold = 7;
    addItem(player, "food", 4);
    world.npcs[0].alive = false;
    const next = reselectPlayer(world, player);
    expect(next.npcId).toBe("npc_b");
    expect(next.gold).toBe(7);
    expect(next.inventory.food).toBe(4);
    expect(next).not.toBe(player);
  });

  it("returns the same player when nobody is alive", () => {
    const world = makeWorld([makeNPC({ alive: false })], [makeVillage()]);
    const player = createPlayer(world);
    expect(reselectPlayer(world, player)).toBe(player);
  });
});

describe("inventory", () => {
  it("add/remove/has/total", () => {
    const player = createPlayer(makeWorld([makeNPC()], [makeVillage()]));
    addItem(player, "food", 5);
    expect(player.inventory.food).toBe(5);
    expect(hasItem(player, "food", 5)).toBe(true);
    expect(hasItem(player, "food", 6)).toBe(false);
    expect(inventoryTotal(player)).toBe(5);
    addItem(player, "wood", 2);
    expect(inventoryTotal(player)).toBe(7);
    expect(removeItem(player, "food", 2)).toBe(true);
    expect(player.inventory.food).toBe(3);
  });

  it("remove fails without enough and changes nothing", () => {
    const player = createPlayer(makeWorld([makeNPC()], [makeVillage()]));
    addItem(player, "food", 3);
    expect(removeItem(player, "food", 4)).toBe(false);
    expect(player.inventory.food).toBe(3);
  });

  it("ignores non-positive adds", () => {
    const player = createPlayer(makeWorld([makeNPC()], [makeVillage()]));
    addItem(player, "food", 0);
    addItem(player, "food", -3);
    expect(player.inventory.food ?? 0).toBe(0);
  });
});

describe("workAtVillage", () => {
  it("works once per day, grants gold and adds profession production", () => {
    const world = makeWorld([makeNPC({ profession: "farmer", x: 17, y: 19 })], [makeVillage()]);
    const player = createPlayer(world);
    const stockBefore = world.villages[0].stock.food;
    const r = workAtVillage(world, player, "village_01");
    expect(r).toEqual({ ok: true, goldEarned: WORK_GOLD_EARNED });
    expect(player.gold).toBe(5);
    expect(world.villages[0].stock.food).toBe(stockBefore + 6); // farmer WORK production is 6 (Wave 1 rebalance, was 5)
    expect(player.lastWorkDay).toBe(1);
  });

  it("second work on the same day is rejected", () => {
    const world = makeWorld([makeNPC({ profession: "farmer", x: 17, y: 19 })], [makeVillage()]);
    const player = createPlayer(world);
    workAtVillage(world, player, "village_01");
    const r2 = workAtVillage(world, player, "village_01");
    expect(r2.ok).toBe(false);
    expect(r2.reason).toBe("already worked today");
    expect(player.gold).toBe(5);
  });

  it("work is possible again the next day", () => {
    const world = makeWorld([makeNPC({ profession: "farmer", x: 17, y: 19 })], [makeVillage()]);
    const player = createPlayer(world);
    workAtVillage(world, player, "village_01");
    world.day = 2;
    expect(workAtVillage(world, player, "village_01").ok).toBe(true);
    expect(player.gold).toBe(10);
  });

  it("work outside the village is rejected", () => {
    const world = makeWorld([makeNPC({ x: 40, y: 40 })], [makeVillage()]);
    const player = createPlayer(world);
    const r = workAtVillage(world, player, "village_01");
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("not in village");
    expect(player.gold).toBe(0);
  });

  it("merchant work adds gold to village stock", () => {
    const world = makeWorld([makeNPC({ profession: "merchant" })], [makeVillage()]);
    const player = createPlayer(world);
    const goldBefore = world.villages[0].stock.gold;
    expect(workAtVillage(world, player, "village_01").ok).toBe(true);
    expect(world.villages[0].stock.gold).toBe(goldBefore + 3);
  });
});

describe("takeFromVillage", () => {
  it("takes from stock into inventory and records the ledger", () => {
    const world = makeWorld([makeNPC()], [makeVillage()]);
    const player = createPlayer(world);
    expect(takeFromVillage(world, player, "village_01", "food", 3)).toEqual({ ok: true });
    expect(player.inventory.food).toBe(3);
    expect(world.villages[0].stock.food).toBe(97);
    expect(player.takeLedger).toEqual({ village_01: 3 });
    expect(player.takeLedgerDay).toBe(1);
  });

  it("daily limit of 5 per village is enforced", () => {
    const world = makeWorld([makeNPC()], [makeVillage()]);
    const player = createPlayer(world);
    expect(takeFromVillage(world, player, "village_01", "food", 3).ok).toBe(true);
    const r2 = takeFromVillage(world, player, "village_01", "food", 3);
    expect(r2.ok).toBe(false);
    expect(r2.reason).toBe("daily take limit reached");
    expect(takeFromVillage(world, player, "village_01", "food", 2)).toEqual({ ok: true });
    expect(player.inventory.food).toBe(5);
  });

  it("ledger resets on a new day", () => {
    const world = makeWorld([makeNPC()], [makeVillage()]);
    const player = createPlayer(world);
    expect(takeFromVillage(world, player, "village_01", "food", 3).ok).toBe(true);
    expect(takeFromVillage(world, player, "village_01", "food", 2).ok).toBe(true);
    world.day = 2;
    expect(takeFromVillage(world, player, "village_01", "food", 5)).toEqual({ ok: true });
    expect(player.inventory.food).toBe(10);
  });

  it("insufficient stock is rejected with no change", () => {
    const world = makeWorld(
      [makeNPC()],
      [
        makeVillage({
          stock: {
            food: 2,
            wood: 100,
            stone: 70,
            iron: 35,
            water: 180,
            gold: 90,
            tools: 25,
            medicine: 12,
          },
        }),
      ],
    );
    const player = createPlayer(world);
    const r = takeFromVillage(world, player, "village_01", "food", 5);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("not enough stock");
    expect(player.inventory.food ?? 0).toBe(0);
    expect(world.villages[0].stock.food).toBe(2);
  });

  it("take emits a PLAYER_TAKE event", () => {
    const world = makeWorld([makeNPC()], [makeVillage()]);
    const player = createPlayer(world);
    takeFromVillage(world, player, "village_01", "food", 2);
    expect(world.events).toHaveLength(1);
    expect(world.events[0].type).toBe("PLAYER_TAKE");
    expect(world.events[0].data).toEqual({ resource: "food", amount: 2 });
    expect(world.nextEventNumber).toBe(2);
  });
});

describe("giveToNpc", () => {
  it("gives, raises relation +5 and records a GIFT memory", () => {
    const world = makeWorld(
      [
        makeNPC({ id: "npc_a", x: 17, y: 19 }),
        makeNPC({ id: "npc_b", x: 18, y: 19 }),
      ],
      [makeVillage()],
    );
    const player = createPlayer(world);
    addItem(player, "food", 5);
    const r = giveToNpc(world, player, "npc_b", "food", 2);
    expect(r).toEqual({ ok: true });
    expect(player.inventory.food).toBe(3);
    expect(getRelationship(world.npcs[1], "npc_a")).toBe(5);
    expect(world.npcs[1].memories.some((m) => m.type === "GIFT")).toBe(true);
  });

  it("over-give is rejected with no change", () => {
    const world = makeWorld(
      [
        makeNPC({ id: "npc_a", x: 17, y: 19 }),
        makeNPC({ id: "npc_b", x: 18, y: 19 }),
      ],
      [makeVillage()],
    );
    const player = createPlayer(world);
    addItem(player, "food", 2);
    const r = giveToNpc(world, player, "npc_b", "food", 5);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("not enough in inventory");
    expect(player.inventory.food).toBe(2);
    expect(getRelationship(world.npcs[1], "npc_a")).toBe(0);
  });
});

describe("eat/drink", () => {
  it("eat consumes food and lowers hunger", () => {
    const world = makeWorld([makeNPC({ needs: { hunger: 50, thirst: 10, health: 100, safety: 100 } })], [makeVillage()]);
    const player = createPlayer(world);
    addItem(player, "food", 2);
    expect(eatFromInventory(world, player)).toEqual({ ok: true });
    expect(player.inventory.food).toBe(1);
    expect(getPlayerNpc(world, player)?.needs.hunger).toBe(2); // 50 - 48 (sim EAT value)
  });

  it("eat with no food is rejected", () => {
    const world = makeWorld([makeNPC({ needs: { hunger: 50, thirst: 10, health: 100, safety: 100 } })], [makeVillage()]);
    const player = createPlayer(world);
    const r = eatFromInventory(world, player);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("no food");
    expect(getPlayerNpc(world, player)?.needs.hunger).toBe(50);
  });

  it("drink consumes water and lowers thirst", () => {
    const world = makeWorld([makeNPC({ needs: { hunger: 10, thirst: 60, health: 100, safety: 100 } })], [makeVillage()]);
    const player = createPlayer(world);
    addItem(player, "water", 1);
    expect(drinkFromInventory(world, player)).toEqual({ ok: true });
    expect(player.inventory.water).toBe(0);
    expect(getPlayerNpc(world, player)?.needs.thirst).toBe(5); // 60 - 55 (sim DRINK value)
  });

  it("drink with no water is rejected", () => {
    const world = makeWorld([makeNPC()], [makeVillage()]);
    const player = createPlayer(world);
    const r = drinkFromInventory(world, player);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("no water");
  });
});

describe("talkTo", () => {
  it("far NPC returns null and does not call the dialogue module", () => {
    const world = makeWorld([makeNPC({ id: "npc_a", x: 17, y: 19 }), makeNPC({ id: "npc_b", x: 30, y: 30 })], [makeVillage()]);
    const player = createPlayer(world);
    expect(talkTo(world, player, "npc_b")).toBeNull();
    expect(applyTalkEffects).not.toHaveBeenCalled();
  });

  it("adjacent NPC returns dialogue lines", () => {
    const world = makeWorld([makeNPC({ id: "npc_a", x: 17, y: 19 }), makeNPC({ id: "npc_b", x: 18, y: 19 })], [makeVillage()]);
    const player = createPlayer(world);
    const lines = talkTo(world, player, "npc_b");
    expect(lines).not.toBeNull();
    expect(lines?.length).toBe(1);
    expect(lines?.[0].speakerId).toBe("npc_b");
    expect(applyTalkEffects).toHaveBeenCalledWith(world, "npc_b", "npc_a");
    expect(generateDialogueLines).toHaveBeenCalled();
  });

  it("missing NPC returns null", () => {
    const world = makeWorld([makeNPC()], [makeVillage()]);
    const player = createPlayer(world);
    expect(talkTo(world, player, "npc_nope")).toBeNull();
  });

  it("dialogue module declining still shows lines (effect skipped)", () => {
    vi.mocked(applyTalkEffects).mockReturnValueOnce({ applied: false, reason: "cooldown" });
    const world = makeWorld([makeNPC({ id: "npc_a", x: 17, y: 19 }), makeNPC({ id: "npc_b", x: 18, y: 19 })], [makeVillage()]);
    const player = createPlayer(world);
    const lines = talkTo(world, player, "npc_b");
    expect(lines).not.toBeNull();
    expect(lines?.length).toBe(1);
    expect(generateDialogueLines).toHaveBeenCalled();
  });
});