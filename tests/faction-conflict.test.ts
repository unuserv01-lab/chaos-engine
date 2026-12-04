import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { NPC, Profession, WorldEvent, WorldState } from "../src/core/types";
import { SeededRandom } from "../src/core/seed";
import {
  isHostilePair,
  lastRaidDay,
  raidPower,
  simulateFactionConflict,
} from "../src/simulation/conflict/factionConflict";

function makeNpc(
  id: string,
  factionId: string,
  villageId: string,
  profession: Profession,
  health = 100,
): NPC {
  return {
    id,
    name: `Test ${id}`,
    age: 30,
    x: 10,
    y: 10,
    factionId,
    villageId,
    profession,
    needs: { hunger: 0, thirst: 0, health, safety: 100 },
    inventory: {},
    relationships: {},
    memories: [],
    alive: true,
  };
}

function makeWorld(): WorldState {
  const professions: Profession[] = [
    "guard",
    "hunter",
    "farmer",
    "merchant",
    "miner",
    "craftsman",
  ];
  const stock = {
    food: 100,
    wood: 50,
    stone: 50,
    iron: 20,
    water: 100,
    gold: 0,
    tools: 10,
    medicine: 5,
  };
  const npcs: NPC[] = [];
  for (let i = 0; i < 18; i += 1) {
    const n = i + 1;
    const id = `npc_${String(n).padStart(4, "0")}`;
    const profession = professions[i % professions.length];
    if (n <= 6) {
      npcs.push(makeNpc(id, "faction_01", "village_01", profession));
    } else if (n <= 12) {
      npcs.push(makeNpc(id, "faction_02", "village_02", profession));
    } else {
      npcs.push(makeNpc(id, "faction_03", "village_03", profession));
    }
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
    nextEventNumber: 1,
    events: [],
    villages: [
      {
        id: "village_01",
        name: "Ashford",
        x: 10,
        y: 10,
        stock: { ...stock },
        foodCapacity: 300,
        population: 6,
      },
      {
        id: "village_02",
        name: "Mossreach",
        x: 40,
        y: 40,
        stock: { ...stock },
        foodCapacity: 300,
        population: 6,
      },
      {
        id: "village_03",
        name: "Thornwick",
        x: 20,
        y: 40,
        stock: { ...stock },
        foodCapacity: 300,
        population: 6,
      },
    ],
    factions: [
      {
        id: "faction_01",
        name: "The Ashen Compact",
        villageId: "village_01",
        influence: 60,
        treasury: 250,
      },
      {
        id: "faction_02",
        name: "Mossreach Guild",
        villageId: "village_02",
        influence: 55,
        treasury: 220,
      },
      {
        id: "faction_03",
        name: "The Free Company",
        villageId: "village_03",
        influence: 20,
        treasury: 80,
      },
    ],
    npcs,
  };
}

function declareHostile(world: WorldState, a: string, b: string): void {
  world.events.push({
    id: `event_${String(world.nextEventNumber++).padStart(6, "0")}`,
    day: world.day,
    type: "RELATION_CHANGED",
    actorId: a,
    targetId: b,
    data: { kind: "hostile", score: -50 },
    consequences: ["trade_suspended"],
  });
}

function declareTreaty(world: WorldState, a: string, b: string): void {
  world.events.push({
    id: `event_${String(world.nextEventNumber++).padStart(6, "0")}`,
    day: world.day,
    type: "TREATY_SIGNED",
    actorId: a,
    targetId: b,
    data: { kind: "allied", score: 60 },
    consequences: ["alliance_formed"],
  });
}

function pushRaid(
  world: WorldState,
  attackerFactionId: string,
  defenderVillageId: string,
  day: number,
): void {
  world.events.push({
    id: `event_${String(world.nextEventNumber++).padStart(6, "0")}`,
    day,
    type: "RAID",
    actorId: attackerFactionId,
    locationId: defenderVillageId,
    data: { attackerFactionId, defenderVillageId, deaths: 1, loot: 5 },
    consequences: ["raid"],
  });
}

function runDay(world: WorldState, seed: number): WorldEvent[] {
  const emitted: WorldEvent[] = [];
  simulateFactionConflict(world, new SeededRandom(seed), (e) => emitted.push(e));
  for (const e of emitted) {
    world.events.push(e);
  }
  world.day += 1;
  return emitted;
}

function livingInVillage(world: WorldState, villageId: string): number {
  return world.npcs.filter((n) => n.alive && n.villageId === villageId).length;
}

function killNpc(world: WorldState, id: string): void {
  const npc = world.npcs.find((n) => n.id === id);
  if (npc) {
    npc.alive = false;
  }
}

function raids(events: WorldEvent[]): WorldEvent[] {
  return events.filter((e) => e.type === "RAID");
}

function deaths(events: WorldEvent[]): WorldEvent[] {
  return events.filter((e) => e.type === "NPC_DIED");
}

describe("faction-conflict", () => {
  it("raidPower: base + profession + weapon bonuses", () => {
    const farmer = makeNpc("npc_x", "faction_01", "village_01", "farmer");
    expect(raidPower(farmer)).toBe(10);

    const guard = makeNpc("npc_x", "faction_01", "village_01", "guard");
    expect(raidPower(guard)).toBe(15);

    const hunter = makeNpc("npc_x", "faction_01", "village_01", "hunter");
    expect(raidPower(hunter)).toBe(13);

    const guardIron = {
      ...makeNpc("npc_x", "faction_01", "village_01", "guard"),
      equipment: { weapon: "iron sword" },
    };
    expect(raidPower(guardIron)).toBe(19);

    const farmerWooden = {
      ...makeNpc("npc_x", "faction_01", "village_01", "farmer"),
      equipment: { weapon: "wooden sword" },
    };
    expect(raidPower(farmerWooden)).toBe(12);

    const hunterSteel = {
      ...makeNpc("npc_x", "faction_01", "village_01", "hunter"),
      equipment: { weapon: "steel sword" },
    };
    expect(raidPower(hunterSteel)).toBe(19);

    const guardSpoon = {
      ...makeNpc("npc_x", "faction_01", "village_01", "guard"),
      equipment: { weapon: "rusty spoon" },
    };
    expect(raidPower(guardSpoon)).toBe(15);

    const guardUndefined = {
      ...makeNpc("npc_x", "faction_01", "village_01", "guard"),
      equipment: undefined,
    };
    expect(raidPower(guardUndefined)).toBe(15);
  });

  it("isHostilePair / lastRaidDay read the ledger", () => {
    const world = makeWorld();
    expect(isHostilePair(world, "faction_01", "faction_02")).toBe(false);
    expect(lastRaidDay(world, "faction_01", "village_02")).toBeNull();

    declareHostile(world, "faction_01", "faction_02");
    expect(isHostilePair(world, "faction_01", "faction_02")).toBe(true);

    pushRaid(world, "faction_01", "village_02", 5);
    expect(lastRaidDay(world, "faction_01", "village_02")).toBe(5);
    expect(lastRaidDay(world, "faction_02", "village_01")).toBeNull();
  });

  it("raid triggers when hostile + cooldown elapsed + minimums met", () => {
    const world = makeWorld();
    declareHostile(world, "faction_01", "faction_02");

    const emitted = runDay(world, 42);
    const raidEvents = raids(emitted);
    expect(raidEvents).toHaveLength(1);

    const raid = raidEvents[0];
    expect(raid.data.attackerFactionId).toBe("faction_01");
    expect(raid.data.defenderVillageId).toBe("village_02");
    expect(raid.data.deaths).toBe(0);
    expect(raid.data.loot).toBe(0);

    const topDefender = world.npcs.find((n) => n.id === "npc_0007");
    expect(topDefender).toBeDefined();
    expect(topDefender?.needs.health).toBeLessThan(100);

    expect(world.villages[1].stock.food).toBe(100);
    expect(world.villages[0].stock.food).toBe(100);
  });

  it("no raid when at peace", () => {
    const world = makeWorld();
    const emitted = runDay(world, 42);
    expect(raids(emitted)).toHaveLength(0);
    expect(deaths(emitted)).toHaveLength(0);
  });

  it("no raid when a treaty is signed", () => {
    const world = makeWorld();
    declareTreaty(world, "faction_01", "faction_02");
    const emitted = runDay(world, 42);
    expect(raids(emitted)).toHaveLength(0);
  });

  it("no raid during the cooldown, raid allowed after it", () => {
    const world = makeWorld();
    declareHostile(world, "faction_01", "faction_02");
    pushRaid(world, "faction_01", "village_02", 1);
    pushRaid(world, "faction_02", "village_01", 1);
    world.day = 10;
    expect(raids(runDay(world, 42))).toHaveLength(0);

    world.day = 32;
    expect(raids(runDay(world, 42))).toHaveLength(1);
  });

  it("no raid when the attacking faction has too few living adults", () => {
    const world = makeWorld();
    declareHostile(world, "faction_01", "faction_02");
    killNpc(world, "npc_0001");
    killNpc(world, "npc_0002");
    killNpc(world, "npc_0003");
    killNpc(world, "npc_0004");
    pushRaid(world, "faction_02", "village_01", world.day);

    expect(raids(runDay(world, 42))).toHaveLength(0);
  });

  it("no raid when the target village has too few living NPCs", () => {
    const world = makeWorld();
    declareHostile(world, "faction_01", "faction_02");
    killNpc(world, "npc_0007");
    killNpc(world, "npc_0008");
    pushRaid(world, "faction_02", "village_01", world.day);

    expect(raids(runDay(world, 42))).toHaveLength(0);
  });

  it("at most 1 raid per day even with two hostile pairs", () => {
    const world = makeWorld();
    declareHostile(world, "faction_01", "faction_02");
    declareHostile(world, "faction_01", "faction_03");

    const emitted = runDay(world, 42);
    const raidEvents = raids(emitted);
    expect(raidEvents).toHaveLength(1);
    expect(raidEvents[0].data.attackerFactionId).toBe("faction_01");
    expect(raidEvents[0].data.defenderVillageId).toBe("village_02");
  });

  it("loot only when a defender died, capped at 10", () => {
    const worldA = makeWorld();
    declareHostile(worldA, "faction_01", "faction_02");
    for (const id of ["npc_0007", "npc_0008", "npc_0009"]) {
      const npc = worldA.npcs.find((n) => n.id === id);
      if (npc) {
        npc.needs.health = 1;
      }
    }
    worldA.villages[1].stock.food = 50;
    const emittedA = runDay(worldA, 42);
    const raidA = raids(emittedA)[0];
    expect(raidA).toBeDefined();
    expect(raidA.data.deaths as number).toBeGreaterThanOrEqual(1);
    expect(raidA.data.loot).toBe(10);
    expect(worldA.villages[1].stock.food).toBe(40);
    expect(worldA.villages[0].stock.food).toBe(110);

    const worldB = makeWorld();
    declareHostile(worldB, "faction_01", "faction_02");
    for (const id of ["npc_0007", "npc_0008", "npc_0009"]) {
      const npc = worldB.npcs.find((n) => n.id === id);
      if (npc) {
        npc.needs.health = 1;
      }
    }
    worldB.villages[1].stock.food = 4;
    const emittedB = runDay(worldB, 42);
    const raidB = raids(emittedB)[0];
    expect(raidB).toBeDefined();
    expect(raidB.data.loot).toBe(4);
    expect(worldB.villages[1].stock.food).toBe(0);
    expect(worldB.villages[0].stock.food).toBe(104);

    const worldC = makeWorld();
    declareHostile(worldC, "faction_01", "faction_02");
    const emittedC = runDay(worldC, 42);
    const raidC = raids(emittedC)[0];
    expect(raidC).toBeDefined();
    expect(raidC.data.loot).toBe(0);
    expect(worldC.villages[1].stock.food).toBe(100);
    expect(worldC.villages[0].stock.food).toBe(100);
  });

  it("a raid never drops a village below 2 living NPCs", () => {
    const world = makeWorld();
    declareHostile(world, "faction_01", "faction_02");
    killNpc(world, "npc_0012");
    for (const id of ["npc_0007", "npc_0008", "npc_0009"]) {
      const npc = world.npcs.find((n) => n.id === id);
      if (npc) {
        npc.needs.health = 1;
      }
    }
    const emitted = runDay(world, 42);
    expect(livingInVillage(world, "village_02")).toBe(2);
    const raid = raids(emitted)[0];
    expect(raid).toBeDefined();
    expect(raid.data.deaths).toBe(3);
  });

  it("determinism: same seed + same world => identical raid outcome", () => {
    const worldA = makeWorld();
    declareHostile(worldA, "faction_01", "faction_02");
    const npcA = worldA.npcs.find((n) => n.id === "npc_0007");
    if (npcA) {
      npcA.needs.health = 1;
    }
    worldA.villages[1].stock.food = 50;

    const worldB = makeWorld();
    declareHostile(worldB, "faction_01", "faction_02");
    const npcB = worldB.npcs.find((n) => n.id === "npc_0007");
    if (npcB) {
      npcB.needs.health = 1;
    }
    worldB.villages[1].stock.food = 50;

    const emittedA = runDay(worldA, 99);
    const emittedB = runDay(worldB, 99);

    expect(JSON.stringify(emittedA)).toBe(JSON.stringify(emittedB));
    expect(worldA.npcs.map((n) => n.needs.health)).toEqual(
      worldB.npcs.map((n) => n.needs.health),
    );
    expect(worldA.npcs.map((n) => n.alive)).toEqual(
      worldB.npcs.map((n) => n.alive),
    );
    expect(worldA.villages.map((v) => v.stock.food)).toEqual(
      worldB.villages.map((v) => v.stock.food),
    );
  });

  it("static check: no Math.random / Date.now / combat import in the new modules", () => {
    const conflictPath = fileURLToPath(
      new URL("../src/simulation/conflict/factionConflict.ts", import.meta.url),
    );
    const legacyPath = fileURLToPath(
      new URL("../src/simulation/legacy/legacy.ts", import.meta.url),
    );
    const conflictSrc = readFileSync(conflictPath, "utf-8");
    const legacySrc = readFileSync(legacyPath, "utf-8");
    for (const src of [conflictSrc, legacySrc]) {
      expect(src).not.toContain("Math.random");
      expect(src).not.toContain("Date.now");
    }
    expect(conflictSrc).not.toContain("simulation/combat");
  });
});