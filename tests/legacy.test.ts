import { describe, it, expect } from "vitest";
import type { NPC, PlayerState, Resource, WorldState } from "../src/core/types";
import { settleDeadNpcInventory, resolveLegacy } from "../src/simulation/legacy/legacy";

function makeNpc(
  id: string,
  factionId: string,
  villageId: string,
  relationships: Record<string, number> = {},
): NPC {
  return {
    id,
    name: `Test ${id}`,
    age: 30,
    x: 10,
    y: 10,
    villageId,
    factionId,
    profession: "farmer",
    needs: { hunger: 0, thirst: 0, health: 100, safety: 100 },
    inventory: {},
    relationships,
    memories: [],
    alive: true,
  };
}

function makeWorld(): WorldState {
  const mkStock = (): Record<Resource, number> => ({
    food: 100,
    wood: 50,
    stone: 50,
    iron: 20,
    water: 100,
    gold: 0,
    tools: 10,
    medicine: 5,
  });
  const npcs: NPC[] = [];
  for (let i = 1; i <= 18; i++) {
    const id = `npc_${String(i).padStart(4, "0")}`;
    const factionId = i <= 6 ? "faction_01" : i <= 12 ? "faction_02" : "faction_03";
    const villageId = i <= 6 ? "village_01" : i <= 12 ? "village_02" : "village_03";
    npcs.push(makeNpc(id, factionId, villageId));
  }
  return {
    version: 1,
    seed: 777,
    day: 1,
    tick: 0,
    mode: "mortal",
    paused: false,
    mapWidth: 64,
    mapHeight: 64,
    npcs,
    villages: [
      { id: "village_01", name: "Ashford", x: 10, y: 10, population: 6, stock: mkStock(), foodCapacity: 300 },
      { id: "village_02", name: "Mossreach", x: 40, y: 40, population: 6, stock: mkStock(), foodCapacity: 300 },
      { id: "village_03", name: "Thornwick", x: 20, y: 40, population: 6, stock: mkStock(), foodCapacity: 300 },
    ],
    factions: [
      { id: "faction_01", name: "The Ashen Compact", villageId: "village_01", influence: 60, treasury: 250 },
      { id: "faction_02", name: "Mossreach Guild", villageId: "village_02", influence: 55, treasury: 220 },
      { id: "faction_03", name: "The Free Company", villageId: "village_03", influence: 20, treasury: 80 },
    ],
    events: [],
    nextEventNumber: 1,
  };
}

function makePlayer(
  npcId: string,
  gold = 0,
  inventory: Partial<Record<Resource, number>> = {},
): PlayerState {
  return { npcId, inventory, gold, reputation: {} };
}

function npc(world: WorldState, id: string): NPC {
  const found = world.npcs.find((n) => n.id === id);
  if (!found) throw new Error(`missing npc ${id}`);
  return found;
}

function villageStock(world: WorldState, villageId: string): Record<Resource, number> {
  const found = world.villages.find((v) => v.id === villageId);
  if (!found) throw new Error(`missing village ${villageId}`);
  return found.stock;
}

function factionTreasury(world: WorldState, factionId: string): number {
  const found = world.factions.find((f) => f.id === factionId);
  if (!found) throw new Error(`missing faction ${factionId}`);
  return found.treasury;
}

describe("legacy", () => {
  it("heir is the highest relationship in the dead NPC's village", () => {
    const world = makeWorld();
    npc(world, "npc_0001").alive = false;
    npc(world, "npc_0002").relationships = { npc_0001: 10 };
    npc(world, "npc_0003").relationships = { npc_0001: 40 };
    npc(world, "npc_0004").relationships = { npc_0001: 25 };
    const r = resolveLegacy(world, "npc_0001", makePlayer("npc_0001", 50, { food: 3 }));
    expect(r.heirId).toBe("npc_0003");
    expect(r.newPlayerNpcId).toBe("npc_0003");
  });

  it("heir tie breaks to the lowest id", () => {
    const world = makeWorld();
    npc(world, "npc_0001").alive = false;
    npc(world, "npc_0002").relationships = { npc_0001: 30 };
    npc(world, "npc_0003").relationships = { npc_0001: 30 };
    npc(world, "npc_0004").relationships = { npc_0001: 5 };
    const r = resolveLegacy(world, "npc_0001", makePlayer("npc_0001"));
    expect(r.heirId).toBe("npc_0002");
  });

  it("a dead candidate with the highest relationship is skipped", () => {
    const world = makeWorld();
    npc(world, "npc_0001").alive = false;
    npc(world, "npc_0003").relationships = { npc_0001: 99 };
    npc(world, "npc_0003").alive = false;
    npc(world, "npc_0002").relationships = { npc_0001: 10 };
    const r = resolveLegacy(world, "npc_0001", makePlayer("npc_0001"));
    expect(r.heirId).toBe("npc_0002");
  });

  it("fallback to another village when nobody at home valued the dead NPC", () => {
    const world = makeWorld();
    npc(world, "npc_0001").alive = false;
    npc(world, "npc_0010").relationships = { npc_0001: 15 };
    npc(world, "npc_0014").relationships = { npc_0001: 8 };
    const r = resolveLegacy(world, "npc_0001", makePlayer("npc_0001"));
    expect(r.heirId).toBe("npc_0010");
    expect(r.newPlayerNpcId).toBe("npc_0010");
  });

  it("fallback to the first living NPC by id when nobody valued the dead NPC", () => {
    const world = makeWorld();
    npc(world, "npc_0001").alive = false;
    const r = resolveLegacy(world, "npc_0001", makePlayer("npc_0001"));
    expect(r.heirId).toBeNull();
    expect(r.newPlayerNpcId).toBe("npc_0002");
  });

  it("inheritance is exactly the player's gold and inventory, and the player is not mutated", () => {
    const world = makeWorld();
    npc(world, "npc_0001").alive = false;
    npc(world, "npc_0003").relationships = { npc_0001: 40 };
    const player = makePlayer("npc_0001", 123, { food: 5, gold: 7, wood: 2 });
    const r = resolveLegacy(world, "npc_0001", player);
    expect(r.inheritedGold).toBe(123);
    expect(r.inheritedItems).toEqual({ food: 5, gold: 7, wood: 2 });
    expect(r.heirId).toBe("npc_0003");
    expect(player.npcId).toBe("npc_0001");
    expect(player.gold).toBe(123);
    expect(player.inventory).toEqual({ food: 5, gold: 7, wood: 2 });
    r.inheritedItems.food = 999;
    expect(player.inventory.food).toBe(5);
  });

  it("dead NPC inventory moves to village stock, gold included, treasury untouched", () => {
    const world = makeWorld();
    const dead = npc(world, "npc_0001");
    dead.inventory = { food: 10, gold: 25, wood: 3 };
    settleDeadNpcInventory(world, dead);
    const stock = villageStock(world, "village_01");
    expect(stock.food).toBe(110);
    expect(stock.gold).toBe(25);
    expect(stock.wood).toBe(53);
    expect(factionTreasury(world, "faction_01")).toBe(250);
    expect(dead.inventory).toEqual({});
    settleDeadNpcInventory(world, dead);
    expect(stock.food).toBe(110);
    expect(stock.gold).toBe(25);
    expect(stock.wood).toBe(53);
  });

  it("settle is a no-op for an empty inventory", () => {
    const world = makeWorld();
    const n = npc(world, "npc_0002");
    n.inventory = {};
    settleDeadNpcInventory(world, n);
    const stock = villageStock(world, "village_01");
    expect(stock.food).toBe(100);
    expect(stock.gold).toBe(0);
  });

  it("settle is a no-op (and leaves the inventory) when the village is missing", () => {
    const world = makeWorld();
    const n = npc(world, "npc_0002");
    n.villageId = "village_99";
    n.inventory = { food: 5 };
    settleDeadNpcInventory(world, n);
    expect(n.inventory).toEqual({ food: 5 });
    expect(villageStock(world, "village_01").food).toBe(100);
  });

  it("resolveLegacy with no living NPC returns the dead id", () => {
    const world = makeWorld();
    for (const n of world.npcs) n.alive = false;
    const r = resolveLegacy(world, "npc_0001", makePlayer("npc_0001", 10));
    expect(r.newPlayerNpcId).toBe("npc_0001");
    expect(r.heirId).toBeNull();
    expect(r.inheritedGold).toBe(10);
  });

  it("resolveLegacy is deterministic", () => {
    const world = makeWorld();
    npc(world, "npc_0001").alive = false;
    npc(world, "npc_0003").relationships = { npc_0001: 40 };
    npc(world, "npc_0002").relationships = { npc_0001: 10 };
    const player = makePlayer("npc_0001", 5);
    const a = resolveLegacy(world, "npc_0001", player);
    const b = resolveLegacy(world, "npc_0001", player);
    const c = resolveLegacy(world, "npc_0001", player);
    expect(a).toEqual(b);
    expect(b).toEqual(c);
  });
});
