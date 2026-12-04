/**
 * B6 — Living relations (Tahap B, FROZEN_CONTRACTS §12.3).
 *
 * Decay after idle days, no decay on fresh interaction, FRIEND auto-help
 * for a starving NPC, ENEMY talk refusal. Also guards the two load-bearing
 * Wave 1 values this feature must never disturb (CHAT +4, birth bond 12).
 */
import { describe, it, expect } from "vitest";
import type { NPC, Village, WorldState, WorldEvent } from "../src/core/types";
import {
  INTERACTION_DELTAS,
  adjustRelationship,
  applyInteraction,
  daysSinceInteraction,
  decayStep,
  isDecayEligible,
  simulateRelationships,
  simulateFriendHelp,
  simulateRelationshipDecay,
  DECAY_IDLE_DAYS,
  DECAY_MIN_ABS,
  MUTUAL_BOND_FLOOR,
  FRIEND_THRESHOLD,
} from "../src/simulation/agents/relationships";
import { BIRTH_BOND_THRESHOLD } from "../src/simulation/lifecycle/lifecycle";
import { applyTalkEffects, ENEMY_REFUSAL_REASON } from "../src/simulation/dialogue/dialogue";
import { talkTo } from "../src/player/actions";
import { createPlayer } from "../src/player/player";

function makeNPC(overrides: Partial<NPC> = {}): NPC {
  return {
    id: "npc_a",
    name: "Test A.",
    age: 30,
    x: 17,
    y: 19,
    villageId: "village_01",
    factionId: "faction_01",
    profession: "farmer",
    needs: { hunger: 10, thirst: 10, health: 100, safety: 100 },
    inventory: {},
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

function makeWorld(npcs: NPC[], villages: Village[], day = 10): WorldState {
  return {
    version: 1,
    seed: 1,
    day,
    tick: 0,
    mode: "mortal",
    paused: false,
    mapWidth: 64,
    mapHeight: 64,
    factions: [],
    events: [],
    nextEventNumber: 1,
    villages,
    npcs,
  };
}

describe("B6 guards — load-bearing Wave 1 values", () => {
  it("CHAT stays +4 (fix3 bond fix — the 20/30 gate depends on it)", () => {
    expect(INTERACTION_DELTAS.CHAT).toBe(4);
    expect(INTERACTION_DELTAS.HELP).toBe(8);
  });

  it("birth bond threshold stays 12", () => {
    expect(BIRTH_BOND_THRESHOLD).toBe(12);
  });
});

describe("interaction clock", () => {
  it("applyInteraction with a day stamps both sides", () => {
    const a = makeNPC({ id: "npc_a" });
    const b = makeNPC({ id: "npc_b" });
    applyInteraction(a, b, "CHAT", 10);
    expect(a.lastInteractionDay?.["npc_b"]).toBe(10);
    expect(b.lastInteractionDay?.["npc_a"]).toBe(10);
    expect(a.relationships["npc_b"]).toBe(4);
    expect(b.relationships["npc_a"]).toBe(4);
  });

  it("applyInteraction without a day leaves the clock untouched", () => {
    const a = makeNPC({ id: "npc_a" });
    const b = makeNPC({ id: "npc_b" });
    applyInteraction(a, b, "CHAT");
    expect(a.lastInteractionDay).toBeUndefined();
    expect(b.lastInteractionDay).toBeUndefined();
  });

  it("adjustRelationship with a day stamps only the adjusted side", () => {
    const a = makeNPC({ id: "npc_a" });
    adjustRelationship(a, "npc_b", 5, 7);
    expect(a.lastInteractionDay?.["npc_b"]).toBe(7);
    expect(a.relationships["npc_b"]).toBe(5);
  });

  it("daysSinceInteraction is Infinity with no record", () => {
    const a = makeNPC({ id: "npc_a" });
    expect(daysSinceInteraction(a, "npc_b", 10)).toBe(Number.POSITIVE_INFINITY);
    const b = makeNPC({
      id: "npc_b",
      lastInteractionDay: { npc_a: 6 },
    });
    expect(daysSinceInteraction(b, "npc_a", 10)).toBe(4);
  });
});

describe("decay", () => {
  it("decays 1/day after 120 idle days", () => {
    const a = makeNPC({
      id: "npc_a",
      relationships: { npc_b: 50 },
      lastInteractionDay: { npc_b: 5 },
    });
    const b = makeNPC({ id: "npc_b", relationships: { npc_a: 50 }, lastInteractionDay: { npc_a: 5 } });
    // Day 125 - last 5 = 120 idle days: the 120-day grace (integration
    // correction, 3 Des 2026) has just expired, so decay applies.
    const world = makeWorld([a, b], [makeVillage()], 125);
    const emitted: WorldEvent[] = [];
    simulateRelationshipDecay(world, (e) => emitted.push(e));
    expect(a.relationships["npc_b"]).toBe(49);
    expect(b.relationships["npc_a"]).toBe(49);
  });

  it("does NOT decay before 120 idle days", () => {
    const a = makeNPC({
      id: "npc_a",
      relationships: { npc_b: 50 },
      lastInteractionDay: { npc_b: 6 },
    });
    const b = makeNPC({ id: "npc_b", relationships: { npc_a: 50 }, lastInteractionDay: { npc_a: 6 } });
    // Day 125 - last 6 = 119 idle days < 120.
    const world = makeWorld([a, b], [makeVillage()], 125);
    simulateRelationshipDecay(world, () => {});
    expect(a.relationships["npc_b"]).toBe(50);
    expect(b.relationships["npc_a"]).toBe(50);
  });

  it("does NOT decay when the pair interacted recently", () => {
    const a = makeNPC({ id: "npc_a", relationships: { npc_b: 50 } });
    const b = makeNPC({ id: "npc_b", relationships: { npc_a: 50 } });
    const world = makeWorld([a, b], [makeVillage()], 10);
    // A fresh CHAT on day 10 stamps the clock; decay on the same day skips.
    applyInteraction(a, b, "CHAT", 10);
    simulateRelationshipDecay(world, () => {});
    expect(a.relationships["npc_b"]).toBe(54);
    expect(b.relationships["npc_a"]).toBe(54);
  });

  it("does NOT decay ties below |10| — they settle at +9/-9", () => {
    const a = makeNPC({
      id: "npc_a",
      relationships: { npc_b: 9, npc_c: -9, npc_d: 10, npc_e: -10 },
      lastInteractionDay: { npc_b: 1, npc_c: 1, npc_d: 1, npc_e: 1 },
    });
    const b = makeNPC({ id: "npc_b" });
    const c = makeNPC({ id: "npc_c" });
    const d = makeNPC({ id: "npc_d" });
    const e = makeNPC({ id: "npc_e" });
    // Day 130 - last 1 = 129 idle days, past the 120-day grace, so the
    // ±10 ties decay one step to ±9 while the ±9 ties stay put.
    const world = makeWorld([a, b, c, d, e], [makeVillage()], 130);
    simulateRelationshipDecay(world, () => {});
    expect(a.relationships["npc_b"]).toBe(9);
    expect(a.relationships["npc_c"]).toBe(-9);
    expect(a.relationships["npc_d"]).toBe(9);
    expect(a.relationships["npc_e"]).toBe(-9);
  });

  it("decayStep moves 1 toward 0 and never overshoots", () => {
    expect(decayStep(50)).toBe(49);
    expect(decayStep(-50)).toBe(-49);
    expect(decayStep(1)).toBe(0);
    expect(decayStep(-1)).toBe(0);
    expect(decayStep(0)).toBe(0);
  });

  it("isDecayEligible matches the contract boundaries", () => {
    const a = makeNPC({ id: "npc_a", lastInteractionDay: { npc_b: 0 } });
    expect(isDecayEligible(a, "npc_b", 10, 120)).toBe(true); // exactly 120 idle days
    expect(isDecayEligible(a, "npc_b", 10, 119)).toBe(false); // 119 idle days
    expect(isDecayEligible(a, "npc_b", 9, 120)).toBe(false); // below |10|
    expect(isDecayEligible(a, "npc_b", -10, 120)).toBe(true);
    expect(DECAY_IDLE_DAYS).toBe(120);
    expect(DECAY_MIN_ABS).toBe(10);
  });

  it("a pair with no interaction record is treated as stale and decays", () => {
    const a = makeNPC({ id: "npc_a", relationships: { npc_b: 20 } });
    const b = makeNPC({ id: "npc_b", relationships: { npc_a: 20 } });
    const world = makeWorld([a, b], [makeVillage()], 10);
    simulateRelationshipDecay(world, () => {});
    expect(a.relationships["npc_b"]).toBe(19);
    expect(b.relationships["npc_a"]).toBe(19);
  });

  it("emits RELATION_DECAYED only when a status threshold is crossed", () => {
    const a = makeNPC({
      id: "npc_a",
      relationships: { npc_b: 50, npc_c: 48, npc_d: 10, npc_e: -50 },
      lastInteractionDay: { npc_b: 1, npc_c: 1, npc_d: 1, npc_e: 1 },
    });
    const b = makeNPC({ id: "npc_b" });
    const c = makeNPC({ id: "npc_c" });
    const d = makeNPC({ id: "npc_d" });
    const e = makeNPC({ id: "npc_e" });
    const world = makeWorld([a, b, c, d, e], [makeVillage()], 130);
    const emitted: WorldEvent[] = [];
    simulateRelationshipDecay(world, (ev) => emitted.push(ev));
    // 50->49 FRIEND->WARM, 48->47 WARM->WARM (no event),
    // 10->9 WARM->NEUTRAL, -50->-49 ENEMY->COLD.
    const decayed = emitted.filter((ev) => ev.type === "RELATION_DECAYED");
    expect(decayed).toHaveLength(3);
    expect(decayed.map((ev) => ev.targetId).sort()).toEqual(["npc_b", "npc_d", "npc_e"]);
    const friendFall = decayed.find((ev) => ev.targetId === "npc_b")!;
    expect(friendFall.data["relationship"]).toBe(49);
    expect(friendFall.data["fromStatus"]).toBe("FRIEND");
    expect(friendFall.data["toStatus"]).toBe("WARM");
    expect(friendFall.actorId).toBe("npc_a");
    expect(friendFall.day).toBe(130);
  });

  it("negative ties decay toward 0 (enemy softens when ignored)", () => {
    const a = makeNPC({
      id: "npc_a",
      relationships: { npc_b: -60 },
      lastInteractionDay: { npc_b: 1 },
    });
    const b = makeNPC({ id: "npc_b", relationships: { npc_a: -60 }, lastInteractionDay: { npc_a: 1 } });
    const world = makeWorld([a, b], [makeVillage()], 130);
    simulateRelationshipDecay(world, () => {});
    expect(a.relationships["npc_b"]).toBe(-59);
    expect(b.relationships["npc_a"]).toBe(-59);
  });

  it("skips dead NPCs and dead counterparts", () => {
    const a = makeNPC({
      id: "npc_a",
      relationships: { npc_b: 50, npc_c: 50 },
      lastInteractionDay: { npc_b: 1, npc_c: 1 },
    });
    const b = makeNPC({ id: "npc_b", alive: false });
    const c = makeNPC({ id: "npc_c", alive: false });
    const dead = makeNPC({
      id: "npc_d",
      alive: false,
      relationships: { npc_a: 50 },
      lastInteractionDay: { npc_a: 1 },
    });
    const world = makeWorld([a, b, c, dead], [makeVillage()], 10);
    const emitted: WorldEvent[] = [];
    simulateRelationshipDecay(world, (e) => emitted.push(e));
    expect(a.relationships["npc_b"]).toBe(50);
    expect(a.relationships["npc_c"]).toBe(50);
    expect(dead.relationships["npc_a"]).toBe(50);
    expect(emitted.filter((e) => e.type === "RELATION_DECAYED")).toHaveLength(0);
  });

  it("mutual-bond floor equals the birth threshold (fix saga, 3 Dec 2026)", () => {
    // The floor exists to keep a mutually earned bond birth-eligible, so
    // it must track BIRTH_BOND_THRESHOLD exactly. If the threshold ever
    // moves, the floor moves with it — a silent drift here re-opens the
    // Wave 2 gate failure (two new extinctions from decayed eligibility).
    expect(MUTUAL_BOND_FLOOR).toBe(BIRTH_BOND_THRESHOLD);
    expect(MUTUAL_BOND_FLOOR).toBe(12);
  });

  it("a MUTUAL bond grinds down to the 12 floor, never below it", () => {
    const a = makeNPC({
      id: "npc_a",
      relationships: { npc_b: 12 },
      lastInteractionDay: { npc_b: 1 },
    });
    const b = makeNPC({ id: "npc_b", relationships: { npc_a: 12 }, lastInteractionDay: { npc_a: 1 } });
    const world = makeWorld([a, b], [makeVillage()], 10);
    for (let day = 10; day < 124; day++) {
      world.day = day;
      simulateRelationshipDecay(world, () => {});
    }
    // FIX SAGA (3 Dec 2026): the old rule ground a mutual 12 down to 9,
    // which erased birth eligibility in low-contact worlds and caused
    // two new matrix extinctions (small-pop seed 7, recovery seed 1234).
    // A bond both sides hold at/above 12 now stops at 12: silence stops
    // it growing, it does not dissolve it. Decay only starts once idle
    // hits the 120-day grace (day 121 here), so the grind would have run
    // days 121-123 — the floor holds it at 12 through all of them.
    expect(a.relationships["npc_b"]).toBe(12);
    expect(b.relationships["npc_a"]).toBe(12);
  });

  it("a mutual FRIEND bond fades to the 12 floor, not to 9", () => {
    const a = makeNPC({
      id: "npc_a",
      relationships: { npc_b: 50 },
      lastInteractionDay: { npc_b: 1 },
    });
    const b = makeNPC({ id: "npc_b", relationships: { npc_a: 50 }, lastInteractionDay: { npc_a: 1 } });
    const world = makeWorld([a, b], [makeVillage()], 10);
    for (let day = 10; day < 200; day++) {
      world.day = day;
      simulateRelationshipDecay(world, () => {});
    }
    // FRIEND status is still transient (50 -> ... -> 12) — friends who
    // never meet stop being FRIENDs — but the underlying bond survives
    // at 12, so the pair stays birth-eligible.
    expect(a.relationships["npc_b"]).toBe(12);
    expect(b.relationships["npc_a"]).toBe(12);
  });

  it("a ONE-SIDED bond still grinds down to the 9 floor", () => {
    const a = makeNPC({
      id: "npc_a",
      relationships: { npc_b: 12 },
      lastInteractionDay: { npc_b: 1 },
    });
    // b holds nothing back toward a: the warmth is one-sided, so the
    // mutual floor does not protect it.
    const b = makeNPC({ id: "npc_b" });
    const world = makeWorld([a, b], [makeVillage()], 10);
    for (let day = 10; day < 124; day++) {
      world.day = day;
      simulateRelationshipDecay(world, () => {});
    }
    expect(a.relationships["npc_b"]).toBe(9);
  });
});

describe("friend help", () => {
  function helpWorld(opts: {
    donorFood?: number;
    villageFood?: number;
    donorRel?: number;
    recipientHunger?: number;
    donorHunger?: number;
    donorPos?: { x: number; y: number };
    recipientPos?: { x: number; y: number };
  } = {}) {
    const donor = makeNPC({
      id: "npc_donor",
      name: "Donor D.",
      x: opts.donorPos?.x ?? 17,
      y: opts.donorPos?.y ?? 19,
      inventory: { food: opts.donorFood ?? 2 },
      needs: { hunger: opts.donorHunger ?? 10, thirst: 10, health: 100, safety: 100 },
      relationships: { npc_starving: opts.donorRel ?? 60 },
    });
    const recipient = makeNPC({
      id: "npc_starving",
      name: "Starving S.",
      x: opts.recipientPos?.x ?? 18,
      y: opts.recipientPos?.y ?? 19,
      inventory: {},
      needs: { hunger: opts.recipientHunger ?? 95, thirst: 10, health: 100, safety: 100 },
      relationships: { npc_donor: 60 },
    });
    const village = makeVillage({
      stock: { food: opts.villageFood ?? 0, wood: 100, stone: 70, iron: 35, water: 180, gold: 90, tools: 25, medicine: 12 },
    });
    const world = makeWorld([donor, recipient], [village], 10);
    return { world, donor, recipient, village };
  }

  it("a nearby friend gives 1 food from their own inventory", () => {
    const { world, donor, recipient } = helpWorld({ donorFood: 2, villageFood: 0 });
    const emitted: WorldEvent[] = [];
    simulateFriendHelp(world, (e) => emitted.push(e));
    expect(donor.inventory.food).toBe(1);
    expect(recipient.needs.hunger).toBe(95 - 48);
    const help = emitted.find((e) => e.type === "HELP");
    expect(help).toBeDefined();
    expect(help?.actorId).toBe("npc_donor");
    expect(help?.targetId).toBe("npc_starving");
    expect(help?.data["resource"]).toBe("food");
    expect(help?.data["amount"]).toBe(1);
    expect(help?.data["source"]).toBe("inventory");
    // HELP interaction: +8 both ways, clock stamped.
    expect(donor.relationships["npc_starving"]).toBe(68);
    expect(recipient.relationships["npc_donor"]).toBe(68);
    expect(donor.lastInteractionDay?.["npc_starving"]).toBe(10);
    expect(donor.memories.some((m) => m.type === "HELP")).toBe(true);
    expect(recipient.memories.some((m) => m.type === "HELP")).toBe(true);
  });

  it("falls back to village stock when the donor carries no food", () => {
    const { world, donor, recipient, village } = helpWorld({ donorFood: 0, villageFood: 5 });
    const emitted: WorldEvent[] = [];
    simulateFriendHelp(world, (e) => emitted.push(e));
    expect(donor.inventory.food).toBe(0);
    expect(village.stock.food).toBe(4);
    expect(recipient.needs.hunger).toBe(95 - 48);
    expect(emitted.find((e) => e.type === "HELP")?.data["source"]).toBe("village");
  });

  it("no help when neither the donor nor the village has food", () => {
    const { world, donor, recipient } = helpWorld({ donorFood: 0, villageFood: 0 });
    const emitted: WorldEvent[] = [];
    simulateFriendHelp(world, (e) => emitted.push(e));
    expect(emitted.filter((e) => e.type === "HELP")).toHaveLength(0);
    expect(recipient.needs.hunger).toBe(95);
    expect(donor.relationships["npc_starving"]).toBe(60);
  });

  it("no help when the NPC is not actually starving (hunger < 90)", () => {
    const { world, recipient } = helpWorld({ recipientHunger: 89 });
    const emitted: WorldEvent[] = [];
    simulateFriendHelp(world, (e) => emitted.push(e));
    expect(emitted.filter((e) => e.type === "HELP")).toHaveLength(0);
    expect(recipient.needs.hunger).toBe(89);
  });

  it("no help when the donor is not a friend (relationship < 50)", () => {
    const { world, recipient } = helpWorld({ donorRel: FRIEND_THRESHOLD - 1 });
    const emitted: WorldEvent[] = [];
    simulateFriendHelp(world, (e) => emitted.push(e));
    expect(emitted.filter((e) => e.type === "HELP")).toHaveLength(0);
    expect(recipient.needs.hunger).toBe(95);
  });

  it("no help when the donor is starving too", () => {
    const { world, recipient } = helpWorld({ donorHunger: 92 });
    const emitted: WorldEvent[] = [];
    simulateFriendHelp(world, (e) => emitted.push(e));
    expect(emitted.filter((e) => e.type === "HELP")).toHaveLength(0);
    expect(recipient.needs.hunger).toBe(95);
  });

  it("no help when the friend is too far away (Chebyshev > 5)", () => {
    const { world, recipient } = helpWorld({ donorPos: { x: 17, y: 19 }, recipientPos: { x: 23, y: 19 } });
    const emitted: WorldEvent[] = [];
    simulateFriendHelp(world, (e) => emitted.push(e));
    expect(emitted.filter((e) => e.type === "HELP")).toHaveLength(0);
    expect(recipient.needs.hunger).toBe(95);
  });

  it("one help per donor and one per recipient per day", () => {
    const donor = makeNPC({
      id: "npc_donor",
      name: "Donor D.",
      inventory: { food: 5 },
      relationships: { npc_s1: 60, npc_s2: 60 },
    });
    const s1 = makeNPC({
      id: "npc_s1",
      name: "Starving One.",
      x: 18,
      y: 19,
      needs: { hunger: 95, thirst: 10, health: 100, safety: 100 },
      relationships: { npc_donor: 60 },
    });
    const s2 = makeNPC({
      id: "npc_s2",
      name: "Starving Two.",
      x: 18,
      y: 20,
      needs: { hunger: 96, thirst: 10, health: 100, safety: 100 },
      relationships: { npc_donor: 60 },
    });
    const world = makeWorld([donor, s1, s2], [makeVillage({ stock: { food: 0, wood: 100, stone: 70, iron: 35, water: 180, gold: 90, tools: 25, medicine: 12 } })], 10);
    const emitted: WorldEvent[] = [];
    simulateFriendHelp(world, (e) => emitted.push(e));
    // Only the first starving NPC in array order is helped (donor spent).
    expect(emitted.filter((e) => e.type === "HELP")).toHaveLength(1);
    expect(s1.needs.hunger).toBe(95 - 48);
    expect(s2.needs.hunger).toBe(96);
    expect(donor.inventory.food).toBe(4);
  });

  it("help refreshes the pair's decay clock (no decay the same day)", () => {
    const { world, donor, recipient } = helpWorld({
      donorFood: 2,
      villageFood: 0,
    });
    donor.lastInteractionDay = { npc_starving: 1 };
    recipient.lastInteractionDay = { npc_donor: 1 };
    const emitted: WorldEvent[] = [];
    simulateRelationships(world, (e) => emitted.push(e));
    expect(emitted.filter((e) => e.type === "HELP")).toHaveLength(1);
    // HELP stamped day 10, so the 68 bond does not decay in the same call.
    expect(donor.relationships["npc_starving"]).toBe(68);
    expect(recipient.relationships["npc_donor"]).toBe(68);
    expect(emitted.filter((e) => e.type === "RELATION_DECAYED")).toHaveLength(0);
  });
});

describe("enemy refusal", () => {
  function talkWorld(npcRel: number) {
    const playerNpc = makeNPC({ id: "npc_a", name: "Player P.", x: 17, y: 19 });
    const npc = makeNPC({
      id: "npc_b",
      name: "Grumpy G.",
      x: 18,
      y: 19,
      relationships: { npc_a: npcRel },
    });
    const world = makeWorld([playerNpc, npc], [makeVillage()], 10);
    const player = createPlayer(world);
    return { world, player, playerNpc, npc };
  }

  it("applyTalkEffects refuses at exactly -50 (ENEMY)", () => {
    const { world } = talkWorld(-50);
    expect(applyTalkEffects(world, "npc_b", "npc_a")).toEqual({
      applied: false,
      reason: ENEMY_REFUSAL_REASON,
    });
    expect(ENEMY_REFUSAL_REASON).toBe("enemy refuses to talk");
  });

  it("applyTalkEffects refuses below -50 and does not bump or remember", () => {
    const { world, npc, playerNpc } = talkWorld(-80);
    const result = applyTalkEffects(world, "npc_b", "npc_a");
    expect(result.applied).toBe(false);
    expect(result.reason).toBe(ENEMY_REFUSAL_REASON);
    expect(npc.relationships["npc_a"]).toBe(-80);
    expect(playerNpc.relationships["npc_b"]).toBeUndefined();
    expect(npc.memories.filter((m) => m.type === "CHAT")).toHaveLength(0);
  });

  it("applyTalkEffects does NOT refuse at -49 (COLD)", () => {
    const { world, npc } = talkWorld(-49);
    const result = applyTalkEffects(world, "npc_b", "npc_a");
    expect(result.applied).toBe(true);
    expect(npc.relationships["npc_a"]).toBe(-45);
  });

  it("refusal is the NPC's view only — the player's hatred does not refuse", () => {
    const playerNpc = makeNPC({ id: "npc_a", x: 17, y: 19, relationships: { npc_b: -90 } });
    const npc = makeNPC({ id: "npc_b", x: 18, y: 19, relationships: { npc_a: 0 } });
    const world = makeWorld([playerNpc, npc], [makeVillage()], 10);
    expect(applyTalkEffects(world, "npc_b", "npc_a").applied).toBe(true);
  });

  it("talkTo returns null for an enemy (no dialogue lines)", () => {
    const { world, player } = talkWorld(-60);
    expect(talkTo(world, player, "npc_b")).toBeNull();
  });

  it("talkTo still shows lines for a non-enemy", () => {
    const { world, player } = talkWorld(-20);
    const lines = talkTo(world, player, "npc_b");
    expect(lines).not.toBeNull();
    expect(lines!.length).toBeGreaterThan(0);
  });
});

describe("simulateRelationships — combined step", () => {
  it("is deterministic: two identical worlds produce identical results", () => {
    const build = () => {
      const a = makeNPC({
        id: "npc_a",
        relationships: { npc_b: 50 },
        lastInteractionDay: { npc_b: 1 },
        needs: { hunger: 95, thirst: 10, health: 100, safety: 100 },
      });
      const b = makeNPC({
        id: "npc_b",
        x: 18,
        y: 19,
        inventory: { food: 3 },
        relationships: { npc_a: 50 },
        lastInteractionDay: { npc_a: 1 },
      });
      return makeWorld([a, b], [makeVillage()], 10);
    };
    const w1 = build();
    const w2 = build();
    const e1: WorldEvent[] = [];
    const e2: WorldEvent[] = [];
    simulateRelationships(w1, (e) => e1.push(e));
    simulateRelationships(w2, (e) => e2.push(e));
    expect(w1.npcs).toEqual(w2.npcs);
    expect(e1.map((e) => [e.type, e.actorId, e.targetId, e.data])).toEqual(
      e2.map((e) => [e.type, e.actorId, e.targetId, e.data]),
    );
  });

  it("does nothing to a fresh world with no relationships", () => {
    const world = makeWorld([makeNPC(), makeNPC({ id: "npc_b" })], [makeVillage()], 10);
    const emitted: WorldEvent[] = [];
    simulateRelationships(world, (e) => emitted.push(e));
    expect(emitted).toHaveLength(0);
  });
});
