import { describe, it, expect } from "vitest";
import type { Profession } from "../src/core/types";
import type { TerrainTileName } from "../src/interface/projection";
import {
  ALL_BIOMES,
  ALL_PROFESSIONS,
  NPC_FRAME_COUNT,
  SPRITE_NPC_SIZE,
  SPRITE_TILE_SIZE,
  SPRITE_VILLAGE_HEIGHT,
  SPRITE_VILLAGE_WIDTH,
  TILE_VARIANT_COUNT,
  TRANSPARENT_PIXEL,
  WATER_FRAME_COUNT,
  TERRAIN_PALETTE,
  PLAYER_PALETTE,
  VILLAGE_PALETTE,
  createSpriteTextures,
  createTerrainMapTexture,
  getNpcMap,
  getNpcPixels,
  getPlayerMap,
  getPlayerPixels,
  getTerrainBaseMap,
  getTilePixels,
  getVillageMap,
  getVillagePixels,
  getWaterMap,
  hashTile,
  npcPaletteFor,
  npcTextureKey,
  playerTextureKey,
  spriteMapToPixels,
  terrainMapTextureKey,
  tileTextureKey,
  tileVariantIndex,
  validateSpriteMap,
  villageTextureKey,
  type SpriteCanvas,
  type SpriteCanvasContext,
  type SpriteTextureManager,
} from "../src/rendering/sprites";

// ---------------------------------------------------------------------------
// Fake texture manager (no DOM, no Phaser): records created canvases and
// the pixels painted into them, so texture creation is testable in node.
// ---------------------------------------------------------------------------

class FakeContext implements SpriteCanvasContext {
  public fillStyle = "#000000";
  public readonly pixels: (number | null)[][];
  public lastImageData: Uint8ClampedArray | null = null;
  private readonly width: number;
  private readonly height: number;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.pixels = Array.from({ length: height }, () =>
      Array<number | null>(width).fill(null),
    );
  }

  fillRect(x: number, y: number, w: number, h: number): void {
    const color = parseInt(this.fillStyle.slice(1), 16);
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        this.pixels[y + dy][x + dx] = color;
      }
    }
  }

  getImageData(
    x: number,
    y: number,
    w: number,
    h: number,
  ): { data: Uint8ClampedArray } {
    void x;
    void y;
    void w;
    void h;
    return { data: new Uint8ClampedArray(this.width * this.height * 4) };
  }

  putImageData(
    imageData: { data: Uint8ClampedArray },
    _dx: number,
    _dy: number,
  ): void {
    this.lastImageData = imageData.data;
  }
}

class FakeCanvas implements SpriteCanvas {
  public readonly ctx: FakeContext;
  public refreshed = false;

  constructor(
    public readonly width: number,
    public readonly height: number,
  ) {
    this.ctx = new FakeContext(width, height);
  }

  getContext(): SpriteCanvasContext {
    return this.ctx;
  }

  refresh(): void {
    this.refreshed = true;
  }
}

class FakeTextureManager implements SpriteTextureManager {
  public readonly canvases = new Map<string, FakeCanvas>();

  exists(key: string): boolean {
    return this.canvases.has(key);
  }

  remove(key: string): void {
    this.canvases.delete(key);
  }

  createCanvas(key: string, width: number, height: number): SpriteCanvas | null {
    const canvas = new FakeCanvas(width, height);
    this.canvases.set(key, canvas);
    return canvas;
  }
}

// ---------------------------------------------------------------------------
// String-map validity
// ---------------------------------------------------------------------------

describe("sprite maps are valid", () => {
  it("every terrain base map is rectangular and uses only known characters", () => {
    for (const biome of ALL_BIOMES) {
      const problems = validateSpriteMap(getTerrainBaseMap(biome), TERRAIN_PALETTE);
      expect(problems, `biome ${biome}`).toEqual([]);
      const rows = getTerrainBaseMap(biome);
      expect(rows.length).toBe(SPRITE_TILE_SIZE);
      for (const row of rows) expect(row.length).toBe(SPRITE_TILE_SIZE);
    }
  });

  it("both water frames are rectangular and use only known characters", () => {
    for (let f = 0; f < WATER_FRAME_COUNT; f++) {
      expect(validateSpriteMap(getWaterMap(f), TERRAIN_PALETTE)).toEqual([]);
      expect(getWaterMap(f).length).toBe(SPRITE_TILE_SIZE);
    }
  });

  it("the two water frames differ (shimmer)", () => {
    expect(getWaterMap(0)).not.toEqual(getWaterMap(1));
  });

  it("every NPC frame map is rectangular and uses only known characters", () => {
    for (const profession of ALL_PROFESSIONS) {
      for (let f = 0; f < NPC_FRAME_COUNT; f++) {
        const problems = validateSpriteMap(getNpcMap(f), npcPaletteFor(profession));
        expect(problems, `${profession} f${f}`).toEqual([]);
        const rows = getNpcMap(f);
        expect(rows.length).toBe(SPRITE_NPC_SIZE);
        for (const row of rows) expect(row.length).toBe(SPRITE_NPC_SIZE);
      }
    }
  });

  it("both NPC frames differ (idle vs step)", () => {
    expect(getNpcMap(0)).not.toEqual(getNpcMap(1));
  });

  it("both player frames are rectangular, valid, and differ", () => {
    for (let f = 0; f < NPC_FRAME_COUNT; f++) {
      expect(validateSpriteMap(getPlayerMap(f), PLAYER_PALETTE)).toEqual([]);
    }
    expect(getPlayerMap(0)).not.toEqual(getPlayerMap(1));
  });

  it("the village house map is 24x20 and uses only known characters", () => {
    const map = getVillageMap();
    expect(map.length).toBe(SPRITE_VILLAGE_HEIGHT);
    for (const row of map) expect(row.length).toBe(SPRITE_VILLAGE_WIDTH);
    expect(validateSpriteMap(map, VILLAGE_PALETTE)).toEqual([]);
  });

  it("validateSpriteMap reports unknown characters and ragged rows", () => {
    expect(validateSpriteMap(["ab", "a"], { a: 0x000000 })).toEqual([
      'row 0 col 1: unknown character "b"',
      "row 1 has width 1, expected 2",
    ]);
    expect(validateSpriteMap([], { a: 0x000000 })).toEqual([
      "sprite map is empty",
    ]);
  });

  it("spriteMapToPixels maps '.' to transparent and throws on unknown chars", () => {
    expect(spriteMapToPixels([".a"], { a: 0x112233 })).toEqual([
      [TRANSPARENT_PIXEL, 0x112233],
    ]);
    expect(() => spriteMapToPixels(["z"], { a: 0x112233 })).toThrow(
      'unknown sprite character "z"',
    );
  });
});

// ---------------------------------------------------------------------------
// Deterministic variant selection (pure hash)
// ---------------------------------------------------------------------------

describe("tile variant selection is pure and deterministic", () => {
  it("same (seed, x, y) always gives the same variant", () => {
    for (const [seed, x, y] of [
      [731942, 0, 0],
      [731942, 17, 19],
      [731942, 63, 63],
      [123, 5, 7],
    ] as const) {
      const a = tileVariantIndex(seed, x, y);
      const b = tileVariantIndex(seed, x, y);
      expect(a).toBe(b);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThan(TILE_VARIANT_COUNT);
    }
  });

  it("hashTile is stable across calls", () => {
    expect(hashTile(731942, 10, 20)).toBe(hashTile(731942, 10, 20));
  });

  it("different seeds can give different variants (hash is seed-sensitive)", () => {
    const seen = new Set<number>();
    for (let seed = 0; seed < 50; seed++) {
      seen.add(tileVariantIndex(seed, 3, 4));
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it("neighbouring tiles are not all the same variant", () => {
    const variants = new Set<number>();
    for (let x = 0; x < 8; x++) {
      for (let y = 0; y < 8; y++) {
        variants.add(tileVariantIndex(731942, x, y));
      }
    }
    expect(variants.size).toBeGreaterThan(1);
  });

  it("tile pixels are deterministic per (biome, variant, frame)", () => {
    expect(getTilePixels("grass", 1, 0)).toEqual(getTilePixels("grass", 1, 0));
    expect(getTilePixels("water", 2, 1)).toEqual(getTilePixels("water", 2, 1));
  });

  it("variants of the same biome differ, frames of water differ", () => {
    expect(getTilePixels("grass", 0)).not.toEqual(getTilePixels("grass", 1));
    expect(getTilePixels("grass", 1)).not.toEqual(getTilePixels("grass", 2));
    expect(getTilePixels("water", 0, 0)).not.toEqual(getTilePixels("water", 0, 1));
  });

  it("every tile pixel grid is 12x12 and fully opaque", () => {
    for (const biome of ALL_BIOMES) {
      const pixels = getTilePixels(biome, 0, 0);
      expect(pixels.length).toBe(SPRITE_TILE_SIZE);
      for (const row of pixels) {
        expect(row.length).toBe(SPRITE_TILE_SIZE);
        for (const px of row) expect(px).not.toBe(TRANSPARENT_PIXEL);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Coverage: every profession + player has a sprite
// ---------------------------------------------------------------------------

describe("sprite coverage", () => {
  it("all 11 biomes are listed", () => {
    expect(ALL_BIOMES).toHaveLength(11);
    const expected: TerrainTileName[] = [
      "grass",
      "forest",
      "water",
      "desert",
      "stone",
      "snow",
      "swamp",
      "field",
      "plains",
      "hills",
      "sand",
    ];
    expect([...ALL_BIOMES].sort()).toEqual([...expected].sort());
  });

  it("every profession in the union has 2 frames with distinct accent colours", () => {
    const professions: Profession[] = [
      "farmer",
      "merchant",
      "hunter",
      "miner",
      "guard",
      "craftsman",
    ];
    expect([...ALL_PROFESSIONS].sort()).toEqual([...professions].sort());
    const accents = new Set<number>();
    for (const profession of ALL_PROFESSIONS) {
      for (let f = 0; f < NPC_FRAME_COUNT; f++) {
        const pixels = getNpcPixels(profession, f);
        expect(pixels.length).toBe(SPRITE_NPC_SIZE);
        // Non-transparent pixels exist (a visible humanoid, not a blank).
        const opaque = pixels.flat().filter((px) => px !== TRANSPARENT_PIXEL);
        expect(opaque.length).toBeGreaterThan(20);
      }
      // Profession accent colour appears in the sprite.
      const accent = npcPaletteFor(profession).A;
      expect(accent).toBeDefined();
      accents.add(accent as number);
      const flat = getNpcPixels(profession, 0).flat();
      expect(flat).toContain(accent);
    }
    // No two professions share the same accent colour.
    expect(accents.size).toBe(ALL_PROFESSIONS.length);
  });

  it("NPC frames differ per profession (idle vs step legs)", () => {
    for (const profession of ALL_PROFESSIONS) {
      expect(getNpcPixels(profession, 0)).not.toEqual(getNpcPixels(profession, 1));
    }
  });

  it("the player sprite differs from every profession sprite", () => {
    for (const profession of ALL_PROFESSIONS) {
      for (let f = 0; f < NPC_FRAME_COUNT; f++) {
        expect(getPlayerPixels(f)).not.toEqual(getNpcPixels(profession, f));
      }
    }
    // Player robe uses gold trim; no profession uses the player robe blue
    // as its main clothing colour.
    const playerMain = PLAYER_PALETTE.C as number;
    for (const profession of ALL_PROFESSIONS) {
      expect(npcPaletteFor(profession).C).not.toBe(playerMain);
    }
    // Player has gold trim pixels in both frames.
    for (let f = 0; f < NPC_FRAME_COUNT; f++) {
      expect(getPlayerPixels(f).flat()).toContain(PLAYER_PALETTE.A);
    }
  });

  it("the village house sprite is opaque where the house is, transparent outside", () => {
    const pixels = getVillagePixels();
    expect(pixels.length).toBe(SPRITE_VILLAGE_HEIGHT);
    expect(pixels[0].length).toBe(SPRITE_VILLAGE_WIDTH);
    // Top-left corner is outside the house (transparent).
    expect(pixels[0][0]).toBe(TRANSPARENT_PIXEL);
    // Roof apex and door are opaque.
    expect(pixels[3][12]).not.toBe(TRANSPARENT_PIXEL);
    expect(pixels[17][12]).not.toBe(TRANSPARENT_PIXEL);
  });
});

// ---------------------------------------------------------------------------
// Texture keys + texture creation (fake manager, no DOM)
// ---------------------------------------------------------------------------

describe("texture keys and creation", () => {
  it("texture key naming is exactly as documented", () => {
    expect(tileTextureKey("grass", 0)).toBe("e1-tile-grass-v0");
    expect(tileTextureKey("forest", 2)).toBe("e1-tile-forest-v2");
    expect(tileTextureKey("water", 1, 0)).toBe("e1-tile-water-v1-f0");
    expect(tileTextureKey("water", 1, 1)).toBe("e1-tile-water-v1-f1");
    expect(npcTextureKey("farmer", 0)).toBe("e1-npc-farmer-f0");
    expect(npcTextureKey("guard", 1)).toBe("e1-npc-guard-f1");
    expect(playerTextureKey(0)).toBe("e1-player-f0");
    expect(playerTextureKey(1)).toBe("e1-player-f1");
    expect(villageTextureKey()).toBe("e1-village-house");
    expect(terrainMapTextureKey()).toBe("e1-terrain-map");
  });

  it("createSpriteTextures creates every documented key exactly once", () => {
    const manager = new FakeTextureManager();
    createSpriteTextures(manager);

    const expected = new Set<string>();
    for (const biome of ALL_BIOMES) {
      for (let v = 0; v < TILE_VARIANT_COUNT; v++) {
        if (biome === "water") {
          for (let f = 0; f < WATER_FRAME_COUNT; f++) {
            expected.add(tileTextureKey(biome, v, f));
          }
        } else {
          expected.add(tileTextureKey(biome, v));
        }
      }
    }
    expected.add(villageTextureKey());
    for (const profession of ALL_PROFESSIONS) {
      for (let f = 0; f < NPC_FRAME_COUNT; f++) {
        expected.add(npcTextureKey(profession, f));
      }
    }
    for (let f = 0; f < NPC_FRAME_COUNT; f++) {
      expected.add(playerTextureKey(f));
    }

    expect(new Set(manager.canvases.keys())).toEqual(expected);
    // 10 biomes x 3 + water 3 x 2 + village 1 + 6 professions x 2 + player 2
    expect(manager.canvases.size).toBe(10 * 3 + 3 * 2 + 1 + 6 * 2 + 2);
    for (const canvas of manager.canvases.values()) {
      expect(canvas.refreshed).toBe(true);
    }
  });

  it("createSpriteTextures is idempotent (re-run replaces, never duplicates)", () => {
    const manager = new FakeTextureManager();
    createSpriteTextures(manager);
    const first = manager.canvases.get("e1-tile-grass-v0");
    createSpriteTextures(manager);
    expect(manager.canvases.size).toBe(10 * 3 + 3 * 2 + 1 + 6 * 2 + 2);
    expect(manager.canvases.get("e1-tile-grass-v0")).not.toBe(first);
  });

  it("created tile canvases are 12x12 and village canvas is 24x20", () => {
    const manager = new FakeTextureManager();
    createSpriteTextures(manager);
    expect(manager.canvases.get("e1-tile-grass-v0")).toMatchObject({
      width: 12,
      height: 12,
    });
    expect(manager.canvases.get("e1-village-house")).toMatchObject({
      width: 24,
      height: 20,
    });
    expect(manager.canvases.get("e1-npc-guard-f1")).toMatchObject({
      width: 12,
      height: 12,
    });
  });

  it("createTerrainMapTexture composites the grid at 12px per tile", () => {
    const manager = new FakeTextureManager();
    const grid = {
      width: 2,
      height: 2,
      tiles: [
        ["grass", "water"],
        ["stone", "snow"],
      ] as TerrainTileName[][],
    };
    createTerrainMapTexture(manager, grid, 731942);
    const canvas = manager.canvases.get(terrainMapTextureKey());
    expect(canvas).toBeDefined();
    expect(canvas).toMatchObject({ width: 24, height: 24, refreshed: true });
  });

  it("createTerrainMapTexture with a null grid creates nothing", () => {
    const manager = new FakeTextureManager();
    createTerrainMapTexture(manager, null, 731942);
    expect(manager.canvases.size).toBe(0);
  });

  it("terrain map is deterministic for the same seed and grid", () => {
    const grid = {
      width: 4,
      height: 4,
      tiles: Array.from({ length: 4 }, () =>
        Array<TerrainTileName>(4).fill("grass"),
      ),
    };
    const a = new FakeTextureManager();
    const b = new FakeTextureManager();
    const c = new FakeTextureManager();
    createTerrainMapTexture(a, grid, 731942);
    createTerrainMapTexture(b, grid, 731942);
    createTerrainMapTexture(c, grid, 12345);
    const dataA = a.canvases.get(terrainMapTextureKey())?.ctx.lastImageData;
    const dataB = b.canvases.get(terrainMapTextureKey())?.ctx.lastImageData;
    const dataC = c.canvases.get(terrainMapTextureKey())?.ctx.lastImageData;
    expect(dataA).toBeDefined();
    expect(dataB).toBeDefined();
    expect(dataC).toBeDefined();
    // Same seed -> byte-identical composite; different seed -> differs.
    expect(dataA).toEqual(dataB);
    expect(dataA).not.toEqual(dataC);
  });
});
