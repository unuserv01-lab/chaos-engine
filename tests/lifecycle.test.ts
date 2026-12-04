import { describe, it, expect } from "vitest";
import { createWorld } from "../src/world/generator/createWorld";
import { SeededRandom } from "../src/core/seed";
import {
  simulateLifecycle,
  isYearBoundary,
  oldAgeDeathChance,
  nextNpcId,
  ADULT_AGE,
  BIRTH_FOOD_THRESHOLD,
  VILLAGE_BIRTH_CAP,
} from "../src/simulation/lifecycle/lifecycle";
import type { NPC, WorldEvent, WorldState } from "../src/core/types";

const SEED = 731942;

/** Runs simulateLifecycle once, collecting emitted events. */
function run(
  world: WorldState,
  rng: SeededRandom,
): WorldEvent[] {
  const emitted: WorldEvent[] = [];
  simulateLifecycle(world, rng, (event) => emitted.push(event));
  return emitted;
}

/** Deterministic rng stub: next() always returns `value`, int() the min, pick() the first item. */
function stubRng(value: number): SeededRandom {
  return {
    next: () => value,
    int: (min: number, _max: number) => min,
    pick: <T>(items: readonly T[]): T => items[0],
  } as unknown as SeededRandom;
}

/** First `count` living adults of a village, in array order. */
function adultsOf(world: WorldState, villageId: string, count: number): NPC[] {
  return world.npcs
    .filter((n) => n.alive && n.villageId === villageId && n.age >= ADULT_AGE)
    .slice(0, count);
}

/** Makes two NPCs mutual FRIENDs (relation >= 50 both ways). */
function befriend(a: NPC, b: NPC, value = 60): void {
  a.relationships[b.id] = value;
  b.relationships[a.id] = value;
}

/** Pushes a plain adult NPC (used to fill a village up to the birth cap). */
function addNpc(world: WorldState, id: string, villageId: string): void {
  world.npcs.push({
    id,
    name: `Extra ${id}`,
    age: 30,
    x: 17,
    y: 19,
    villageId,
    factionId: "faction_01",
    profession: "farmer",
    needs: { hunger: 0, thirst: 0, health: 100, safety: 100 },
    inventory: {},
    relationships: {},
    memories: [],
    alive: true,
  });
}

function countAlive(world: WorldState, villageId: string): number {
  return world.npcs.filter((n) => n.alive && n.villageId === villageId).length;
}

describe("lifecycle — aging", () => {
  it("isYearBoundary: days 121/241 are boundaries, day 1 and 120 are not", () => {
    expect(isYearBoundary(1)).toBe(false);
    expect(isYearBoundary(120)).toBe(false);
    expect(isYearBoundary(121)).toBe(true);
    expect(isYearBoundary(241)).toBe(true);
    expect(isYearBoundary(361)).toBe(true);
  });

  it("ages every living NPC +1 on a year boundary and never otherwise", () => {
    const world = createWorld(SEED);
    const before = world.npcs.map((n) => n.age);

    world.day = 120;
    run(world, new SeededRandom(SEED));
    expect(world.npcs.map((n) => n.age)).toEqual(before);

    world.day = 121;
    run(world, new SeededRandom(SEED));
    expect(world.npcs.map((n) => n.age)).toEqual(
      before.map((age) => age + 1),
    );
  });

  it("does not age a fresh world on day 1", () => {
    const world = createWorld(SEED);
    const before = world.npcs.map((n) => n.age);
    run(world, new SeededRandom(SEED));
    expect(world.npcs.map((n) => n.age)).toEqual(before);
  });

  it("does not age dead NPCs", () => {
    const world = createWorld(SEED);
    world.npcs[0].alive = false;
    const deadAge = world.npcs[0].age;
    world.day = 121;
    run(world, new SeededRandom(SEED));
    expect(world.npcs[0].age).toBe(deadAge);
    expect(world.npcs[1].age).toBeGreaterThan(0);
  });
});

describe("lifecycle — old-age death", () => {
  it("oldAgeDeathChance: 0 below 70, linear above, capped at 0.10", () => {
    expect(oldAgeDeathChance(69)).toBe(0);
    expect(oldAgeDeathChance(70)).toBeCloseTo(0.002);
    expect(oldAgeDeathChance(80)).toBeCloseTo(0.022);
    expect(oldAgeDeathChance(90)).toBeCloseTo(0.042);
    expect(oldAgeDeathChance(119)).toBeCloseTo(0.1);
    expect(oldAgeDeathChance(200)).toBeCloseTo(0.1);
  });

  it("kills an elderly NPC (rng 0) with a DEATH_OLD_AGE event + witness memories", () => {
    const world = createWorld(SEED);
    const elder = world.npcs[0];
    elder.age = 70;
    const witness = world.npcs[1]; // same village (village_01)
    const outsider = world.npcs[50]; // village_02 — must not witness

    const events = run(world, stubRng(0));

    expect(elder.alive).toBe(false);
    const death = events.find((e) => e.type === "DEATH_OLD_AGE");
    expect(death).toBeDefined();
    expect(death?.actorId).toBe(elder.id);
    expect(death?.data.age).toBe(70);
    expect(death?.data.cause).toBe("old_age");
    expect(death?.locationId).toBe("village_01");
    expect(
      witness.memories.some(
        (m) => m.type === "DEATH_WITNESSED" && m.eventId === death?.id,
      ),
    ).toBe(true);
    expect(
      outsider.memories.some((m) => m.type === "DEATH_WITNESSED"),
    ).toBe(false);
  });

  it("an elderly NPC survives when the roll beats the hazard (rng 0.999)", () => {
    const world = createWorld(SEED);
    world.npcs[0].age = 70;
    const events = run(world, stubRng(0.999));
    expect(world.npcs[0].alive).toBe(true);
    expect(events.some((e) => e.type === "DEATH_OLD_AGE")).toBe(false);
  });

  it("an NPC below 70 never dies of old age, even on rng 0", () => {
    const world = createWorld(SEED);
    world.npcs[0].age = 69;
    const events = run(world, stubRng(0));
    expect(world.npcs[0].alive).toBe(true);
    expect(events.some((e) => e.type === "DEATH_OLD_AGE")).toBe(false);
  });
});

describe("lifecycle — birth", () => {
  function birthWorld(food: number): WorldState {
    const world = createWorld(SEED);
    world.villages[0].stock.food = food;
    world.villages[1].stock.food = food;
    return world;
  }

  it("a mutual-FRIEND adult pair + food surplus produces a child (rng 0)", () => {
    const world = birthWorld(200);
    const [a, b] = adultsOf(world, "village_01", 2);
    befriend(a, b);

    const events = run(world, stubRng(0));

    const births = events.filter((e) => e.type === "BIRTH");
    expect(births).toHaveLength(1);
    const child = world.npcs.find((n) => n.id === "npc_0101");
    expect(child).toBeDefined();
    expect(child?.age).toBe(0);
    expect(child?.villageId).toBe("village_01");
    expect(child?.factionId).toBe(a.factionId);
    expect(child?.alive).toBe(true);
    expect(births[0].actorId).toBe("npc_0101");
    expect(births[0].data.parentA).toBe(a.id);
    expect(births[0].data.parentB).toBe(b.id);
    expect(births[0].data.name).toBe(child?.name);
    // Child is born next to the first parent.
    expect(Math.abs((child?.x ?? 99) - a.x)).toBeLessThanOrEqual(1);
    expect(Math.abs((child?.y ?? 99) - a.y)).toBeLessThanOrEqual(1);
    // Family bond, both directions (WARM band).
    expect(child?.relationships[a.id]).toBe(20);
    expect(child?.relationships[b.id]).toBe(20);
    expect(a.relationships["npc_0101"]).toBe(20);
    expect(b.relationships["npc_0101"]).toBe(20);
    // Profession is one of the six (latent until age 16 — see report).
    expect(["farmer", "merchant", "hunter", "miner", "guard", "craftsman"]).toContain(
      child?.profession,
    );
  });

  it("no birth when food is below the threshold; birth at exactly the threshold", () => {
    const poor = birthWorld(BIRTH_FOOD_THRESHOLD - 1);
    const [a, b] = adultsOf(poor, "village_01", 2);
    befriend(a, b);
    expect(run(poor, stubRng(0)).some((e) => e.type === "BIRTH")).toBe(false);
    expect(poor.npcs).toHaveLength(100);

    const rich = birthWorld(BIRTH_FOOD_THRESHOLD);
    const [c, d] = adultsOf(rich, "village_01", 2);
    befriend(c, d);
    expect(run(rich, stubRng(0)).some((e) => e.type === "BIRTH")).toBe(true);
  });

  it("no birth when the bond is below threshold (11) or one-sided; birth at threshold (12)", () => {
    // Integration (Muse): threshold lowered FRIEND 50 -> bond 20 — see
    // BIRTH_BOND_THRESHOLD; 50 is unreachable for NPC-NPC pairs in live play.
    // FIX3 (3 Des 2026): 20 -> 12 (just inside WARM) — in tiny worlds the
    // strongest mutual bond measured in 3000 days was 8, so no pair could
    // ever qualify at 20. Below-threshold value 19 -> 11, one-sided 19 -> 11.
    const low = birthWorld(200);
    const [a, b] = adultsOf(low, "village_01", 2);
    a.relationships[b.id] = 11;
    b.relationships[a.id] = 11;
    expect(run(low, stubRng(0)).some((e) => e.type === "BIRTH")).toBe(false);

    const oneSided = birthWorld(200);
    const [c, d] = adultsOf(oneSided, "village_01", 2);
    c.relationships[d.id] = 60;
    d.relationships[c.id] = 11;
    expect(run(oneSided, stubRng(0)).some((e) => e.type === "BIRTH")).toBe(false);

    const atThreshold = birthWorld(200);
    const [e, f] = adultsOf(atThreshold, "village_01", 2);
    e.relationships[f.id] = 12;
    f.relationships[e.id] = 12;
    expect(run(atThreshold, stubRng(0)).some((e) => e.type === "BIRTH")).toBe(true);
  });

  it("no birth when the roll fails (rng 0.999 > 0.02)", () => {
    const world = birthWorld(200);
    const [a, b] = adultsOf(world, "village_01", 2);
    befriend(a, b);
    expect(run(world, stubRng(0.999)).some((e) => e.type === "BIRTH")).toBe(false);
    expect(world.npcs).toHaveLength(100);
  });

  it("minors cannot be parents", () => {
    const world = birthWorld(200);
    const [a, b] = adultsOf(world, "village_01", 2);
    a.age = 15;
    b.age = 15;
    befriend(a, b);
    expect(run(world, stubRng(0)).some((e) => e.type === "BIRTH")).toBe(false);

    const mixed = birthWorld(200);
    const [c, d] = adultsOf(mixed, "village_01", 2);
    c.age = 15;
    befriend(c, d);
    expect(run(mixed, stubRng(0)).some((e) => e.type === "BIRTH")).toBe(false);
  });

  it("no birth in a fresh world: no FRIEND pair exists yet", () => {
    const world = birthWorld(200);
    expect(run(world, stubRng(0)).some((e) => e.type === "BIRTH")).toBe(false);
    expect(world.npcs).toHaveLength(100);
  });

  it("at most one birth per village per day, even with two eligible pairs", () => {
    const world = birthWorld(200);
    const [a, b, c, d] = adultsOf(world, "village_01", 4);
    befriend(a, b);
    befriend(c, d);
    const events = run(world, stubRng(0));
    expect(events.filter((e) => e.type === "BIRTH")).toHaveLength(1);
    expect(world.npcs).toHaveLength(101);
  });

  it("no birth at/above the village cap; birth resumes just below it", () => {
    const full = birthWorld(200);
    for (let i = 0; i < 20; i++) addNpc(full, `npc_${101 + i}`, "village_01");
    expect(countAlive(full, "village_01")).toBe(VILLAGE_BIRTH_CAP);
    const [a, b] = adultsOf(full, "village_01", 2);
    befriend(a, b);
    expect(run(full, stubRng(0)).some((e) => e.type === "BIRTH")).toBe(false);

    const roomy = birthWorld(200);
    for (let i = 0; i < 19; i++) addNpc(roomy, `npc_${101 + i}`, "village_01");
    expect(countAlive(roomy, "village_01")).toBe(VILLAGE_BIRTH_CAP - 1);
    const [c, d] = adultsOf(roomy, "village_01", 2);
    befriend(c, d);
    expect(run(roomy, stubRng(0)).some((e) => e.type === "BIRTH")).toBe(true);
  });

  it("new ids never reuse a dead NPC's id (max over all NPCs + 1)", () => {
    const world = birthWorld(200);
    const [a, b] = adultsOf(world, "village_01", 2);
    befriend(a, b);
    world.npcs.find((n) => n.id === "npc_0050")!.alive = false;
    expect(nextNpcId(world)).toBe("npc_0101");

    run(world, stubRng(0)); // -> npc_0101
    expect(world.npcs.some((n) => n.id === "npc_0101")).toBe(true);
    run(world, stubRng(0)); // same pair, next day -> npc_0102
    expect(world.npcs.some((n) => n.id === "npc_0102")).toBe(true);
    expect(world.npcs.some((n) => n.id === "npc_0050" && n.age === 0)).toBe(false);
    expect(new Set(world.npcs.map((n) => n.id)).size).toBe(world.npcs.length);
  });
});

describe("lifecycle — determinism and long-run sanity", () => {
  function setup(world: WorldState): void {
    world.villages[0].stock.food = 200;
    world.villages[1].stock.food = 200;
    const [a, b] = adultsOf(world, "village_01", 2);
    befriend(a, b);
  }

  it("two identical worlds stepped identically stay identical (30 days)", () => {
    const w1 = createWorld(SEED);
    const w2 = createWorld(SEED);
    setup(w1);
    setup(w2);

    const events1: WorldEvent[] = [];
    const events2: WorldEvent[] = [];
    for (let day = 1; day <= 30; day++) {
      simulateLifecycle(w1, new SeededRandom(SEED + w1.day * 17), (e) => events1.push(e));
      simulateLifecycle(w2, new SeededRandom(SEED + w2.day * 17), (e) => events2.push(e));
      w1.day++;
      w2.day++;
    }
    expect(JSON.stringify(w1.npcs)).toBe(JSON.stringify(w2.npcs));
    expect(JSON.stringify(events1)).toBe(JSON.stringify(events2));
  });

  it("1200-day lifecycle-only run: births happen, old-age deaths happen, no id collisions", () => {
    const world = createWorld(SEED);
    // Seed 5 FRIEND pairs per village so births have a chance.
    for (const villageId of ["village_01", "village_02"]) {
      const adults = adultsOf(world, villageId, 10);
      for (let i = 0; i < adults.length; i += 2) befriend(adults[i], adults[i + 1]);
    }

    const allEvents: WorldEvent[] = [];
    for (let day = 1; day <= 1200; day++) {
      simulateLifecycle(
        world,
        new SeededRandom(SEED + world.day * 17),
        (e) => allEvents.push(e),
      );
      world.day++;
    }

    const births = allEvents.filter((e) => e.type === "BIRTH");
    const oldDeaths = allEvents.filter((e) => e.type === "DEATH_OLD_AGE");
    expect(births.length).toBeGreaterThan(0);
    expect(oldDeaths.length).toBeGreaterThan(0);
    const alive = world.npcs.filter((n) => n.alive).length;
    expect(alive).toBeGreaterThanOrEqual(50);
    expect(alive).toBeLessThanOrEqual(140);
    expect(new Set(world.npcs.map((n) => n.id)).size).toBe(world.npcs.length);
    // Every BIRTH event refers to a real child NPC.
    for (const e of births) {
      expect(world.npcs.some((n) => n.id === e.actorId)).toBe(true);
    }
  });
});
