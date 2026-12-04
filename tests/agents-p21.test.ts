import { describe, it, expect } from "vitest";
import type { NPC, Village, WorldEvent } from "../src/core/types";
import { SeededRandom } from "../src/core/seed";
import { createWorld } from "../src/world/generator/createWorld";
import { SimulationEngine } from "../src/simulation/engine";
import {
  scoreAction,
  chooseAction,
  countCloseTies,
  SOCIALIZE_BASE,
  SOCIALIZE_BONUS_MAX,
  SOCIALIZE_CLOSE_TIE_THRESHOLD,
  WORK_BASE,
  WORK_SCARCITY_BONUS_MAX,
  WORK_SCARCITY_THRESHOLD_RATIO,
} from "../src/simulation/agents/utility";
import { pickSocialPeer } from "../src/simulation/agents/agentSystem";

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
    stock: {
      food: 300,
      wood: 100,
      stone: 70,
      iron: 35,
      water: 180,
      gold: 90,
      tools: 25,
      medicine: 12,
    },
    foodCapacity: 300,
    ...overrides,
  };
}

function villageWithFood(food: number): Village {
  return makeVillage({
    stock: {
      food,
      wood: 100,
      stone: 70,
      iron: 35,
      water: 180,
      gold: 90,
      tools: 25,
      medicine: 12,
    },
  });
}

function npcWithTies(count: number, value = 25): NPC {
  const relationships: Record<string, number> = {};
  for (let i = 0; i < count; i++) relationships[`npc_peer_${i}`] = value;
  return makeNPC({ relationships });
}

describe("P2.1 — SOCIALIZE diminishing returns", () => {
  it("bonus saturates: exact values", () => {
    const village = makeVillage();
    const cases: Array<[number, number]> = [
      [0, 25],
      [1, 27.5],
      [2, 28.33],
      [5, 29.17],
      [10, 29.55],
      [50, 29.9],
    ];
    for (const [ties, expected] of cases) {
      const score = scoreAction(npcWithTies(ties), village, "SOCIALIZE");
      expect(score).toBeCloseTo(expected, 2);
    }
    expect(countCloseTies(npcWithTies(7))).toBe(7);
    expect(countCloseTies(npcWithTies(1, 19))).toBe(0);
    expect(scoreAction(npcWithTies(1, 19), village, "SOCIALIZE")).toBeCloseTo(
      25,
      2,
    );
  });

  it("marginal gains strictly shrink", () => {
    const village = makeVillage();
    const score = (n: number): number =>
      scoreAction(npcWithTies(n), village, "SOCIALIZE");
    // Compare PER-TIE average gains: the intervals have different widths
    // (1, 1, 3, 5, 40 ties), so total gains are not comparable — only the
    // gain per additional tie is. Each extra tie must add strictly less
    // than the previous one (diminishing returns, hyperbolic curve).
    const perTie01 = (score(1) - score(0)) / 1;
    const perTie12 = (score(2) - score(1)) / 1;
    const perTie25 = (score(5) - score(2)) / 3;
    const perTie510 = (score(10) - score(5)) / 5;
    const perTie1050 = (score(50) - score(10)) / 40;
    expect(perTie12).toBeLessThan(perTie01);
    expect(perTie25).toBeLessThan(perTie12);
    expect(perTie510).toBeLessThan(perTie25);
    expect(perTie1050).toBeLessThan(perTie510);
  });

  it("SOCIALIZE never exceeds 30 even with 500 ties", () => {
    const score = scoreAction(npcWithTies(500), makeVillage(), "SOCIALIZE");
    expect(score).toBeLessThan(30);
    expect(score).toBeGreaterThan(29.9);
  });

  it("constants are the documented values", () => {
    expect(SOCIALIZE_BASE).toBe(25);
    expect(SOCIALIZE_BONUS_MAX).toBe(5);
    expect(SOCIALIZE_CLOSE_TIE_THRESHOLD).toBe(20);
  });
});

describe("P2.1 — WORK scarcity response", () => {
  it("bonus is 0 at/above half capacity", () => {
    const npc = makeNPC();
    expect(scoreAction(npc, villageWithFood(300), "WORK")).toBeCloseTo(40, 2);
    expect(scoreAction(npc, villageWithFood(150), "WORK")).toBeCloseTo(40, 2);
  });

  it("bonus grows as food falls", () => {
    const npc = makeNPC();
    expect(scoreAction(npc, villageWithFood(100), "WORK")).toBeCloseTo(45, 2);
    expect(scoreAction(npc, villageWithFood(30), "WORK")).toBeCloseTo(52, 2);
    expect(scoreAction(npc, villageWithFood(0), "WORK")).toBeCloseTo(55, 2);
  });

  it("WORK beats SOCIALIZE when fresh and the granary is empty", () => {
    const npc = npcWithTies(50);
    const village = villageWithFood(0);
    expect(chooseAction(npc, village)).toBe("WORK");
  });

  it("urgency still wins over WORK when truly hungry", () => {
    const npc = makeNPC({ needs: { hunger: 90, thirst: 10, health: 100, safety: 100 } });
    const village = villageWithFood(30);
    expect(chooseAction(npc, village)).toBe("EAT");
  });

  it("constants are the documented values", () => {
    expect(WORK_BASE).toBe(20);
    expect(WORK_SCARCITY_BONUS_MAX).toBe(15);
    expect(WORK_SCARCITY_THRESHOLD_RATIO).toBe(0.5);
  });
});

describe("P2.1 — no permanent lock (action distribution sweep)", () => {
  it("no single action dominates the state space", () => {
    const counts: Record<string, number> = {
      EAT: 0,
      DRINK: 0,
      AVOID_DANGER: 0,
      REST: 0,
      WORK: 0,
      SOCIALIZE: 0,
    };
    let total = 0;
    for (const hunger of [10, 30, 48, 60, 90]) {
      for (const thirst of [10, 30, 48, 60, 90]) {
        for (const ties of [0, 3, 10, 30]) {
          for (const food of [0, 30, 150, 300]) {
            const npc = npcWithTies(ties);
            npc.needs = { hunger, thirst, health: 100, safety: 100 };
            const village = villageWithFood(food);
            const action = chooseAction(npc, village);
            counts[action] = (counts[action] ?? 0) + 1;
            total++;
          }
        }
      }
    }
    expect(total).toBe(400);
    const share = (action: string): number => (counts[action] ?? 0) / total;
    expect(share("WORK")).toBeGreaterThanOrEqual(0.1);
    expect(share("SOCIALIZE")).toBeGreaterThanOrEqual(0.02);
    expect(share("SOCIALIZE")).toBeLessThanOrEqual(0.6);
    expect(share("EAT")).toBeGreaterThan(0);
    expect(share("DRINK")).toBeGreaterThan(0);
    const maxShare = Math.max(...Object.values(counts)) / total;
    expect(maxShare).toBeLessThan(0.8);
  });

  it("saturated ties still work when fresh and food is scarce", () => {
    const npc = npcWithTies(50);
    const village = villageWithFood(0);
    expect(chooseAction(npc, village)).toBe("WORK");
  });

  it("saturated ties still socialize at moderate needs in a full village", () => {
    const npc = npcWithTies(50);
    npc.needs = { hunger: 48, thirst: 48, health: 100, safety: 100 };
    const village = villageWithFood(300);
    expect(chooseAction(npc, village)).toBe("SOCIALIZE");
  });
});

describe("P2.1 — peer preference (OBS-07)", () => {
  it("pickSocialPeer is deterministic", () => {
    const npc = makeNPC({ relationships: {} });
    const peers: NPC[] = [
      makeNPC({ id: "peer_stranger" }),
      makeNPC({ id: "peer_friend20" }),
      makeNPC({ id: "peer_friend50" }),
    ];
    npc.relationships = {
      peer_stranger: 0,
      peer_friend20: 20,
      peer_friend50: 50,
    };
    const first = pickSocialPeer(npc, peers, new SeededRandom(1));
    const second = pickSocialPeer(npc, peers, new SeededRandom(1));
    expect(first.id).toBe(second.id);
  });

  it("pickSocialPeer prefers friends over strangers", () => {
    const npc = makeNPC();
    const stranger = makeNPC({ id: "peer_stranger" });
    const friend = makeNPC({ id: "peer_friend" });
    npc.relationships = { peer_stranger: 0, peer_friend: 50 };
    const peers: NPC[] = [stranger, friend];
    const rng = new SeededRandom(42);
    let friendPicks = 0;
    let strangerPicks = 0;
    for (let i = 0; i < 200; i++) {
      const picked = pickSocialPeer(npc, peers, rng);
      if (picked.id === "peer_friend") friendPicks++;
      else if (picked.id === "peer_stranger") strangerPicks++;
    }
    expect(friendPicks).toBeGreaterThan(100);
    expect(strangerPicks).toBeLessThan(100);
  });
});

describe("P2.1 — long-run stability (2000 days)", () => {
  it("world survives 2000 days with no starvation deaths and friendships form", () => {
    const world = createWorld(731942);
    const engine = new SimulationEngine(world);
    const emitted: WorldEvent[] = [];
    for (let day = 0; day < 2000; day++) {
      engine.stepDay();
    }
    void emitted;
    // Tahap B (lifecycle): old-age deaths + births move the population by
    // design, so the P1 pin "exactly 100" is gone. Measured on fix1 code:
    // 140 alive (the 2x70 birth cap), 0 starvation deaths. The intent
    // that survives is "population holds" — no extinction spiral, no
    // collapse — plus zero NPC_DIED (starvation) below.
    const alive2000 = world.npcs.filter((n) => n.alive).length;
    expect(alive2000).toBeGreaterThanOrEqual(80);
    expect(alive2000).toBeLessThanOrEqual(140);
    const totalFood = world.villages.reduce((sum, v) => sum + v.stock.food, 0);
    expect(totalFood).toBeGreaterThan(0);
    expect(world.events.filter((e) => e.type === "NPC_DIED").length).toBe(0);
    expect(
      world.events.filter((e) => e.type === "NPC_BEFRIENDED").length,
    ).toBeGreaterThan(0);
  });
});
