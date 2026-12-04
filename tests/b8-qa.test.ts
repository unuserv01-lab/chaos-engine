/**
 * B8 — INDEPENDENT QA for Tahap B Wave 2 (Esdeath, 3 Des 2026).
 *
 * Hostile-auditor probes, written by hand from the frozen contracts
 * (§12.2/§12.3) — NOT copied from the B5/B6/B7 agent tests. Every test
 * below verifies behaviour by RUNNING the code. $0 DeepSeek/Lebrel.
 */
import { describe, it, expect } from "vitest";
import { createWorld } from "../src/world/generator/createWorld";
import { SeededRandom } from "../src/core/seed";
import { SimulationEngine } from "../src/simulation/engine";
import {
  simulateTrade,
  assessTrade,
  MAX_TRADE_PER_RESOURCE_PER_DAY,
} from "../src/simulation/economy/trade";
import {
  simulateRelationshipDecay,
  simulateRelationships,
  isDecayEligible,
  getRelationship,
  adjustRelationship,
  MUTUAL_BOND_FLOOR,
  DECAY_IDLE_DAYS,
  DECAY_MIN_ABS,
} from "../src/simulation/agents/relationships";
import {
  simulateLifecycle,
  BIRTH_FOOD_THRESHOLD,
  BIRTH_BOND_THRESHOLD,
  VILLAGE_BIRTH_CAP,
} from "../src/simulation/lifecycle/lifecycle";
import {
  isPullVillage,
  chooseDestination,
} from "../src/simulation/migration/migration";
import {
  recordChronicle,
  chronicleEntries,
  CHRONICLE_MAX_ENTRIES,
} from "../src/simulation/history/chronicle";
import { chroniclePanelHtml } from "../src/interface/chroniclePanel";
import type { Village, WorldEvent, WorldState } from "../src/core/types";

const SEED = 731942;

function findVillage(world: WorldState, id: string): Village {
  const v = world.villages.find((x) => x.id === id);
  if (!v) throw new Error(`village ${id} not found`);
  return v;
}

function totalTreasury(world: WorldState): number {
  return world.factions.reduce((s, f) => s + f.treasury, 0);
}

function factionTreasury(world: WorldState, id: string): number {
  const f = world.factions.find((x) => x.id === id);
  if (!f) throw new Error(`faction ${id} not found`);
  return f.treasury;
}

/** Rig a fresh world so village_01 sells food to village_02 (price 8). */
function rigFoodTrade(world: WorldState): void {
  const a = findVillage(world, "village_01");
  const b = findVillage(world, "village_02");
  a.stock.food = 250; // surplus 125
  b.stock.food = 10; // deficit 20, priceOf(food, 10, 50) = 8
}

function runTrade(world: WorldState): WorldEvent[] {
  const emitted: WorldEvent[] = [];
  simulateTrade(world, new SeededRandom(42), (e) => emitted.push(e));
  return emitted;
}

/** Two living adults of one village with a mutual bond stamped at `day`. */
function rigEligiblePair(world: WorldState, villageId: string, bond: number, day: number) {
  const adults = world.npcs.filter(
    (n) => n.alive && n.villageId === villageId && n.age >= 16,
  );
  if (adults.length < 2) throw new Error("not enough adults");
  const [a, b] = adults as [NonNullable<(typeof adults)[0]>, NonNullable<(typeof adults)[0]>];
  adjustRelationship(a, b.id, bond, day);
  adjustRelationship(b, a.id, bond, day);
  return { a, b };
}

describe("B8 trade — gold conservation and caps (independent of B5 tests)", () => {
  it("conserves total treasury exactly across a rigged trade", () => {
    const world = createWorld(SEED);
    rigFoodTrade(world);
    const before = totalTreasury(world);
    const emitted = runTrade(world);
    expect(emitted).toHaveLength(1);
    expect(totalTreasury(world)).toBe(before);
    expect(emitted[0]?.data["amount"]).toBe(10);
  });

  it("never drives the buyer treasury negative at the exact-affordability edge", () => {
    // price 8/unit, 10 units = 80. Treasury exactly 80 -> buyer ends at 0.
    const world = createWorld(SEED);
    rigFoodTrade(world);
    const buyer = world.factions.find((f) => f.id === "faction_02")!;
    buyer.treasury = 80;
    const before = totalTreasury(world); // 250 + 80 + 80 = 410 after rigging
    const emitted = runTrade(world);
    expect(emitted).toHaveLength(1);
    expect(factionTreasury(world, "faction_02")).toBe(0);
    // Seller faction_01 starts at 250 (createWorld), gains 80.
    expect(factionTreasury(world, "faction_01")).toBe(330);
    expect(totalTreasury(world)).toBe(before);
  });

  it("caps the amount by what the buyer can afford (treasury 79 -> 9 units)", () => {
    const world = createWorld(SEED);
    rigFoodTrade(world);
    const buyer = world.factions.find((f) => f.id === "faction_02")!;
    buyer.treasury = 79;
    const before = totalTreasury(world); // 250 + 79 + 80 = 409 after rigging
    const emitted = runTrade(world);
    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.data["amount"]).toBe(9);
    expect(emitted[0]?.data["cost"]).toBe(72);
    expect(factionTreasury(world, "faction_02")).toBe(7);
    expect(factionTreasury(world, "faction_01")).toBe(250 + 72);
    expect(totalTreasury(world)).toBe(before);
  });

  it("trades nothing when the buyer cannot afford even 1 unit", () => {
    const world = createWorld(SEED);
    rigFoodTrade(world);
    const buyer = world.factions.find((f) => f.id === "faction_02")!;
    buyer.treasury = 7; // price 8 -> affordable 0
    expect(runTrade(world)).toHaveLength(0);
    // Total treasury unchanged by the no-trade call: 330 + 7 (buyer set to 7).
    expect(totalTreasury(world)).toBe(337);
  });

  it("never trades within one village (assessTrade same-village = false)", () => {
    const world = createWorld(SEED);
    const v = findVillage(world, "village_01");
    expect(assessTrade(world, v, v, "food").tradable).toBe(false);
  });

  it("never lets a seller stock or a treasury go negative over a 200-day live run", () => {
    const world = createWorld(SEED);
    const engine = new SimulationEngine(world);
    // Accumulate violations in plain counters (expect() per day is far too
    // slow inside a multi-thousand-day loop); assert once at the end.
    let negativeStock = 0;
    let nonFiniteStock = 0;
    let negativeTreasury = 0;
    let overCapTrade = 0;
    let sameVillageTrade = 0;
    let badTradeAmount = 0;
    for (let d = 0; d < 200; d++) {
      engine.stepDay();
      for (const v of world.villages) {
        for (const val of Object.values(v.stock)) {
          if (val < 0) negativeStock++;
          if (!Number.isFinite(val)) nonFiniteStock++;
        }
      }
      for (const f of world.factions) {
        if (f.treasury < 0) negativeTreasury++;
        if (!Number.isFinite(f.treasury)) nonFiniteStock++;
      }
      for (const e of world.events) {
        if (e.type === "TRADE") {
          const amount = e.data["amount"] as number;
          if (amount > MAX_TRADE_PER_RESOURCE_PER_DAY) overCapTrade++;
          if (amount < 1) badTradeAmount++;
          if (e.data["from"] === e.data["to"]) sameVillageTrade++;
        }
      }
    }
    expect(negativeStock).toBe(0);
    expect(nonFiniteStock).toBe(0);
    expect(negativeTreasury).toBe(0);
    expect(overCapTrade).toBe(0);
    expect(badTradeAmount).toBe(0);
    expect(sameVillageTrade).toBe(0);
  });
});

describe("B8 relations — decay alive, floor holds, one-sided fades", () => {
  it("decay fires in a live run AND FRIEND is reachable (2000 days)", () => {
    const world = createWorld(SEED);
    const engine = new SimulationEngine(world);
    for (let d = 0; d < 2000; d++) engine.stepDay();
    const decayed = world.events.filter((e) => e.type === "RELATION_DECAYED").length;
    // Ledger is capped at 5000, so count from the full run via samples:
    // instead assert the ledger still holds decayed events and friendships formed.
    const befriended = world.events.filter((e) => e.type === "NPC_BEFRIENDED").length;
    let maxBond = 0;
    for (const npc of world.npcs) {
      for (const v of Object.values(npc.relationships)) maxBond = Math.max(maxBond, v);
    }
    expect(decayed).toBeGreaterThan(0);
    expect(befriended).toBeGreaterThan(0);
    expect(maxBond).toBeGreaterThanOrEqual(50);
  }, 180_000);

  it("mutual bond at the floor never decays below 12, even after 500 stale days", () => {
    const world = createWorld(SEED);
    world.day = 200;
    const { a, b } = rigEligiblePair(world, "village_01", 12, 0);
    const noop = () => {};
    for (let d = 0; d < 500; d++) {
      world.day = 200 + d;
      simulateRelationshipDecay(world, noop);
    }
    expect(getRelationship(a, b.id)).toBe(12);
    expect(getRelationship(b, a.id)).toBe(12);
    expect(MUTUAL_BOND_FLOOR).toBe(12);
  });

  it("one-sided warmth fades to the ±9 settle point (reverse below floor)", () => {
    const world = createWorld(SEED);
    world.day = 200;
    const adults = world.npcs.filter(
      (n) => n.alive && n.villageId === "village_01" && n.age >= 16,
    );
    const [a, b] = adults as [NonNullable<(typeof adults)[0]>, NonNullable<(typeof adults)[0]>];
    adjustRelationship(a, b.id, 30, 0); // one-sided warm
    adjustRelationship(b, a.id, 5, 0); // reverse below floor
    const noop = () => {};
    for (let d = 0; d < 500; d++) {
      world.day = 200 + d;
      simulateRelationshipDecay(world, noop);
    }
    expect(getRelationship(a, b.id)).toBe(9);
    expect(getRelationship(b, a.id)).toBe(5); // below |10|, never decays
  });

  it("FRIEND status fades back to the floor; ENEMY fades to -9", () => {
    const world = createWorld(SEED);
    world.day = 200;
    const { a, b } = rigEligiblePair(world, "village_01", 80, 0);
    const events: WorldEvent[] = [];
    for (let d = 0; d < 500; d++) {
      world.day = 200 + d;
      simulateRelationshipDecay(world, (e) => events.push(e));
    }
    expect(getRelationship(a, b.id)).toBe(12);
    expect(getRelationship(b, a.id)).toBe(12);
    expect(events.some((e) => e.type === "RELATION_DECAYED")).toBe(true);

    const world2 = createWorld(SEED);
    world2.day = 200;
    const adults = world2.npcs.filter(
      (n) => n.alive && n.villageId === "village_01" && n.age >= 16,
    );
    const [c, d2] = adults as [NonNullable<(typeof adults)[0]>, NonNullable<(typeof adults)[0]>];
    adjustRelationship(c, d2.id, -80, 0);
    adjustRelationship(d2, c.id, -80, 0);
    for (let k = 0; k < 500; k++) {
      world2.day = 200 + k;
      simulateRelationshipDecay(world2, () => {});
    }
    expect(getRelationship(c, d2.id)).toBe(-9);
    expect(getRelationship(d2, c.id)).toBe(-9);
  });

  it("decay grace boundary: 119 idle days = no decay, 120 = decays", () => {
    const world = createWorld(SEED);
    const { a, b } = rigEligiblePair(world, "village_01", 20, 0);
    expect(DECAY_IDLE_DAYS).toBe(120);
    world.day = 119;
    expect(isDecayEligible(a, b.id, 20, 119)).toBe(false);
    simulateRelationshipDecay(world, () => {});
    expect(getRelationship(a, b.id)).toBe(20);
    world.day = 120;
    expect(isDecayEligible(a, b.id, 20, 120)).toBe(true);
    simulateRelationshipDecay(world, () => {});
    expect(getRelationship(a, b.id)).toBe(19);
  });

  it("birth bonds are stamped with the birth day (not direct assignment)", () => {
    const world = createWorld(SEED);
    const engine = new SimulationEngine(world);
    let birthDay = -1;
    let birthEvent: WorldEvent | undefined;
    for (let d = 0; d < 300 && birthDay < 0; d++) {
      engine.stepDay();
      birthEvent = world.events.find(
        (e) => e.type === "BIRTH" && e.day === world.day - 1,
      );
      if (birthEvent) birthDay = birthEvent.day;
    }
    expect(birthDay).toBeGreaterThanOrEqual(0);
    const child = world.npcs.find((n) => n.id === birthEvent!.actorId)!;
    const parentAId = birthEvent!.data["parentA"] as string;
    const parentBId = birthEvent!.data["parentB"] as string;
    const parentA = world.npcs.find((n) => n.id === parentAId)!;
    expect(child.lastInteractionDay?.[parentAId]).toBe(birthDay);
    expect(child.lastInteractionDay?.[parentBId]).toBe(birthDay);
    expect(parentA.lastInteractionDay?.[child.id]).toBe(birthDay);
    expect(getRelationship(child, parentAId)).toBe(20);
    expect(DECAY_MIN_ABS).toBe(10);
  }, 120_000);
});

describe("B8 chronicle — cap, major-only, panel, 100-day persistence", () => {
  it("caps at 200 lines, dropping the oldest", () => {
    const world = createWorld(SEED);
    for (let i = 0; i < 250; i++) {
      recordChronicle(world, {
        id: `event_${i}`,
        day: i,
        type: "BIRTH",
        data: {},
        consequences: [],
      });
    }
    expect(chronicleEntries(world)).toHaveLength(CHRONICLE_MAX_ENTRIES);
    expect(CHRONICLE_MAX_ENTRIES).toBe(200);
    expect(chronicleEntries(world)[0]?.day).toBe(50);
  });

  it("an event from 100+ days ago is still in the chronicle after a 300-day live run", () => {
    const world = createWorld(SEED);
    const engine = new SimulationEngine(world);
    for (let d = 0; d < 300; d++) engine.stepDay();
    const entries = chronicleEntries(world);
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.length).toBeLessThanOrEqual(200);
    expect(entries[0]!.day).toBeLessThanOrEqual(world.day - 100);
  }, 120_000);

  it("panel renders newest-first, at most 20 lines, with day + text", () => {
    const world = createWorld(SEED);
    for (let i = 0; i < 25; i++) {
      recordChronicle(world, {
        id: `event_${i}`,
        day: i * 10,
        type: "SEASON_CHANGED",
        data: {},
        consequences: [],
      });
    }
    const html = chroniclePanelHtml(world);
    const items = html.match(/<li>/g) ?? [];
    expect(items).toHaveLength(20);
    expect(html).toContain("Showing 20 of 25");
    // Newest first: the first <li> carries the latest day (240).
    expect(html.indexOf("Day 240")).toBeLessThan(html.indexOf("Day 230"));
    expect(html).toContain("Day 240");
  });

  it("panel escapes hostile text", () => {
    const world = createWorld(SEED);
    world.chronicle = [
      { day: 1, year: 0, season: "spring", text: "<script>alert(1)</script>" },
    ];
    const html = chroniclePanelHtml(world);
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("B8 fixes — the three stability fixes do what the ROADMAP claims", () => {
  it("constants match the claims (floor 12 = birth threshold, food 40, cap 70 in [60,80])", () => {
    expect(MUTUAL_BOND_FLOOR).toBe(12);
    expect(BIRTH_BOND_THRESHOLD).toBe(12);
    expect(BIRTH_FOOD_THRESHOLD).toBe(40);
    expect(VILLAGE_BIRTH_CAP).toBe(70);
    expect(VILLAGE_BIRTH_CAP).toBeGreaterThanOrEqual(60);
    expect(VILLAGE_BIRTH_CAP).toBeLessThanOrEqual(80);
  });

  it("migration room rule: a village at cap 70 is NOT a pull village; at 69 it is", () => {
    const world = createWorld(SEED);
    const dest = findVillage(world, "village_02");
    dest.stock.food = 300;
    dest.stock.water = 300;
    // Fresh world: 50 living in village_02 -> pull. Kill NPCs to leave exactly 69/70.
    const residents = world.npcs.filter((n) => n.alive && n.villageId === "village_02");
    expect(residents.length).toBe(50);
    expect(isPullVillage(world, dest)).toBe(true);
    // Add 20 extra living NPCs to reach 70.
    for (let i = 0; i < 20; i++) {
      const donor = world.npcs.find((n) => n.alive && n.villageId === "village_01")!;
      donor.villageId = "village_02";
    }
    expect(
      world.npcs.filter((n) => n.alive && n.villageId === "village_02").length,
    ).toBe(70);
    expect(isPullVillage(world, dest)).toBe(false);
    // One leaves -> 69 -> pull again.
    const one = world.npcs.find((n) => n.alive && n.villageId === "village_02")!;
    one.villageId = "village_01";
    expect(isPullVillage(world, dest)).toBe(true);
  });

  it("chooseDestination returns null when the only other village is full", () => {
    const world = createWorld(SEED);
    const dest = findVillage(world, "village_02");
    dest.stock.food = 300;
    dest.stock.water = 300;
    for (let i = 0; i < 20; i++) {
      const donor = world.npcs.find((n) => n.alive && n.villageId === "village_01")!;
      donor.villageId = "village_02";
    }
    const home = findVillage(world, "village_01");
    const npc = world.npcs.find((n) => n.alive && n.villageId === "village_01")!;
    expect(chooseDestination(world, new SeededRandom(1), npc, home)).toBeNull();
  });

  it("birth food threshold: food 39 -> zero births in 500 trials; food 40 -> births happen", () => {
    let birthsAt39 = 0;
    let birthsAt40 = 0;
    for (let t = 0; t < 500; t++) {
      for (const food of [39, 40] as const) {
        const world = createWorld(SEED);
        const village = findVillage(world, "village_01");
        village.stock.food = food;
        rigEligiblePair(world, "village_01", 20, 0);
        const emitted: WorldEvent[] = [];
        // Spread seeds: the LCG's first draw for sequential small seeds
        // 0..499 is correlated (all in [0.236, 0.43]), so sequential
        // seeds would never roll < 0.02 and the test would prove nothing.
        simulateLifecycle(world, new SeededRandom(t * 7919 + 13), (e) => emitted.push(e));
        const births = emitted.filter((e) => e.type === "BIRTH").length;
        if (food === 39) birthsAt39 += births;
        else birthsAt40 += births;
      }
    }
    expect(birthsAt39).toBe(0);
    expect(birthsAt40).toBeGreaterThan(0);
  });
});

describe("B8 invariants — 3000-day headless runs, two seeds", () => {
  it("no negative/NaN stocks, no NaN needs/relationships/treasury, alive within [0,140], ledger + chronicle capped", () => {
    for (const seed of [731942, 7]) {
      const world = createWorld(seed);
      const engine = new SimulationEngine(world);
      let births = 0;
      let deaths = 0;
      // Plain counters, not expect() calls: expect() inside a 6000-day
      // loop is orders of magnitude slower than the sim itself.
      let badStock = 0;
      let badNeed = 0;
      let badRel = 0;
      let badTreasury = 0;
      let overCapVillage = 0;
      let badAlive = 0;
      let overLedger = 0;
      let overChronicle = 0;
      for (let d = 0; d < 3000; d++) {
        engine.stepDay();
        for (const v of world.villages) {
          for (const val of Object.values(v.stock)) {
            if (!Number.isFinite(val) || val < 0) badStock++;
          }
          const living = world.npcs.filter((n) => n.alive && n.villageId === v.id).length;
          if (living > VILLAGE_BIRTH_CAP) overCapVillage++;
        }
        for (const npc of world.npcs) {
          if (!Number.isFinite(npc.needs.hunger) || !Number.isFinite(npc.needs.thirst)) badNeed++;
          for (const v of Object.values(npc.relationships)) {
            if (!Number.isFinite(v) || v < -100 || v > 100) badRel++;
          }
        }
        for (const f of world.factions) {
          if (!Number.isFinite(f.treasury) || f.treasury < 0) badTreasury++;
        }
        const alive = world.npcs.filter((n) => n.alive).length;
        if (alive < 0 || alive > 2 * VILLAGE_BIRTH_CAP) badAlive++;
        if (world.events.length > 5000) overLedger++;
        if ((world.chronicle ?? []).length > 200) overChronicle++;
        // Count today's births/deaths by scanning the ledger tail
        // backwards (day-ordered; today's events are last).
        for (let i = world.events.length - 1; i >= 0; i--) {
          const e = world.events[i]!;
          if (e.day !== world.day - 1) break;
          if (e.type === "BIRTH") births++;
          else if (e.type === "NPC_DIED" || e.type === "DEATH_OLD_AGE") deaths++;
        }
      }
      expect({ badStock, badNeed, badRel, badTreasury, overCapVillage, badAlive, overLedger, overChronicle }).toEqual({
        badStock: 0, badNeed: 0, badRel: 0, badTreasury: 0,
        overCapVillage: 0, badAlive: 0, overLedger: 0, overChronicle: 0,
      });
      expect(births, `seed ${seed} births`).toBeGreaterThan(0);
      expect(deaths, `seed ${seed} deaths`).toBeGreaterThan(0);
    }
  }, 300_000);

  it("deterministic: same seed, 500 days, identical snapshot", () => {
    const snap = (seed: number) => {
      const world = createWorld(seed);
      const engine = new SimulationEngine(world);
      for (let d = 0; d < 500; d++) engine.stepDay();
      return JSON.stringify({
        alive: world.npcs.filter((n) => n.alive).length,
        food01: findVillage(world, "village_01").stock.food,
        food02: findVillage(world, "village_02").stock.food,
        births: world.events.filter((e) => e.type === "BIRTH").length,
        deaths: world.events.filter((e) => e.type === "DEATH_OLD_AGE").length,
        events: world.events.length,
        chronicle: (world.chronicle ?? []).length,
      });
    };
    expect(snap(731942)).toBe(snap(731942));
  }, 120_000);
});

describe("B8 relationships — simulateRelationships runs help before decay", () => {
  it("a pair fed by friend-help today does not also decay today", () => {
    const world = createWorld(SEED);
    world.day = 200;
    const adults = world.npcs.filter(
      (n) => n.alive && n.villageId === "village_01" && n.age >= 16,
    );
    const [donor, recipient] = adults as [
      NonNullable<(typeof adults)[0]>,
      NonNullable<(typeof adults)[0]>,
    ];
    // Recipient starving, donor well-fed friend at distance <= 5.
    recipient.needs.hunger = 95;
    donor.needs.hunger = 10;
    donor.inventory.food = 5;
    donor.x = recipient.x;
    donor.y = recipient.y;
    adjustRelationship(donor, recipient.id, 60, 0); // FRIEND, stale 200 days
    adjustRelationship(recipient, donor.id, 60, 0);
    const before = getRelationship(donor, recipient.id);
    simulateRelationships(world, () => {});
    // HELP stamps today (+8, capped at 100) instead of decaying.
    expect(getRelationship(donor, recipient.id)).toBeGreaterThanOrEqual(before);
    expect(recipient.needs.hunger).toBeLessThan(95);
  });
});
