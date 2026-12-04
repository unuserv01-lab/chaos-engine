import { describe, it, expect } from "vitest";
import { createWorld } from "../src/world/generator/createWorld";
import { SeededRandom } from "../src/core/seed";
import { getBiomeAt } from "../src/world/terrain/biomes";
import {
  simulateMigration,
  assessPush,
  isPullVillage,
  hasTiesInVillage,
  chooseDestination,
  PUSH_WINDOW_DAYS,
  MAX_MIGRANTS_PER_VILLAGE_PER_DAY,
  PULL_FOOD_MIN,
} from "../src/simulation/migration/migration";
import { VILLAGE_BIRTH_CAP } from "../src/simulation/lifecycle/lifecycle";
import type { NPC, Village, WorldEvent, WorldState } from "../src/core/types";

const SEED = 731942;

function findVillage(world: WorldState, id: string): Village {
  const v = world.villages.find((village) => village.id === id);
  if (!v) throw new Error(`village ${id} not found`);
  return v;
}

function findNpc(world: WorldState, id: string): NPC {
  const n = world.npcs.find((npc) => npc.id === id);
  if (!n) throw new Error(`npc ${id} not found`);
  return n;
}

function chebyshev(ax: number, ay: number, bx: number, by: number): number {
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by));
}

function runMigration(
  world: WorldState,
  rngSeed = 42,
  options?: { excludeNpcId?: string },
): WorldEvent[] {
  const emitted: WorldEvent[] = [];
  simulateMigration(world, new SeededRandom(rngSeed), (e) => emitted.push(e), options);
  return emitted;
}

describe("migration — famine push", () => {
  it("moves exactly the daily cap when the home village has no food", () => {
    const world = createWorld(SEED);
    const ashford = findVillage(world, "village_01");
    const mossreach = findVillage(world, "village_02");
    ashford.stock.food = 0; // famine; Mossreach starts at food 160 (pull)
    expect(isPullVillage(world, mossreach)).toBe(true);
    const ashfordIds = new Set(
      world.npcs.filter((n) => n.villageId === "village_01").map((n) => n.id),
    );

    const emitted = runMigration(world);

    const started = emitted.filter((e) => e.type === "MIGRATION_STARTED");
    const arrived = emitted.filter((e) => e.type === "MIGRATION_ARRIVED");
    expect(started).toHaveLength(MAX_MIGRANTS_PER_VILLAGE_PER_DAY);
    expect(arrived).toHaveLength(MAX_MIGRANTS_PER_VILLAGE_PER_DAY);
    // The migrated set is exactly the STARTED actors — no more, no fewer
    // (a bare head-count would pass even if a third NPC moved and a native
    // died, so the id sets are compared).
    const movedOut = world.npcs
      .filter((n) => ashfordIds.has(n.id) && n.villageId !== "village_01")
      .map((n) => n.id)
      .sort();
    expect(movedOut).toEqual(started.map((e) => e.actorId).sort());
    // STARTED is always emitted before ARRIVED for the same actor.
    for (const actorId of started.map((e) => e.actorId)) {
      const startedAt = emitted.findIndex(
        (e) => e.type === "MIGRATION_STARTED" && e.actorId === actorId,
      );
      const arrivedAt = emitted.findIndex(
        (e) => e.type === "MIGRATION_ARRIVED" && e.actorId === actorId,
      );
      expect(startedAt).toBeGreaterThan(-1);
      expect(arrivedAt).toBeGreaterThan(startedAt);
    }
    for (const e of started) {
      expect(e.locationId).toBe("village_01");
      expect(e.data["from"]).toBe("village_01");
      expect(e.data["to"]).toBe("village_02");
      expect(e.data["reason"]).toBe("famine");
    }
    for (const e of arrived) {
      expect(e.locationId).toBe("village_02");
      expect(e.data["from"]).toBe("village_01");
      expect(e.data["to"]).toBe("village_02");
    }
    // One STARTED + one ARRIVED per migrant, same actor, paired ids.
    const startedActors = started.map((e) => e.actorId).sort();
    const arrivedActors = arrived.map((e) => e.actorId).sort();
    expect(arrivedActors).toEqual(startedActors);

    const moved = world.npcs.filter((n) => n.villageId === "village_02" && n.alive);
    expect(moved.length).toBe(50 + MAX_MIGRANTS_PER_VILLAGE_PER_DAY);
  });

  it("migrants land near the destination centre, on valid (non-water) tiles", () => {
    const world = createWorld(SEED);
    findVillage(world, "village_01").stock.food = 0;
    const mossreach = findVillage(world, "village_02");
    const before = new Map(world.npcs.map((n) => [n.id, n.villageId]));

    runMigration(world);

    for (const npc of world.npcs) {
      if (before.get(npc.id) !== "village_01") continue;
      if (npc.villageId !== "village_02") continue;
      expect(chebyshev(npc.x, npc.y, mossreach.x, mossreach.y)).toBeLessThanOrEqual(3);
      expect(getBiomeAt(world.seed, npc.x, npc.y)).not.toBe("water");
      expect(npc.x).toBeGreaterThanOrEqual(0);
      expect(npc.x).toBeLessThan(world.mapWidth);
      expect(npc.y).toBeGreaterThanOrEqual(0);
      expect(npc.y).toBeLessThan(world.mapHeight);
    }
  });

  it("migrants keep their faction (faction is identity, not residence)", () => {
    const world = createWorld(SEED);
    findVillage(world, "village_01").stock.food = 0;
    const beforeFactions = new Map(world.npcs.map((n) => [n.id, n.factionId]));

    runMigration(world);

    for (const npc of world.npcs) {
      if (npc.villageId === "village_02" && beforeFactions.get(npc.id) !== undefined) {
        expect(npc.factionId).toBe(beforeFactions.get(npc.id));
      }
    }
    // The first migrant is npc_0001 (faction_03 in Ashford) — still faction_03.
    expect(findNpc(world, "npc_0001").villageId).toBe("village_02");
    expect(findNpc(world, "npc_0001").factionId).toBe("faction_03");
  });
});

describe("migration — shortage push and pull gate", () => {
  it("moves migrants with reason 'shortage' when food is below threshold", () => {
    const world = createWorld(SEED);
    findVillage(world, "village_01").stock.food = 10; // below the 30 threshold
    const emitted = runMigration(world);
    const started = emitted.filter((e) => e.type === "MIGRATION_STARTED");
    expect(started).toHaveLength(MAX_MIGRANTS_PER_VILLAGE_PER_DAY);
    for (const e of started) expect(e.data["reason"]).toBe("shortage");
  });

  it("moves nobody when both villages are prosperous", () => {
    const world = createWorld(SEED);
    // Fresh world: food 160, water 180 in both villages — no push anywhere.
    const emitted = runMigration(world);
    expect(emitted).toHaveLength(0);
    expect(world.npcs.every((n) => n.villageId === "village_01" || n.villageId === "village_02")).toBe(true);
    expect(world.npcs.filter((n) => n.villageId === "village_01")).toHaveLength(50);
  });

  it("moves nobody when the only other village is not a pull village", () => {
    const world = createWorld(SEED);
    findVillage(world, "village_01").stock.food = 0; // famine at home
    const mossreach = findVillage(world, "village_02");
    mossreach.stock.food = 10; // far below PULL_FOOD_MIN
    expect(isPullVillage(world, mossreach)).toBe(false);
    const emitted = runMigration(world);
    expect(emitted).toHaveLength(0);
    expect(world.npcs.filter((n) => n.villageId === "village_01")).toHaveLength(50);
  });

  it("a village at exactly PULL_FOOD_MIN counts as a pull village", () => {
    const world = createWorld(SEED);
    const mossreach = findVillage(world, "village_02");
    mossreach.stock.food = PULL_FOOD_MIN;
    mossreach.stock.water = 30;
    expect(isPullVillage(world, mossreach)).toBe(true);
    mossreach.stock.water = 29;
    expect(isPullVillage(world, mossreach)).toBe(false);
  });
});

describe("migration — destination room (fix saga, 3 Dec 2026)", () => {
  /** Top a village up to `target` living residents by cloning an NPC. */
  function fillVillage(world: WorldState, villageId: string, target: number): void {
    const template = world.npcs.find((n) => n.alive)!;
    let n = world.npcs.filter((x) => x.alive && x.villageId === villageId).length;
    let i = 0;
    while (n < target) {
      i += 1;
      world.npcs.push({
        ...template,
        id: `npc_fill_${villageId}_${i}`,
        name: `Fill ${i}.`,
        villageId,
        alive: true,
      });
      n += 1;
    }
  }

  it("room cap equals the birth cap (one full line, not two)", () => {
    expect(VILLAGE_BIRTH_CAP).toBe(70);
  });

  it("a village at the birth cap is NOT a pull village, however much food it holds", () => {
    const world = createWorld(SEED);
    const mossreach = findVillage(world, "village_02");
    fillVillage(world, "village_02", VILLAGE_BIRTH_CAP);
    expect(isPullVillage(world, mossreach)).toBe(false);
  });

  it("a village one below the birth cap IS a pull village", () => {
    const world = createWorld(SEED);
    const mossreach = findVillage(world, "village_02");
    fillVillage(world, "village_02", VILLAGE_BIRTH_CAP - 1);
    expect(isPullVillage(world, mossreach)).toBe(true);
  });

  it("chooseDestination returns null when the only other village is full", () => {
    const world = createWorld(SEED);
    fillVillage(world, "village_02", VILLAGE_BIRTH_CAP);
    const rng = new SeededRandom(7);
    expect(
      chooseDestination(world, rng, findNpc(world, "npc_0001"), findVillage(world, "village_01")),
    ).toBeNull();
  });

  it("moves nobody when home is in famine but the destination is full", () => {
    const world = createWorld(SEED);
    findVillage(world, "village_01").stock.food = 0; // famine push
    fillVillage(world, "village_02", VILLAGE_BIRTH_CAP); // full: no room
    const emitted = runMigration(world);
    expect(emitted).toHaveLength(0);
    expect(world.npcs.filter((n) => n.villageId === "village_01")).toHaveLength(50);
  });
});

describe("migration — recent-event push and lookback", () => {
  it("a FOOD_SHORTAGE event 5 days ago still pushes even after recovery", () => {
    const world = createWorld(SEED);
    world.day = 20;
    // Food recovered to 200, so only the event can push.
    findVillage(world, "village_01").stock.food = 200;
    world.events.push({
      id: "event_test_shortage",
      day: 15,
      type: "FOOD_SHORTAGE",
      locationId: "village_01",
      data: { resource: "food", stock: 10 },
      consequences: ["prices_rise"],
    });
    const emitted = runMigration(world);
    const started = emitted.filter((e) => e.type === "MIGRATION_STARTED");
    expect(started).toHaveLength(MAX_MIGRANTS_PER_VILLAGE_PER_DAY);
    for (const e of started) expect(e.data["reason"]).toBe("shortage");
  });

  it("a FOOD_SHORTAGE event older than the lookback does not push", () => {
    const world = createWorld(SEED);
    world.day = 20;
    findVillage(world, "village_01").stock.food = 200;
    world.events.push({
      id: "event_test_old_shortage",
      day: 20 - PUSH_WINDOW_DAYS - 1, // 9: outside the 10-day lookback
      type: "FOOD_SHORTAGE",
      locationId: "village_01",
      data: { resource: "food", stock: 10 },
      consequences: ["prices_rise"],
    });
    const emitted = runMigration(world);
    expect(emitted).toHaveLength(0);
  });
});

describe("migration — hostile push", () => {
  it("moves NPCs out when their faction is hostile to a faction sharing their village", () => {
    const world = createWorld(SEED);
    // faction_01 and faction_03 both live in Ashford; make them hostile.
    world.events.push({
      id: "event_test_hostile",
      day: 1,
      type: "RELATION_CHANGED",
      actorId: "faction_01",
      targetId: "faction_03",
      data: { kind: "hostile" },
      consequences: [],
    });
    // Healthy stocks everywhere, so only hostility can push.
    const emitted = runMigration(world);
    const started = emitted.filter((e) => e.type === "MIGRATION_STARTED");
    expect(started).toHaveLength(MAX_MIGRANTS_PER_VILLAGE_PER_DAY);
    for (const e of started) expect(e.data["reason"]).toBe("hostile");
    // First two in array order: npc_0001 (faction_03) and npc_0002 (faction_01).
    expect(findNpc(world, "npc_0001").villageId).toBe("village_02");
    expect(findNpc(world, "npc_0002").villageId).toBe("village_02");
  });

  it("assessPush reports hostile only for NPCs whose faction has a hostile neighbour", () => {
    const world = createWorld(SEED);
    world.events.push({
      id: "event_test_hostile",
      day: 1,
      type: "RELATION_CHANGED",
      actorId: "faction_01",
      targetId: "faction_03",
      data: { kind: "hostile" },
      consequences: [],
    });
    const ashford = findVillage(world, "village_01");
    // npc_0051 lives in Mossreach (faction_02) — no hostile neighbour there.
    expect(assessPush(world, ashford, findNpc(world, "npc_0002")).reason).toBe("hostile");
    const mossreach = findVillage(world, "village_02");
    expect(assessPush(world, mossreach, findNpc(world, "npc_0051")).pushed).toBe(false);
  });
});

describe("migration — ties preference", () => {
  it("prefers a pull village where the NPC has a positive tie", () => {
    const world = createWorld(SEED);
    // Add a third pull village and move one NPC there as the tie target.
    const testford: Village = {
      id: "village_03",
      name: "Testford",
      x: 32,
      y: 32,
      population: 1,
      stock: {
        food: 200, wood: 100, stone: 70, iron: 35,
        water: 100, gold: 90, tools: 25, medicine: 12,
      },
      foodCapacity: 300,
    };
    world.villages.push(testford);
    const tieTarget = findNpc(world, "npc_0051");
    tieTarget.villageId = "village_03";
    tieTarget.x = 32;
    tieTarget.y = 32;
    // npc_0001 (first candidate) has a positive tie to the Testford resident.
    findNpc(world, "npc_0001").relationships["npc_0051"] = 40;
    expect(hasTiesInVillage(findNpc(world, "npc_0001"), world, "village_03")).toBe(true);
    expect(hasTiesInVillage(findNpc(world, "npc_0001"), world, "village_02")).toBe(false);

    findVillage(world, "village_01").stock.food = 0; // famine push
    const emitted = runMigration(world);

    expect(findNpc(world, "npc_0001").villageId).toBe("village_03");
    const started = emitted.filter((e) => e.type === "MIGRATION_STARTED");
    expect(started.find((e) => e.actorId === "npc_0001")?.data["to"]).toBe("village_03");
    // The tie is a preference, not a gate: the other migrant may go anywhere pull.
    expect(started).toHaveLength(MAX_MIGRANTS_PER_VILLAGE_PER_DAY);
  });

  it("chooseDestination returns null when no village qualifies as pull", () => {
    const world = createWorld(SEED);
    findVillage(world, "village_02").stock.food = 0;
    const rng = new SeededRandom(7);
    expect(
      chooseDestination(world, rng, findNpc(world, "npc_0001"), findVillage(world, "village_01")),
    ).toBeNull();
  });
});

describe("migration — exclusion, death, determinism", () => {
  it("excludeNpcId skips the player NPC; the cap then takes the next NPCs", () => {
    const world = createWorld(SEED);
    findVillage(world, "village_01").stock.food = 0;
    const emitted = runMigration(world, 42, { excludeNpcId: "npc_0001" });
    expect(findNpc(world, "npc_0001").villageId).toBe("village_01");
    const started = emitted.filter((e) => e.type === "MIGRATION_STARTED");
    expect(started).toHaveLength(MAX_MIGRANTS_PER_VILLAGE_PER_DAY);
    expect(started.map((e) => e.actorId)).toEqual(["npc_0002", "npc_0003"]);
  });

  it("dead NPCs never migrate", () => {
    const world = createWorld(SEED);
    findVillage(world, "village_01").stock.food = 0;
    const ashfordIds = new Set(
      world.npcs.filter((n) => n.villageId === "village_01").map((n) => n.id),
    );
    for (let i = 0; i < 5; i++) {
      const npc = world.npcs[i];
      if (npc) npc.alive = false;
    }
    runMigration(world);
    for (let i = 0; i < 5; i++) {
      const npc = world.npcs[i];
      if (npc) expect(npc.villageId).toBe("village_01");
    }
    // The cap still moves 2 living NPCs out of Ashford.
    const movedOut = world.npcs.filter(
      (n) => n.alive && ashfordIds.has(n.id) && n.villageId !== "village_01",
    );
    expect(movedOut).toHaveLength(MAX_MIGRANTS_PER_VILLAGE_PER_DAY);
  });

  it("is fully deterministic: same seed + same world = same migration", () => {
    const build = (): WorldState => {
      const w = createWorld(SEED);
      findVillage(w, "village_01").stock.food = 0;
      w.events.push({
        id: "event_test_hostile",
        day: 1,
        type: "RELATION_CHANGED",
        actorId: "faction_01",
        targetId: "faction_03",
        data: { kind: "hostile" },
        consequences: [],
      });
      return w;
    };
    const worldA = build();
    const worldB = build();
    const emittedA = runMigration(worldA, 99);
    const emittedB = runMigration(worldB, 99);

    expect(emittedA).toEqual(emittedB);
    expect(worldA.nextEventNumber).toBe(worldB.nextEventNumber);
    for (let i = 0; i < worldA.npcs.length; i++) {
      const a = worldA.npcs[i];
      const b = worldB.npcs[i];
      if (!a || !b) throw new Error("npc missing");
      expect([a.villageId, a.x, a.y, a.factionId]).toEqual([b.villageId, b.x, b.y, b.factionId]);
    }
  });

  it("running migration over consecutive famine days drains at most the cap per day", () => {
    const world = createWorld(SEED);
    findVillage(world, "village_01").stock.food = 0;
    // Mossreach stays a pull village (food 160); each day 2 more leave.
    const allEmitted: WorldEvent[] = [];
    const startEventNumber = world.nextEventNumber;
    for (let day = 0; day < 3; day++) {
      const emitted = runMigration(world, 42 + day);
      expect(emitted.filter((e) => e.type === "MIGRATION_STARTED")).toHaveLength(
        MAX_MIGRANTS_PER_VILLAGE_PER_DAY,
      );
      allEmitted.push(...emitted);
    }
    expect(world.npcs.filter((n) => n.villageId === "village_01")).toHaveLength(50 - 6);
    expect(world.npcs.filter((n) => n.villageId === "village_02")).toHaveLength(50 + 6);
    // Every emitted event has a unique id, and the counter advanced by
    // exactly 2 events per migrant (STARTED + ARRIVED).
    const ids = allEmitted.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(world.nextEventNumber).toBe(startEventNumber + 6 * 2);
  });

  it("moves fewer than the cap when fewer NPCs are pushed", () => {
    const world = createWorld(SEED);
    findVillage(world, "village_01").stock.food = 0;
    // Only one living NPC left in Ashford — the cap is a maximum, not a quota.
    for (const npc of world.npcs) {
      if (npc.villageId === "village_01" && npc.id !== "npc_0001") npc.alive = false;
    }
    const emitted = runMigration(world);
    expect(emitted.filter((e) => e.type === "MIGRATION_STARTED")).toHaveLength(1);
    expect(emitted.filter((e) => e.type === "MIGRATION_ARRIVED")).toHaveLength(1);
    expect(findNpc(world, "npc_0001").villageId).toBe("village_02");
  });
});

describe("migration — lookback boundary and same-day events", () => {
  function worldWithShortageEvent(day: number, eventDay: number): WorldState {
    const world = createWorld(SEED);
    world.day = day;
    // Food recovered, so only the event can push.
    findVillage(world, "village_01").stock.food = 200;
    world.events.push({
      id: "event_test_shortage_boundary",
      day: eventDay,
      type: "FOOD_SHORTAGE",
      locationId: "village_01",
      data: { resource: "food", stock: 10 },
      consequences: ["prices_rise"],
    });
    return world;
  }

  it("an event 9 days old still pushes (day 11 of 20)", () => {
    const world = worldWithShortageEvent(20, 11);
    const emitted = runMigration(world);
    expect(emitted.filter((e) => e.type === "MIGRATION_STARTED")).toHaveLength(
      MAX_MIGRANTS_PER_VILLAGE_PER_DAY,
    );
  });

  it("an event exactly 10 days old does NOT push (day 10 of 20)", () => {
    // Boundary convention (same as the economy's lastEventDay): strictly
    // within the last 10 days, i.e. event day > world.day - 10.
    const world = worldWithShortageEvent(20, 10);
    expect(runMigration(world)).toHaveLength(0);
  });

  it("an event dated today and already in the ledger DOES push", () => {
    // Only events emitted earlier in the same stepDay call are invisible
    // (they are not in world.events yet); an event already in the ledger
    // counts even when dated today.
    const world = worldWithShortageEvent(20, 20);
    const emitted = runMigration(world);
    expect(emitted.filter((e) => e.type === "MIGRATION_STARTED")).toHaveLength(
      MAX_MIGRANTS_PER_VILLAGE_PER_DAY,
    );
  });
});

describe("migration — hostile push needs a co-resident hostile NPC", () => {
  it("no push when the hostile faction has no living member left in the village", () => {
    const world = createWorld(SEED);
    world.events.push({
      id: "event_test_hostile",
      day: 1,
      type: "RELATION_CHANGED",
      actorId: "faction_01",
      targetId: "faction_03",
      data: { kind: "hostile" },
      consequences: [],
    });
    // Move every faction_03 NPC (npc_0001, npc_0011, npc_0021, npc_0031,
    // npc_0041) out of Ashford: the faction home is still Ashford, but
    // no hostile NPC shares the village any more.
    for (const npc of world.npcs) {
      if (npc.factionId === "faction_03") {
        npc.villageId = "village_02";
        npc.x = 47;
        npc.y = 43;
      }
    }
    expect(runMigration(world)).toHaveLength(0);
  });
});

describe("migration — single evaluation per NPC per call", () => {
  it("a migrant is not re-evaluated as a resident of its new village the same day", () => {
    const world = createWorld(SEED);
    world.day = 20;
    // Third village: pull destination for everyone.
    const testford: Village = {
      id: "village_03",
      name: "Testford",
      x: 32,
      y: 32,
      population: 0,
      stock: {
        food: 200, wood: 100, stone: 70, iron: 35,
        water: 100, gold: 90, tools: 25, medicine: 12,
      },
      foodCapacity: 300,
    };
    world.villages.push(testford);
    // Ashford famine (push) + Mossreach pushed by a recent FAMINE event
    // even though its stock recovered.
    findVillage(world, "village_01").stock.food = 0;
    findVillage(world, "village_02").stock.food = 200;
    world.events.push({
      id: "event_test_mossreach_famine",
      day: 15,
      type: "FAMINE",
      locationId: "village_02",
      data: { resource: "food", stock: 0 },
      consequences: [],
    });
    // npc_0001 has a tie to a Mossreach resident, so it deterministically
    // migrates Ashford -> Mossreach — and must NOT continue to Testford.
    findNpc(world, "npc_0001").relationships["npc_0051"] = 40;

    const emitted = runMigration(world);
    const started = emitted.filter((e) => e.type === "MIGRATION_STARTED");
    expect(findNpc(world, "npc_0001").villageId).toBe("village_02");
    expect(started.filter((e) => e.actorId === "npc_0001")).toHaveLength(1);
    // 2 leave Ashford (cap) + 2 leave Mossreach (cap, to Testford).
    expect(started).toHaveLength(4);
    expect(started.filter((e) => e.data["from"] === "village_01")).toHaveLength(2);
    expect(started.filter((e) => e.data["from"] === "village_02")).toHaveLength(2);
  });
});

describe("migration — arrival fallback when scatter exhausts", () => {
  it("falls back to the deterministic row-major scan when every scatter lands on water", () => {
    const world = createWorld(SEED);
    // Village at (6,0): water sits at offset (+3, 0) from the centre, and
    // the row-major fallback scan finds (-3, 0) -> (3, 0) first.
    const shore: Village = {
      id: "village_03",
      name: "Shoreford",
      x: 6,
      y: 0,
      population: 0,
      stock: {
        food: 200, wood: 100, stone: 70, iron: 35,
        water: 100, gold: 90, tools: 25, medicine: 12,
      },
      foodCapacity: 300,
    };
    world.villages.push(shore);
    findVillage(world, "village_01").stock.food = 0;
    // Stub rng: scatter always returns offset (+3, 0) — water — so all 8
    // attempts fail; pick always returns the Shoreford village.
    let calls = 0;
    const stubRng = {
      next: () => 0.5,
      int: (_min: number, _max: number) => {
        calls += 1;
        return calls % 2 === 1 ? 3 : 0;
      },
      pick: <T>(items: readonly T[]): T => {
        const found = (items as readonly { id?: string }[]).find((v) => v.id === "village_03");
        return (found ?? items[0]) as T;
      },
    } as unknown as SeededRandom;
    const emitted: WorldEvent[] = [];
    simulateMigration(world, stubRng, (e) => emitted.push(e));

    expect(emitted.filter((e) => e.type === "MIGRATION_STARTED")).toHaveLength(2);
    for (const npc of world.npcs) {
      if (npc.villageId !== "village_03") continue;
      expect([npc.x, npc.y]).toEqual([3, 0]);
      expect(getBiomeAt(world.seed, npc.x, npc.y)).not.toBe("water");
    }
  });
});

describe("migration — ties and exclusion edge cases", () => {
  it("a positive self-relationship is not a tie to any village", () => {
    const world = createWorld(SEED);
    const npc = findNpc(world, "npc_0001");
    npc.relationships["npc_0001"] = 50;
    expect(hasTiesInVillage(npc, world, "village_01")).toBe(false);
    expect(hasTiesInVillage(npc, world, "village_02")).toBe(false);
  });

  it("excludeNpcId on a non-first NPC still lets the cap fill from the front", () => {
    const world = createWorld(SEED);
    findVillage(world, "village_01").stock.food = 0;
    const emitted = runMigration(world, 42, { excludeNpcId: "npc_0003" });
    const started = emitted.filter((e) => e.type === "MIGRATION_STARTED");
    expect(started).toHaveLength(MAX_MIGRANTS_PER_VILLAGE_PER_DAY);
    expect(started.map((e) => e.actorId)).toEqual(["npc_0001", "npc_0002"]);
    expect(findNpc(world, "npc_0003").villageId).toBe("village_01");
  });
});
