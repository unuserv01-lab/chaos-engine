import { describe, expect, it } from "vitest";
import { createWorld } from "../src/world/generator/createWorld";
import {
  BELIEF_BASELINES,
  DEFAULT_BELIEF,
  countDeaths,
  countFoodShortages,
  getBelief,
  lastRecordedBelief,
  simulateBeliefs,
  taxPerCitizen,
} from "../src/simulation/beliefs/beliefs";
import type { BeliefProfile } from "../src/simulation/beliefs/beliefs";
import type { WorldEvent } from "../src/core/types";

function pushShortage(world: ReturnType<typeof createWorld>, villageId: string, count: number): void {
  for (let i = 0; i < count; i++) {
    const event: WorldEvent = {
      id: `event_${String(world.nextEventNumber++).padStart(6, "0")}`,
      day: world.day,
      type: "FOOD_SHORTAGE",
      locationId: villageId,
      data: {},
      consequences: [],
    };
    world.events.push(event);
  }
}

describe("beliefs", () => {
  it("returns baselines for a fresh world", () => {
    const world = createWorld(1234);
    expect(getBelief(world, "village_01")).toEqual({ sharing: 55, martial: 40, piety: 50 });
    expect(getBelief(world, "village_02")).toEqual({ sharing: 45, martial: 55, piety: 35 });
    expect(getBelief(world, "village_99")).toEqual(DEFAULT_BELIEF);
    expect(BELIEF_BASELINES.village_01).toEqual({ sharing: 55, martial: 40, piety: 50 });
    expect(BELIEF_BASELINES.village_02).toEqual({ sharing: 45, martial: 55, piety: 35 });
  });

  it("starvation deaths raise sharing, martial and piety", () => {
    const world = createWorld(1234);
    for (let i = 0; i < 5; i++) {
      world.npcs[i].alive = false;
      world.npcs[i].needs.hunger = 99;
    }
    expect(getBelief(world, "village_01")).toEqual({ sharing: 65, martial: 45, piety: 55 });

    world.npcs[5].alive = false;
    world.npcs[5].needs.hunger = 50;
    world.npcs[5].needs.thirst = 99;
    expect(getBelief(world, "village_01")).toEqual({ sharing: 65, martial: 46, piety: 56 });
    expect(countDeaths(world, "village_01")).toEqual({ starvation: 5, dehydration: 1, total: 6 });
  });

  it("taxPerCitizen ranges 0.75..1.25", () => {
    expect(taxPerCitizen({ sharing: 50, martial: 50, piety: 50 })).toBe(1);
    expect(taxPerCitizen({ sharing: 100, martial: 50, piety: 50 })).toBe(1.25);
    expect(taxPerCitizen({ sharing: 0, martial: 50, piety: 50 })).toBe(0.75);
  });

  it("food shortages erode sharing", () => {
    const world = createWorld(1234);
    pushShortage(world, "village_01", 3);
    expect(countFoodShortages(world, "village_01")).toBe(3);
    expect(getBelief(world, "village_01").sharing).toBe(52);

    pushShortage(world, "village_01", 20);
    expect(countFoodShortages(world, "village_01")).toBe(23);
    expect(getBelief(world, "village_01").sharing).toBe(45);
  });

  it("emits BELIEF_SHIFTED on a >= 10 move and does not repeat", () => {
    const world = createWorld(1234);
    for (let i = 0; i < 5; i++) {
      world.npcs[i].alive = false;
      world.npcs[i].needs.hunger = 99;
    }

    const emitted: WorldEvent[] = [];
    simulateBeliefs(world, (e) => emitted.push(e));
    expect(emitted.length).toBe(1);
    expect(emitted[0].type).toBe("BELIEF_SHIFTED");
    expect(emitted[0].locationId).toBe("village_01");
    expect(emitted[0].data).toEqual({ sharing: 65, martial: 45, piety: 55 });
    expect(emitted[0].id).toBe("event_000001");
    expect(emitted[0].day).toBe(1);

    world.events.push(emitted[0]);
    const emitted2: WorldEvent[] = [];
    simulateBeliefs(world, (e) => emitted2.push(e));
    expect(emitted2.length).toBe(0);

    for (let i = 5; i < 10; i++) {
      world.npcs[i].alive = false;
      world.npcs[i].needs.hunger = 99;
    }
    const emitted3: WorldEvent[] = [];
    simulateBeliefs(world, (e) => emitted3.push(e));
    expect(emitted3.length).toBe(1);
    expect(emitted3[0].data).toEqual({ sharing: 75, martial: 50, piety: 60 });
  });

  it("no event for small moves", () => {
    const world = createWorld(1234);
    for (let i = 0; i < 4; i++) {
      world.npcs[i].alive = false;
      world.npcs[i].needs.hunger = 99;
    }
    const emitted: WorldEvent[] = [];
    simulateBeliefs(world, (e) => emitted.push(e));
    expect(emitted.length).toBe(0);
  });

  it("lastRecordedBelief returns null then the recorded profile", () => {
    const world = createWorld(1234);
    expect(lastRecordedBelief(world, "village_01")).toBeNull();

    const event: WorldEvent = {
      id: `event_${String(world.nextEventNumber++).padStart(6, "0")}`,
      day: world.day,
      type: "BELIEF_SHIFTED",
      locationId: "village_01",
      data: { sharing: 70, martial: 45, piety: 55 },
      consequences: ["tax_tolerance_changed"],
    };
    world.events.push(event);

    expect(lastRecordedBelief(world, "village_01")).toEqual({ sharing: 70, martial: 45, piety: 55 });
  });

  it("is deterministic", () => {
    const worldA = createWorld(99);
    const worldB = createWorld(99);

    for (const world of [worldA, worldB]) {
      for (let i = 0; i < 3; i++) {
        world.npcs[i].alive = false;
        world.npcs[i].needs.hunger = 99;
      }
      pushShortage(world, "village_02", 1);
    }

    const emittedA: WorldEvent[] = [];
    const emittedB: WorldEvent[] = [];
    simulateBeliefs(worldA, (e) => emittedA.push(e));
    simulateBeliefs(worldB, (e) => emittedB.push(e));

    expect(worldA).toEqual(worldB);
    expect(emittedA).toEqual(emittedB);
  });
});

/**
 * E5 (Tahap E) — incremental ledger index vs an independent full-scan oracle.
 *
 * The oracle below re-implements the ORIGINAL pre-refactor behaviour with
 * plain full scans (count by looping all events, last shift by scanning
 * backwards). Every test compares the module's incremental answers against
 * it, so any divergence between "fold the tail only" and "scan everything"
 * fails loudly. No randomness: the event mixes are built from fixed patterns.
 */

type TestWorld = ReturnType<typeof createWorld>;

function makeEvent(
  world: TestWorld,
  type: string,
  locationId: string | undefined,
  data: Record<string, string | number | boolean> = {},
): WorldEvent {
  return {
    id: `event_${String(world.nextEventNumber++).padStart(6, "0")}`,
    day: world.day,
    type,
    locationId,
    data,
    consequences: [],
  };
}

/** Independent full-scan oracle for FOOD_SHORTAGE counts (pre-refactor logic). */
function oracleShortages(world: TestWorld, villageId: string): number {
  let count = 0;
  for (const event of world.events) {
    if (event.type === "FOOD_SHORTAGE" && event.locationId === villageId) {
      count += 1;
    }
  }
  return count;
}

/** Independent reverse-scan oracle for the newest BELIEF_SHIFTED (pre-refactor logic). */
function oracleLastBelief(world: TestWorld, villageId: string): BeliefProfile | null {
  const baseline = BELIEF_BASELINES[villageId] ?? DEFAULT_BELIEF;
  const read = (data: Record<string, string | number | boolean>, key: string, fallback: number): number => {
    const value = data[key];
    return typeof value === "number" ? value : fallback;
  };
  for (let i = world.events.length - 1; i >= 0; i -= 1) {
    const event = world.events[i];
    if (event.type !== "BELIEF_SHIFTED" || event.locationId !== villageId) {
      continue;
    }
    return {
      sharing: read(event.data, "sharing", baseline.sharing),
      martial: read(event.data, "martial", baseline.martial),
      piety: read(event.data, "piety", baseline.piety),
    };
  }
  return null;
}

/** Belief profile derived from the oracle counts (frozen formula, re-stated here as the check). */
function oracleBelief(world: TestWorld, villageId: string): BeliefProfile {
  const baseline = BELIEF_BASELINES[villageId] ?? DEFAULT_BELIEF;
  const deaths = countDeaths(world, villageId);
  const shortages = oracleShortages(world, villageId);
  const clamp = (value: number): number => Math.min(100, Math.max(0, Math.round(value)));
  return {
    sharing: clamp(baseline.sharing + Math.min(20, 2 * deaths.starvation) - Math.min(10, shortages)),
    martial: clamp(baseline.martial + Math.min(15, deaths.total)),
    piety: clamp(baseline.piety + Math.min(10, deaths.total)),
  };
}

/** Asserts the module's incremental answers equal the full-scan oracle for both villages. */
function expectMatchesOracle(world: TestWorld): void {
  for (const villageId of ["village_01", "village_02", "village_99"]) {
    expect(countFoodShortages(world, villageId)).toBe(oracleShortages(world, villageId));
    expect(lastRecordedBelief(world, villageId)).toEqual(oracleLastBelief(world, villageId));
    expect(getBelief(world, villageId)).toEqual(oracleBelief(world, villageId));
  }
}

/**
 * Deterministic mixed event batch: shortages for both villages, unrelated
 * event types, events without a location, and BELIEF_SHIFTED records with
 * numeric and (for one in five) non-numeric axis values.
 */
function pushMixedBatch(world: TestWorld, size: number, seedOffset: number): void {
  for (let i = 0; i < size; i += 1) {
    const n = seedOffset + i;
    const kind = n % 7;
    if (kind === 0) {
      world.events.push(makeEvent(world, "FOOD_SHORTAGE", "village_01"));
    } else if (kind === 1) {
      world.events.push(makeEvent(world, "FOOD_SHORTAGE", "village_02"));
    } else if (kind === 2) {
      world.events.push(makeEvent(world, "FOOD_SHORTAGE", undefined));
    } else if (kind === 3) {
      world.events.push(makeEvent(world, "TRADE", "village_01", { amount: n }));
    } else if (kind === 4) {
      const villageId = n % 2 === 0 ? "village_01" : "village_02";
      const data: Record<string, string | number | boolean> =
        n % 5 === 0
          ? { sharing: "banyak", martial: 40 + (n % 30), piety: 30 + (n % 40) }
          : { sharing: 40 + (n % 30), martial: 40 + (n % 30), piety: 30 + (n % 40) };
      world.events.push(makeEvent(world, "BELIEF_SHIFTED", villageId, data));
    } else if (kind === 5) {
      world.events.push(makeEvent(world, "BELIEF_SHIFTED", undefined, { sharing: 90, martial: 90, piety: 90 }));
    } else {
      world.events.push(makeEvent(world, "FAMINE", "village_02"));
    }
  }
}

describe("beliefs — E5 incremental index vs full-scan oracle", () => {
  it("matches the oracle on an empty ledger, then after each append batch (few / many, two villages)", () => {
    const world = createWorld(1234);
    expectMatchesOracle(world);

    for (const size of [1, 4, 5, 50, 500]) {
      pushMixedBatch(world, size, world.events.length);
      expectMatchesOracle(world);
    }
    // One more query pass with no appends in between: repeated reads stay exact.
    expectMatchesOracle(world);
  });

  it("matches the oracle when queries interleave with appends (the daily simulateBeliefs pattern)", () => {
    const world = createWorld(1234);
    for (let round = 0; round < 20; round += 1) {
      pushMixedBatch(world, 3, round * 3);
      // The engine queries beliefs every day; simulate that read pattern.
      expect(countFoodShortages(world, "village_01")).toBe(oracleShortages(world, "village_01"));
      expect(lastRecordedBelief(world, "village_02")).toEqual(oracleLastBelief(world, "village_02"));
      const emitted: WorldEvent[] = [];
      simulateBeliefs(world, (e) => emitted.push(e));
      world.events.push(...emitted);
      expectMatchesOracle(world);
    }
  });

  it("newest BELIEF_SHIFTED wins; non-numeric fields fall back to the village baseline", () => {
    const world = createWorld(1234);
    world.events.push(
      makeEvent(world, "BELIEF_SHIFTED", "village_01", { sharing: 70, martial: 45, piety: 55 }),
    );
    world.events.push(
      makeEvent(world, "BELIEF_SHIFTED", "village_02", { sharing: 30, martial: 60, piety: 20 }),
    );
    world.events.push(
      makeEvent(world, "BELIEF_SHIFTED", "village_01", { sharing: 80, martial: 60, piety: 40 }),
    );
    expect(lastRecordedBelief(world, "village_01")).toEqual({ sharing: 80, martial: 60, piety: 40 });
    expect(lastRecordedBelief(world, "village_02")).toEqual({ sharing: 30, martial: 60, piety: 20 });

    // Non-numeric sharing falls back to the village_01 baseline (55); the
    // numeric axes still come from the event.
    world.events.push(
      makeEvent(world, "BELIEF_SHIFTED", "village_01", { sharing: "tinggi", martial: 61, piety: 41 }),
    );
    expect(lastRecordedBelief(world, "village_01")).toEqual({ sharing: 55, martial: 61, piety: 41 });
    expect(lastRecordedBelief(world, "village_99")).toBeNull();
  });

  it("stays correct when the ledger array is replaced (engine archive swap / fresh array)", () => {
    const world = createWorld(1234);
    pushMixedBatch(world, 60, 0);
    expectMatchesOracle(world);

    // Archive-style: keep only the newest 10 events, as a new array.
    world.events = world.events.slice(-10);
    expectMatchesOracle(world);

    // Save/load-style: a brand-new array with the same contents.
    world.events = [...world.events];
    expectMatchesOracle(world);

    // JSON round-trip: new array, new event objects.
    world.events = JSON.parse(JSON.stringify(world.events)) as WorldEvent[];
    expectMatchesOracle(world);

    // Emptied then refilled.
    world.events = [];
    expectMatchesOracle(world);
    pushMixedBatch(world, 25, 1000);
    expectMatchesOracle(world);
  });

  it("stays correct when the ledger is truncated in place", () => {
    const world = createWorld(1234);
    pushMixedBatch(world, 60, 0);
    expectMatchesOracle(world);

    world.events.length = 20;
    expectMatchesOracle(world);

    world.events.splice(0, 5);
    expectMatchesOracle(world);

    pushMixedBatch(world, 10, 5000);
    expectMatchesOracle(world);

    world.events.length = 0;
    expectMatchesOracle(world);
  });

  it("warm index (queried after every append) and cold index emit identically from simulateBeliefs", () => {
    const worldWarm = createWorld(1234);
    const worldCold = createWorld(1234);
    const emittedWarm: WorldEvent[] = [];
    const emittedCold: WorldEvent[] = [];

    for (let round = 0; round < 12; round += 1) {
      for (const world of [worldWarm, worldCold]) {
        pushMixedBatch(world, 4, round * 4);
        // Starvation deaths accumulate identically on both worlds.
        for (let i = 0; i < round; i += 1) {
          world.npcs[i].alive = false;
          world.npcs[i].needs.hunger = 99;
        }
      }
      // Only the warm world is queried between steps (tail folds).
      expectMatchesOracle(worldWarm);

      const batchWarm: WorldEvent[] = [];
      const batchCold: WorldEvent[] = [];
      simulateBeliefs(worldWarm, (e) => batchWarm.push(e));
      simulateBeliefs(worldCold, (e) => batchCold.push(e));
      expect(batchWarm).toEqual(batchCold);
      emittedWarm.push(...batchWarm);
      emittedCold.push(...batchCold);
      worldWarm.events.push(...batchWarm);
      worldCold.events.push(...batchCold);
    }

    expect(emittedWarm).toEqual(emittedCold);
    expect(worldWarm.events).toEqual(worldCold.events);
    expectMatchesOracle(worldWarm);
    expectMatchesOracle(worldCold);
  });
});