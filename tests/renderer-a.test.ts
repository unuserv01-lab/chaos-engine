import { describe, it, expect } from "vitest";
import { keyToDelta, stepToward, isWaterTile, inBounds, clampToBounds } from "../src/rendering/movement";
import { deriveHud, deriveInventoryRows, groupDialogueLines, formatHudLine } from "../src/rendering/hud";
import { hudBarHtml, inventoryPanelHtml, dialoguePanelHtml, observerPanelHtml, menuPanelHtml } from "../src/interface/panels";
import { loadPlayerApi } from "../src/rendering/playerApi";
import { createWorld } from "../src/world/generator/createWorld";
import { getBiomeAt } from "../src/world/terrain/biomes";
import { InMemoryAdapter } from "../src/persistence/adapter";
import { generateDialogueLines } from "../src/simulation/dialogue/dialogue";
import type { WorldState, PlayerState } from "../src/core/types";

const SEED = 731942;
const baseWorld = createWorld(SEED);

function freshWorld(): WorldState {
  return structuredClone(baseWorld);
}

function fakePlayer(npcId: string): PlayerState {
  return { npcId, inventory: { food: 3, water: 2, wood: 5 }, gold: 7, reputation: {} };
}

function firstLivingNpc(world: WorldState) {
  const npc = world.npcs.find((n) => n.alive);
  if (!npc) throw new Error("no living npc");
  return npc;
}

describe("movement — keyToDelta", () => {
  it("w/W/ArrowUp -> (0,-1)", () => {
    expect(keyToDelta("w")).toEqual({ dx: 0, dy: -1 });
    expect(keyToDelta("W")).toEqual({ dx: 0, dy: -1 });
    expect(keyToDelta("ArrowUp")).toEqual({ dx: 0, dy: -1 });
  });

  it("s/S/ArrowDown -> (0,1)", () => {
    expect(keyToDelta("s")).toEqual({ dx: 0, dy: 1 });
    expect(keyToDelta("S")).toEqual({ dx: 0, dy: 1 });
    expect(keyToDelta("ArrowDown")).toEqual({ dx: 0, dy: 1 });
  });

  it("a/A/ArrowLeft -> (-1,0)", () => {
    expect(keyToDelta("a")).toEqual({ dx: -1, dy: 0 });
    expect(keyToDelta("A")).toEqual({ dx: -1, dy: 0 });
    expect(keyToDelta("ArrowLeft")).toEqual({ dx: -1, dy: 0 });
  });

  it("d/D/ArrowRight -> (1,0)", () => {
    expect(keyToDelta("d")).toEqual({ dx: 1, dy: 0 });
    expect(keyToDelta("D")).toEqual({ dx: 1, dy: 0 });
    expect(keyToDelta("ArrowRight")).toEqual({ dx: 1, dy: 0 });
  });

  it("other keys -> null", () => {
    expect(keyToDelta("q")).toBeNull();
    expect(keyToDelta("Enter")).toBeNull();
    expect(keyToDelta("")).toBeNull();
  });
});

describe("movement — stepToward", () => {
  it("moves one tile on the larger axis first", () => {
    const r = stepToward({ x: 0, y: 0 }, { x: 3, y: 1 }, () => false);
    expect(r).toEqual({ x: 1, y: 0 });
  });

  it("moves on y when |dy| > |dx|", () => {
    const r = stepToward({ x: 0, y: 0 }, { x: 1, y: 3 }, () => false);
    expect(r).toEqual({ x: 0, y: 1 });
  });

  it("returns null when already at target", () => {
    expect(stepToward({ x: 5, y: 5 }, { x: 5, y: 5 }, () => false)).toBeNull();
  });

  it("falls back to the other axis when the preferred step is blocked", () => {
    const r = stepToward({ x: 0, y: 0 }, { x: 2, y: 1 }, (x, y) => x === 1 && y === 0);
    expect(r).toEqual({ x: 0, y: 1 });
  });

  it("returns null when both candidate steps are blocked", () => {
    const r = stepToward({ x: 0, y: 0 }, { x: 1, y: 1 }, (x, y) => (x === 1 && y === 0) || (x === 0 && y === 1));
    expect(r).toBeNull();
  });

  it("never returns the current tile", () => {
    const r = stepToward({ x: 0, y: 0 }, { x: 1, y: 0 }, (x, y) => x === 1 && y === 0);
    expect(r).toBeNull();
  });
});

describe("movement — terrain helpers", () => {
  it("isWaterTile agrees with getBiomeAt", () => {
    for (const [x, y] of [[0, 0], [10, 10], [32, 32], [63, 63]]) {
      expect(isWaterTile(SEED, x, y)).toBe(getBiomeAt(SEED, x, y) === "water");
    }
  });

  it("finds at least one water tile on the default map", () => {
    let found = false;
    for (let y = 0; y < 64 && !found; y++) {
      for (let x = 0; x < 64 && !found; x++) {
        if (getBiomeAt(SEED, x, y) === "water") found = true;
      }
    }
    expect(found).toBe(true);
  });

  it("inBounds", () => {
    expect(inBounds(64, 64, 0, 0)).toBe(true);
    expect(inBounds(64, 64, 63, 63)).toBe(true);
    expect(inBounds(64, 64, 64, 0)).toBe(false);
    expect(inBounds(64, 64, -1, 0)).toBe(false);
  });

  it("clampToBounds", () => {
    const input = { x: 70, y: -3 };
    const out = clampToBounds(64, 64, input);
    expect(out).toEqual({ x: 63, y: 0 });
    expect(input).toEqual({ x: 70, y: -3 });
  });
});

describe("hud — deriveHud / deriveInventoryRows / groupDialogueLines / formatHudLine", () => {
  it("deriveHud reads day, mode, inventory, gold, population", () => {
    const world = freshWorld();
    const npc = firstLivingNpc(world);
    const player = fakePlayer(npc.id);
    const hud = deriveHud(world, player, npc.id);
    expect(hud.day).toBe(world.day);
    expect(hud.playerFood).toBe(3);
    expect(hud.playerWater).toBe(2);
    expect(hud.playerGold).toBe(7);
    expect(hud.alive).toBe(world.npcs.filter((n) => n.alive).length);
    expect(hud.total).toBe(100);
    expect(hud.selectedName).toBe(npc.name);
    expect(hud.playerAlive).toBe(true);
  });

  it("deriveHud with null player", () => {
    const world = freshWorld();
    const hud = deriveHud(world, null, null);
    expect(hud.playerFood).toBe(0);
    expect(hud.playerWater).toBe(0);
    expect(hud.playerGold).toBe(0);
    expect(hud.playerName).toBe("—");
    expect(hud.playerAlive).toBe(false);
  });

  it("deriveHud with unknown selected id", () => {
    const world = freshWorld();
    const hud = deriveHud(world, fakePlayer(firstLivingNpc(world).id), "nope");
    expect(hud.selectedName).toBe("—");
  });

  it("deriveInventoryRows sorts by resource and drops zeros", () => {
    const world = freshWorld();
    const player: PlayerState = {
      npcId: firstLivingNpc(world).id,
      inventory: { wood: 5, food: 3, water: 0, stone: 2 },
      gold: 7,
      reputation: {},
    };
    const rows = deriveInventoryRows(player);
    expect(rows).toEqual([
      { resource: "food", amount: 3 },
      { resource: "stone", amount: 2 },
      { resource: "wood", amount: 5 },
    ]);
  });

  it("deriveInventoryRows with null player returns []", () => {
    expect(deriveInventoryRows(null)).toEqual([]);
  });

  it("groupDialogueLines groups by topic in first-seen order", () => {
    const lines = [
      { speakerId: "a", text: "hi", topic: "greet" },
      { speakerId: "b", text: "village", topic: "village" },
      { speakerId: "a", text: "hello again", topic: "greet" },
      { speakerId: "b", text: "faction", topic: "faction" },
    ];
    const groups = groupDialogueLines(lines);
    expect(groups.length).toBe(3);
    expect(groups[0].topic).toBe("greet");
    expect(groups[1].topic).toBe("village");
    expect(groups[2].topic).toBe("faction");
    expect(groups[0].lines.length).toBe(2);
    expect(groups[0].label).toBe("Greeting");
    expect(groups[1].label).toBe("Village");
    expect(groups[2].label).toBe("Faction");
  });

  it("groupDialogueLines labels an unknown topic with the raw topic", () => {
    const groups = groupDialogueLines([{ speakerId: "a", text: "x", topic: "rumor" }]);
    expect(groups[0].label).toBe("rumor");
  });

  it("formatHudLine contains day, mode, food, gold, population", () => {
    const world = freshWorld();
    const npc = firstLivingNpc(world);
    const player = fakePlayer(npc.id);
    const hud = deriveHud(world, player, npc.id);
    const line = formatHudLine(hud);
    expect(line).toContain(`DAY ${world.day}`);
    expect(line.includes("MORTAL") || line.includes("OBSERVER")).toBe(true);
    expect(line).toContain("FOOD 3");
    expect(line).toContain("GOLD 7");
    expect(line).toContain(`POP ${hud.alive}/100`);
    world.paused = true;
    const hud2 = deriveHud(world, player, npc.id);
    expect(formatHudLine(hud2)).toContain("PAUSED");
  });
});

describe("panels — HTML builders", () => {
  it("hudBarHtml contains all HUD ids", () => {
    const world = freshWorld();
    const npc = firstLivingNpc(world);
    const html = hudBarHtml(deriveHud(world, fakePlayer(npc.id), npc.id));
    expect(html).toContain('id="hud-day"');
    expect(html).toContain('id="hud-food"');
    expect(html).toContain('id="hud-gold"');
    expect(html).toContain('id="hud-pop"');
    expect(html).toContain('id="hud-you"');
    expect(html).toContain('id="hud-selected"');
  });

  it("inventoryPanelHtml lists gold and rows and Eat/Drink buttons", () => {
    const world = freshWorld();
    const npc = firstLivingNpc(world);
    const player = fakePlayer(npc.id);
    const html = inventoryPanelHtml(player);
    expect(html).toContain("Gold");
    expect(html).toContain(">7<");
    expect(html).toContain("Food");
    expect(html).toContain("Wood");
    expect(html).toContain('id="btn-eat"');
    expect(html).toContain('id="btn-drink"');
    expect(html).toContain('id="inventory-msg"');
  });

  it("inventoryPanelHtml with null player shows 'No player yet.' and no Eat button", () => {
    const html = inventoryPanelHtml(null);
    expect(html).toContain("No player yet.");
    expect(html).not.toContain('id="btn-eat"');
  });

  it("dialoguePanelHtml groups topics and shows relation delta", () => {
    const world = freshWorld();
    const npc = world.npcs[1];
    const playerNpc = world.npcs[0];
    const lines = generateDialogueLines(world, npc, playerNpc);
    const html = dialoguePanelHtml(npc, "Ashford", lines, 2);
    expect(html).toContain(npc.name);
    expect(html).toContain("<h4>");
    expect(html).toContain('id="dialogue-msg"');
    expect(html).toContain("Relation +2");
    expect(html).toContain('id="btn-close-dialogue"');
    if (lines.length > 0) {
      expect(html).toContain("<h4>");
    }
  });

  it("dialoguePanelHtml shows blocked reason when given", () => {
    const world = freshWorld();
    const npc = world.npcs[1];
    const html = dialoguePanelHtml(npc, "Ashford", [], null, "Too far away.");
    expect(html).toContain("Too far away.");
  });

  it("observerPanelHtml lists all 5 command types and both villages", () => {
    const world = freshWorld();
    const npc = firstLivingNpc(world);
    const player = fakePlayer(npc.id);
    const html = observerPanelHtml(world, player, npc.id);
    expect(html).toContain("GRANT_FOOD");
    expect(html).toContain("GRANT_GOLD");
    expect(html).toContain("BLESS_VILLAGE");
    expect(html).toContain("CURSE_VILLAGE");
    expect(html).toContain("SPAWN_RESOURCE");
    expect(html).toContain('id="cmd-type"');
    expect(html).toContain('id="cmd-village"');
    expect(html).toContain("Ashford");
    expect(html).toContain("Mossreach");
    expect(html).toContain('id="btn-execute-command"');
    expect(html).toContain('id="btn-work"');
    expect(html).toContain('id="btn-take"');
    expect(html).toContain('id="btn-give"');
    expect(html).toContain('id="cmd-resource"');
  });

  it("observerPanelHtml without a selected NPC omits Give controls", () => {
    const world = freshWorld();
    const npc = firstLivingNpc(world);
    const player = fakePlayer(npc.id);
    const html = observerPanelHtml(world, player, null);
    expect(html).toContain("Select an NPC to give items.");
    expect(html).not.toContain('id="btn-give"');
  });

  it("menuPanelHtml has pause/save/load/speed/new-world controls", () => {
    const html = menuPanelHtml();
    expect(html).toContain('id="btn-toggle-pause"');
    expect(html).toContain('id="btn-save-game"');
    expect(html).toContain('id="btn-load-game"');
    expect(html).toContain('id="btn-speed-1"');
    expect(html).toContain('id="btn-speed-2"');
    expect(html).toContain('id="btn-speed-4"');
    expect(html).toContain('id="btn-new-world"');
    expect(html).toContain("WASD");
  });
});

describe("playerApi — loader + fallbacks (real modules now present)", () => {
  it("loadPlayerApi resolves and is cached", async () => {
    const a1 = await loadPlayerApi();
    const a2 = await loadPlayerApi();
    expect(a1).toBe(a2);
  });

  it("movePlayer moves one tile on land and refuses water", async () => {
    const api = await loadPlayerApi();
    const world = freshWorld();
    const npc = firstLivingNpc(world);
    const player = fakePlayer(npc.id);

    let landDelta: { dx: number; dy: number } | null = null;
    for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]] as const) {
      const nx = npc.x + dx;
      const ny = npc.y + dy;
      if (inBounds(64, 64, nx, ny) && getBiomeAt(SEED, nx, ny) !== "water") {
        landDelta = { dx, dy };
        break;
      }
    }
    if (landDelta) {
      const startX = npc.x;
      const startY = npc.y;
      expect(api.movePlayer(world, player, landDelta.dx, landDelta.dy)).toBe(true);
      expect(npc.x === startX && npc.y === startY).toBe(false);
    }

    // Water refusal: find any living NPC with a water neighbour, make it the player.
    let waterCase: { npcId: string; dx: number; dy: number; x: number; y: number } | null = null;
    for (const candidate of world.npcs) {
      if (!candidate.alive) continue;
      for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]] as const) {
        const nx = candidate.x + dx;
        const ny = candidate.y + dy;
        if (inBounds(64, 64, nx, ny) && getBiomeAt(SEED, nx, ny) === "water") {
          waterCase = { npcId: candidate.id, dx, dy, x: candidate.x, y: candidate.y };
          break;
        }
      }
      if (waterCase) break;
    }
    if (waterCase) {
      const wp = fakePlayer(waterCase.npcId);
      expect(api.movePlayer(world, wp, waterCase.dx, waterCase.dy)).toBe(false);
      const wnpc = world.npcs.find((n) => n.id === waterCase!.npcId)!;
      expect(wnpc.x).toBe(waterCase.x);
      expect(wnpc.y).toBe(waterCase.y);
    }

    expect(api.movePlayer(world, player, 2, 0)).toBe(false);
    expect(api.movePlayer(world, player, 0, 0)).toBe(false);
  });

  it("reselectPlayer picks a new living NPC when the current one dies", async () => {
    const api = await loadPlayerApi();
    const world = freshWorld();
    const npc0 = firstLivingNpc(world);
    const player = fakePlayer(npc0.id);
    npc0.alive = false;
    const p2 = api.reselectPlayer(world, player);
    expect(p2.npcId).not.toBe(npc0.id);
    const next = world.npcs.find((n) => n.id === p2.npcId);
    expect(next).toBeDefined();
    expect(next!.alive).toBe(true);
    expect(p2.gold).toBe(7);
    expect(p2.inventory.food).toBe(3);
  });

  it("eatFromInventory consumes food", async () => {
    const api = await loadPlayerApi();
    const world = freshWorld();
    const npc = firstLivingNpc(world);
    const player = fakePlayer(npc.id);
    expect(api.eatFromInventory(world, player).ok).toBe(true);
    expect(player.inventory.food).toBe(2);
    player.inventory.food = 0;
    expect(api.eatFromInventory(world, player).ok).toBe(false);
  });

  it("saveGame/loadGame round-trip through InMemoryAdapter", async () => {
    const api = await loadPlayerApi();
    const world = freshWorld();
    const npc = firstLivingNpc(world);
    const player = fakePlayer(npc.id);
    const adapter = new InMemoryAdapter();
    await api.saveGame(adapter, world, player);
    const loaded = await api.loadGame(adapter);
    expect(loaded).not.toBeNull();
    expect(loaded!.world.day).toBe(world.day);
    expect(loaded!.player.npcId).toBe(player.npcId);
    expect(loaded!.player.gold).toBe(7);
  });

  it("talkTo returns null when the target is far away", async () => {
    const api = await loadPlayerApi();
    const world = freshWorld();
    const npc = firstLivingNpc(world);
    const player = fakePlayer(npc.id);
    const far = world.npcs.find(
      (n) => n.alive && n.id !== npc.id && Math.abs(n.x - npc.x) + Math.abs(n.y - npc.y) > 1,
    );
    expect(far).toBeDefined();
    expect(api.talkTo(world, player, far!.id)).toBeNull();
  });
});
