/**
 * Procedural pixel-art sprites for the Chaos Engine renderer (Tahap E, E1).
 *
 * No external assets, no network, no new dependencies. Every sprite is a
 * string map (one character per pixel) interpreted through a palette, so the
 * art is reviewable as plain text and testable in a node environment.
 *
 * This module is PURE except for the two `create*Texture` helpers at the
 * bottom, which only talk to Phaser through the small structural
 * `SpriteTextureManager` interface (no Phaser import here, so the pure part
 * stays importable from vitest under env node).
 *
 * Determinism: tile variants are picked by a pure integer hash of
 * (seed, x, y) — the same seed always renders the same map on every reload.
 * No Math.random anywhere in this module. Rendering never mutates world
 * state; it only reads the terrain grid passed in by WorldScene.
 *
 * Texture keys (frozen naming — agent E2 animates water + NPCs with these):
 * - Terrain tile:  `e1-tile-<biome>-v<variant>`            (variant 0..2)
 * - Water tile:    `e1-tile-water-v<variant>-f<frame>`    (frame 0..1)
 * - Village house: `e1-village-house`
 * - NPC:           `e1-npc-<profession>-f<frame>`         (frame 0 = idle, 1 = step)
 * - Player:        `e1-player-f<frame>`                   (frame 0 = idle, 1 = step)
 * - Terrain map:   `e1-terrain-map` (one composited canvas for the whole map)
 */

import type { Profession } from "../core/types";
import type { TerrainGrid, TerrainTileName } from "../interface/projection";
import { p0TileColor } from "../interface/projection";

/** Pixel size of one map tile — matches TILE_SIZE in projection.ts. */
export const SPRITE_TILE_SIZE = 12;

/** Width/height of an NPC or player sprite, in pixels. */
export const SPRITE_NPC_SIZE = 12;

/** Width of the village house sprite, in pixels. */
export const SPRITE_VILLAGE_WIDTH = 24;

/** Height of the village house sprite, in pixels. */
export const SPRITE_VILLAGE_HEIGHT = 20;

/** Transparent pixel sentinel returned by the `*Pixels` helpers. */
export const TRANSPARENT_PIXEL = -1;

/** All biomes that have a terrain sprite. */
export const ALL_BIOMES: readonly TerrainTileName[] = [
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

/** All professions that have an NPC sprite (mirrors the Profession union). */
export const ALL_PROFESSIONS: readonly Profession[] = [
  "farmer",
  "merchant",
  "hunter",
  "miner",
  "guard",
  "craftsman",
];

/** Number of deterministic variants per terrain tile. */
export const TILE_VARIANT_COUNT = 3;

/** Number of animation frames for water tiles. */
export const WATER_FRAME_COUNT = 2;

/** Number of animation frames for NPC / player sprites (idle, step). */
export const NPC_FRAME_COUNT = 2;

/** One row of a string map. */
export type SpriteMap = readonly string[];

/** Character -> 0xRRGGBB colour. `"."` is always transparent. */
export type Palette = Readonly<Record<string, number>>;

// ---------------------------------------------------------------------------
// Pure hash + variant selection
// ---------------------------------------------------------------------------

/**
 * Pure 32-bit integer hash of (seed, x, y). Deterministic across reloads
 * and processes; used only to pick cosmetic tile variants.
 */
export function hashTile(seed: number, x: number, y: number): number {
  let h = (seed | 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (x | 0), 0x85ebca6b);
  h = Math.imul(h ^ (y | 0), 0xc2b2ae35);
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return h >>> 0;
}

/**
 * Deterministic variant index in [0, count) for a tile. Pure: calling it
 * twice with the same arguments always returns the same value.
 */
export function tileVariantIndex(
  seed: number,
  x: number,
  y: number,
  count: number = TILE_VARIANT_COUNT,
): number {
  if (!Number.isInteger(count) || count <= 0) return 0;
  return hashTile(seed, x, y) % count;
}

// ---------------------------------------------------------------------------
// Palettes
// ---------------------------------------------------------------------------

/** Palette for terrain tiles. */
export const TERRAIN_PALETTE: Palette = {
  g: 0x203528, // grass base
  G: 0x2c4429, // grass / plains light
  d: 0x1a2c22, // grass / plains dark
  f: 0x1c3622, // forest base
  F: 0x24452a, // forest light
  t: 0x4a3826, // tree trunk
  L: 0x2f5a2e, // leaf bright
  w: 0x24455c, // water base
  W: 0x2f5a75, // water light
  v: 0x1d3a4d, // water dark
  e: 0x8a7a4e, // desert base
  E: 0x9a8a5a, // desert light
  D: 0x7a6a3e, // desert dark
  s: 0x5a5a58, // stone base
  S: 0x6e6e6a, // stone light
  Q: 0x484844, // stone dark
  n: 0xb8c4c4, // snow base
  N: 0x9fb0b0, // snow shadow
  i: 0xd8e2e2, // snow bright
  p: 0x2e4030, // swamp base
  P: 0x3a5240, // swamp murk
  U: 0x22301f, // swamp dark
  c: 0x6b5f33, // field base
  C: 0x7d7040, // field crop
  r: 0x5a4e2a, // field dark
  l: 0x2a4028, // plains base
  h: 0x6e6a58, // hills base
  H: 0x7d7968, // hills light
  j: 0x5a5646, // hills dark
  a: 0x9a8a5a, // sand base
  A: 0xab9a68, // sand light
  b: 0x8a7a4a, // sand dark
};

/** Characters shared by every humanoid sprite (skin, outline, boots). */
const HUMANOID_BASE_PALETTE: Palette = {
  k: 0xe0b48f, // skin
  K: 0xc89a72, // skin shade
  o: 0x1a1a1a, // outline / eyes
  B: 0x3a2e22, // boots
};

/**
 * Profession accent colours. `H` = hat/hair, `C` = clothing main,
 * `c` = clothing dark, `A` = accent (tool / trim). Each profession is
 * readable at a glance: farmer straw/olive, merchant purple/gold,
 * hunter green, miner grey/lamp-orange, guard red/steel,
 * craftsman teal/leather.
 */
export const PROFESSION_PALETTES: Readonly<Record<Profession, Palette>> = {
  farmer: { H: 0xd8c56a, C: 0x7a8a4a, c: 0x5a6a38, A: 0xc5b56b },
  merchant: { H: 0x5f4678, C: 0x7a5a9a, c: 0x5f4678, A: 0xe7d59c },
  hunter: { H: 0x38522c, C: 0x4a6b3a, c: 0x38522c, A: 0x6b4a2f },
  miner: { H: 0x6e6e6a, C: 0x8a7a5a, c: 0x6a5a44, A: 0xe08a3a },
  guard: { H: 0xb8c4c4, C: 0xd66b55, c: 0xa84e3e, A: 0xb8c4c4 },
  craftsman: { H: 0x386a6a, C: 0x4a8a8a, c: 0x386a6a, A: 0x8a6a3a },
};

/** Full palette for one profession's NPC sprite. */
export function npcPaletteFor(profession: Profession): Palette {
  return { ...HUMANOID_BASE_PALETTE, ...PROFESSION_PALETTES[profession] };
}

/**
 * Player palette. The player wears a deep-blue robe with gold trim and a
 * gold shoulder line, clearly distinct from every profession palette.
 */
export const PLAYER_PALETTE: Palette = {
  ...HUMANOID_BASE_PALETTE,
  H: 0x2a2018, // dark hair
  C: 0x3a4a8a, // robe blue
  c: 0x2c3868, // robe dark
  A: 0xe7d59c, // gold trim
};

/** Palette for the village house sprite. */
export const VILLAGE_PALETTE: Palette = {
  R: 0x7a3b2e, // roof
  r: 0x5f2d23, // roof dark
  W: 0xc9b18a, // wall
  w: 0xa68f6d, // wall dark
  D: 0x4a3220, // door
  Y: 0xffd76a, // lit window
  C: 0x6e6e6a, // chimney
};

// ---------------------------------------------------------------------------
// String maps — terrain (12x12 each)
// ---------------------------------------------------------------------------

const GRASS_MAP: SpriteMap = [
  "gggggggggggg",
  "gGggggdggggg",
  "gggggggggGgg",
  "ggdggggggggg",
  "gggggGgggggg",
  "ggggggggdggg",
  "gGgggggggggg",
  "ggggggGggggg",
  "ggdggggggggg",
  "gggggggggGgg",
  "gggggGggggdg",
  "gggggggggggg",
];

const FOREST_MAP: SpriteMap = [
  "fFffffffffff",
  "ffLLLfffffff",
  "fLLLLLfffFff",
  "ffLLLfffffff",
  "ffftffffffff",
  "ffffFfffffff",
  "ffffffffFfff",
  "fffffffLLfff",
  "fffffffLLLff",
  "fffffffftfff",
  "fFffffffffff",
  "ffffffffffFf",
];

const WATER_MAP_FRAME_0: SpriteMap = [
  "wwwwwwwwwwww",
  "wWwwwwwwwwww",
  "wwwwwwWwwwww",
  "wwwwwwwwwwww",
  "wwWwwwwwwwww",
  "wwwwwwwwWwww",
  "wwwwwwwwwwww",
  "wWwwwwwwwwww",
  "wwwwwwwwwwww",
  "wwwwwwWwwwww",
  "wwWwwwwwwwww",
  "wwwwwwwwwwww",
];

const WATER_MAP_FRAME_1: SpriteMap = [
  "wwwwwwwwwwww",
  "wwwwWwwwwwww",
  "wwWwwwwwwwww",
  "wwwwwwwwWwww",
  "wwwwwwwwwwww",
  "wwwwwwWwwwww",
  "wWwwwwwwwwww",
  "wwwwwwwwwwww",
  "wwwwWwwwwwww",
  "wwWwwwwwwwww",
  "wwwwwwwwWwww",
  "wwwwwwwwwwww",
];

const DESERT_MAP: SpriteMap = [
  "eeeeeeeeeeee",
  "eEeeeeDeeeee",
  "eeeeeeeeeeEe",
  "eeDeeeeeeeee",
  "eeeeeEeeeeee",
  "eeeeeeeeDeee",
  "eEeeeeeeeeee",
  "eeeeeeEeeeee",
  "eeDeeeeeeeee",
  "eeeeeeeeeeEe",
  "eeeeeEeeeeDe",
  "eeeeeeeeeeee",
];

const STONE_MAP: SpriteMap = [
  "ssssssssssss",
  "sSssssQsssss",
  "ssssssssssSs",
  "ssQsssssssss",
  "sssssSssssss",
  "ssssssssQsss",
  "sSssssssssss",
  "ssssssSsssss",
  "ssQsssssssss",
  "ssssssssssSs",
  "sssssSssssQs",
  "ssssssssssss",
];

const SNOW_MAP: SpriteMap = [
  "nnnnnnnnnnnn",
  "nNnnninnnnnn",
  "nnnnnnnnnnNn",
  "ninnnnnnnnnn",
  "nnnnnNnnnnnn",
  "nnnnnnnninnn",
  "nNnnnnnnnnnn",
  "nnnnnnNnnnnn",
  "nninnnnnnnnn",
  "nnnnnnnnnnNn",
  "nnnnnNnnnnin",
  "nnnnnnnnnnnn",
];

const SWAMP_MAP: SpriteMap = [
  "pppppppppppp",
  "pPppppUppppp",
  "ppppppppppPp",
  "ppUppppppppp",
  "pppppPpppppp",
  "ppppppppUppp",
  "pPpppppppppp",
  "ppppppPppppp",
  "ppUppppppppp",
  "ppppppppppPp",
  "pppppPppppUp",
  "pppppppppppp",
];

const FIELD_MAP: SpriteMap = [
  "cccccccccccc",
  "cccccccccccc",
  "CCCCCCCCCCCC",
  "cccccccccccc",
  "cccccccccccc",
  "CCCCCCCCCCCC",
  "cccccccccccc",
  "crcccccccccc",
  "cccccccccccc",
  "CCCCCCCCCCCC",
  "cccccccccccc",
  "cccccccccccc",
];

const PLAINS_MAP: SpriteMap = [
  "llllllllllll",
  "lGlllldlllll",
  "llllllllllGl",
  "lldlllllllll",
  "lllllGllllll",
  "lllllllldlll",
  "lGllllllllll",
  "llllllGlllll",
  "lldlllllllll",
  "llllllllllGl",
  "lllllGlllldl",
  "llllllllllll",
];

const HILLS_MAP: SpriteMap = [
  "hhhhhhhhhhhh",
  "hHhhhhjhhhhh",
  "hhhhhhhhhhHh",
  "hhjhhhhhhhhh",
  "hhhhhHhhhhhh",
  "hhhhhhhhjhhh",
  "hHhhhhhhhhhh",
  "hhhhhhHhhhhh",
  "hhjhhhhhhhhh",
  "hhhhhhhhhhHh",
  "hhhhhHhhhhjh",
  "hhhhhhhhhhhh",
];

const SAND_MAP: SpriteMap = [
  "aaaaaaaaaaaa",
  "aAaaaabaaaaa",
  "aaaaaaaaaaAa",
  "aabaaaaaaaaa",
  "aaaaaAaaaaaa",
  "aaaaaaaabaaa",
  "aAaaaaaaaaaa",
  "aaaaaaAaaaaa",
  "aabaaaaaaaaa",
  "aaaaaaaaaaAa",
  "aaaaaAaaaaba",
  "aaaaaaaaaaaa",
];

/** Base map per biome (water uses the frame-0 map; see `WATER_MAPS`). */
const TERRAIN_BASE_MAPS: Readonly<Record<TerrainTileName, SpriteMap>> = {
  grass: GRASS_MAP,
  forest: FOREST_MAP,
  water: WATER_MAP_FRAME_0,
  desert: DESERT_MAP,
  stone: STONE_MAP,
  snow: SNOW_MAP,
  swamp: SWAMP_MAP,
  field: FIELD_MAP,
  plains: PLAINS_MAP,
  hills: HILLS_MAP,
  sand: SAND_MAP,
};

/** Water frames (index = frame). */
const WATER_MAPS: readonly SpriteMap[] = [WATER_MAP_FRAME_0, WATER_MAP_FRAME_1];

/**
 * Variant speckle characters per biome: variant 1 stamps the `light`
 * character, variant 2 the `dark` character, at fixed spots. Variant 0
 * leaves the base map untouched.
 */
const TERRAIN_VARIANT_CHARS: Readonly<
  Record<TerrainTileName, { light: string; dark: string }>
> = {
  grass: { light: "G", dark: "d" },
  forest: { light: "L", dark: "F" },
  water: { light: "W", dark: "v" },
  desert: { light: "E", dark: "D" },
  stone: { light: "S", dark: "Q" },
  snow: { light: "i", dark: "N" },
  swamp: { light: "P", dark: "U" },
  field: { light: "C", dark: "r" },
  plains: { light: "G", dark: "d" },
  hills: { light: "H", dark: "j" },
  sand: { light: "A", dark: "b" },
};

/** [x, y] speckle spots. Variant 1 uses spots 0/2/4, variant 2 uses 1/3/5. */
const VARIANT_SPOTS: readonly (readonly [number, number])[] = [
  [1, 1],
  [10, 2],
  [3, 5],
  [8, 7],
  [5, 9],
  [10, 10],
];

// ---------------------------------------------------------------------------
// String maps — village house (24x20), NPCs and player (12x12)
// ---------------------------------------------------------------------------

const VILLAGE_HOUSE_MAP: SpriteMap = [
  ".........CC.............",
  ".........CC.............",
  ".........CC.............",
  "..........RRRR..........",
  ".........RRRRRR.........",
  "........RRRRRRRR........",
  ".......RRRRRRRRRR.......",
  "......RRRRRRRRRRRR......",
  ".....RRRRRRRRRRRRRR.....",
  "....RRRRRRRRRRRRRRRR....",
  "...RRRRRRRRRRRRRRRRRR...",
  "..WWWWWWWWWWWWWWWWWWWw..",
  "..WWWWWWWWWWWWWWWWWWWw..",
  "..WWYYWWWWWWWWWWYYWWWW..",
  "..WWYYWWWWWWWWWWYYWWWW..",
  "..WWWWWWWWWWWWWWWWWWWw..",
  "..WWWWWWWDDDDWWWWWWWWW..",
  "..WWWWWWWDDDDWWWWWWWWW..",
  "..WWWWWWWDDDDWWWWWWWWW..",
  "..WWWWWWWDDDDWWWWWWWWW..",
];

/** Humanoid body, legs together (idle). Rows 10-11 differ in the step frame. */
const NPC_MAP_IDLE: SpriteMap = [
  "....oooo....",
  "...oHHHHo...",
  "...oHHHHo...",
  "...okkkko...",
  "...okokko...",
  "....oKKo....",
  "..oCCCCCCo..",
  ".oCcCCCCcCo.",
  ".oCcCCCAcCo.",
  "..oCCCCCCo..",
  "...oBBBBo...",
  "...oB..Bo...",
];

/** Humanoid body, legs apart (step). Only rows 10-11 differ from idle. */
const NPC_MAP_STEP: SpriteMap = [
  "....oooo....",
  "...oHHHHo...",
  "...oHHHHo...",
  "...okkkko...",
  "...okokko...",
  "....oKKo....",
  "..oCCCCCCo..",
  ".oCcCCCCcCo.",
  ".oCcCCCAcCo.",
  "..oCCCCCCo..",
  "..oBB..BBo..",
  "..oB....Bo..",
];

const NPC_MAPS: readonly SpriteMap[] = [NPC_MAP_IDLE, NPC_MAP_STEP];

/**
 * Player: deep-blue robe with gold trim (palette PLAYER_PALETTE).
 * Idle robe hangs straight; the step frame flares the hem.
 */
const PLAYER_MAP_IDLE: SpriteMap = [
  "....oooo....",
  "...oHHHHo...",
  "...oHHHHo...",
  "...okkkko...",
  "...okokko...",
  "....oKKo....",
  "..oAAAAAAo..",
  ".oACCCCCCAo.",
  ".oACCCCCCAo.",
  ".oACCCCCCAo.",
  "..oCCCCCCo..",
  "..oCCCCCCo..",
];

const PLAYER_MAP_STEP: SpriteMap = [
  "....oooo....",
  "...oHHHHo...",
  "...oHHHHo...",
  "...okkkko...",
  "...okokko...",
  "....oKKo....",
  "..oAAAAAAo..",
  ".oACCCCCCAo.",
  ".oACCCCCCAo.",
  ".oACCCCCCAo.",
  "..oCCCCCCo..",
  ".oCCCCCCCCo.",
];

const PLAYER_MAPS: readonly SpriteMap[] = [PLAYER_MAP_IDLE, PLAYER_MAP_STEP];

// ---------------------------------------------------------------------------
// Validation + pixel conversion (pure)
// ---------------------------------------------------------------------------

/**
 * Validate a string map against a palette. Returns a list of problems
 * (empty = valid): non-rectangular rows, or characters that are neither
 * `"."` (transparent) nor a palette key.
 */
export function validateSpriteMap(rows: SpriteMap, palette: Palette): string[] {
  const problems: string[] = [];
  if (rows.length === 0) {
    problems.push("sprite map is empty");
    return problems;
  }
  const width = rows[0].length;
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y];
    if (row.length !== width) {
      problems.push(`row ${y} has width ${row.length}, expected ${width}`);
    }
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (ch !== "." && palette[ch] === undefined) {
        problems.push(`row ${y} col ${x}: unknown character ${JSON.stringify(ch)}`);
      }
    }
  }
  return problems;
}

/**
 * Convert a string map to a pixel grid of 0xRRGGBB colours.
 * `"."` becomes TRANSPARENT_PIXEL (-1). Throws on an unknown character;
 * use `validateSpriteMap` first when the map is untrusted.
 */
export function spriteMapToPixels(rows: SpriteMap, palette: Palette): number[][] {
  const out: number[][] = [];
  for (const row of rows) {
    const pixels: number[] = [];
    for (const ch of row) {
      if (ch === ".") {
        pixels.push(TRANSPARENT_PIXEL);
      } else {
        const color = palette[ch];
        if (color === undefined) {
          throw new Error(`unknown sprite character ${JSON.stringify(ch)}`);
        }
        pixels.push(color);
      }
    }
    out.push(pixels);
  }
  return out;
}

/**
 * Pixel grid for one terrain tile. `variant` is 0..2 (see
 * `tileVariantIndex`); `frame` is 0..1 and only matters for water.
 * Out-of-range variant/frame values wrap safely (never throws).
 */
export function getTilePixels(
  biome: TerrainTileName,
  variant: number,
  frame: number = 0,
): number[][] {
  const base =
    biome === "water"
      ? WATER_MAPS[
          ((frame % WATER_FRAME_COUNT) + WATER_FRAME_COUNT) % WATER_FRAME_COUNT
        ]
      : TERRAIN_BASE_MAPS[biome];
  const chars: string[][] = base.map((row) => row.split(""));
  const v =
    ((variant % TILE_VARIANT_COUNT) + TILE_VARIANT_COUNT) % TILE_VARIANT_COUNT;
  if (v !== 0) {
    const stamp = TERRAIN_VARIANT_CHARS[biome][v === 1 ? "light" : "dark"];
    const spots = v === 1 ? [0, 2, 4] : [1, 3, 5];
    for (const i of spots) {
      const [sx, sy] = VARIANT_SPOTS[i];
      if (sy < chars.length && sx < chars[sy].length) {
        chars[sy][sx] = stamp;
      }
    }
  }
  return spriteMapToPixels(
    chars.map((row) => row.join("")),
    TERRAIN_PALETTE,
  );
}

/** Pixel grid for one NPC sprite. `frame` 0 = idle, 1 = step (wraps). */
export function getNpcPixels(profession: Profession, frame: number): number[][] {
  const map =
    NPC_MAPS[((frame % NPC_FRAME_COUNT) + NPC_FRAME_COUNT) % NPC_FRAME_COUNT];
  return spriteMapToPixels(map, npcPaletteFor(profession));
}

/** Pixel grid for the player sprite. `frame` 0 = idle, 1 = step (wraps). */
export function getPlayerPixels(frame: number): number[][] {
  const map =
    PLAYER_MAPS[
      ((frame % NPC_FRAME_COUNT) + NPC_FRAME_COUNT) % NPC_FRAME_COUNT
    ];
  return spriteMapToPixels(map, PLAYER_PALETTE);
}

/** Pixel grid for the village house sprite (24x20, transparent outside). */
export function getVillagePixels(): number[][] {
  return spriteMapToPixels(VILLAGE_HOUSE_MAP, VILLAGE_PALETTE);
}

/** Raw string map accessors, for tests and for E2's animation work. */
export function getTerrainBaseMap(biome: TerrainTileName): SpriteMap {
  return TERRAIN_BASE_MAPS[biome];
}

export function getWaterMap(frame: number): SpriteMap {
  return WATER_MAPS[
    ((frame % WATER_FRAME_COUNT) + WATER_FRAME_COUNT) % WATER_FRAME_COUNT
  ];
}

export function getNpcMap(frame: number): SpriteMap {
  return NPC_MAPS[
    ((frame % NPC_FRAME_COUNT) + NPC_FRAME_COUNT) % NPC_FRAME_COUNT
  ];
}

export function getPlayerMap(frame: number): SpriteMap {
  return PLAYER_MAPS[
    ((frame % NPC_FRAME_COUNT) + NPC_FRAME_COUNT) % NPC_FRAME_COUNT
  ];
}

export function getVillageMap(): SpriteMap {
  return VILLAGE_HOUSE_MAP;
}

// ---------------------------------------------------------------------------
// Texture keys (frozen naming — see header)
// ---------------------------------------------------------------------------

/** `e1-tile-<biome>-v<variant>` or `e1-tile-water-v<variant>-f<frame>`. */
export function tileTextureKey(
  biome: TerrainTileName,
  variant: number,
  frame: number = 0,
): string {
  if (biome === "water") {
    return `e1-tile-water-v${variant}-f${frame}`;
  }
  return `e1-tile-${biome}-v${variant}`;
}

/** `e1-npc-<profession>-f<frame>`. */
export function npcTextureKey(profession: Profession, frame: number): string {
  return `e1-npc-${profession}-f${frame}`;
}

/** `e1-player-f<frame>`. */
export function playerTextureKey(frame: number): string {
  return `e1-player-f${frame}`;
}

/** `e1-village-house`. */
export function villageTextureKey(): string {
  return "e1-village-house";
}

/** `e1-terrain-map`. */
export function terrainMapTextureKey(): string {
  return "e1-terrain-map";
}

// ---------------------------------------------------------------------------
// Phaser texture creation (only Phaser-facing part of this module)
// ---------------------------------------------------------------------------

/** Minimal 2D canvas context surface used to paint sprite pixels. */
export interface SpriteCanvasContext {
  fillStyle: string | CanvasGradient | CanvasPattern;
  fillRect(x: number, y: number, width: number, height: number): void;
  getImageData(
    x: number,
    y: number,
    width: number,
    height: number,
  ): { data: Uint8ClampedArray };
  putImageData(
    imageData: { data: Uint8ClampedArray },
    dx: number,
    dy: number,
  ): void;
}

/** Minimal canvas texture surface (structural subset of Phaser's). */
export interface SpriteCanvas {
  getContext(): SpriteCanvasContext;
  refresh(): void;
}

/** Minimal texture-manager surface (structural subset of Phaser's). */
export interface SpriteTextureManager {
  exists(key: string): boolean;
  remove(key: string): void;
  createCanvas(key: string, width: number, height: number): SpriteCanvas | null;
}

function toCss(color: number): string {
  return `#${color.toString(16).padStart(6, "0")}`;
}

function paintPixels(
  ctx: SpriteCanvasContext,
  pixels: readonly (readonly number[])[],
): void {
  for (let y = 0; y < pixels.length; y++) {
    const row = pixels[y];
    for (let x = 0; x < row.length; x++) {
      const color = row[x];
      if (color === TRANSPARENT_PIXEL) continue;
      ctx.fillStyle = toCss(color);
      ctx.fillRect(x, y, 1, 1);
    }
  }
}

function createPixelTexture(
  manager: SpriteTextureManager,
  key: string,
  pixels: readonly (readonly number[])[],
): void {
  if (manager.exists(key)) manager.remove(key);
  const width = pixels[0].length;
  const height = pixels.length;
  const canvas = manager.createCanvas(key, width, height);
  if (canvas === null) return;
  paintPixels(canvas.getContext(), pixels);
  canvas.refresh();
}

/**
 * Create (or recreate) every small sprite texture: all terrain tiles
 * (11 biomes x 3 variants, water with 2 frames), the village house, all
 * 6 professions x 2 frames, and the player x 2 frames. Idempotent.
 */
export function createSpriteTextures(manager: SpriteTextureManager): void {
  for (const biome of ALL_BIOMES) {
    for (let v = 0; v < TILE_VARIANT_COUNT; v++) {
      if (biome === "water") {
        for (let f = 0; f < WATER_FRAME_COUNT; f++) {
          createPixelTexture(
            manager,
            tileTextureKey(biome, v, f),
            getTilePixels(biome, v, f),
          );
        }
      } else {
        createPixelTexture(
          manager,
          tileTextureKey(biome, v),
          getTilePixels(biome, v),
        );
      }
    }
  }

  createPixelTexture(manager, villageTextureKey(), getVillagePixels());

  for (const profession of ALL_PROFESSIONS) {
    for (let f = 0; f < NPC_FRAME_COUNT; f++) {
      createPixelTexture(
        manager,
        npcTextureKey(profession, f),
        getNpcPixels(profession, f),
      );
    }
  }

  for (let f = 0; f < NPC_FRAME_COUNT; f++) {
    createPixelTexture(manager, playerTextureKey(f), getPlayerPixels(f));
  }
}

/**
 * Composite the whole terrain grid into one canvas texture
 * (`e1-terrain-map`) of grid.width*12 x grid.height*12 pixels, so the
 * renderer draws the map as a single image instead of 4096 sprites.
 * Tile variants come from the pure hash of (seed, x, y); water uses frame 0
 * (E2 animates the shimmer by swapping frames). Idempotent; safe to call
 * again when the seed changes. When `grid` is null nothing is created.
 */
export function createTerrainMapTexture(
  manager: SpriteTextureManager,
  grid: TerrainGrid | null,
  seed: number,
): void {
  const key = terrainMapTextureKey();
  if (grid === null) return;
  if (manager.exists(key)) manager.remove(key);
  const width = grid.width * SPRITE_TILE_SIZE;
  const height = grid.height * SPRITE_TILE_SIZE;
  const canvas = manager.createCanvas(key, width, height);
  if (canvas === null) return;
  const ctx = canvas.getContext();
  const image = ctx.getImageData(0, 0, width, height);
  const data = image.data;
  for (let ty = 0; ty < grid.height; ty++) {
    for (let tx = 0; tx < grid.width; tx++) {
      const biome = grid.tiles[ty][tx];
      const variant = tileVariantIndex(seed, tx, ty);
      const pixels = getTilePixels(biome, variant, 0);
      for (let py = 0; py < SPRITE_TILE_SIZE; py++) {
        for (let px = 0; px < SPRITE_TILE_SIZE; px++) {
          const color = pixels[py][px];
          if (color === TRANSPARENT_PIXEL) continue;
          const idx =
            ((ty * SPRITE_TILE_SIZE + py) * width +
              tx * SPRITE_TILE_SIZE +
              px) *
            4;
          data[idx] = (color >> 16) & 0xff;
          data[idx + 1] = (color >> 8) & 0xff;
          data[idx + 2] = color & 0xff;
          data[idx + 3] = 0xff;
        }
      }
    }
  }
  ctx.putImageData(image, 0, 0);
  canvas.refresh();
}

/**
 * Fallback colour for one tile when no terrain grid exists (P0 look).
 * Kept in sync with projection.ts via the shared `p0TileColor`.
 */
export function fallbackTileColor(x: number, y: number): number {
  return p0TileColor(x, y);
}
