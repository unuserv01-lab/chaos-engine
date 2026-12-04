import { describe, it, expect } from "vitest";
import {
  npcName,
  villageName,
  factionName,
  formatEventLine,
  formatNeeds,
  deriveGoal,
  relationshipLabel,
  formatMemory,
  formatInventory,
} from "../src/interface/format";
import {
  TILE_SIZE,
  readTerrain,
  buildTerrainGrid,
  tileColorAt,
  p0TileColor,
  terrainColor,
} from "../src/interface/projection";
import {
  getPlayerCharacter,
  isPlayerDead,
  playerStatusLines,
} from "../src/interface/playerCharacter";
import { createWorld } from "../src/world/generator/createWorld";
import type { NPC, WorldEvent, Memory } from "../src/core/types";

const world = createWorld(1234);
const firstNpcId = world.npcs[0].id;

describe("interface/format", () => {
  it("npcName returns the NPC name for an existing id", () => {
    expect(npcName(world, firstNpcId)).toBe(world.npcs[0].name);
  });

  it("npcName returns Unknown for undefined and missing ids", () => {
    expect(npcName(world, undefined)).toBe("Unknown");
    expect(npcName(world, "npc_9999")).toBe("Unknown");
  });

  it("villageName returns Ashford for village_01", () => {
    expect(villageName(world, "village_01")).toBe("Ashford");
  });

  it("villageName returns the wilds for undefined and missing ids", () => {
    expect(villageName(world, undefined)).toBe("the wilds");
    expect(villageName(world, "village_99")).toBe("the wilds");
  });

  it("factionName returns a real faction name for faction_01", () => {
    expect(factionName(world, "faction_01")).toBe(world.factions[0].name);
  });

  it("factionName returns No faction for undefined", () => {
    expect(factionName(world, undefined)).toBe("No faction");
  });

  it("formatEventLine includes day, type, actor, location and cause", () => {
    const event: WorldEvent = {
      id: "event_000001",
      day: 3,
      type: "NPC_DIED",
      actorId: firstNpcId,
      locationId: "village_01",
      data: { cause: "starvation" },
      consequences: [],
    };
    const line = formatEventLine(event, world);
    expect(line).toContain("Day 3");
    expect(line).toContain("NPC DIED");
    expect(line).toContain(world.npcs[0].name);
    expect(line).toContain("Ashford");
    expect(line).toContain("(starvation)");
  });

  it("formatEventLine uses The world without actor and shows arrow for target", () => {
    const noActor: WorldEvent = {
      id: "event_000002",
      day: 1,
      type: "TRADE",
      locationId: "village_01",
      data: {},
      consequences: [],
    };
    expect(formatEventLine(noActor, world)).toContain("The world");

    const withTarget: WorldEvent = {
      id: "event_000003",
      day: 2,
      type: "TRADE",
      actorId: world.npcs[0].id,
      targetId: world.npcs[1].id,
      locationId: "village_01",
      data: {},
      consequences: [],
    };
    const line = formatEventLine(withTarget, world);
    expect(line).toContain("→");
    expect(line).toContain(world.npcs[1].name);
  });

  it("formatNeeds rounds values", () => {
    const npc: NPC = {
      ...world.npcs[0],
      needs: { hunger: 45.6, thirst: 30.4, health: 99.5, safety: 80 },
    };
    expect(formatNeeds(npc)).toBe(
      "Hunger 46 · Thirst 30 · Health 100 · Safety 80",
    );
  });

  it("deriveGoal handles dead, urgent, recover, food and default", () => {
    const base: NPC = world.npcs[0];
    expect(deriveGoal({ ...base, alive: false })).toBe("Dead");
    expect(
      deriveGoal({
        ...base,
        needs: { hunger: 90, thirst: 10, health: 100, safety: 100 },
      }),
    ).toBe("Find food urgently");
    expect(
      deriveGoal({
        ...base,
        needs: { hunger: 10, thirst: 90, health: 100, safety: 100 },
      }),
    ).toBe("Find water urgently");
    expect(
      deriveGoal({
        ...base,
        needs: { hunger: 10, thirst: 10, health: 40, safety: 100 },
      }),
    ).toBe("Recover health");
    expect(
      deriveGoal({
        ...base,
        needs: { hunger: 60, thirst: 10, health: 100, safety: 100 },
      }),
    ).toBe("Find food");
    const farmer = world.npcs.find((n) => n.profession === "farmer");
    expect(farmer).toBeDefined();
    expect(deriveGoal(farmer as NPC)).toBe("Tend the fields");
  });

  it("relationshipLabel respects boundaries", () => {
    expect(relationshipLabel(50)).toBe("Trusted");
    expect(relationshipLabel(20)).toBe("Friendly");
    expect(relationshipLabel(0)).toBe("Neutral");
    expect(relationshipLabel(-20)).toBe("Wary");
    expect(relationshipLabel(-51)).toBe("Hostile");
  });

  it("formatMemory formats a memory", () => {
    const memory: Memory = {
      eventId: "event_000001",
      day: 4,
      type: "TRADE",
      summary: "Sold grain",
      importance: 2,
    };
    expect(formatMemory(memory)).toBe(
      "Day 4 · TRADE — Sold grain (importance 2)",
    );
  });

  it("formatInventory sorts entries and handles empty", () => {
    const npc: NPC = { ...world.npcs[0], inventory: { food: 3, water: 2 } };
    expect(formatInventory(npc)).toBe("food 3, water 2");
    expect(formatInventory({ ...npc, inventory: {} })).toBe("Empty");
    expect(formatInventory({ ...npc, inventory: { food: 0 } })).toBe("Empty");
  });
});

describe("interface/projection", () => {
  it("TILE_SIZE is 12", () => {
    expect(TILE_SIZE).toBe(12);
  });

  it("readTerrain returns null for a fresh world", () => {
    expect(readTerrain(createWorld(1234))).toBeNull();
  });

  it("buildTerrainGrid builds a grid of the stub biome", () => {
    const grid = buildTerrainGrid(1234, 2, 2, () => "forest");
    expect(grid).not.toBeNull();
    expect(grid?.width).toBe(2);
    expect(grid?.height).toBe(2);
    expect(grid?.tiles).toEqual([["forest", "forest"], ["forest", "forest"]]);
  });

  it("buildTerrainGrid maps unknown biomes to grass", () => {
    const grid = buildTerrainGrid(1234, 1, 1, () => "mystery");
    expect(grid?.tiles[0][0]).toBe("grass");
  });

  it("buildTerrainGrid returns null for invalid dimensions", () => {
    expect(buildTerrainGrid(1234, 0, 2, () => "grass")).toBeNull();
    expect(buildTerrainGrid(1234, 2, -1, () => "grass")).toBeNull();
  });

  it("tileColorAt falls back to p0TileColor when grid is null", () => {
    expect(tileColorAt(null, 30, 26)).toBe(p0TileColor(30, 26));
    expect(tileColorAt(null, 0, 0)).toBe(p0TileColor(0, 0));
    expect(tileColorAt(null, 5, 7)).toBe(p0TileColor(5, 7));
  });

  it("p0TileColor returns road and green colors", () => {
    expect(p0TileColor(30, 26)).toBe(0x625a43);
    const origin = p0TileColor(0, 0);
    expect([0x263c2d, 0x203528]).toContain(origin);
  });

  it("terrainColor returns known colors", () => {
    expect(terrainColor("water")).toBe(0x24455c);
    expect(terrainColor("plains")).toBe(0x2c4429);
  });
});

describe("interface/playerCharacter", () => {
  it("getPlayerCharacter returns the first living NPC", () => {
    const player = getPlayerCharacter(createWorld(1234));
    expect(player?.id).toBe("npc_0001");
  });

  it("getPlayerCharacter returns undefined when all dead", () => {
    const dead = createWorld(1234);
    for (const npc of dead.npcs) {
      npc.alive = false;
    }
    expect(getPlayerCharacter(dead)).toBeUndefined();
    expect(isPlayerDead(dead)).toBe(true);
  });

  it("isPlayerDead is false in a fresh world", () => {
    expect(isPlayerDead(createWorld(1234))).toBe(false);
  });

  it("playerStatusLines returns six lines", () => {
    const w = createWorld(1234);
    const player = getPlayerCharacter(w) as NPC;
    const lines = playerStatusLines(player, w);
    expect(lines).toHaveLength(6);
    expect(lines[0].startsWith("You are ")).toBe(true);
    expect(lines[1]).toContain("Health 100");
  });
});
