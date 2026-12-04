import { describe, it, expect } from "vitest";
import type { NPC, Village, WorldState, WorldEvent, Memory } from "../src/core/types";
import { SeededRandom } from "../src/core/seed";
import { createWorld } from "../src/world/generator/createWorld";
import { SimulationEngine } from "../src/simulation/engine";
import {
  scoreAction,
  scoreAllActions,
  chooseAction,
} from "../src/simulation/agents/utility";
import {
  MAX_MEMORIES_PER_NPC,
  ttlForMemoryType,
  isMemoryExpired,
  recordMemory,
  expireMemories,
} from "../src/simulation/agents/memory";
import {
  relationshipStatus,
  getRelationship,
  adjustRelationship,
  applyInteraction,
  crossedMilestone,
} from "../src/simulation/agents/relationships";
import { goalForAction, selectGoal } from "../src/simulation/agents/goals";
import { simulateAgents } from "../src/simulation/agents/agentSystem";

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
    inventory: { food: 2, water: 2 },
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
    stock: { food: 100, wood: 100, stone: 70, iron: 35, water: 180, gold: 90, tools: 25, medicine: 12 },
    foodCapacity: 300,
    ...overrides,
  };
}

describe("utility AI", () => {
  it("scoring is deterministic", () => {
    const npc = makeNPC();
    const village = makeVillage();
    expect(scoreAllActions(npc, village)).toEqual(scoreAllActions(npc, village));
    expect(chooseAction(npc, village)).toBe(chooseAction(npc, village));
  });

  it("starving NPC eats", () => {
    const npc = makeNPC({ needs: { hunger: 90, thirst: 10, health: 100, safety: 100 } });
    const village = makeVillage();
    expect(chooseAction(npc, village)).toBe("EAT");
    expect(scoreAction(npc, village, "EAT")).toBe(90);
  });

  it("thirsty NPC drinks", () => {
    const npc = makeNPC({ needs: { hunger: 10, thirst: 90, health: 100, safety: 100 } });
    const village = makeVillage();
    expect(chooseAction(npc, village)).toBe("DRINK");
  });

  it("fed healthy NPC works", () => {
    const npc = makeNPC();
    const village = makeVillage();
    expect(chooseAction(npc, village)).toBe("WORK");
    // P2.1 baseline change (documented): the test village holds food 100 of
    // capacity 300, which is below the half-capacity scarcity threshold, so
    // WORK carries the scarcity bonus: base 40 + 15 * (1 - 100/150) = 45.
    // The behaviour (WORK chosen) is unchanged; only the exact score moved.
    expect(scoreAction(npc, village, "WORK")).toBe(45);
  });

  it("injured NPC rests", () => {
    const npc = makeNPC({ needs: { hunger: 10, thirst: 10, health: 30, safety: 100 } });
    const village = makeVillage();
    expect(chooseAction(npc, village)).toBe("REST");
  });

  it("unsafe NPC avoids danger", () => {
    const npc = makeNPC({ needs: { hunger: 10, thirst: 10, health: 100, safety: 20 } });
    const village = makeVillage();
    expect(chooseAction(npc, village)).toBe("AVOID_DANGER");
    expect(scoreAction(npc, village, "AVOID_DANGER")).toBe(96);
  });

  it("moderate needs NPC socializes", () => {
    const npc = makeNPC({ needs: { hunger: 48, thirst: 48, health: 100, safety: 100 } });
    // P2.1 fixture change (documented): this test is about the needs-vs-social
    // tradeoff in NORMAL conditions, so the village granary is full (food 300
    // of capacity 300 -> scarcity bonus 0). With the default fixture (food
    // 100) the P2.1 scarcity bonus would push WORK to 26 and beat SOCIALIZE
    // 25 — a scarcity response, not a failure of the moderate-needs band.
    const village = makeVillage({ stock: { food: 300, wood: 100, stone: 70, iron: 35, water: 180, gold: 90, tools: 25, medicine: 12 } });
    expect(chooseAction(npc, village)).toBe("SOCIALIZE");
  });

  it("no food means EAT scores 0", () => {
    const npc = makeNPC({ inventory: { food: 0, water: 2 } });
    const village = makeVillage({ stock: { food: 0, wood: 100, stone: 70, iron: 35, water: 180, gold: 90, tools: 25, medicine: 12 } });
    expect(scoreAction(npc, village, "EAT")).toBe(0);
  });

  it("urgency curve halves moderate hunger", () => {
    const village = makeVillage();
    const npc40 = makeNPC({ needs: { hunger: 40, thirst: 10, health: 100, safety: 100 } });
    const npc50 = makeNPC({ needs: { hunger: 50, thirst: 10, health: 100, safety: 100 } });
    expect(scoreAction(npc40, village, "EAT")).toBe(16);
    expect(scoreAction(npc50, village, "EAT")).toBe(50);
  });
});

describe("memory", () => {
  it("gossip TTL is 3 days", () => {
    const memory: Memory = { eventId: "e1", day: 1, type: "GOSSIP", summary: "x", importance: 5 };
    expect(isMemoryExpired(memory, 4)).toBe(false);
    expect(isMemoryExpired(memory, 5)).toBe(true);
    expect(ttlForMemoryType("GOSSIP")).toBe(3);
  });

  it("grudge TTL is 30 days", () => {
    const memory: Memory = { eventId: "e1", day: 1, type: "GRUDGE", summary: "x", importance: 5 };
    expect(isMemoryExpired(memory, 31)).toBe(false);
    expect(isMemoryExpired(memory, 32)).toBe(true);
  });

  it("unknown type uses default TTL 7", () => {
    expect(ttlForMemoryType("RUMOR")).toBe(7);
    const memory: Memory = { eventId: "e1", day: 1, type: "RUMOR", summary: "x", importance: 5 };
    expect(isMemoryExpired(memory, 8)).toBe(false);
    expect(isMemoryExpired(memory, 9)).toBe(true);
  });

  it("expireMemories removes only expired, keeps order", () => {
    const gossip: Memory = { eventId: "e1", day: 1, type: "GOSSIP", summary: "g", importance: 5 };
    const help: Memory = { eventId: "e2", day: 1, type: "HELP", summary: "h", importance: 5 };
    const grudge: Memory = { eventId: "e3", day: 1, type: "GRUDGE", summary: "gr", importance: 5 };
    const npc = makeNPC({ memories: [gossip, help, grudge] });
    const removed = expireMemories(npc, 5);
    expect(removed).toHaveLength(1);
    expect(removed[0].type).toBe("GOSSIP");
    expect(npc.memories).toHaveLength(2);
    expect(npc.memories[0].type).toBe("HELP");
    expect(npc.memories[1].type).toBe("GRUDGE");
  });

  it("recordMemory caps at 50 keeping highest importance", () => {
    const npc = makeNPC();
    for (let i = 0; i < MAX_MEMORIES_PER_NPC; i++) {
      recordMemory(npc, { eventId: `m${i}`, day: 1, type: "GOSSIP", summary: "x", importance: 10 });
    }
    for (let i = 0; i < 5; i++) {
      recordMemory(npc, { eventId: `hi${i}`, day: 1, type: "GOSSIP", summary: "x", importance: 90 });
    }
    expect(npc.memories).toHaveLength(50);
    expect(npc.memories.filter((m) => m.importance === 90)).toHaveLength(5);
  });
});

describe("relationships", () => {
  it("adjustment clamps to -100..100", () => {
    const npc = makeNPC({ relationships: { x: 95 } });
    expect(adjustRelationship(npc, "x", 150)).toBe(100);
    const fresh = makeNPC();
    expect(adjustRelationship(fresh, "y", -150)).toBe(-100);
    expect(getRelationship(fresh, "missing")).toBe(0);
  });

  it("HELP adds +8 both ways", () => {
    const a = makeNPC({ id: "a" });
    const b = makeNPC({ id: "b" });
    expect(applyInteraction(a, b, "HELP")).toEqual({ actorValue: 8, targetValue: 8 });
    expect(applyInteraction(a, b, "ATTACK")).toEqual({ actorValue: -17, targetValue: -17 });
  });

  it("self interaction is a no-op", () => {
    const a = makeNPC({ id: "a" });
    const result = applyInteraction(a, a, "HELP");
    expect(result.actorValue).toBe(0);
    expect(result.targetValue).toBe(0);
    expect(a.relationships["a"]).toBeUndefined();
  });

  it("milestones", () => {
    expect(crossedMilestone(48, 50)).toBe("FRIEND");
    expect(crossedMilestone(52, 50)).toBeNull();
    expect(crossedMilestone(-48, -50)).toBe("ENEMY");
    expect(crossedMilestone(0, 10)).toBeNull();
    expect(relationshipStatus(-50)).toBe("ENEMY");
    expect(relationshipStatus(-10)).toBe("NEUTRAL");
    expect(relationshipStatus(10)).toBe("WARM");
    expect(relationshipStatus(50)).toBe("FRIEND");
  });
});

describe("goals", () => {
  it("goal mapping follows the chosen action", () => {
    const starving = makeNPC({ needs: { hunger: 90, thirst: 10, health: 100, safety: 100 } });
    const village = makeVillage();
    expect(selectGoal(starving, village)).toBe("SEEK_FOOD");
    const dead = makeNPC({ alive: false });
    expect(selectGoal(dead, village)).toBe("IDLE");
    expect(goalForAction("WORK")).toBe("WORK");
  });
});

describe("simulation", () => {
  it("simulateAgents is deterministic", () => {
    const a = createWorld(99);
    const b = createWorld(99);
    simulateAgents(a, new SeededRandom(123), () => {});
    simulateAgents(b, new SeededRandom(123), () => {});
    expect(a.npcs).toEqual(b.npcs);
    expect(a.villages).toEqual(b.villages);
  });

  it("death emits NPC_DIED and witnesses remember", () => {
    const world = createWorld(7);
    const npc0 = world.npcs[0];
    npc0.needs = { hunger: 100, thirst: 100, health: 1, safety: 100 };
    npc0.inventory = {};
    world.villages[0].stock.food = 0;
    world.villages[0].stock.water = 0;
    const emitted: WorldEvent[] = [];
    simulateAgents(world, new SeededRandom(5), (e) => emitted.push(e));
    expect(npc0.alive).toBe(false);
    const death = emitted.find((e) => e.type === "NPC_DIED" && e.actorId === npc0.id);
    expect(death).toBeDefined();
    const witness = world.npcs[1];
    const witnessMemory = witness.memories.find(
      (m) => m.type === "DEATH_WITNESSED" && m.eventId === death!.id
    );
    expect(witnessMemory).toBeDefined();
  });

  it("befriending emits NPC_BEFRIENDED", () => {
    const actor = makeNPC({
      id: "npc_a",
      name: "Actor A.",
      // Creation needs 35/33: simulateAgents raises hunger +7 / thirst +9
      // before choosing, so at decision time they are 42/42 — the SOCIALIZE
      // band (EAT 16.8, DRINK 16.8, WORK 24, SOCIALIZE 25).
      needs: { hunger: 35, thirst: 33, health: 100, safety: 100 },
      inventory: {},
      relationships: { npc_b: 48 },
    });
    const peer = makeNPC({
      id: "npc_b",
      name: "Peer B.",
      needs: { hunger: 10, thirst: 10, health: 100, safety: 100 },
      inventory: {},
    });
    // P2.1 fixture change (documented): this test is about befriending
    // mechanics, not scarcity, so the village granary is full (food 300 of
    // capacity 300 -> WORK scarcity bonus 0). With the default fixture
    // (food 100) the bonus would make WORK 29 beat SOCIALIZE 27.5 and the
    // actor would work instead of socializing.
    const world: WorldState = {
      version: 1,
      seed: 1,
      day: 1,
      tick: 0,
      mode: "mortal",
      paused: false,
      mapWidth: 64,
      mapHeight: 64,
      factions: [],
      events: [],
      nextEventNumber: 1,
      villages: [makeVillage({ stock: { food: 300, wood: 100, stone: 70, iron: 35, water: 180, gold: 90, tools: 25, medicine: 12 } })],
      npcs: [actor, peer],
    };
    const emitted: WorldEvent[] = [];
    simulateAgents(world, new SeededRandom(1), (e) => emitted.push(e));
    const befriend = emitted.find(
      (e) => e.type === "NPC_BEFRIENDED" && e.actorId === "npc_a" && e.targetId === "npc_b"
    );
    expect(befriend).toBeDefined();
    expect(actor.relationships["npc_b"]).toBe(56);
    expect(peer.relationships["npc_a"]).toBe(8);
    expect(actor.memories.some((m) => m.type === "HELP")).toBe(true);
  });

  it("engine steps stay deterministic over 5 days", () => {
    const a = createWorld(99);
    const b = createWorld(99);
    const engineA = new SimulationEngine(a);
    const engineB = new SimulationEngine(b);
    for (let i = 0; i < 5; i++) {
      engineA.stepDay();
      engineB.stepDay();
    }
    expect(a).toEqual(b);
  });
});