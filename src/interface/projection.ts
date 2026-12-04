import type { WorldState } from "../core/types";

/**
 * Read-only terrain projection for the renderer.
 *
 * The renderer must NEVER mutate world state. There are two terrain paths,
 * in priority order:
 *
 * PRIMARY PATH (Agent 01):
 * - Agent 01 derives biomes as a pure function of (seed, x, y) via
 *   `getBiomeAt(seed, x, y)`. Biomes are NEVER stored in WorldState.
 * - The renderer builds its grid with
 *   `buildTerrainGrid(world.seed, world.mapWidth, world.mapHeight, getBiomeAt)`.
 *
 * SECONDARY PATH (forward compatibility):
 * - `readTerrain` reads an OPTIONAL stored runtime `terrain` field
 *   defensively and returns null when it is absent or malformed.
 * - Preferred shape A: `world.terrain` is a `string[][]` indexed by y.
 *   Outer length must equal `world.mapHeight`; each row length must equal
 *   `world.mapWidth`.
 * - Accepted shape B: `world.terrain` is `{ tiles: string[][], width?, height? }`
 *   with the same row rules (width/height, if present, must match).
 * - Recognised biome names: "grass", "forest", "water", "desert", "stone",
 *   "snow", "swamp", "field", "plains", "hills", "sand". Any other string is
 *   leniently treated as "grass".
 * - Anything else (missing field, wrong dimensions, non-string cells,
 *   non-array row) means NO terrain data: `readTerrain` returns null.
 *   `readTerrain` never throws.
 *
 * FALLBACK:
 * - When neither path yields a grid, the renderer uses the P0 checkerboard
 *   look via `p0TileColor`.
 *
 * This module imports only the WorldState type. No Phaser, no DOM, no sim.
 * All functions are pure.
 */

/** Pixel size of a single map tile. */
export const TILE_SIZE = 12;

/** Recognised biome tile names. */
export type TerrainTileName =
  | "grass"
  | "forest"
  | "water"
  | "desert"
  | "stone"
  | "snow"
  | "swamp"
  | "field"
  | "plains"
  | "hills"
  | "sand";

/** Validated, normalised, read-only terrain grid. Indexed tiles[y][x]. */
export interface TerrainGrid {
  readonly width: number;
  readonly height: number;
  readonly tiles: readonly (readonly TerrainTileName[])[];
}

const RECOGNISED: ReadonlySet<string> = new Set<TerrainTileName>([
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
]);

function normaliseName(raw: string): TerrainTileName {
  return RECOGNISED.has(raw) ? (raw as TerrainTileName) : "grass";
}

function isStringArray(value: unknown): value is string[] {
  if (!Array.isArray(value)) return false;
  for (let i = 0; i < value.length; i++) {
    if (typeof value[i] !== "string") return false;
  }
  return true;
}

function isStringMatrix(value: unknown): value is string[][] {
  if (!Array.isArray(value)) return false;
  for (let i = 0; i < value.length; i++) {
    if (!isStringArray(value[i])) return false;
  }
  return true;
}

/**
 * Extract and validate an optional runtime `terrain` field from the world.
 * Returns a freshly built, normalised grid, or null when no valid terrain
 * data is present. Never throws.
 */
export function readTerrain(world: WorldState): TerrainGrid | null {
  const worldWidth = world.mapWidth;
  const worldHeight = world.mapHeight;
  if (
    typeof worldWidth !== "number" ||
    typeof worldHeight !== "number" ||
    !Number.isInteger(worldWidth) ||
    !Number.isInteger(worldHeight) ||
    worldWidth <= 0 ||
    worldHeight <= 0
  ) {
    return null;
  }

  const runtime = (world as unknown as { terrain?: unknown }).terrain;
  if (runtime === undefined || runtime === null) return null;

  let rows: unknown;
  if (Array.isArray(runtime)) {
    rows = runtime;
  } else if (typeof runtime === "object") {
    const obj = runtime as { tiles?: unknown; width?: unknown; height?: unknown };
    if (obj.width !== undefined && obj.width !== worldWidth) return null;
    if (obj.height !== undefined && obj.height !== worldHeight) return null;
    rows = obj.tiles;
  } else {
    return null;
  }

  if (!isStringMatrix(rows)) return null;
  if (rows.length !== worldHeight) return null;

  const normalised: TerrainTileName[][] = [];
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y];
    if (row.length !== worldWidth) return null;
    const outRow: TerrainTileName[] = [];
    for (let x = 0; x < row.length; x++) {
      outRow.push(normaliseName(row[x]));
    }
    normalised.push(outRow);
  }

  return {
    width: worldWidth,
    height: worldHeight,
    tiles: normalised,
  };
}

/**
 * Build a terrain grid by sampling `getBiome` for every tile. Unknown names
 * normalise to "grass"; a throwing `getBiome` yields "grass" for that tile.
 * Returns null when width/height are not positive integers. Never throws.
 */
export function buildTerrainGrid(
  seed: number,
  width: number,
  height: number,
  getBiome: (seed: number, x: number, y: number) => string,
): TerrainGrid | null {
  if (
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }

  const tiles: TerrainTileName[][] = [];
  for (let y = 0; y < height; y++) {
    const row: TerrainTileName[] = [];
    for (let x = 0; x < width; x++) {
      let name: TerrainTileName;
      try {
        name = normaliseName(getBiome(seed, x, y));
      } catch {
        name = "grass";
      }
      row.push(name);
    }
    tiles.push(row);
  }

  return { width, height, tiles };
}

/** P0 road formula: true when the tile is a road in the fallback layout. */
export function isRoadTile(x: number, y: number): boolean {
  return (
    x > 12 &&
    x < 52 &&
    Math.abs(y - (19 + (x - 17) * 0.5)) < 1.2
  );
}

/** P0 fallback tile colour (road / checkerboard greens). */
export function p0TileColor(x: number, y: number): number {
  if (isRoadTile(x, y)) return 0x625a43;
  return (x + y) % 3 === 0 ? 0x263c2d : 0x203528;
}

/** Dark-fantasy palette colour for a recognised biome name. */
export function terrainColor(name: TerrainTileName): number {
  switch (name) {
    case "grass":
      return 0x203528;
    case "forest":
      return 0x1c3622;
    case "water":
      return 0x24455c;
    case "desert":
      return 0x8a7a4e;
    case "stone":
      return 0x5a5a58;
    case "snow":
      return 0xb8c4c4;
    case "swamp":
      return 0x2e4030;
    case "field":
      return 0x6b5f33;
    case "plains":
      return 0x2c4429;
    case "hills":
      return 0x6e6a58;
    case "sand":
      return 0x9a8a5a;
    default:
      return 0x203528;
  }
}

/**
 * Colour for a tile: uses the terrain grid when present and in bounds,
 * otherwise falls back to the P0 colour.
 */
export function tileColorAt(
  grid: TerrainGrid | null,
  x: number,
  y: number,
): number {
  if (grid === null) return p0TileColor(x, y);
  if (
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    x < 0 ||
    y < 0 ||
    y >= grid.height ||
    x >= grid.width
  ) {
    return p0TileColor(x, y);
  }
  return terrainColor(grid.tiles[y][x]);
}