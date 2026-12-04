/**
 * CHAOS ENGINE — Tahap C independent QA (Agent C6).
 *
 * Adversarial integration tests for the six Wave 1 systems as WIRED into
 * the engine (src/simulation/engine.ts) and the Mortal shell (src/main.ts
 * step()). These tests assert the INTEGRATION contracts, not the modules in
 * isolation — the modules already have their own unit suites
 * (combat/crafting/progression/quests/faction-conflict/legacy.test.ts).
 *
 * HARD RULE (coordinator brief): zero edits to src/**. Every test below
 * reads production code only. Where a contract cannot be tested from here
 * (main.ts step() is not importable — see the sync test), the test says so
 * instead of faking coverage.
 *
 * Naming: C6-01.. — each id is one integration claim from the brief.
 */
import { describe, it, expect } from "vitest";
import { SeededRandom } from "../src/core/seed";
import type { NPC, PlayerState, WorldEvent, WorldState } from "../src/core/types";
import { SimulationEngine } from "../src/simulation/engine";
import { simulateAgents } from "../src/simulation/agents/agentSystem";
import {
  combatPower,
  playerAttack,
  PLAYER_ATTACK_STAMINA_COST,
  FIGHT_STAMINA_COST,
} from "../src/simulation/combat/combat";
import { raidPower } from "../src/simulation/conflict/factionConflict";
import { skillMultiplier, skillLevel } from "../src/simulation/progression/progression";
import { simulateQuests } from "../src/simulation/quests/quests";
import { resolveLegacy } from "../src/simulation/legacy/legacy";
import { formatEventLine } from "../src/interface/format";
import {
  chroniclePanelHtml,
  mountChroniclePanel,
} from "../src/interface/chroniclePanel";
import { recordChronicle, isChronicleEvent } from "../src/simulation/history/chronicle";
import { runStabilityScenario } from "../benchmark/stability";

// ---------------------------------------------------------------------------
// Builders (same shape as the Wave 1 suites).
// ---------------------------------------------------------------------------

function makeNpc(overrides: Partial<NPC> & { id: string }): NPC {
  const base: NPC = {
    id: overrides.id,
    name: "Test",
    age: 30,
    x: 17,
    y: 19,
    villageId: "village_01",
    factionId: "faction_01",
    profession: "farmer",
    needs: { hunger: 0, thirst: 0, health: 100, safety: 100 },
    inventory: {},
    relationships: {},
    memories: [],
    alive: true,
  };
  const merged: NPC = { ...base, ...overrides } as NPC;
  if (overrides.needs) merged.needs = { ...overrides.needs };
  return merged;
}

function makeWorld(npcs: NPC[], day = 10, seed = 731942): WorldState {
  return {
    version: 1,
    seed,
    day,
    tick: 0,
    mode: "mortal",
    paused: false,
    mapWidth: 64,
    mapHeight: 64,
    npcs,
    villages: [
      {
        id: "village_01",
        name: "Ashford",
        x: 17,
        y: 19,
        population: 0,
        stock: { food: 100, wood: 0, stone: 0, iron: 0, water: 100, gold: 0, tools: 1, medicine: 0 },
        foodCapacity: 500,
      },
      {
        id: "village_02",
        name: "Mossreach",
        x: 47,
        y: 43,
        population: 0,
        stock: { food: 100, wood: 0, stone: 0, iron: 0, water: 100, gold: 0, tools: 1, medicine: 0 },
        foodCapacity: 500,
      },
    ],
    factions: [
      { id: "faction_01", name: "Faction One", villageId: "village_01", influence: 0, treasury: 100 },
      { id: "faction_02", name: "Faction Two", villageId: "village_02", influence: 0, treasury: 100 },
      { id: "faction_03", name: "Faction Three", villageId: "village_01", influence: 0, treasury: 100 },
    ],
    events: [],
    nextEventNumber: 1,
  };
}

function cloneWorld(world: WorldState): WorldState {
  return structuredClone(world);
}

// ---------------------------------------------------------------------------
// C6-01..03 — engine step order.
// ---------------------------------------------------------------------------

describe("C6 engine step order (Tahap C integration)", () => {
  it("C6-01 crafting before progression: a sword crafted today earns the equipped-craftsman bonus XP the same day", () => {
    // Craftsman, unarmed, carrying exactly the wooden-sword inputs.
    // Village tools stock is 1 so the "tools" preference does not fire
    // first; everybody is healthy so the "medicine" preference does not
    // fire either. Day 10 is even (XP day) and a quest-generation day.
    const craftsman = makeNpc({
      id: "npc_0001",
      profession: "craftsman",
      inventory: { wood: 3, tools: 1 },
    });
    const bystander = makeNpc({ id: "npc_0002", profession: "guard" });
    const world = makeWorld([craftsman, bystander], 10);
    const engine = new SimulationEngine(world);
    engine.stepDay();

    const after = world.npcs.find((n) => n.id === "npc_0001")!;
    expect(after.equipment?.weapon).toBe("wooden sword");
    // 1 base XP + 1 equipped-craftsman XP — only possible if crafting ran
    // BEFORE progression in the same step. Reversed order would give 1.
    expect(after.skills?.craftsman).toBe(2);
    expect(world.events.some((e) => e.type === "CRAFTED" && e.actorId === "npc_0001")).toBe(true);
  });

  it("C6-02 combat after lifecycle: an NPC who dies of old age in a step never fights in that step", () => {
    // Old-age death is probabilistic per step (hazard capped at 0.10), so
    // this is a property sweep over engine seeds: on every seed where the
    // elderly NPC dies of old age that day, no COMBAT event may involve
    // them; on seeds where they survive, the hostile pair must actually
    // fight at least once (otherwise the test would be vacuous).
    const base = makeWorld(
      [
        makeNpc({ id: "npc_old", age: 120, factionId: "faction_01", relationships: { npc_foe: -60 } }),
        makeNpc({ id: "npc_foe", age: 30, factionId: "faction_02" }),
      ],
      10,
    );
    let oldAgeDeaths = 0;
    let fightsWhileAlive = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const world = cloneWorld(base);
      world.seed = seed;
      const engine = new SimulationEngine(world);
      engine.stepDay();
      const diedOfOldAge = world.events.some(
        (e) => e.type === "DEATH_OLD_AGE" && e.actorId === "npc_old",
      );
      const fought = world.events.some(
        (e) =>
          e.type === "COMBAT" &&
          (e.actorId === "npc_old" || e.targetId === "npc_old"),
      );
      if (diedOfOldAge) {
        oldAgeDeaths++;
        expect(fought).toBe(false);
      } else if (fought) {
        fightsWhileAlive++;
      }
    }
    expect(oldAgeDeaths).toBeGreaterThanOrEqual(5);
    expect(fightsWhileAlive).toBeGreaterThanOrEqual(1);
  });

  it("C6-03 quests last: COMBAT events precede QUEST_OFFERED in the same step, and the quest reads post-economy stock", () => {
    // Hostile pair (forces a COMBAT event) + famine (both villages' food
    // stock 0, every NPC a guard so nobody produces food before the quest
    // pass reads the stock). Day 10 is a quest-generation day.
    const a = makeNpc({ id: "npc_0001", profession: "guard", factionId: "faction_01", relationships: { npc_0002: -60 } });
    const b = makeNpc({ id: "npc_0002", profession: "guard", factionId: "faction_02" });
    const world = makeWorld([a, b], 10);
    world.villages[0].stock.food = 0;
    world.villages[1].stock.food = 0;
    const engine = new SimulationEngine(world);
    engine.stepDay();

    const combatIdx = world.events.findIndex((e) => e.type === "COMBAT");
    const questIdx = world.events.findIndex((e) => e.type === "QUEST_OFFERED");
    expect(combatIdx).toBeGreaterThanOrEqual(0);
    expect(questIdx).toBeGreaterThanOrEqual(0);
    expect(combatIdx).toBeLessThan(questIdx);
    expect(world.events[questIdx].day).toBe(10);
    const offered = world.events.filter((e) => e.type === "QUEST_OFFERED");
    expect(offered).toHaveLength(1);
    const quest = world.quests?.find((q) => q.status === "offered");
    expect(quest?.createdDay).toBe(10);
    expect(quest?.objective.kind).toBe("deliver");
  });
});

// ---------------------------------------------------------------------------
// C6-04 — legacy no-duplication through the engine death sweep.
// ---------------------------------------------------------------------------

describe("C6 legacy no-duplication (engine death sweep)", () => {
  it("C6-04 player-NPC death settles nothing into village stock; a non-player death in the same step settles exactly its inventory", () => {
    // Two elderly NPCs, both likely to die of old age across the seed
    // sweep. The player NPC (excluded from the sweep) carries wood+gold;
    // the other carries stone. Each seed runs a TWIN pair: run A with the
    // stone, run B without — the twin diff isolates the settlement from
    // every other stock flow (economy gathering, trade, decay), which are
    // identical in both runs because a corpse's stone never affects an
    // action choice or an RNG draw before the sweep.
    const base = makeWorld(
      [
        makeNpc({ id: "npc_0001", age: 120, factionId: "faction_01", profession: "guard", inventory: { wood: 5, gold: 10 } }),
        makeNpc({ id: "npc_0002", age: 120, factionId: "faction_01", profession: "guard", inventory: { stone: 4 } }),
        makeNpc({ id: "npc_0003", age: 30, factionId: "faction_01", profession: "guard" }),
      ],
      10,
    );
    let playerDeaths = 0;
    let otherDeaths = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const runA = cloneWorld(base);
      runA.seed = seed;
      const runB = cloneWorld(base);
      runB.seed = seed;
      runB.npcs.find((n) => n.id === "npc_0002")!.inventory = {};
      const engineA = new SimulationEngine(runA);
      engineA.excludeNpcId = "npc_0001";
      engineA.stepDay();
      const engineB = new SimulationEngine(runB);
      engineB.excludeNpcId = "npc_0001";
      engineB.stepDay();

      const playerDied = runA.events.some(
        (e) => e.type === "DEATH_OLD_AGE" && e.actorId === "npc_0001",
      );
      const otherDied = runA.events.some(
        (e) => e.type === "DEATH_OLD_AGE" && e.actorId === "npc_0002",
      );
      if (playerDied) {
        playerDeaths++;
        // The player's pockets are NOT settled: the corpse still holds
        // them, so the main.ts legacy flow can inherit them verbatim.
        // Settling here as well would duplicate the items.
        expect(runA.npcs.find((n) => n.id === "npc_0001")!.inventory).toEqual({
          wood: 5,
          gold: 10,
        });
        const stockA = runA.villages.find((v) => v.id === "village_01")!.stock;
        const stockB = runB.villages.find((v) => v.id === "village_01")!.stock;
        expect(stockA.wood).toBe(stockB.wood);
        expect(stockA.gold).toBe(stockB.gold);
      }
      if (otherDied) {
        otherDeaths++;
        expect(runA.npcs.find((n) => n.id === "npc_0002")!.inventory).toEqual({});
        const stockA = runA.villages.find((v) => v.id === "village_01")!.stock;
        const stockB = runB.villages.find((v) => v.id === "village_01")!.stock;
        expect(stockA.stone).toBe(stockB.stone + 4);
      }
    }
    expect(playerDeaths).toBeGreaterThanOrEqual(3);
    expect(otherDeaths).toBeGreaterThanOrEqual(3);
  });

  it("C6-04b resolveLegacy hands the heir the player's full pockets (gold + inventory), and the engine sweep must not also take them", () => {
    const dead = makeNpc({ id: "npc_0001", inventory: { wood: 5, gold: 10 } });
    const heir = makeNpc({ id: "npc_0002", relationships: { npc_0001: 80 } });
    const world = makeWorld([dead, heir], 10);
    const player: PlayerState = {
      npcId: "npc_0001",
      gold: 42,
      inventory: { wood: 5, gold: 10 },
      reputation: {},
    };
    const result = resolveLegacy(world, "npc_0001", player);
    expect(result.newPlayerNpcId).toBe("npc_0002");
    expect(result.heirId).toBe("npc_0002");
    expect(result.inheritedGold).toBe(42);
    expect(result.inheritedItems).toEqual({ wood: 5, gold: 10 });
  });
});

// ---------------------------------------------------------------------------
// C6-05 — quest double-invocation guard, engine level.
// ---------------------------------------------------------------------------

describe("C6 quest double-invocation guard (engine level)", () => {
  it("C6-05 one stepDay on a generation day offers exactly one quest, and a second simulateQuests call the same day offers none", () => {
    const a = makeNpc({ id: "npc_0001", profession: "guard", factionId: "faction_01" });
    const b = makeNpc({ id: "npc_0002", profession: "guard", factionId: "faction_02" });
    const world = makeWorld([a, b], 10);
    world.villages[0].stock.food = 0;
    world.villages[1].stock.food = 0;
    const engine = new SimulationEngine(world);
    engine.stepDay();
    expect(world.events.filter((e) => e.type === "QUEST_OFFERED")).toHaveLength(1);
    expect(world.quests).toHaveLength(1);

    const extra: WorldEvent[] = [];
    simulateQuests(world, new SeededRandom(1), (e) => extra.push(e));
    expect(extra).toHaveLength(0);
    expect(world.quests).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// C6-06 — raidPower == combatPower.
// ---------------------------------------------------------------------------

describe("C6 raidPower / combatPower parity", () => {
  it("C6-06 raidPower equals combatPower for identical NPCs, including wounds, across professions and canonical gear", () => {
    const professions = ["farmer", "guard", "hunter", "merchant"] as const;
    const gears: Array<NPC["equipment"]> = [
      undefined,
      { weapon: "wooden sword" },
      { weapon: "iron sword" },
      { weapon: "steel sword", armor: "iron armor" },
      { armor: "steel armor" },
    ];
    for (const profession of professions) {
      for (const equipment of gears) {
        for (const wounds of [0, 1, 3, 7]) {
          const npc = makeNpc({ id: "npc_x", profession, equipment, wounds });
          expect(raidPower(npc)).toBe(combatPower(npc, npc.equipment));
        }
      }
    }
  });

  it("C6-06b DOCUMENTED DIVERGENCE: raidPower normalises the weapon name (trim+lowercase) while combatPower matches exact names", () => {
    // Crafted gear always uses canonical lowercase names (RECIPES outputs
    // 'iron sword', 'steel sword', ...), so this cannot trigger from play.
    // It is pinned here so a future non-canonical equipment source cannot
    // silently make raids stronger than duels for the same NPC.
    const npc = makeNpc({ id: "npc_x", profession: "farmer", equipment: { weapon: "Iron Sword" } });
    expect(raidPower(npc)).toBe(14); // normalised -> iron sword bonus +4
    expect(combatPower(npc, npc.equipment)).toBe(10); // exact match misses
  });
});

// ---------------------------------------------------------------------------
// C6-07 — skillMultiplier production effect.
// ---------------------------------------------------------------------------

describe("C6 skillMultiplier production effect", () => {
  it("C6-07 level-5 farmer produces 8 food per WORK (floor(6 x 1.4)) vs 6 at level 1", () => {
    // SeededRandom(42): first next() is ~0.252, under the 0.9 WORK gate.
    // A lone farmer with empty needs chooses WORK (score ~56 vs
    // SOCIALIZE 25, EAT/DRINK ~0 with no stock, REST 0).
    const run = (xp: number | undefined): number => {
      const farmer = makeNpc({
        id: "npc_0001",
        profession: "farmer",
        skills: xp === undefined ? undefined : { farmer: xp },
      });
      const world = makeWorld([farmer], 10);
      world.villages[0].stock.food = 0;
      world.villages[0].stock.water = 100;
      const before = world.villages[0].stock.food;
      simulateAgents(world, new SeededRandom(42), () => {});
      return world.villages[0].stock.food - before;
    };
    expect(skillLevel(makeNpc({ id: "n", profession: "farmer", skills: { farmer: 100 } }), "farmer")).toBe(5);
    expect(skillMultiplier(makeNpc({ id: "n", profession: "farmer", skills: { farmer: 100 } }))).toBeCloseTo(1.4, 10);
    expect(run(undefined)).toBe(6);
    expect(run(100)).toBe(8);
  });
});

// ---------------------------------------------------------------------------
// C6-08 — playerAttack stamina + emit path.
// ---------------------------------------------------------------------------

describe("C6 playerAttack stamina and emit path", () => {
  function attackWorld(): WorldState {
    const p = makeNpc({ id: "npc_p", x: 17, y: 19, stamina: 100 });
    const t = makeNpc({ id: "npc_t", x: 18, y: 19, stamina: 100 });
    return makeWorld([p, t], 10);
  }

  it("C6-08 attacker pays PLAYER_ATTACK_STAMINA_COST (10) and defender pays FIGHT_STAMINA_COST (20) — the brief's 'stamina 20' is the defender's cost", () => {
    expect(PLAYER_ATTACK_STAMINA_COST).toBe(10);
    expect(FIGHT_STAMINA_COST).toBe(20);
    const world = attackWorld();
    const result = playerAttack(world, "npc_p", "npc_t", () => {});
    expect(result.ok).toBe(true);
    expect(world.npcs.find((n) => n.id === "npc_p")!.stamina).toBe(90);
    expect(world.npcs.find((n) => n.id === "npc_t")!.stamina).toBe(80);
  });

  it("C6-08b emit path: a COMBAT event is emitted with emit; without emit the state still mutates and nothing is emitted", () => {
    const withEmit = attackWorld();
    const events: WorldEvent[] = [];
    const result = playerAttack(withEmit, "npc_p", "npc_t", (e) => events.push(e));
    expect(result.ok).toBe(true);
    expect(events.some((e) => e.type === "COMBAT" && e.actorId === "npc_p" && e.targetId === "npc_t")).toBe(true);

    const noEmit = attackWorld();
    const result2 = playerAttack(noEmit, "npc_p", "npc_t");
    expect(result2.ok).toBe(true);
    expect(noEmit.npcs.find((n) => n.id === "npc_p")!.stamina).toBe(90);
  });
});

// ---------------------------------------------------------------------------
// C6-09 — Mortal pre-step equipment/skills sync round-trip (engine half).
// ---------------------------------------------------------------------------

describe("C6 Mortal equipment/skills sync (engine half)", () => {
  it("C6-09 a player NPC's equipment survives a step and its skills gain XP, so main.ts has something to sync back", () => {
    // LIMITATION (documented, not hidden): main.ts step() itself cannot be
    // imported in node — it exports nothing and runs `void init()` at
    // module load, which touches `document`. This test covers the engine
    // half of the round-trip: the sync in main.ts copies
    // player.equipment/skills onto the NPC before stepDay and reads them
    // back after; that round-trip is only meaningful if the engine
    // preserves equipment and lets progression write XP onto the NPC.
    const playerNpc = makeNpc({
      id: "npc_0001",
      profession: "farmer",
      equipment: { weapon: "iron sword", armor: "leather armor" },
      skills: { farmer: 10 },
    });
    const world = makeWorld([playerNpc, makeNpc({ id: "npc_0002", profession: "guard" })], 10);
    const engine = new SimulationEngine(world);
    engine.excludeNpcId = "npc_0001";
    engine.stepDay();

    const after = world.npcs.find((n) => n.id === "npc_0001")!;
    expect(after.equipment).toEqual({ weapon: "iron sword", armor: "leather armor" });
    expect(after.skills?.farmer).toBe(11); // day 10 is even: +1 XP
    // And the equipped weapon actually counts in a fight after the step.
    expect(combatPower(after, after.equipment)).toBe(14);
  });
});

// ---------------------------------------------------------------------------
// C6-10 — chronicle panel and the four Tahap C event types.
// ---------------------------------------------------------------------------

describe("C6 chronicle panel — Tahap C event types", () => {
  function eventWorld(): WorldState {
    const a = makeNpc({ id: "npc_0001", name: "Anna" });
    const b = makeNpc({ id: "npc_0002", name: "Bram" });
    return makeWorld([a, b], 10);
  }

  it("C6-10a formatEventLine renders COMBAT / RAID / QUEST_OFFERED / LEGACY lines with resolved names and no crash", () => {
    const world = eventWorld();
    const combat: WorldEvent = {
      id: "event_000001", day: 10, type: "COMBAT", actorId: "npc_0001", targetId: "npc_0002",
      locationId: "village_01", data: { attackerId: "npc_0001", defenderId: "npc_0002", damage: 7 }, consequences: [],
    };
    expect(formatEventLine(combat, world)).toBe("Day 10 · COMBAT — Anna at Ashford → Bram");

    const quest: WorldEvent = {
      id: "event_000002", day: 10, type: "QUEST_OFFERED", actorId: "npc_0001",
      locationId: "village_01", data: { questId: "quest_1", giverId: "npc_0001", kind: "deliver" }, consequences: ["quest_offered"],
    };
    expect(formatEventLine(quest, world)).toContain("QUEST OFFERED");
    expect(formatEventLine(quest, world)).toContain("Anna");

    const legacy: WorldEvent = {
      id: "event_000003", day: 10, type: "LEGACY", actorId: "npc_0001", targetId: "npc_0002",
      data: { from: "npc_0001", to: "npc_0002", gold: 42 }, consequences: [],
    };
    expect(formatEventLine(legacy, world)).toContain("LEGACY");
    expect(formatEventLine(legacy, world)).toContain("Anna");
    expect(formatEventLine(legacy, world)).toContain("Bram");
  });

  it("C6-10b AMENDED (4 Dec 2026, owner-approved): COMBAT / RAID / QUEST_OFFERED / LEGACY ARE chronicle events now", () => {
    // The owner decided the chronicle should show fights, raids, offered
    // quests and legacies. This test previously PINNED their absence; the
    // frozen §12.3 list grew by amendment, so it now pins the NEW
    // behaviour: recordChronicle records them and the panel renders them.
    for (const type of ["COMBAT", "RAID", "QUEST_OFFERED", "LEGACY"]) {
      expect(isChronicleEvent(type)).toBe(true);
    }
    const world = eventWorld();
    for (const type of ["COMBAT", "RAID", "QUEST_OFFERED", "LEGACY"]) {
      const event: WorldEvent = {
        id: `event_${type}`, day: 10, type, actorId: "npc_0001",
        locationId: "village_01", data: {}, consequences: [],
      };
      expect(recordChronicle(world, event)).toBe(true);
    }
    expect(world.chronicle ?? []).toHaveLength(4);
    expect(chroniclePanelHtml(world)).toContain("Showing 4 of 4 recorded events");
  });

  it("C6-10c the panel DOES render recorded major entries newest-first, HTML-escaped", () => {
    const world = eventWorld();
    const birth: WorldEvent = {
      id: "event_000001", day: 5, type: "BIRTH", actorId: "npc_0001",
      locationId: "village_01", data: {}, consequences: [],
    };
    expect(recordChronicle(world, birth)).toBe(true);
    const html = chroniclePanelHtml(world);
    expect(html).toContain("Showing 1 of 1 recorded events");
    expect(html).toContain("Day 5");
    expect(html).toContain("BIRTH");
    const container = { innerHTML: "" };
    mountChroniclePanel(world, container);
    expect(container.innerHTML).toBe(html);
    mountChroniclePanel(world, null); // null container is a safe no-op
  });

  it("C6-10d FIXED (Tahap D, OBS-C6-03): a RAID event's actor is a faction id, so formatEventLine falls back to the faction name", () => {
    // factionConflict.ts emits RAID with actorId: attackerFaction.id.
    // formatEventLine used to resolve actorId through npcName only, so the
    // raid line read "RAID — Unknown at <village>" (pinned by the old
    // C6-10d FINDING test). Tahap D (D3) fixed it: fall back to the
    // faction name when the id is not an NPC but is a faction. This test
    // now pins the FIXED behaviour.
    const world = eventWorld();
    const raid: WorldEvent = {
      id: "event_000001", day: 10, type: "RAID", actorId: "faction_01",
      locationId: "village_02",
      data: { attackerFactionId: "faction_01", defenderVillageId: "village_02", deaths: 1, loot: 5 },
      consequences: ["raid"],
    };
    expect(formatEventLine(raid, world)).toBe("Day 10 · RAID — Faction One at Mossreach");
  });
});

// ---------------------------------------------------------------------------
// C6-11 — determinism spot-check (second scenario+seed beyond the harness's
// own peaceful/731942 check). food-disruption/42 is an extinct-path run,
// so it exercises the full pipeline including the early-stop branch.
// ---------------------------------------------------------------------------

describe("C6 determinism spot-check", () => {
  it("C6-11 food-disruption/42 twice gives identical results (excluding wall-clock timing)", () => {
    const a = runStabilityScenario("food-disruption", 42, 10000);
    const b = runStabilityScenario("food-disruption", 42, 10000);
    expect({ ...b, totalMs: a.totalMs, msPerDay: a.msPerDay }).toEqual(a);
    expect(a.extinctDay).toBe(1036);
  }, 300_000);
});
