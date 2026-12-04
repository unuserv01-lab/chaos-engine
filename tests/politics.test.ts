import { describe, expect, it } from "vitest";
import { createWorld } from "../src/world/generator/createWorld";
import { SeededRandom } from "../src/core/seed";
import {
  assessRebellionRisk,
  computeRelationScore,
  deriveLegitimacy,
  evaluateDiplomacy,
  factionAttitude,
  getFactionRelation,
  lastEventDay,
  relationBucket,
  relationPairKey,
  simulatePolitics,
} from "../src/simulation/politics/politics";
import { simulateBeliefs } from "../src/simulation/beliefs/beliefs";
import type { WorldEvent } from "../src/core/types";

describe("politics", () => {
  it("influence falls during food shortage and emits a band-crossing event", () => {
    const world = createWorld(1234);
    world.villages[0].stock.food = 10;
    const emitted: WorldEvent[] = [];
    simulatePolitics(world, new SeededRandom(7), (e) => emitted.push(e));
    expect(world.factions[0].influence).toBe(57);
    const influenceEvents = emitted.filter(
      (e) => e.type === "FACTION_INFLUENCE_CHANGED",
    );
    expect(influenceEvents).toHaveLength(1);
    expect(influenceEvents[0].data).toEqual({ before: 60, after: 57 });
    expect(influenceEvents[0].locationId).toBe("village_01");

    world.day = 2;
    const emitted2: WorldEvent[] = [];
    simulatePolitics(world, new SeededRandom(8), (e) => emitted2.push(e));
    expect(world.factions[0].influence).toBe(54);
    expect(
      emitted2.filter((e) => e.type === "FACTION_INFLUENCE_CHANGED"),
    ).toHaveLength(0);
  });

  it("treasury grows from tax", () => {
    const world = createWorld(1234);
    simulatePolitics(world, new SeededRandom(7), () => {});
    expect(world.factions[0].treasury).toBe(301);
    expect(world.factions[1].treasury).toBe(269);
  });

  it("relief spending can bankrupt a low-treasury faction", () => {
    const world = createWorld(1234);
    world.factions[1].treasury = 1;
    world.villages[1].stock.food = 10;
    const emitted: WorldEvent[] = [];
    simulatePolitics(world, new SeededRandom(7), (e) => emitted.push(e));
    expect(world.factions[1].treasury).toBe(0);
    const bankrupt = emitted.filter((e) => e.type === "FACTION_BANKRUPT");
    expect(bankrupt).toHaveLength(1);
    expect(bankrupt[0].actorId).toBe("faction_02");
    expect(bankrupt[0].data).toEqual({ treasury: 0 });
    expect(bankrupt[0].consequences).toEqual(["relief_unfunded"]);
  });

  it("reads relations from the event ledger", () => {
    const world = createWorld(1234);
    expect(getFactionRelation(world, "faction_01", "faction_02")).toEqual({
      a: "faction_01",
      b: "faction_02",
      kind: "neutral",
      sinceDay: 1,
    });
    world.events.push({
      id: "event_000001",
      day: 5,
      type: "TREATY_SIGNED",
      actorId: "faction_01",
      targetId: "faction_02",
      data: { kind: "allied", score: 55 },
      consequences: [],
    });
    expect(getFactionRelation(world, "faction_01", "faction_02")).toEqual({
      a: "faction_01",
      b: "faction_02",
      kind: "allied",
      sinceDay: 5,
    });
    world.events.push({
      id: "event_000002",
      day: 7,
      type: "RELATION_CHANGED",
      actorId: "faction_01",
      targetId: "faction_02",
      data: { kind: "hostile", score: -50 },
      consequences: [],
    });
    const rel = getFactionRelation(world, "faction_01", "faction_02");
    expect(rel.kind).toBe("hostile");
    expect(rel.sinceDay).toBe(7);
    expect(relationPairKey("faction_02", "faction_01")).toBe(
      "faction_01|faction_02",
    );
    expect(lastEventDay(world, "TREATY_SIGNED", "faction_01")).toBe(5);
    expect(lastEventDay(world, "TREATY_SIGNED", "faction_02")).toBeNull();
  });

  it("factionAttitude reads recorded NPC relationships", () => {
    const world = createWorld(1234);
    expect(factionAttitude(world, "faction_01", "faction_02")).toBe(0);
    world.npcs[1].relationships = { npc_0051: 40, npc_0052: 60 };
    world.npcs[2].relationships = { npc_0051: 50 };
    expect(factionAttitude(world, "faction_01", "faction_02")).toBe(50);
    expect(factionAttitude(world, "faction_02", "faction_01")).toBe(0);
  });

  it("evaluateDiplomacy emits a treaty once when the score is high", () => {
    const world = createWorld(1234);
    const aMembers = world.npcs.filter(
      (n) => n.factionId === "faction_01" && n.alive,
    );
    const bMembers = world.npcs.filter(
      (n) => n.factionId === "faction_02" && n.alive,
    );
    for (const a of aMembers) {
      for (const b of bMembers) {
        a.relationships[b.id] = 100;
      }
    }
    const score = computeRelationScore(world, "faction_01", "faction_02");
    expect(score).toBeGreaterThanOrEqual(40);
    expect(relationBucket(score)).toBe("allied");

    const emitted: WorldEvent[] = [];
    evaluateDiplomacy(world, (e) => emitted.push(e));
    expect(emitted).toHaveLength(1);
    expect(emitted[0].type).toBe("TREATY_SIGNED");
    expect(emitted[0].actorId).toBe("faction_01");
    expect(emitted[0].targetId).toBe("faction_02");
    expect((emitted[0].data as { kind: string }).kind).toBe("allied");

    world.events.push(emitted[0]);
    const emitted2: WorldEvent[] = [];
    evaluateDiplomacy(world, (e) => emitted2.push(e));
    expect(emitted2).toHaveLength(0);
  });

  it("assessRebellionRisk reflects grievances", () => {
    const world = createWorld(1234);
    expect(assessRebellionRisk(world, world.factions[0])).toEqual({
      risk: 0,
      triggers: [],
    });

    const collapsed = createWorld(1234);
    for (let i = 0; i <= 20; i++) {
      collapsed.npcs[i].alive = false;
      collapsed.npcs[i].needs.hunger = 99;
    }
    collapsed.villages[0].stock.food = 10;
    collapsed.factions[0].treasury = 20;
    expect(deriveLegitimacy(collapsed, collapsed.factions[0])).toBe(27);
    const assessment = assessRebellionRisk(collapsed, collapsed.factions[0]);
    expect(assessment.risk).toBe(83);
    expect(assessment.triggers).toContain("legitimacy_below_30");
    expect(assessment.triggers).toContain("treasury_below_50");
    expect(assessment.triggers).toContain("food_shortage");
  });

  it("deriveLegitimacy falls with starvation deaths and shortage", () => {
    const world = createWorld(1234);
    expect(deriveLegitimacy(world, world.factions[0])).toBe(100);
    for (let i = 0; i <= 4; i++) {
      world.npcs[i].alive = false;
      world.npcs[i].needs.hunger = 99;
    }
    expect(deriveLegitimacy(world, world.factions[0])).toBe(85);
    world.villages[0].stock.food = 10;
    expect(deriveLegitimacy(world, world.factions[0])).toBe(75);
  });

  it("simulatePolitics now drives diplomacy from NPC behavior (gate open)", () => {
    const world = createWorld(1234);
    const aMembers = world.npcs.filter(
      (n) => n.factionId === "faction_01" && n.alive,
    );
    const bMembers = world.npcs.filter(
      (n) => n.factionId === "faction_02" && n.alive,
    );
    for (const a of aMembers) {
      for (const b of bMembers) {
        a.relationships[b.id] = 100;
      }
    }
    const allEmitted: WorldEvent[] = [];
    for (let day = 0; day < 10; day++) {
      const emitted: WorldEvent[] = [];
      simulatePolitics(world, new SeededRandom(7 + day), (e) =>
        emitted.push(e),
      );
      allEmitted.push(...emitted);
      for (const e of emitted) world.events.push(e);
      world.day = 2 + day;
    }
    const treaties = allEmitted.filter(
      (e) =>
        e.type === "TREATY_SIGNED" &&
        e.actorId === "faction_01" &&
        e.targetId === "faction_02",
    );
    expect(treaties.length).toBeGreaterThanOrEqual(1);
    expect(allEmitted.filter((e) => e.type === "REBELLION_RISK")).toHaveLength(
      0,
    );
  });

  it("is deterministic", () => {
    const build = (): WorldEvent[] => {
      const world = createWorld(99);
      world.villages[0].stock.food = 10;
      world.factions[1].treasury = 5;
      for (let i = 0; i <= 2; i++) {
        world.npcs[i].alive = false;
        world.npcs[i].needs.hunger = 99;
      }
      const allEmitted: WorldEvent[] = [];
      for (let day = 0; day < 5; day++) {
        const emitted: WorldEvent[] = [];
        simulatePolitics(world, new SeededRandom(7), (e) => emitted.push(e));
        simulateBeliefs(world, (e) => emitted.push(e));
        allEmitted.push(...emitted);
        for (const e of emitted) world.events.push(e);
        world.day = 2 + day;
      }
      return allEmitted;
    };

    const worldA = createWorld(99);
    worldA.villages[0].stock.food = 10;
    worldA.factions[1].treasury = 5;
    for (let i = 0; i <= 2; i++) {
      worldA.npcs[i].alive = false;
      worldA.npcs[i].needs.hunger = 99;
    }
    const emittedA: WorldEvent[] = [];
    for (let day = 0; day < 5; day++) {
      const emitted: WorldEvent[] = [];
      simulatePolitics(worldA, new SeededRandom(7), (e) => emitted.push(e));
      simulateBeliefs(worldA, (e) => emitted.push(e));
      emittedA.push(...emitted);
      for (const e of emitted) worldA.events.push(e);
      worldA.day = 2 + day;
    }

    const worldB = createWorld(99);
    worldB.villages[0].stock.food = 10;
    worldB.factions[1].treasury = 5;
    for (let i = 0; i <= 2; i++) {
      worldB.npcs[i].alive = false;
      worldB.npcs[i].needs.hunger = 99;
    }
    const emittedB: WorldEvent[] = [];
    for (let day = 0; day < 5; day++) {
      const emitted: WorldEvent[] = [];
      simulatePolitics(worldB, new SeededRandom(7), (e) => emitted.push(e));
      simulateBeliefs(worldB, (e) => emitted.push(e));
      emittedB.push(...emitted);
      for (const e of emitted) worldB.events.push(e);
      worldB.day = 2 + day;
    }

    expect(worldA).toEqual(worldB);
    expect(emittedA).toEqual(emittedB);
    expect(build().length).toBe(emittedA.length);
  });

  it("REBELLION_RISK fires once and respects a 10-day cooldown", () => {
    // Tahap B (Agent B4): 19 starvation deaths keep legitimacy at 33 — high
    // enough that no rebellion can fire (threshold 30), so this test still
    // isolates the REBELLION_RISK cooldown. The old 21-death setup (legitimacy
    // 27) now correctly triggers a REBELLION on day 2 — see
    // tests/politics-b.test.ts — which ends the risk cycle for that faction
    // (after the seat swap it rules a healthy village), so it can no longer
    // pin a day-12 re-fire.
    const world = createWorld(1234);
    for (let i = 0; i <= 18; i++) {
      world.npcs[i].alive = false;
      world.npcs[i].needs.hunger = 99;
    }
    world.villages[0].stock.food = 10;
    world.factions[0].treasury = 20;

    world.day = 1;
    const emitted1: WorldEvent[] = [];
    simulatePolitics(world, new SeededRandom(7), (e) => emitted1.push(e));
    const rebellion1 = emitted1.filter(
      (e) => e.type === "REBELLION_RISK" && e.actorId === "faction_01",
    );
    expect(rebellion1).toHaveLength(1);
    for (const e of emitted1) world.events.push(e);

    world.day = 2;
    const emitted2: WorldEvent[] = [];
    simulatePolitics(world, new SeededRandom(8), (e) => emitted2.push(e));
    expect(
      emitted2.filter(
        (e) => e.type === "REBELLION_RISK" && e.actorId === "faction_01",
      ),
    ).toHaveLength(0);
    for (const e of emitted2) world.events.push(e);

    world.day = 12;
    const emitted3: WorldEvent[] = [];
    simulatePolitics(world, new SeededRandom(9), (e) => emitted3.push(e));
    expect(
      emitted3.filter(
        (e) => e.type === "REBELLION_RISK" && e.actorId === "faction_01",
      ),
    ).toHaveLength(1);
  });
});