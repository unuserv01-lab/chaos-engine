/**
 * CHAOS ENGINE — adversarial red-team tests (Agent 07, QA — INDEPENDENT).
 *
 * These tests do not verify that the happy path works. They actively try to
 * BREAK the simulation the ways a careless change (or a hostile input) could:
 * mutate the world through the renderer's reference, interleave two engines
 * on one world, feed the engine an empty or malformed world, and run the
 * world long enough that hidden invariant violations would surface.
 *
 * Tests that PASS here demonstrate a vulnerability (they assert the attack
 * SUCCEEDS) — that is intentional. Each one is labelled with the OBS id it
 * feeds in the QA report, where the fix is proposed. A passing test here
 * means "the hole is real and proven", not "everything is fine".
 */
import { describe, expect, it } from "vitest";
import { createWorld } from "../src/world/generator/createWorld";
import { SimulationEngine } from "../src/simulation/engine";
import type { WorldState } from "../src/core/types";

function runDays(seed: number, days: number): WorldState {
  const world = createWorld(seed);
  const engine = new SimulationEngine(world);
  for (let i = 0; i < days; i++) engine.stepDay();
  return world;
}

describe("adversarial — renderer can mutate the world (OBS-01)", () => {
  it("a renderer-style direct mutation corrupts the run and breaks determinism", () => {
    const control = runDays(731942, 5);

    // WorldScene holds the LIVE WorldState by reference (not a read-only
    // projection). Anything with that reference can do this — and the
    // simulation cannot heal it: dead NPCs stay dead, nothing resurrects.
    const attacked = createWorld(731942);
    const rendererView: WorldState = attacked; // <- what WorldScene receives
    rendererView.npcs[0].alive = false;
    rendererView.npcs[0].needs.health = 0;
    const engine = new SimulationEngine(attacked);
    for (let i = 0; i < 5; i++) engine.stepDay();

    // The mutation is real and persistent: the NPC stays dead, the control
    // stays alive, and the runs diverge (dead NPC produces nothing).
    expect(attacked.npcs[0].alive).toBe(false);
    expect(control.npcs[0].alive).toBe(true);
    expect(attacked).not.toEqual(control);
    // And the corruption is SILENT: no NPC_DIED event was ever emitted for
    // npc_0001, because the simulation did not kill it — violating "every
    // consequential action emits an event".
    expect(attacked.events.some((e) => e.type === "NPC_DIED" && e.actorId === "npc_0001")).toBe(false);
  });
});

describe("adversarial — engine RNG is construction-time state (OBS-05, FIXED Phase B)", () => {
  it("two engines interleaved on one world now AGREE with a single engine", () => {
    const control = runDays(731942, 20);

    const world = createWorld(731942);
    const engineA = new SimulationEngine(world);
    const engineB = new SimulationEngine(world); // built at day 1, then idle
    for (let i = 0; i < 10; i++) engineA.stepDay(); // days 1..10
    for (let i = 0; i < 10; i++) engineB.stepDay(); // days 11..20

    // OBS-05 FIX (Phase B integration, Muse): the RNG is now derived fresh
    // inside stepDay from (seed, day) instead of being held as
    // construction-time state, so the idle-built engineB no longer draws
    // from a stale stream. This test used to assert DIVERGENCE (proving the
    // hole); it now asserts AGREEMENT as a regression guard for the fix.
    expect(world).toEqual(control);
  });
});

describe("adversarial — malformed worlds", () => {
  it("an empty world (0 NPCs) steps without crashing; food drains from demand + storage loss", () => {
    const world = createWorld(731942);
    world.npcs = [];
    const engine = new SimulationEngine(world);
    expect(() => {
      for (let i = 0; i < 5; i++) engine.stepDay();
    }).not.toThrow();
    expect(world.day).toBe(6);
    expect(world.tick).toBe(5);
    // P2.1 CHANGE (was: "food still drains 1/day/village", 160 -> 155):
    // Agent 03's storage loss now drains stock too. Per village, food
    // walks 160 -> 151 -> 143 -> 135 -> 128 -> 121: each day decay
    // floor(stock x 0.05) then demand floor 1 (dailyDemand("food", 0)).
    // Water walks 180 -> 175: decay floor(stock x 0.01) = 1/day, and at
    // population 0 there is no gathering and no demand.
    expect(world.villages[0].stock.food).toBe(121);
    expect(world.villages[1].stock.food).toBe(121);
    expect(world.villages[0].stock.water).toBe(175); // was 180 on P1 (no decay)
  });

  it("an NPC with a missing village is skipped safely (needs still rise, no crash)", () => {
    const world = createWorld(731942);
    const orphan = world.npcs[0];
    orphan.villageId = "village_missing";
    orphan.needs = { hunger: 20, thirst: 20, health: 100, safety: 100 };
    orphan.inventory = {};
    const engine = new SimulationEngine(world);
    expect(() => engine.stepDay()).not.toThrow();
    // Needs increment happens BEFORE the village lookup, so they still rise;
    // the NPC then skips eat/drink/work entirely.
    expect(orphan.needs.hunger).toBe(27);
    expect(orphan.needs.thirst).toBe(29);
    expect(orphan.alive).toBe(true);
  });
});

describe("adversarial — long-run invariants (400–1000 days)", () => {
  it("all event ids stay unique across 1,000 days", () => {
    const world = runDays(731942, 1000);
    const ids = world.events.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(world.events.length).toBeLessThanOrEqual(5000);
  });

  it("no NPC ever holds more than the 50-memory cap across 400 days", () => {
    const world = runDays(731942, 400);
    for (const npc of world.npcs) {
      expect(npc.memories.length).toBeLessThanOrEqual(50);
    }
  });

  it("every relationship stays inside [-100, 100] across 400 days", () => {
    const world = runDays(731942, 400);
    for (const npc of world.npcs) {
      for (const value of Object.values(npc.relationships)) {
        expect(value).toBeGreaterThanOrEqual(-100);
        expect(value).toBeLessThanOrEqual(100);
      }
    }
  });

  it("every need stays inside [0, 100] across 400 days", () => {
    const world = runDays(731942, 400);
    for (const npc of world.npcs) {
      for (const value of Object.values(npc.needs)) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(100);
      }
    }
  });
});
