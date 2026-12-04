/**
 * E6 independent QA — headless playtest of the new Tahap E wiring.
 *
 * Hand-written by the QA agent. Exercises, as far as node/headless allows,
 * the paths E4 wired in main.ts:
 * - the D-pad primitive (api.movePlayer) in all four directions, plus the
 *   rejections the D-pad must never be able to trigger (diagonal, water,
 *   out-of-bounds, dead player);
 * - the autosave-interval semantics main.ts depends on (a settings change
 *   from 10 to 5 days doubles the saves over 30 stepped days);
 * - tutorial done-flag suppression end to end through the real kv store;
 * - menu Continue availability driven by a real save in a real adapter;
 * - the E5 golden trajectory reproduced independently (200 days, seed
 *   731942) plus a save/load round-trip that preserves it.
 *
 * What this file CANNOT cover headlessly (open items for a live browser):
 * the DOM click handlers in main.ts themselves (D-pad pointerdown,
 * settings-panel change events, menu button clicks), the Phaser render,
 * the rotate overlay's media queries, and real AudioContext playback.
 */
import { createHash } from "node:crypto";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createWorld } from "../src/world/generator/createWorld";
import { SimulationEngine } from "../src/simulation/engine";
import { createPlayer, movePlayer, getPlayerNpc } from "../src/player/player";
import { getBiomeAt } from "../src/world/terrain/biomes";
import { InMemoryAdapter } from "../src/persistence/adapter";
import { saveGame, loadGame } from "../src/persistence/gameSave";
import { listSlots } from "../src/persistence/slots";
import { saveToSlot } from "../src/persistence/slots";
import {
  DEFAULT_SETTINGS,
  loadSettings,
  saveSettings,
} from "../src/interface/settings";
import {
  isTutorialDone,
  markTutorialDone,
  clearTutorialDone,
  shouldShowTutorial,
} from "../src/interface/tutorial";
import { mainMenuHtml } from "../src/interface/mainMenu";

function installStorageStub(): void {
  const store = new Map<string, string>();
  const stub: Storage = {
    get length(): number {
      return store.size;
    },
    key(index: number): string | null {
      return [...store.keys()][index] ?? null;
    },
    getItem(key: string): string | null {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      store.set(key, String(value));
    },
    removeItem(key: string): void {
      store.delete(key);
    },
    clear(): void {
      store.clear();
    },
  };
  vi.stubGlobal("localStorage", stub);
}

function eventStreamHash(world: { events: unknown }): string {
  return createHash("sha256").update(JSON.stringify(world.events)).digest("hex");
}

/** Step the engine `days` times, calling `onDay` after each stepped day. */
function stepDays(seed: number, days: number, onDay?: (day: number) => void) {
  const world = createWorld(seed);
  const engine = new SimulationEngine(world);
  for (let i = 0; i < days; i++) {
    engine.stepDay();
    onDay?.(world.day);
  }
  return world;
}

describe("qa-e6 playtest — E5 golden trajectory, independently reproduced", () => {
  it("seed 731942, 200 days: event-stream hash matches the pre-refactor golden", () => {
    const world = stepDays(731942, 200);
    expect(world.day).toBe(201);
    expect(world.events.length).toBe(490);
    expect(world.npcs.filter((n) => n.alive).length).toBe(139);
    expect(eventStreamHash(world)).toBe(
      "dd3b74f9ba87d9e005f4a141139e272874379918688055aafad040c4068c3146",
    );
  });

  it("a save/load round-trip after 200 days preserves the trajectory exactly", async () => {
    const world = stepDays(731942, 200);
    const player = createPlayer(world);
    const before = eventStreamHash(world);
    const adapter = new InMemoryAdapter();
    await saveGame(adapter, world, player);
    const loaded = await loadGame(adapter);
    expect(loaded).not.toBeNull();
    expect(loaded!.world.day).toBe(201);
    expect(eventStreamHash(loaded!.world)).toBe(before);
    expect(loaded!.world.npcs.filter((n) => n.alive).length).toBe(139);
  });
});

describe("qa-e6 playtest — D-pad primitive (movePlayer)", () => {
  it("moves one orthogonal tile in each direction from a land tile", () => {
    const world = createWorld(731942);
    const player = createPlayer(world);
    const npc = getPlayerNpc(world, player)!;
    // Find a land tile with a land neighbour in each direction if possible;
    // otherwise assert per-direction against the biome rule.
    const start = { x: npc.x, y: npc.y };
    expect(getBiomeAt(world.seed, start.x, start.y)).not.toBe("water");
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const targetBiome = getBiomeAt(world.seed, start.x + dx, start.y + dy);
      const inBounds =
        start.x + dx >= 0 &&
        start.x + dx < world.mapWidth &&
        start.y + dy >= 0 &&
        start.y + dy < world.mapHeight;
      const expected = inBounds && targetBiome !== "water";
      const before = { x: npc.x, y: npc.y };
      expect(movePlayer(world, player, dx, dy)).toBe(expected);
      if (expected) {
        expect(npc.x).toBe(before.x + dx);
        expect(npc.y).toBe(before.y + dy);
        // Step back so the next direction starts from the same tile.
        expect(movePlayer(world, player, -dx, -dy)).toBe(true);
      } else {
        expect(npc.x).toBe(before.x);
        expect(npc.y).toBe(before.y);
      }
    }
  });

  it("rejects diagonal, zero and out-of-range deltas — the D-pad never sends them", () => {
    const world = createWorld(731942);
    const player = createPlayer(world);
    const npc = getPlayerNpc(world, player)!;
    const before = { x: npc.x, y: npc.y };
    for (const [dx, dy] of [
      [1, 1],
      [-1, -1],
      [1, -1],
      [0, 0],
      [2, 0],
      [0, 2],
    ] as const) {
      expect(movePlayer(world, player, dx, dy)).toBe(false);
    }
    expect(npc.x).toBe(before.x);
    expect(npc.y).toBe(before.y);
  });

  it("a dead player cannot move (D-pad in Mortal mode after death is inert)", () => {
    const world = createWorld(731942);
    const player = createPlayer(world);
    const npc = getPlayerNpc(world, player)!;
    npc.alive = false;
    expect(movePlayer(world, player, 1, 0)).toBe(false);
    expect(movePlayer(world, player, 0, 1)).toBe(false);
  });

  it("repeated D-pad steps walk the player across land for 20 moves", () => {
    const world = createWorld(731942);
    const player = createPlayer(world);
    const npc = getPlayerNpc(world, player)!;
    let moved = 0;
    // Greedy walk: try right, down, left, up; take the first that succeeds.
    for (let i = 0; i < 20; i++) {
      for (const [dx, dy] of [
        [1, 0],
        [0, 1],
        [-1, 0],
        [0, -1],
      ] as const) {
        if (movePlayer(world, player, dx, dy)) {
          moved++;
          break;
        }
      }
      expect(getBiomeAt(world.seed, npc.x, npc.y)).not.toBe("water");
      expect(npc.x).toBeGreaterThanOrEqual(0);
      expect(npc.x).toBeLessThan(world.mapWidth);
      expect(npc.y).toBeGreaterThanOrEqual(0);
      expect(npc.y).toBeLessThan(world.mapHeight);
    }
    expect(moved).toBeGreaterThan(0);
  });
});

describe("qa-e6 playtest — autosave interval follows the settings value", () => {
  it("autosaveDays 5 saves twice as often as 10 over 30 stepped days", async () => {
    async function countSaves(autosaveDays: number): Promise<number> {
      const world = createWorld(731942);
      const engine = new SimulationEngine(world);
      const player = createPlayer(world);
      const adapter = new InMemoryAdapter();
      let lastAutosaveDay = world.day;
      let saves = 0;
      for (let i = 0; i < 30; i++) {
        engine.stepDay();
        // The exact condition from main.ts step().
        if (world.day - lastAutosaveDay >= autosaveDays) {
          await saveGame(adapter, world, player);
          saves++;
          lastAutosaveDay = world.day;
        }
      }
      return saves;
    }
    expect(await countSaves(5)).toBe(6);
    expect(await countSaves(10)).toBe(3);
    expect(await countSaves(30)).toBe(1);
  });

  it("a settings change to autosaveDays persists and reloads", () => {
    installStorageStub();
    saveSettings({ ...DEFAULT_SETTINGS, autosaveDays: 5 });
    expect(loadSettings().autosaveDays).toBe(5);
    saveSettings({ ...DEFAULT_SETTINGS, autosaveDays: 20 });
    expect(loadSettings().autosaveDays).toBe(20);
  });
});

describe("qa-e6 playtest — tutorial gate + menu Continue, end to end", () => {
  beforeEach(() => {
    installStorageStub();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("fresh player is shown the tutorial; after dismissing it, the gate closes", () => {
    expect(shouldShowTutorial(true)).toBe(true);
    expect(isTutorialDone()).toBe(false);
    markTutorialDone();
    expect(shouldShowTutorial(true)).toBe(false);
    expect(shouldShowTutorial(false)).toBe(false);
  });

  it("replay-tutorial (clear flag) reopens the gate", () => {
    markTutorialDone();
    expect(shouldShowTutorial(true)).toBe(false);
    clearTutorialDone();
    expect(shouldShowTutorial(true)).toBe(true);
  });

  it("a real saved world makes the menu offer Continue; with no save it does not", async () => {
    const adapter = new InMemoryAdapter();
    expect((await listSlots(adapter)).length).toBe(0);
    expect(mainMenuHtml(false)).toContain('id="btn-menu-continue" disabled');

    const world = createWorld(731942);
    const player = createPlayer(world);
    await saveToSlot(adapter, "slot-1", world, player);
    const slots = await listSlots(adapter);
    expect(slots.length).toBe(1);
    // main.ts computes hasSave from slots.length > 0 (or a legacy save);
    // the menu then enables Continue.
    expect(mainMenuHtml(slots.length > 0)).not.toContain("disabled");
    expect(mainMenuHtml(slots.length > 0)).not.toContain("No save found");
  });
});
