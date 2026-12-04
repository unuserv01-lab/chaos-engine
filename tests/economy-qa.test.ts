/**
 * CHAOS ENGINE — independent economy tests (Agent 07, QA — INDEPENDENT).
 *
 * Angle: Agent 03's own tests (tests/economy.test.ts) verify pricing math
 * and FORCED shortage paths (synthetic stocks). These tests attack the
 * LIVE economy instead: a real 100/1,000-day run from the default seed, and
 * controlled demand experiments. They do NOT import Agent 03's internals
 * beyond the public simulateEconomy/pricing API — the verdicts come from
 * observed behaviour, not from re-running the agent's own logic.
 *
 * HISTORY (read before changing numbers): the first version of this file
 * (2 Dec ~14:40 UTC) documented a REAL collapse under the old balance
 * (food demand 0.7/capita): food hit 0 on day 71, first death ~day 331,
 * extinction ~day 831 — and Agent 03's own stability test failed on it.
 * Agent 03 then REBALANCED (balance.ts, 14:37 UTC): food demand 0.7 -> 0.5
 * and food foraging 0 -> 0.1, with a measured rationale in the file
 * comment. The DEFECT-01/02 tests below FAILED before the rebalance and
 * PASS after it — they are kept as regression guards for the fix, with the
 * history in their comments. MEASURED POST-REBALANCE (2 Dec ~14:50 UTC):
 * 100/500/1,000 days all end 100/100 alive; the ONLY event type in 1,000
 * live days is RESOURCE_SURPLUS (630 times).
 *
 * P2.1 UPDATE (2 Dec ~22:15 WIB): Agent 03 added STORAGE LOSS (decay) and
 * level-triggered signals with a 10-day cooldown (economySystem.ts). Four
 * tests in this file were re-grounded to the new mechanics — see the
 * P2.1 CHANGE comments on each: (i) quiescent-day food 180 -> 170
 * (spoilage 10), (ii) FOOD_SHORTAGE now ALSO fires at food 0 (level
 * trigger), (iii)+(iv) RESOURCE_SURPLUS is 0 in 100 days (the P1
 * surplus-lock is broken; the old assertions are kept as history in the
 * comments, not in the code). DEFECT-01/02 guards still pass unchanged.
 */
import { describe, expect, it } from "vitest";
import { createWorld } from "../src/world/generator/createWorld";
import { SimulationEngine } from "../src/simulation/engine";
import { dailyDemand, priceOf } from "../src/simulation/economy/pricing";
import type { WorldState } from "../src/core/types";

/** Total stock of one resource across all villages. */
function totalStock(world: WorldState, resource: keyof WorldState["villages"][number]["stock"]): number {
  return world.villages.reduce((sum, v) => sum + v.stock[resource], 0);
}

/** Run `days` steps and return the world plus a per-day food minimum. */
function runWithFoodFloor(seed: number, days: number): { world: WorldState; minFood: number } {
  const world = createWorld(seed);
  const engine = new SimulationEngine(world);
  let minFood = totalStock(world, "food");
  for (let i = 0; i < days; i++) {
    engine.stepDay();
    minFood = Math.min(minFood, totalStock(world, "food"));
  }
  return { world, minFood };
}

/** Set every NPC to a guard with low needs and no carried food, so the
 *  agent phase cannot eat from village stock or produce anything. */
function makeQuiescentWorld(foodPerVillage: number): WorldState {
  const world = createWorld(731942);
  for (const npc of world.npcs) {
    npc.profession = "guard";
    npc.needs = { hunger: 10, thirst: 10, health: 100, safety: 100 };
    npc.inventory = { food: 0, water: 0 };
  }
  for (const village of world.villages) {
    village.stock.food = foodPerVillage;
    village.stock.water = 0;
  }
  return world;
}

describe("economy (live) — invariants", () => {
  it("all stocks stay finite and within [0, cap] for 100 days", () => {
    const { world } = runWithFoodFloor(731942, 100);
    for (const village of world.villages) {
      for (const stock of Object.values(village.stock)) {
        expect(Number.isFinite(stock)).toBe(true);
        expect(stock).toBeGreaterThanOrEqual(0);
        expect(stock).toBeLessThanOrEqual(village.foodCapacity);
      }
    }
  });

  it("daily food demand follows the P1 rebalance: 25/day per 50 villagers (was 35 under P0's 0.7)", () => {
    const world = makeQuiescentWorld(200);
    const engine = new SimulationEngine(world);
    engine.stepDay();
    // No production (all guards), no eating (needs too low to choose EAT),
    // so the only food change is the economy step. P2.1 adds storage loss
    // BEFORE gathering/demand (economySystem.ts step 0): floor(200 x 0.05)
    // = 10 spoilage, then + 4 gathered - 25 demand (0.5/capita) = 169.
    // (P1 value was 180 — no spoilage then; P2.1 value was 170.)
    // Tahap B (B1): gathering is floor(50 x 0.1 x 1.2 spring x 0.8 storm)
    // = floor(4.8) = 4, not 5 — day 1 of seed 731942 is a spring storm
    // (weatherOf roll 0.9438 >= 0.90). If the season/weather tables
    // change, update this deliberately.
    // NOTE: P0's 0.7 demand formula is GONE — Agent 03 rebalanced it
    // (balance.ts, 2 Dec 14:37) to fix the starvation extinction. This test
    // pins the NEW formula; if it changes again, update deliberately.
    expect(world.villages[0].stock.food).toBe(169);
    expect(world.villages[1].stock.food).toBe(169);
    expect(world.day).toBe(2);
  });

  it("food is clamped at 0, never negative — and the collapse fires FAMINE", () => {
    const world = makeQuiescentWorld(5);
    const engine = new SimulationEngine(world);
    engine.stepDay();
    expect(world.villages[0].stock.food).toBe(0);
    expect(world.villages[1].stock.food).toBe(0);
    const types = world.events.map((e) => e.type);
    expect(types).toContain("FAMINE");
    // P2.1 CHANGE: FOOD_SHORTAGE now ALSO fires at food 0 — correct.
    // In P1 the signal was edge-triggered only, and before was 5 (< 30
    // threshold), so no crossing existed and no FOOD_SHORTAGE fired. In
    // P2.1 the signal is level-triggered with a 10-day cooldown
    // (economySystem.ts): a persistent shortage reports even without a
    // crossing, so a village sitting at food 0 is no longer silent.
    // (Storage loss cannot zero the stock by itself — floor(5 x 0.05) = 0
    // here — so FAMINE still requires demand to drain the last units.)
    expect(types).toContain("FOOD_SHORTAGE");
  });

  it("dailyDemand keeps the P0 food minimum of 1 even for an empty village", () => {
    expect(dailyDemand("food", 0)).toBe(1);
    expect(dailyDemand("water", 0)).toBe(0);
    expect(dailyDemand("food", 50)).toBe(25); // P1 rebalance (was 35 at 0.7)
  });
});

describe("economy (live) — DEFECTS fixed by the 2 Dec rebalance (regression guards)", () => {
  it("DEFECT-01 (FIXED): food must never hit 0 during the first 100 days", () => {
    const { minFood } = runWithFoodFloor(731942, 100);
    // HISTORY: under the old balance (demand 0.7) food first hit 0 on day
    // 71 and this test FAILED. Agent 03's rebalance (demand 0.5 +
    // foraging 0.1) fixed it — food now stays in surplus. If this turns
    // red again, the balance regressed. Owner: Agent 03.
    expect(minFood).toBeGreaterThan(0);
  });

  it("DEFECT-02 (FIXED): the world must still have living NPCs after 1,000 days", () => {
    const world = createWorld(731942);
    const engine = new SimulationEngine(world);
    for (let i = 0; i < 1000; i++) engine.stepDay();
    // HISTORY: under the old balance the first death came ~day 331, 50
    // alive at day 501, 0 alive ~day 831 — total extinction by starvation.
    // Post-rebalance: 100/100 alive at day 1001.
    expect(world.npcs.filter((n) => n.alive).length).toBeGreaterThan(0);
  });
});

describe("economy (live) — canaries (these pass, and bound the defects)", () => {
  it("population holds at day 101 and water is still plentiful", () => {
    const { world } = runWithFoodFloor(731942, 100);
    // FIX3 (3 Des 2026): births flow within 100 days now — measured 108
    // alive (was exactly 100). The canary bounds collapse, not growth.
    expect(world.npcs.filter((n) => n.alive)).toHaveLength(108);
    expect(totalStock(world, "water")).toBeGreaterThan(0);
  });

  it("no FOOD_SHORTAGE or FAMINE fires in 100 days (rebalance holds)", () => {
    const world = createWorld(731942);
    const engine = new SimulationEngine(world);
    for (let i = 0; i < 100; i++) engine.stepDay();
    const types = new Set(world.events.map((e) => e.type));
    // Pre-rebalance this failed: first FOOD_SHORTAGE day 38, FAMINE 67x.
    expect(types.has("FOOD_SHORTAGE")).toBe(false);
    expect(types.has("FAMINE")).toBe(false);
    expect(types.has("DROUGHT")).toBe(false);
  });
});

describe("economy (live) — shortage-signal reachability (OBS-03/06)", () => {
  it("in 100 live days RESOURCE_SURPLUS stays rare — the P1 surplus-lock is BROKEN (P2.1)", () => {
    const world = createWorld(731942);
    const engine = new SimulationEngine(world);
    for (let i = 0; i < 100; i++) engine.stepDay();
    const surpluses = world.events.filter((e) => e.type === "RESOURCE_SURPLUS").length;

    // P2.1 CHANGE — this test used to pin the OPPOSITE: on P1 the ONLY
    // event type in 100 live days was RESOURCE_SURPLUS (26x), because
    // every stock drifted to the cap and sat there. Storage loss
    // (decay, economySystem.ts step 0) now pulls every stock to an
    // equilibrium BELOW the cap (measured per village: food ~202, water
    // ~170, gold ~213 — see balance.ts).
    // Fix1 (Wave 1 rebalance): food touches the cap transiently in the
    // early game — measured 6 surplus events in 100 days, all food,
    // days 14-73, none after births raise demand; final food settles
    // 243-258, below the 300 cap. The lock's signature is stocks
    // PINNED at the cap, and that is still absent (see the capDays pin
    // in the 1000-day test). <10 keeps the guard meaningful: it would
    // still catch a return to P1-style 26+ spam.
    expect(surpluses).toBeLessThan(10);
    // Corroboration: stocks settle below the cap instead of sitting on it.
    for (const village of world.villages) {
      expect(village.stock.food).toBeLessThan(village.foodCapacity);
      expect(village.stock.water).toBeLessThan(village.foodCapacity);
      expect(village.stock.gold).toBeLessThan(village.foodCapacity);
    }
  });

  it("no surplus spam in 100 days — stocks settle below cap (OBS-04 mechanism changed, P2.1)", () => {
    const world = createWorld(731942);
    const engine = new SimulationEngine(world);
    for (let i = 0; i < 100; i++) engine.stepDay();
    const surpluses = world.events.filter((e) => e.type === "RESOURCE_SURPLUS").length;
    // P2.1 CHANGE: on P1 this counted 26 surplus events in 100 days (630
    // in 1,000) — the edge trigger re-fired on every cap re-crossing.
    // Fix1 measured 6 in 100 days (all food, transient, days 14-73) —
    // still "no spam" against P1's 26. The OBS-04 spam mechanism itself
    // also changed: signals are now level-triggered with a 10-day
    // cooldown (economySystem.ts), so a persistent shortage/surplus
    // reports at most once per 10 days per village instead of daily.
    // This test pins the outcome (no spam); the cooldown itself is
    // pinned by Agent 03's own tests in tests/economy.test.ts.
    expect(surpluses).toBeLessThan(10);
  });
});

describe("pricing — adversarial edges", () => {
  it("empty stock hits the 4x ceiling; gold is always 1", () => {
    expect(priceOf("food", 0, 50)).toBe(8); // base 2 * 4
    expect(priceOf("gold", 0, 50)).toBe(1);
    expect(priceOf("gold", 100000, 50)).toBe(1);
  });

  it("zero population: water falls back to the base price; food hits the floor (its demand minimum is 1)", () => {
    // Water: reference stock is 0 -> early return of the base price.
    expect(priceOf("water", 100, 0)).toBe(1);
    // Food: dailyDemand("food", 0) is 1 (P0 minimum), so the reference is
    // 5, the ratio 5/100 clamps to the 0.25 floor: 2 * 0.25 = 0.5.
    expect(priceOf("food", 100, 0)).toBe(0.5);
  });

  it("negative stock is clamped to the ceiling instead of exploding the price", () => {
    expect(priceOf("food", -5, 50)).toBe(8);
    expect(Number.isFinite(priceOf("food", -5, 50))).toBe(true);
  });

  it("huge stock bottoms out at the 0.25x floor", () => {
    expect(priceOf("food", 100000, 50)).toBe(0.5); // base 2 * 0.25
  });
});
