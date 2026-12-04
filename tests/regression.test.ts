/**
 * CHAOS ENGINE — acceptance-criteria regression tests (Agent 07, QA).
 *
 * Each test maps to a checkbox in docs/ACCEPTANCE_CRITERIA.md (section
 * noted in the test name). Presentation criteria (pixel map rendering,
 * visible HUD, buttons) cannot be verified in the node test environment —
 * they are PENDING in the QA report, not faked here.
 *
 * The controlled agent tests pin the CURRENT P1 rules as read at 14:37 UTC
 * 2 Dec (utility urgency curve: EAT/DRINK score 40% below need 50, full
 * above; WORK base 20). If Agent 02 retunes the curve, these tests SHOULD
 * fail — that is the regression signal, and the report says so.
 */
import { describe, expect, it } from "vitest";
import { createWorld } from "../src/world/generator/createWorld";
import { SeededRandom } from "../src/core/seed";
import { SimulationEngine } from "../src/simulation/engine";
import { simulateAgents } from "../src/simulation/agents/agentSystem";
import type { NPC, WorldEvent, WorldState } from "../src/core/types";

const PROFESSIONS = ["farmer", "merchant", "hunter", "miner", "guard", "craftsman"];

/** Force one NPC into a known state for a controlled single-step test. */
function rigNPC(world: WorldState, index: number, needs: NPC["needs"], inventory: NPC["inventory"]): NPC {
  const npc = world.npcs[index];
  npc.needs = { ...needs };
  npc.inventory = { ...inventory };
  return npc;
}

describe("regression — world generation (AC: World generation)", () => {
  it("every NPC is valid: unique id, real village/faction/profession, sane needs/inventory/position", () => {
    const world = createWorld(731942);
    const villageIds = new Set(world.villages.map((v) => v.id));
    const factionIds = new Set(world.factions.map((f) => f.id));
    const ids = new Set<string>();
    for (const npc of world.npcs) {
      expect(ids.has(npc.id)).toBe(false);
      ids.add(npc.id);
      expect(villageIds.has(npc.villageId)).toBe(true);
      expect(factionIds.has(npc.factionId)).toBe(true);
      expect(PROFESSIONS).toContain(npc.profession);
      for (const value of Object.values(npc.needs)) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(100);
      }
      for (const value of Object.values(npc.inventory)) {
        expect(value).toBeGreaterThanOrEqual(0);
      }
      expect(typeof npc.alive).toBe("boolean");
      expect(npc.x).toBeGreaterThanOrEqual(0);
      expect(npc.x).toBeLessThanOrEqual(63);
      expect(npc.y).toBeGreaterThanOrEqual(0);
      expect(npc.y).toBeLessThanOrEqual(63);
      const village = world.villages.find((v) => v.id === npc.villageId)!;
      expect(Math.abs(npc.x - village.x)).toBeLessThanOrEqual(5);
      expect(Math.abs(npc.y - village.y)).toBeLessThanOrEqual(5);
    }
    expect(ids.size).toBe(100);
  });

  it("locked geography: Ashford (17,19) and Mossreach (47,43), 50 NPCs each; factions as frozen", () => {
    const world = createWorld();
    expect(world.seed).toBe(731942);
    expect(world.villages[0]).toMatchObject({ name: "Ashford", x: 17, y: 19, population: 50 });
    expect(world.villages[1]).toMatchObject({ name: "Mossreach", x: 47, y: 43, population: 50 });
    expect(world.npcs.filter((n) => n.villageId === "village_01")).toHaveLength(50);
    expect(world.npcs.filter((n) => n.villageId === "village_02")).toHaveLength(50);
    expect(world.factions).toEqual([
      { id: "faction_01", name: "The Ashen Compact", villageId: "village_01", influence: 60, treasury: 250 },
      { id: "faction_02", name: "Mossreach Guild", villageId: "village_02", influence: 55, treasury: 220 },
      { id: "faction_03", name: "The Free Company", villageId: "village_01", influence: 20, treasury: 80 },
    ]);
    expect(world.mapWidth).toBe(64);
    expect(world.mapHeight).toBe(64);
    expect(world.version).toBe(1);
  });
});

describe("regression — simulation (AC: Simulation)", () => {
  it("one step advances exactly one game day (and 5 steps advance 5 days)", () => {
    const world = createWorld(731942);
    const engine = new SimulationEngine(world);
    engine.stepDay();
    expect(world.day).toBe(2);
    expect(world.tick).toBe(1);
    for (let i = 0; i < 4; i++) engine.stepDay();
    expect(world.day).toBe(6);
    expect(world.tick).toBe(5);
  });

  it("hunger rises +7 and thirst +9 per day when the NPC works (no eating/drinking)", () => {
    const world = createWorld(731942);
    for (const village of world.villages) {
      village.stock.food = 0;
      village.stock.water = 0;
    }
    const npc = rigNPC(world, 0, { hunger: 10, thirst: 10, health: 100, safety: 100 }, { food: 0, water: 0 });
    // EAT/DRINK score 0 (nothing available) -> WORK wins -> needs untouched.
    new SimulationEngine(world).stepDay();
    expect(npc.needs.hunger).toBe(17);
    expect(npc.needs.thirst).toBe(19);
  });

  it("a hungry NPC eats from inventory: hunger -48, food -1", () => {
    const world = createWorld(731942);
    const npc = rigNPC(world, 0, { hunger: 60, thirst: 40, health: 100, safety: 100 }, { food: 1, water: 0 });
    new SimulationEngine(world).stepDay();
    // 60 + 7 = 67, then EAT from inventory: 67 - 48 = 19. Thirst untouched by food.
    expect(npc.needs.hunger).toBe(19);
    expect(npc.inventory.food).toBe(0);
    expect(npc.needs.thirst).toBe(49);
  });

  it("a thirsty NPC drinks from village stock: thirst -55, stock -1", () => {
    // Tested through simulateAgents directly (not the engine): the economy
    // phase also moves water (gathering +35, demand -25 per village), which
    // would mask the exact -1 of the drink. The agent rule itself is exact.
    const world = createWorld(731942);
    // Keep every other NPC calm so only npc[0] drinks this step.
    for (const n of world.npcs) {
      n.needs = { hunger: 10, thirst: 10, health: 100, safety: 100 };
      n.inventory = { food: 0, water: 0 };
    }
    const village = world.villages[0];
    const npc = rigNPC(world, 0, { hunger: 10, thirst: 60, health: 100, safety: 100 }, { food: 0, water: 0 });
    const waterBefore = village.stock.water;
    simulateAgents(world, new SeededRandom(1), () => {});
    // 60 + 9 = 69, then DRINK from village stock: 69 - 55 = 14.
    expect(npc.needs.thirst).toBe(14);
    expect(village.stock.water).toBe(waterBefore - 1);
  });

  it("starvation reduces health by 12 when hunger >= 95 and no food is available", () => {
    const world = createWorld(731942);
    for (const village of world.villages) village.stock.food = 0;
    const npc = rigNPC(world, 0, { hunger: 96, thirst: 40, health: 100, safety: 100 }, {});
    new SimulationEngine(world).stepDay();
    expect(npc.needs.health).toBe(88);
    expect(npc.alive).toBe(true);
  });

  it("death emits NPC_DIED with day/actor/location/id, bumps nextEventNumber, witnesses remember it", () => {
    const world = createWorld(7);
    for (const village of world.villages) {
      village.stock.food = 0;
      village.stock.water = 0;
    }
    const npc0 = rigNPC(world, 0, { hunger: 100, thirst: 100, health: 1, safety: 100 }, {});
    const witness = world.npcs[1];
    new SimulationEngine(world).stepDay();

    expect(npc0.alive).toBe(false);
    // Exactly one death event — but the step may ALSO emit economy events
    // (e.g. FOOD_SHORTAGE: farmers produce into the empty village stock
    // during the agent phase, then demand drops it below the threshold).
    // That count depends on Agent 03's tuning, so assert the death event
    // precisely and the ledger accounting generally.
    const deaths = world.events.filter((e) => e.type === "NPC_DIED");
    expect(deaths).toHaveLength(1);
    const death = deaths[0];
    expect(death.day).toBe(1); // day at emission time, before the increment
    expect(death.actorId).toBe(npc0.id);
    expect(death.locationId).toBe(npc0.villageId);
    expect(death.id).toMatch(/^event_\d{6}$/);
    expect(death.data.cause).toBe("starvation");
    expect(world.nextEventNumber).toBe(1 + world.events.length);

    const memory = witness.memories.find((m) => m.type === "DEATH_WITNESSED");
    expect(memory).toBeDefined();
    expect(memory!.eventId).toBe(death.id); // memory links to the exact event
  });

  it("event ledger caps at 5000: oldest evicted, newest kept", () => {
    const world = createWorld(7);
    const dummies: WorldEvent[] = Array.from({ length: 5000 }, (_, i) => ({
      id: `old_${String(i + 1).padStart(6, "0")}`,
      day: 1,
      type: "OLD",
      data: {},
      consequences: [],
    }));
    world.events = dummies;
    world.nextEventNumber = 5001;
    for (const village of world.villages) {
      village.stock.food = 0;
      village.stock.water = 0;
    }
    rigNPC(world, 0, { hunger: 100, thirst: 100, health: 1, safety: 100 }, {});
    new SimulationEngine(world).stepDay();

    // The cap holds regardless of how many events the step emitted: the
    // emitted count is read back from nextEventNumber, so this stays valid
    // even if Agent 03's tuning changes the economy events in this step.
    const emitted = world.nextEventNumber - 5001;
    expect(emitted).toBeGreaterThanOrEqual(1);
    expect(world.events).toHaveLength(5000);
    expect(world.events[0].id).toBe(`old_${String(emitted + 1).padStart(6, "0")}`);
    expect(world.events.some((e) => e.type === "NPC_DIED")).toBe(true);
    expect(world.events[world.events.length - 1].id).toMatch(/^event_\d{6}$/);
  });

  it("every event's data holds plain values only (string | number | boolean)", () => {
    const world = createWorld(731942);
    const engine = new SimulationEngine(world);
    for (let i = 0; i < 100; i++) engine.stepDay();
    expect(world.events.length).toBeGreaterThan(0);
    for (const event of world.events) {
      for (const value of Object.values(event.data)) {
        expect(["string", "number", "boolean"]).toContain(typeof value);
      }
    }
  });
});
