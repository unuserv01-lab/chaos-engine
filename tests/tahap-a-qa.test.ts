/**
 * CHAOS ENGINE — Tahap A QA (Agent 07, INDEPENDENT).
 *
 * End-to-end flows + adversarial tests for the Playable Core, written
 * against the frozen §11 interfaces and the REAL modules as landed by
 * Agents 02/04/06/09 (player, actions, inventory, dialogue, commands,
 * gameSave). This file does NOT duplicate the agents' own unit tests
 * (tests/player.test.ts, tests/dialogue.test.ts, tests/commands.test.ts,
 * tests/game-save.test.ts) — it tests the JOURNEY: a full mortal day,
 * cross-module behaviour, determinism under scripted player input, and
 * hostile input that must be rejected with zero state change.
 *
 * HOLES ARE RECORDED, NOT HIDDEN. A test that documents a proven hole
 * uses `it.fails` with an OBS-TA id so the suite stays green while the
 * hole is open — and fails loudly the day the hole is fixed (the marker
 * must then be removed). A hard test that FAILS means the hole is a
 * crash-level defect, not a documented quirk.
 *
 * Run ONLY this file: `npx vitest run tests/tahap-a-qa.test.ts`
 * Full-suite green is Muse's integration run (FROZEN_CONTRACTS §6).
 */
import { describe, expect, it } from "vitest";
import { createWorld } from "../src/world/generator/createWorld";
import { SimulationEngine } from "../src/simulation/engine";
import { getBiomeAt } from "../src/world/terrain/biomes";
import type { NPC, PlayerState, WorldState } from "../src/core/types";
import { defaultPlayerState } from "../src/core/types";
import type { WorldCommand } from "../src/simulation/contracts";
import { getRelationship, adjustRelationship } from "../src/simulation/agents/relationships";
import { recordMemory } from "../src/simulation/agents/memory";
import { createPlayer, getPlayerNpc, movePlayer, reselectPlayer } from "../src/player/player";
import {
  talkTo,
  workAtVillage,
  takeFromVillage,
  giveToNpc,
  eatFromInventory,
  drinkFromInventory,
  TAKE_MAX_PER_DAY_PER_VILLAGE,
  WORK_GOLD_EARNED,
} from "../src/player/actions";
import {
  executeCommand,
  BLESS_CURSE_COOLDOWN_DAYS,
  GRANT_FOOD_MAX,
  GRANT_GOLD_MAX,
} from "../src/simulation/commands/commands";
import { generateDialogueLines } from "../src/simulation/dialogue/dialogue";
import {
  InMemoryAdapter,
  SAVE_KEY,
} from "../src/persistence/adapter";
import {
  GAME_SAVE_KEY,
  saveGame,
  loadGame,
  maybeAutosave,
  validateGameSave,
} from "../src/persistence/gameSave";

/* ------------------------------------------------------------------ */
/* Fixture helpers (test setup only — never production code)           */
/* ------------------------------------------------------------------ */

const SEED = 731942;
const ASHFORD = { x: 17, y: 19 };
const MOSSREACH = { x: 47, y: 43 };

function freshWorld(seed: number = SEED): WorldState {
  return createWorld(seed);
}

/** Teleport an NPC (fixture setup — the test, not the game, moves it). */
function placeAt(npc: NPC, x: number, y: number): void {
  npc.x = x;
  npc.y = y;
}

/** Put the player NPC on the Ashford village centre (flattened plains). */
function playerAtAshford(world: WorldState, player: PlayerState): NPC {
  const npc = getPlayerNpc(world, player);
  if (!npc) throw new Error("fixture: no player NPC");
  placeAt(npc, ASHFORD.x, ASHFORD.y);
  return npc;
}

/** Place `target` on the tile immediately east of the player NPC. */
function placeAdjacent(world: WorldState, player: PlayerState, target: NPC): void {
  const npc = getPlayerNpc(world, player);
  if (!npc) throw new Error("fixture: no player NPC");
  placeAt(target, npc.x + 1, npc.y);
}

/**
 * Deterministic 5-step walk inside the village footprint (Chebyshev <= 3
 * of the centre). The footprint is flattened plains, so every step is
 * walkable; the greedy order (E, S, W, N, no revisits) is deterministic.
 */
function findPath5(
  seed: number,
  cx: number,
  cy: number,
): Array<{ dx: number; dy: number }> {
  const dirs = [
    { dx: 1, dy: 0 },
    { dx: 0, dy: 1 },
    { dx: -1, dy: 0 },
    { dx: 0, dy: -1 },
  ];
  const visited = new Set<string>([`${cx},${cy}`]);
  let x = cx;
  let y = cy;
  const path: Array<{ dx: number; dy: number }> = [];
  while (path.length < 5) {
    let moved = false;
    for (const d of dirs) {
      const nx = x + d.dx;
      const ny = y + d.dy;
      if (Math.max(Math.abs(nx - cx), Math.abs(ny - cy)) > 3) continue;
      if (visited.has(`${nx},${ny}`)) continue;
      if (getBiomeAt(seed, nx, ny) === "water") continue;
      path.push(d);
      visited.add(`${nx},${ny}`);
      x = nx;
      y = ny;
      moved = true;
      break;
    }
    if (!moved) throw new Error("fixture: no 5-step walkable path in footprint");
  }
  return path;
}

/** A water tile with a land neighbour to its west (step east to drown). */
function findWaterStep(seed: number): { fromX: number; fromY: number; dx: number; dy: number } {
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      if (getBiomeAt(seed, x, y) !== "water") continue;
      if (x > 0 && getBiomeAt(seed, x - 1, y) !== "water") {
        return { fromX: x - 1, fromY: y, dx: 1, dy: 0 };
      }
    }
  }
  throw new Error("fixture: no water tile with a land neighbour");
}

/** A land tile on the map border plus the outward step that leaves the map. */
function findBorderStep(seed: number): { x: number; y: number; dx: number; dy: number } {
  for (let y = 0; y < 64; y++) {
    if (getBiomeAt(seed, 0, y) !== "water") return { x: 0, y, dx: -1, dy: 0 };
  }
  for (let x = 0; x < 64; x++) {
    if (getBiomeAt(seed, x, 0) !== "water") return { x, y: 0, dx: 0, dy: -1 };
  }
  throw new Error("fixture: no land tile on the map border");
}

/** A land tile outside both village footprints. */
function findFarLand(seed: number): { x: number; y: number } {
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const d1 = Math.max(Math.abs(x - ASHFORD.x), Math.abs(y - ASHFORD.y));
      const d2 = Math.max(Math.abs(x - MOSSREACH.x), Math.abs(y - MOSSREACH.y));
      if (d1 > 3 && d2 > 3 && getBiomeAt(seed, x, y) !== "water") return { x, y };
    }
  }
  throw new Error("fixture: no far land tile");
}

/** JSON snapshot of world + player for zero-state-change assertions. */
function snap(world: WorldState, player: PlayerState): string {
  return JSON.stringify({ world, player });
}

interface ScriptLog {
  path: Array<{ dx: number; dy: number }>;
  positions: Array<{ x: number; y: number }>;
  moveResults: boolean[];
  talkLineCount: number;
  relTargetAfterTalk: number;
  relPlayerAfterTalk: number;
  /** Dialogue is still shown on a repeat talk (Agent 09 design); the
   *  MECHANICAL effect must be skipped — relations must not move. */
  secondTalkLineCount: number;
  secondTalkNoEffect: boolean;
  goldAfterWork: number;
  foodStockAfterWork: number;
  secondWorkOk: boolean;
  eventsAfterWork: number;
  /** Food the player spawns with (createPlayer copies the first NPC's
   *  pockets: 0–4 for this seed). Take/give/eat assertions are relative
   *  to it so they do not depend on the RNG draw. */
  startFood: number;
  invFoodAfterTake: number;
  foodStockAfterTake: number;
  takeAgainOk: boolean;
  invFoodAfterGive: number;
  relTargetAfterGive: number;
  relPlayerAfterGive: number;
  eventsAfterGive: number;
  hungerAfterEat: number;
  invFoodAfterEat: number;
}

/**
 * The canonical scripted mortal day (see the flow test for the assertions).
 * Pure input script: same seed + same script must give identical worlds.
 */
function scriptedDay(world: WorldState, player: PlayerState, target: NPC): ScriptLog {
  const playerNpc = playerAtAshford(world, player);
  playerNpc.needs.hunger = 60;
  const startFood = player.inventory.food ?? 0;

  const path = findPath5(world.seed, ASHFORD.x, ASHFORD.y);
  const positions: Array<{ x: number; y: number }> = [];
  const moveResults: boolean[] = [];
  for (const step of path) {
    moveResults.push(movePlayer(world, player, step.dx, step.dy));
    positions.push({ x: playerNpc.x, y: playerNpc.y });
  }

  placeAdjacent(world, player, target);
  const relTargetBefore = getRelationship(target, playerNpc.id);
  const relPlayerBefore = getRelationship(playerNpc, target.id);
  const lines = talkTo(world, player, target.id);
  const secondTalk = talkTo(world, player, target.id);
  // Capture talk deltas NOW — the later gift changes the same counters.
  const relTargetAfterTalk = getRelationship(target, playerNpc.id) - relTargetBefore;
  const relPlayerAfterTalk = getRelationship(playerNpc, target.id) - relPlayerBefore;
  // The repeat talk must apply NO further mechanical effect, even though
  // it still returns dialogue lines (Agent 09's design decision).
  const secondTalkNoEffect =
    getRelationship(target, playerNpc.id) === relTargetBefore + relTargetAfterTalk &&
    getRelationship(playerNpc, target.id) === relPlayerBefore + relPlayerAfterTalk;

  const eventsBeforeWork = world.events.length;
  const work = workAtVillage(world, player, "village_01");
  if (!work.ok) throw new Error(`fixture: scripted work failed: ${work.reason}`);
  const eventsAfterWork = world.events.length - eventsBeforeWork;
  const secondWork = workAtVillage(world, player, "village_01");
  const foodStockAfterWork = world.villages[0].stock.food;
  const goldAfterWork = player.gold;

  const village = world.villages[0];
  const take = takeFromVillage(world, player, "village_01", "food", 5);
  if (!take.ok) throw new Error(`fixture: scripted take failed: ${take.reason}`);
  const takeAgain = takeFromVillage(world, player, "village_01", "food", 1);
  // Capture take results NOW — the later gift/eat change the inventory.
  const invFoodAfterTake = player.inventory.food ?? 0;
  const foodStockAfterTake = village.stock.food;

  const eventsBeforeGive = world.events.length;
  const give = giveToNpc(world, player, target.id, "food", 2);
  if (!give.ok) throw new Error(`fixture: scripted give failed: ${give.reason}`);
  const eventsAfterGive = world.events.length - eventsBeforeGive;
  const invFoodAfterGive = player.inventory.food ?? 0;
  const relTargetAfterGive = getRelationship(target, playerNpc.id);
  const relPlayerAfterGive = getRelationship(playerNpc, target.id);

  const eat = eatFromInventory(world, player);
  if (!eat.ok) throw new Error(`fixture: scripted eat failed: ${eat.reason}`);

  return {
    path,
    positions,
    moveResults,
    talkLineCount: lines === null ? -1 : lines.length,
    relTargetAfterTalk,
    relPlayerAfterTalk,
    secondTalkLineCount: secondTalk === null ? -1 : secondTalk.length,
    secondTalkNoEffect,
    goldAfterWork,
    foodStockAfterWork,
    secondWorkOk: secondWork.ok,
    eventsAfterWork,
    startFood,
    invFoodAfterTake,
    foodStockAfterTake,
    takeAgainOk: takeAgain.ok,
    invFoodAfterGive,
    relTargetAfterGive,
    relPlayerAfterGive,
    eventsAfterGive,
    hungerAfterEat: playerNpc.needs.hunger,
    invFoodAfterEat: player.inventory.food ?? 0,
  };
}

/* ------------------------------------------------------------------ */
/* Determinism — no player actions (P1 property, re-pinned for Tahap A) */
/* ------------------------------------------------------------------ */

describe("tahap-a qa — determinism without player actions", () => {
  function runDays(seed: number, days: number): WorldState {
    const world = createWorld(seed);
    const engine = new SimulationEngine(world);
    for (let i = 0; i < days; i++) engine.stepDay();
    return world;
  }

  it("same seed + 100 days, no player actions = identical world", () => {
    const a = runDays(SEED, 100);
    const b = runDays(SEED, 100);
    expect(a).toEqual(b);
    expect(a.day).toBe(101);
    // FIX3 (3 Des 2026): births now flow within 100 days (bonds form
    // faster) — 108 alive, not 100. The determinism assertion is the
    // toEqual above; this pin just records the headcount.
    expect(a.npcs.filter((n) => n.alive)).toHaveLength(108);
  });

  it("identical external perturbations applied to two worlds stay identical", () => {
    // The engine must not diverge when the same deterministic input is
    // applied to two identical worlds (player actions are input, not RNG).
    const apply = (world: WorldState): void => {
      const npc = world.npcs[0];
      npc.x = 30;
      npc.y = 30;
      adjustRelationship(npc, "npc_0002", 5);
      world.villages[0].stock.food = 100;
    };
    const a = createWorld(SEED);
    const b = createWorld(SEED);
    apply(a);
    apply(b);
    const engineA = new SimulationEngine(a);
    const engineB = new SimulationEngine(b);
    for (let i = 0; i < 20; i++) {
      engineA.stepDay();
      engineB.stepDay();
    }
    expect(a).toEqual(b);
  });

  it("different seeds still diverge", () => {
    expect(runDays(SEED, 10)).not.toEqual(runDays(1234, 10));
  });
});

/* ------------------------------------------------------------------ */
/* Flow — one full mortal day, end to end                              */
/* ------------------------------------------------------------------ */

describe("tahap-a qa — flow: one full mortal day", () => {
  it("move 5 tiles -> talk -> work -> take -> give -> eat -> save -> load round-trips", async () => {
    const world = freshWorld();
    const player = createPlayer(world);
    const target = world.npcs[1]; // npc_0002, Ashford, alive
    expect(player.npcId).toBe("npc_0001"); // first living NPC is the player
    expect(target.alive).toBe(true);

    const log = scriptedDay(world, player, target);
    const playerNpc = getPlayerNpc(world, player);
    if (!playerNpc) throw new Error("fixture: player NPC vanished");

    // --- movement: 5 tiles, all accepted, never water ---
    expect(log.moveResults).toEqual([true, true, true, true, true]);
    expect(log.positions).toHaveLength(5);
    for (const pos of log.positions) {
      expect(getBiomeAt(world.seed, pos.x, pos.y)).not.toBe("water");
    }
    expect({ x: playerNpc.x, y: playerNpc.y }).toEqual(log.positions[4]);

    // --- talk: 8 deterministic lines, symmetric +4 (FIX3: CHAT 2 -> 4), repeat talk has no effect ---
    expect(log.talkLineCount).toBe(8);
    expect(log.relTargetAfterTalk).toBe(4);
    expect(log.relPlayerAfterTalk).toBe(4);
    // Agent 09 design (corrected from my first draft, which expected null):
    // a repeat talk still RETURNS dialogue lines, but the mechanical
    // effect is skipped — relations do not move a second time.
    expect(log.secondTalkLineCount).toBe(8);
    expect(log.secondTalkNoEffect).toBe(true);

    // --- work: farmer earns 5 gold, village food +6, once per day ---
    expect(WORK_GOLD_EARNED).toBe(5);
    expect(log.goldAfterWork).toBe(5);
    expect(log.foodStockAfterWork).toBe(166); // 160 + 6 farmer production (Wave 1 rebalance, was 5)
    expect(log.secondWorkOk).toBe(false);
    // OBS-TA-04 (fixed in integration): WORK now logs a PLAYER_WORK event.
    expect(log.eventsAfterWork).toBe(1);
    expect(world.events.some((e) => e.type === "PLAYER_WORK")).toBe(true);

    // --- take: 5 food into inventory, stock down 5, PLAYER_TAKE event ---
    expect(log.invFoodAfterTake).toBe(log.startFood + 5);
    expect(log.foodStockAfterTake).toBe(161); // 166 - 5
    expect(log.takeAgainOk).toBe(false); // daily cap 5/village reached
    const takeEvent = world.events.find((e) => e.type === "PLAYER_TAKE");
    expect(takeEvent).toBeDefined();
    expect(takeEvent?.actorId).toBe("npc_0001");
    expect(takeEvent?.targetId).toBe("village_01");
    expect(takeEvent?.data).toMatchObject({ resource: "food", amount: 5 });

    // --- give: 2 food to the NPC, recipient likes the player +5 ---
    expect(log.invFoodAfterGive).toBe(log.startFood + 3);
    expect(log.relTargetAfterGive).toBe(9); // 4 (talk, FIX3) + 5 (gift)
    expect(log.relPlayerAfterGive).toBe(4); // gift is one-directional; talk's +4 stays
    // OBS-TA-04 (fixed in integration): GIVE now logs a PLAYER_GIVE event.
    expect(log.eventsAfterGive).toBe(1);
    expect(world.events.some((e) => e.type === "PLAYER_GIVE")).toBe(true);

    // --- eat: hunger 60 -> 12 (-48, sim EAT value), one food consumed ---
    expect(log.hungerAfterEat).toBe(12);
    expect(log.invFoodAfterEat).toBe(log.startFood + 2);

    // --- save/load: v2 envelope round-trips deep-equal ---
    const adapter = new InMemoryAdapter();
    await saveGame(adapter, world, player);
    const loaded = await loadGame(adapter);
    expect(loaded).not.toBeNull();
    expect(loaded?.world).toEqual(world);
    expect(loaded?.player).toEqual(player);
  });

  it("drink from inventory relieves thirst and consumes one water", () => {
    const world = freshWorld();
    const player = createPlayer(world);
    playerAtAshford(world, player);
    const playerNpc = getPlayerNpc(world, player);
    if (!playerNpc) throw new Error("fixture: no player NPC");
    playerNpc.needs.thirst = 60;
    const startWater = player.inventory.water ?? 0;

    const take = takeFromVillage(world, player, "village_01", "water", 2);
    expect(take.ok).toBe(true);
    expect(player.inventory.water).toBe(startWater + 2);

    const drink = drinkFromInventory(world, player);
    expect(drink.ok).toBe(true);
    expect(playerNpc.needs.thirst).toBe(5); // 60 - 55 (sim DRINK value)
    expect(player.inventory.water).toBe(startWater + 1);
  });

  it("dialogue lines are a pure function of state (same seed, same lines)", () => {
    const a = freshWorld();
    const b = freshWorld();
    const linesA = generateDialogueLines(a, a.npcs[1], a.npcs[0]);
    const linesB = generateDialogueLines(b, b.npcs[1], b.npcs[0]);
    expect(linesA).toEqual(linesB);
    expect(linesA).toHaveLength(8);
    expect(linesA.map((l) => l.topic)).toEqual([
      "greet",
      "greet",
      "how-are-you",
      "how-are-you",
      "village",
      "village",
      "faction",
      "faction",
    ]);
    expect(linesA.every((l) => l.speakerId === "npc_0002")).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Determinism — same scripted player actions, same result              */
/* ------------------------------------------------------------------ */

describe("tahap-a qa — determinism with scripted player actions", () => {
  it("same seed + same scripted day = identical world and player", () => {
    const worldA = freshWorld();
    const playerA = createPlayer(worldA);
    const logA = scriptedDay(worldA, playerA, worldA.npcs[1]);

    const worldB = freshWorld();
    const playerB = createPlayer(worldB);
    const logB = scriptedDay(worldB, playerB, worldB.npcs[1]);

    expect(logA).toEqual(logB);
    expect(worldA).toEqual(worldB);
    expect(playerA).toEqual(playerB);
  });
});

/* ------------------------------------------------------------------ */
/* Adversarial — player actions                                        */
/* ------------------------------------------------------------------ */

describe("tahap-a qa — adversarial: player actions", () => {
  it("move into water is rejected and the position does not change", () => {
    const world = freshWorld();
    const player = createPlayer(world);
    const step = findWaterStep(world.seed);
    const npc = getPlayerNpc(world, player);
    if (!npc) throw new Error("fixture: no player NPC");
    placeAt(npc, step.fromX, step.fromY);
    expect(getBiomeAt(world.seed, step.fromX + step.dx, step.fromY + step.dy)).toBe("water");

    expect(movePlayer(world, player, step.dx, step.dy)).toBe(false);
    expect({ x: npc.x, y: npc.y }).toEqual({ x: step.fromX, y: step.fromY });
  });

  it("move out of bounds is rejected and the position does not change", () => {
    const world = freshWorld();
    const player = createPlayer(world);
    const border = findBorderStep(world.seed);
    const npc = getPlayerNpc(world, player);
    if (!npc) throw new Error("fixture: no player NPC");
    placeAt(npc, border.x, border.y);

    expect(movePlayer(world, player, border.dx, border.dy)).toBe(false);
    expect({ x: npc.x, y: npc.y }).toEqual({ x: border.x, y: border.y });
  });

  it("diagonal, zero and out-of-range deltas are all rejected", () => {
    const world = freshWorld();
    const player = createPlayer(world);
    playerAtAshford(world, player);
    const npc = getPlayerNpc(world, player);
    if (!npc) throw new Error("fixture: no player NPC");
    const before = { x: npc.x, y: npc.y };

    expect(movePlayer(world, player, 1, 1)).toBe(false);
    expect(movePlayer(world, player, 0, 0)).toBe(false);
    expect(movePlayer(world, player, 2, 0)).toBe(false);
    expect(movePlayer(world, player, 0, -2)).toBe(false);
    expect({ x: npc.x, y: npc.y }).toEqual(before);
  });

  it("a dead player NPC cannot move", () => {
    const world = freshWorld();
    const player = createPlayer(world);
    const npc = getPlayerNpc(world, player);
    if (!npc) throw new Error("fixture: no player NPC");
    npc.alive = false;
    const before = { x: npc.x, y: npc.y };

    expect(movePlayer(world, player, 1, 0)).toBe(false);
    expect({ x: npc.x, y: npc.y }).toEqual(before);
    // getPlayerNpc still returns the dead body (it does not silently switch).
    expect(getPlayerNpc(world, player)?.alive).toBe(false);
  });

  it("take of 6 in one call is rejected (max 5/day/village), nothing changes", () => {
    const world = freshWorld();
    const player = createPlayer(world);
    playerAtAshford(world, player);
    const before = snap(world, player);

    const result = takeFromVillage(world, player, "village_01", "food", 6);
    expect(result.ok).toBe(false);
    expect(result.reason).toBeTruthy();
    // OBS-TA-06 (fixed in integration): a rejected take leaves ZERO state
    // change — the ledger-day rollover now happens only on success, so the
    // full snapshot (including ledger fields) must be identical.
    expect(snap(world, player)).toBe(before);
    expect(player.takeLedger?.["village_01"] ?? 0).toBe(0);
    expect(TAKE_MAX_PER_DAY_PER_VILLAGE).toBe(5);
  });

  it("take from a nonexistent village is rejected with zero state change", () => {
    const world = freshWorld();
    const player = createPlayer(world);
    playerAtAshford(world, player);
    const before = snap(world, player);

    const result = takeFromVillage(world, player, "village_99", "food", 1);
    expect(result.ok).toBe(false);
    expect(snap(world, player)).toBe(before);
  });

  it("take and work outside the village footprint are rejected", () => {
    const world = freshWorld();
    const player = createPlayer(world);
    const npc = getPlayerNpc(world, player);
    if (!npc) throw new Error("fixture: no player NPC");
    const far = findFarLand(world.seed);
    placeAt(npc, far.x, far.y);
    const before = snap(world, player);

    expect(takeFromVillage(world, player, "village_01", "food", 1).ok).toBe(false);
    expect(workAtVillage(world, player, "village_01").ok).toBe(false);
    expect(snap(world, player)).toBe(before);
  });

  it("take of more than the village stock is rejected with zero state change", () => {
    const world = freshWorld();
    const player = createPlayer(world);
    playerAtAshford(world, player);
    world.villages[0].stock.food = 2;
    const before = snap(world, player);

    const result = takeFromVillage(world, player, "village_01", "food", 5);
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/stock/);
    expect(snap(world, player)).toBe(before); // OBS-TA-06: zero state change
    expect(player.takeLedger?.["village_01"] ?? 0).toBe(0);
  });

  it("take amounts are floored: 0.5 rejected, 5.9 accepted as 5", () => {
    const world = freshWorld();
    const player = createPlayer(world);
    playerAtAshford(world, player);
    const startFood = player.inventory.food ?? 0;

    expect(takeFromVillage(world, player, "village_01", "food", 0.5).ok).toBe(false);
    const result = takeFromVillage(world, player, "village_01", "food", 5.9);
    expect(result.ok).toBe(true);
    expect(player.inventory.food).toBe(startFood + 5);
  });

  it("take ledger resets on a new day (real engine step between days)", () => {
    const world = freshWorld();
    const player = createPlayer(world);
    playerAtAshford(world, player);
    const startFood = player.inventory.food ?? 0;
    expect(takeFromVillage(world, player, "village_01", "food", 5).ok).toBe(true);

    const engine = new SimulationEngine(world);
    engine.stepDay(); // day 1 -> 2; economy may move stocks, ledger must reset
    expect(world.day).toBe(2);
    playerAtAshford(world, player); // NPCs may wander during the step; re-place
    expect(takeFromVillage(world, player, "village_01", "food", 5).ok).toBe(true);
    expect(player.inventory.food).toBe(startFood + 10);
  });

  it("give more than owned is rejected with zero state change", () => {
    const world = freshWorld();
    const player = createPlayer(world);
    playerAtAshford(world, player);
    const target = world.npcs[1];
    placeAdjacent(world, player, target);
    expect(takeFromVillage(world, player, "village_01", "food", 2).ok).toBe(true);
    const before = snap(world, player);

    // Give 9: more than owned whatever the spawn draw was (start 0–4 + 2).
    const result = giveToNpc(world, player, target.id, "food", 9);
    expect(result.ok).toBe(false);
    expect(snap(world, player)).toBe(before);
  });

  it("give to yourself, to a dead NPC, or with an invalid amount is rejected", () => {
    const world = freshWorld();
    const player = createPlayer(world);
    playerAtAshford(world, player);
    const target = world.npcs[1];
    placeAdjacent(world, player, target);
    expect(takeFromVillage(world, player, "village_01", "food", 2).ok).toBe(true);
    const before = snap(world, player);

    expect(giveToNpc(world, player, player.npcId, "food", 1).ok).toBe(false);
    target.alive = false;
    expect(giveToNpc(world, player, target.id, "food", 1).ok).toBe(false);
    target.alive = true;
    expect(giveToNpc(world, player, target.id, "food", 0).ok).toBe(false);
    expect(giveToNpc(world, player, target.id, "food", -1).ok).toBe(false);
    expect(snap(world, player)).toBe(before);
  });

  it("talk to a distant or dead NPC returns null and changes nothing", () => {
    const world = freshWorld();
    const player = createPlayer(world);
    const playerNpc = playerAtAshford(world, player);
    const target = world.npcs[1];
    // 5 tiles away — beyond TALK_MAX_DISTANCE (1).
    placeAt(target, playerNpc.x + 5, playerNpc.y);
    const beforeDistant = snap(world, player);
    expect(talkTo(world, player, target.id)).toBeNull();
    expect(snap(world, player)).toBe(beforeDistant);

    // Dead NPC, adjacent: snapshot AFTER the fixture changes themselves.
    target.alive = false;
    placeAdjacent(world, player, target);
    const beforeDead = snap(world, player);
    expect(talkTo(world, player, target.id)).toBeNull();
    expect(snap(world, player)).toBe(beforeDead);
  });

  it("eat/drink with an empty inventory is rejected and needs do not move", () => {
    const world = freshWorld();
    const player = createPlayer(world);
    const npc = playerAtAshford(world, player);
    npc.needs.hunger = 60;
    npc.needs.thirst = 60;
    // The player spawns with the first NPC's pockets (0–4 food/water);
    // empty it explicitly — this test is about the empty case.
    player.inventory = {};

    expect(eatFromInventory(world, player).ok).toBe(false);
    expect(drinkFromInventory(world, player).ok).toBe(false);
    expect(npc.needs.hunger).toBe(60);
    expect(npc.needs.thirst).toBe(60);
  });

  it("work at a nonexistent village is rejected with zero state change", () => {
    const world = freshWorld();
    const player = createPlayer(world);
    playerAtAshford(world, player);
    const before = snap(world, player);

    const result = workAtVillage(world, player, "village_99");
    expect(result.ok).toBe(false);
    expect(snap(world, player)).toBe(before);
  });

  it("merchant work adds 3 gold to the village stock (aligned to the NPC sim table — see report OBS-TA-05, fixed in integration)", () => {
    const world = freshWorld();
    // npc_0002 is the first merchant (professions cycle farmer, merchant, ...).
    const merchant = world.npcs[1];
    expect(merchant.profession).toBe("merchant");
    const player: PlayerState = { ...defaultPlayerState(merchant.id) };
    placeAt(merchant, ASHFORD.x, ASHFORD.y);
    const goldBefore = world.villages[0].stock.gold;

    const result = workAtVillage(world, player, "village_01");
    expect(result.ok).toBe(true);
    expect(result.goldEarned).toBe(5);
    expect(player.gold).toBe(5);
    expect(world.villages[0].stock.gold).toBe(goldBefore + 3);
  });

  it(
    "OBS-TA-01 (fixed in integration): talk cooldown survives the 50-memory cap — same-day CHAT is never evicted",
    () => {
      const world = freshWorld();
      const player = createPlayer(world);
      playerAtAshford(world, player);
      const target = world.npcs[1];
      placeAdjacent(world, player, target);
      // Fill the target's memory to the cap with high-importance entries,
      // so the importance-5 CHAT memory would have been the eviction victim.
      for (let i = 0; i < 50; i++) {
        recordMemory(target, {
          eventId: `fill_${i}`,
          day: 1,
          type: "NOTE",
          summary: `filler ${i}`,
          importance: 10,
        });
      }
      expect(target.memories).toHaveLength(50);

      const first = talkTo(world, player, target.id);
      expect(first).not.toBeNull();
      const playerNpc = getPlayerNpc(world, player);
      if (!playerNpc) throw new Error("fixture: no player NPC");
      const relAfterFirst = target.relationships[playerNpc.id] ?? 0;
      // FIX3: one talk is +4 (was +2).
      expect(relAfterFirst).toBe(4);
      // A repeat talk still RETURNS dialogue lines (Agent 09 design), but
      // the mechanical effect must be skipped — the cooldown holds even
      // though the target's memory is at the cap.
      const second = talkTo(world, player, target.id);
      expect(second).not.toBeNull();
      expect(second?.length).toBe(8);
      expect(target.relationships[playerNpc.id] ?? 0).toBe(relAfterFirst);
    },
  );
});

/* ------------------------------------------------------------------ */
/* Adversarial — player death / reselect / dead world                   */
/* ------------------------------------------------------------------ */

describe("tahap-a qa — adversarial: player death and the dead world", () => {
  it("reselect picks the next living NPC and inherits belongings", () => {
    const world = freshWorld();
    const player = createPlayer(world);
    player.gold = 7;
    player.inventory = { food: 3 };
    const npc = getPlayerNpc(world, player);
    if (!npc) throw new Error("fixture: no player NPC");
    npc.alive = false; // the player body dies; the world does not reset

    const next = reselectPlayer(world, player);
    expect(next).not.toBe(player); // a new player object is returned
    expect(next.npcId).toBe("npc_0002");
    expect(next.gold).toBe(7);
    expect(next.inventory).toEqual({ food: 3 });
    // The caller's old object is untouched — callers must use the return.
    expect(player.npcId).toBe("npc_0001");
  });

  it("reselect returns the same object while the current NPC is alive", () => {
    const world = freshWorld();
    const player = createPlayer(world);
    expect(reselectPlayer(world, player)).toBe(player);
  });

  it("when nobody is alive, reselect returns the player unchanged and the engine keeps stepping", () => {
    const world = freshWorld();
    const player = createPlayer(world);
    for (const npc of world.npcs) npc.alive = false;

    expect(reselectPlayer(world, player)).toBe(player);
    expect(createPlayer(world).npcId).toBe("npc_0001"); // documented fallback

    const engine = new SimulationEngine(world);
    expect(() => {
      for (let i = 0; i < 10; i++) engine.stepDay();
    }).not.toThrow();
    expect(world.day).toBe(11);
    expect(world.npcs.filter((n) => n.alive)).toHaveLength(0);
  });

  it("the engine keeps stepping after only the player NPC dies", () => {
    const world = freshWorld();
    const player = createPlayer(world);
    const npc = getPlayerNpc(world, player);
    if (!npc) throw new Error("fixture: no player NPC");
    npc.alive = false;

    const engine = new SimulationEngine(world);
    expect(() => {
      for (let i = 0; i < 5; i++) engine.stepDay();
    }).not.toThrow();
    expect(world.day).toBe(6);
    expect(world.npcs.filter((n) => n.alive)).toHaveLength(99);
  });
});

/* ------------------------------------------------------------------ */
/* Adversarial — observer commands (contracts.ts payload shape)         */
/* ------------------------------------------------------------------ */

describe("tahap-a qa — adversarial: observer commands", () => {
  function cmd(
    type: string,
    payload: Record<string, string | number | boolean>,
    actorId?: string,
  ): WorldCommand {
    return actorId === undefined
      ? { type, payload }
      : { type, actorId, payload };
  }

  it("GRANT_FOOD applies, clamps at the cap, and records the intervention event", () => {
    const world = freshWorld();
    const result = executeCommand(
      world,
      cmd("GRANT_FOOD", { targetId: "village_01", amount: 50 }, "observer_1"),
    );
    expect(result.accepted).toBe(true);
    expect(world.villages[0].stock.food).toBe(210); // 160 + 50
    expect(result.events).toHaveLength(1);
    const event = result.events[0];
    expect(event.type).toBe("OBSERVER_INTERVENTION");
    expect(event.day).toBe(world.day);
    expect(event.targetId).toBe("village_01");
    expect(event.locationId).toBe("village_01");
    expect(event.actorId).toBe("observer_1");
    expect(event.data).toMatchObject({
      commandType: "GRANT_FOOD",
      targetId: "village_01",
      amount: 50,
      foodBefore: 160,
      foodAfter: 210,
    });
    expect(world.seed).toBe(SEED);
    expect(world.npcs).toHaveLength(100);
  });

  it("GRANT_FOOD at the cap is accepted but changes nothing (zero-effect acceptance)", () => {
    const world = freshWorld();
    world.villages[0].stock.food = 300; // stockCap = foodCapacity = 300
    const result = executeCommand(world, cmd("GRANT_FOOD", { targetId: "village_01", amount: 50 }));
    expect(result.accepted).toBe(true);
    expect(world.villages[0].stock.food).toBe(300);
    expect(result.events[0]?.data).toMatchObject({ foodBefore: 300, foodAfter: 300 });
  });

  it("unknown type, bad village, and missing targetId are rejected with zero state change", () => {
    const cases: Array<{ name: string; command: WorldCommand }> = [
      { name: "unknown type", command: cmd("SMITE_VILLAGE", { targetId: "village_01" }) },
      { name: "bad village", command: cmd("GRANT_FOOD", { targetId: "village_99", amount: 10 }) },
      { name: "missing targetId", command: cmd("GRANT_FOOD", { amount: 10 }) },
    ];
    for (const c of cases) {
      const world = freshWorld();
      const before = JSON.stringify(world);
      const result = executeCommand(world, c.command);
      expect(result.accepted, c.name).toBe(false);
      expect(result.reason, c.name).toBeTruthy();
      expect(result.events, c.name).toEqual([]);
      expect(JSON.stringify(world), c.name).toBe(before);
    }
  });

  it("amount 0, negative, non-integer, and over-max are rejected with zero state change", () => {
    const cases: Array<{ name: string; command: WorldCommand }> = [
      { name: "amount 0", command: cmd("GRANT_FOOD", { targetId: "village_01", amount: 0 }) },
      { name: "amount -5", command: cmd("GRANT_FOOD", { targetId: "village_01", amount: -5 }) },
      { name: "amount 1.5", command: cmd("GRANT_FOOD", { targetId: "village_01", amount: 1.5 }) },
      {
        name: "GRANT_FOOD over max",
        command: cmd("GRANT_FOOD", { targetId: "village_01", amount: GRANT_FOOD_MAX + 1 }),
      },
      {
        name: "GRANT_GOLD over max",
        command: cmd("GRANT_GOLD", { targetId: "village_01", amount: GRANT_GOLD_MAX + 1 }),
      },
      {
        name: "SPAWN_RESOURCE over max",
        command: cmd("SPAWN_RESOURCE", { targetId: "village_01", resource: "iron", amount: 31 }),
      },
      {
        name: "SPAWN_RESOURCE unknown resource",
        command: cmd("SPAWN_RESOURCE", { targetId: "village_01", resource: "mithril", amount: 5 }),
      },
    ];
    expect(GRANT_FOOD_MAX).toBe(100);
    expect(GRANT_GOLD_MAX).toBe(50);
    for (const c of cases) {
      const world = freshWorld();
      const before = JSON.stringify(world);
      const result = executeCommand(world, c.command);
      expect(result.accepted, c.name).toBe(false);
      expect(result.reason, c.name).toBeTruthy();
      expect(JSON.stringify(world), c.name).toBe(before);
    }
    // Boundaries: exactly the max is accepted.
    const atMax = freshWorld();
    expect(
      executeCommand(atMax, cmd("GRANT_FOOD", { targetId: "village_01", amount: GRANT_FOOD_MAX }))
        .accepted,
    ).toBe(true);
  });

  it("BLESS twice in 10 days is rejected; after 11 days it is accepted again", () => {
    const world = freshWorld();
    const first = executeCommand(world, cmd("BLESS_VILLAGE", { targetId: "village_01" }));
    expect(first.accepted).toBe(true);
    expect(world.villages[0].stock.food).toBe(180); // 160 + 20
    expect(world.villages[0].stock.water).toBe(200); // 180 + 20

    const before = JSON.stringify(world);
    const second = executeCommand(world, cmd("BLESS_VILLAGE", { targetId: "village_01" }));
    expect(second.accepted).toBe(false);
    expect(second.reason).toMatch(/cooldown/);
    expect(JSON.stringify(world)).toBe(before);

    const engine = new SimulationEngine(world);
    for (let i = 0; i < BLESS_CURSE_COOLDOWN_DAYS + 1; i++) engine.stepDay();
    expect(world.day).toBe(12);
    const third = executeCommand(world, cmd("BLESS_VILLAGE", { targetId: "village_01" }));
    expect(third.accepted).toBe(true);
    expect(third.events[0]?.type).toBe("OBSERVER_INTERVENTION");
  });

  it("CURSE after BLESS on the same day is accepted (cooldowns are per command type)", () => {
    const world = freshWorld();
    expect(executeCommand(world, cmd("BLESS_VILLAGE", { targetId: "village_01" })).accepted).toBe(
      true,
    );
    const curse = executeCommand(world, cmd("CURSE_VILLAGE", { targetId: "village_01" }));
    expect(curse.accepted).toBe(true);
    // CURSE emits the intervention AND a REBELLION_RISK consequence event.
    expect(curse.events.map((e) => e.type)).toEqual(["OBSERVER_INTERVENTION", "REBELLION_RISK"]);
    expect(world.villages[0].stock.food).toBe(160); // 160 +20 bless -20 curse
  });

  it("rejected commands never consume an event id", () => {
    const world = freshWorld();
    const before = world.nextEventNumber;
    executeCommand(world, cmd("GRANT_FOOD", { targetId: "village_99", amount: 10 }));
    executeCommand(world, cmd("NOPE", { targetId: "village_01" }));
    expect(world.nextEventNumber).toBe(before);
    expect(world.events).toHaveLength(0);
  });

  it("same seed + same command sequence = identical worlds", () => {
    const run = (): WorldState => {
      const world = freshWorld();
      executeCommand(world, cmd("GRANT_FOOD", { targetId: "village_01", amount: 50 }));
      executeCommand(world, cmd("BLESS_VILLAGE", { targetId: "village_02" }));
      executeCommand(world, cmd("CURSE_VILLAGE", { targetId: "village_01" }));
      return world;
    };
    expect(run()).toEqual(run());
  });

  it("OBS-TA-03: a §11.2-shaped command {id,type,targetId,data} must be rejected, never throw", () => {
    // FROZEN_CONTRACTS §11.2 describes WorldCommand as
    // { id, type, targetId?, data? } "sesuai src/simulation/contracts.ts",
    // but contracts.ts actually defines { type, actorId?, payload }.
    // Agent 04 implemented the contracts.ts shape, and (fixed during this
    // QA session, while I was writing this test) validateCommand now guards
    // a missing payload (`payload ?? {}`) so a §11.2-shaped caller gets a
    // clean rejection instead of a TypeError. This test pins that
    // behaviour. The REMAINING open question for Muse is only which shape
    // is canonical: the §11.2 shape is REJECTED (correct if contracts.ts
    // is canonical — a UI built from §11.2 would silently do nothing).
    const world = freshWorld();
    const before = JSON.stringify(world);
    const shape11 = {
      id: "cmd_001",
      type: "GRANT_FOOD",
      targetId: "village_01",
      data: { amount: 10 },
    } as unknown as WorldCommand;

    let result: { accepted: boolean; reason?: string } | undefined;
    expect(() => {
      result = executeCommand(world, shape11);
    }).not.toThrow();
    expect(result?.accepted).toBe(false);
    expect(result?.reason).toBeTruthy();
    expect(JSON.stringify(world)).toBe(before);
  });

  it(
    "OBS-TA-02 (fixed in integration): executeCommand rejects a null command instead of throwing",
    () => {
      const world = freshWorld();
      const before = JSON.stringify(world);
      let result: { accepted: boolean; reason?: string } | undefined;
      expect(() => {
        result = executeCommand(world, null as unknown as WorldCommand);
      }).not.toThrow();
      expect(result?.accepted).toBe(false);
      expect(result?.reason).toBeTruthy();
      expect(JSON.stringify(world)).toBe(before);
    },
  );
});

/* ------------------------------------------------------------------ */
/* Persistence — game save v2, end to end                              */
/* ------------------------------------------------------------------ */

describe("tahap-a qa — persistence: game save v2 end to end", () => {
  it("round-trips world + player after engine steps and a command", async () => {
    const world = freshWorld();
    const player = createPlayer(world);
    playerAtAshford(world, player);
    const engine = new SimulationEngine(world);
    for (let i = 0; i < 10; i++) engine.stepDay();
    executeCommand(world, {
      type: "GRANT_FOOD",
      payload: { targetId: "village_01", amount: 10 },
    });
    player.gold = 42;
    player.inventory = { food: 3, water: 2 };
    player.reputation = { faction_01: 10 };

    const adapter = new InMemoryAdapter();
    await saveGame(adapter, world, player);
    const loaded = await loadGame(adapter);
    expect(loaded).not.toBeNull();
    expect(loaded?.world).toEqual(world);
    expect(loaded?.player).toEqual(player);
    expect(loaded?.world.day).toBe(11);
  });

  it("returns null on an empty adapter", async () => {
    const adapter = new InMemoryAdapter();
    expect(await loadGame(adapter)).toBeNull();
  });

  it("corrupt JSON under the v2 key returns null and shadows a valid v1 save", async () => {
    const adapter = new InMemoryAdapter();
    const world = freshWorld();
    await adapter.save(world); // valid v1 under SAVE_KEY
    await adapter.saveRaw(GAME_SAVE_KEY, "not-json{{{");
    expect(await loadGame(adapter)).toBeNull(); // must not resurrect the stale v1
  });

  it("corrupt JSON under the v1 key returns null", async () => {
    const adapter = new InMemoryAdapter();
    await adapter.saveRaw(SAVE_KEY, "garbage{{{");
    expect(await loadGame(adapter)).toBeNull();
  });

  it("loads a v1 world-only save (adapter path) with a default player", async () => {
    const world = freshWorld();
    const adapter = new InMemoryAdapter();
    await adapter.save(world); // P1 world-only save
    const loaded = await loadGame(adapter);
    expect(loaded).not.toBeNull();
    expect(loaded?.world).toEqual(world);
    expect(loaded?.player.npcId).toBe("npc_0001");
    expect(loaded?.player.gold).toBe(0);
    expect(loaded?.player.inventory).toEqual({});
    expect(loaded?.player.reputation).toEqual({});
  });

  it("loads a v1 world written as plain JSON (what P0 wrote) with a default player", async () => {
    const world = freshWorld();
    const adapter = new InMemoryAdapter();
    await adapter.saveRaw(SAVE_KEY, JSON.stringify(world));
    const loaded = await loadGame(adapter);
    expect(loaded).not.toBeNull();
    expect(loaded?.world).toEqual(world);
    expect(loaded?.player).toEqual(defaultPlayerState("npc_0001"));
  });

  it("a v2-shaped envelope with version 1 loads world-only; the embedded player is ignored", async () => {
    const world = freshWorld();
    const adapter = new InMemoryAdapter();
    const bogusPlayer = { npcId: "npc_0099", inventory: { food: 999 }, gold: 999, reputation: {} };
    await adapter.saveRaw(
      GAME_SAVE_KEY,
      JSON.stringify({ version: 1, world, player: bogusPlayer, savedDay: 1 }),
    );
    const loaded = await loadGame(adapter);
    expect(loaded).not.toBeNull();
    expect(loaded?.world).toEqual(world);
    expect(loaded?.player).toEqual(defaultPlayerState("npc_0001"));
  });

  it("a second save overwrites the first; load returns the latest state", async () => {
    const world = freshWorld();
    const player = createPlayer(world);
    const adapter = new InMemoryAdapter();
    await saveGame(adapter, world, player);
    player.gold = 99;
    player.inventory = { food: 7 };
    await saveGame(adapter, world, player);
    const loaded = await loadGame(adapter);
    expect(loaded?.player.gold).toBe(99);
    expect(loaded?.player.inventory).toEqual({ food: 7 });
  });

  it("maybeAutosave writes only every 10 days and returns the new autosave day", async () => {
    const world = freshWorld();
    const player = createPlayer(world);
    const adapter = new InMemoryAdapter();

    expect(await maybeAutosave(adapter, world, player, 1)).toBe(1); // day 1: no write
    expect(await loadGame(adapter)).toBeNull();

    world.day = 11;
    expect(await maybeAutosave(adapter, world, player, 1)).toBe(11);
    const loaded = await loadGame(adapter);
    expect(loaded?.world.day).toBe(11);

    // A day that moved backwards never triggers a save.
    world.day = 5;
    expect(await maybeAutosave(adapter, world, player, 11)).toBe(11);
  });

  it("validateGameSave accepts a valid envelope and rejects bad versions/players/days", () => {
    const world = freshWorld();
    const player = createPlayer(world);
    expect(validateGameSave({ version: 2, world, player, savedDay: 1 })).toBe(true);
    expect(validateGameSave({ version: 1, world, player, savedDay: 1 })).toBe(false);
    expect(validateGameSave({ version: 2, world, player, savedDay: 0 })).toBe(false);
    expect(
      validateGameSave({ version: 2, world, player: { ...player, gold: Number.NaN }, savedDay: 1 }),
    ).toBe(false);
    expect(validateGameSave({ version: 2, world, player: null, savedDay: 1 })).toBe(false);
    expect(validateGameSave("garbage")).toBe(false);
  });

  it("saveGame throws on an invalid player instead of writing a broken save", async () => {
    const world = freshWorld();
    const player = createPlayer(world);
    player.gold = Number.NaN;
    const adapter = new InMemoryAdapter();
    await expect(saveGame(adapter, world, player)).rejects.toThrow();
    expect(await loadGame(adapter)).toBeNull();
  });
});
