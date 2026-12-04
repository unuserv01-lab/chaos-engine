import { fbm } from "./noise";

/**
 * The set of terrain biomes that can be derived for a tile.
 * Biomes are never stored in WorldState; they are a pure function of (seed, x, y).
 */
export type Biome = "water" | "plains" | "forest" | "hills";

/**
 * A derived terrain sample. Both `elevation` and `moisture` are in [0, 1].
 * These values are returned RAW (never clamped) so callers can reason about
 * the underlying noise field even where a biome rule overrides classification.
 */
export interface TerrainTile {
  biome: Biome;
  elevation: number;
  moisture: number;
}

/**
 * Frozen P0 village coordinates (Ashford 17,19; Mossreach 47,43) mirroring
 * src/world/generator/createWorld.ts. Kept as a constant so the derived biome
 * layer can flatten settlement footprints without touching WorldState.
 */
export const VILLAGE_SITES: ReadonlyArray<{ x: number; y: number }> = [
  { x: 17, y: 19 },
  { x: 47, y: 43 },
];

/**
 * Chebyshev radius around each village site that is forced to plains, so
 * settlements always sit on flat, buildable land regardless of noise.
 */
export const VILLAGE_FLATTEN_RADIUS = 3;

/**
 * Raw elevation field for a tile, derived on demand from the world seed.
 * Divided by 24 to keep features broad; 4 octaves for layered relief.
 */
export function getElevationAt(seed: number, x: number, y: number): number {
  return fbm(seed, x / 24, y / 24, 4);
}

/**
 * Raw moisture field for a tile, derived on demand from the world seed.
 * Offset by 101 to decorrelate from elevation; finer scale (18) and 3 octaves.
 */
export function getMoistureAt(seed: number, x: number, y: number): number {
  return fbm(seed + 101, x / 18, y / 18, 3);
}

/**
 * True when (x, y) lies within VILLAGE_FLATTEN_RADIUS (Chebyshev) of a site.
 * Pure helper; the flattening rule exists so villages are not drowned or
 * buried by noise and need no stored override.
 */
function isNearVillage(x: number, y: number): boolean {
  for (const site of VILLAGE_SITES) {
    const dx = Math.abs(x - site.x);
    const dy = Math.abs(y - site.y);
    if (dx <= VILLAGE_FLATTEN_RADIUS && dy <= VILLAGE_FLATTEN_RADIUS) {
      return true;
    }
  }
  return false;
}

/**
 * Derives the full terrain tile for (seed, x, y). Classification order is
 * fixed: village flattening wins, then low elevation is water, high elevation
 * is hills, wet lowland becomes forest, and everything else is plains.
 * Elevation/moisture are returned raw even for flattened village tiles.
 */
export function getTerrainAt(seed: number, x: number, y: number): TerrainTile {
  const elevation = getElevationAt(seed, x, y);
  const moisture = getMoistureAt(seed, x, y);

  let biome: Biome;
  if (isNearVillage(x, y)) {
    biome = "plains";
  } else if (elevation < 0.32) {
    biome = "water";
  } else if (elevation > 0.68) {
    biome = "hills";
  } else if (moisture > 0.55) {
    biome = "forest";
  } else {
    biome = "plains";
  }

  return { biome, elevation, moisture };
}

/**
 * Convenience wrapper returning only the derived biome for (seed, x, y).
 * The biome is a pure function of the seed and coordinates — no global state.
 */
export function getBiomeAt(seed: number, x: number, y: number): Biome {
  return getTerrainAt(seed, x, y).biome;
}

/**
 * Tallies biome counts over a rectangular region starting at (0, 0).
 * All four keys are always present (zero when absent) so callers can rely on
 * a total record shape. Non-positive dimensions yield all zeros.
 */
export function countBiomes(
  seed: number,
  width: number,
  height: number,
): Record<Biome, number> {
  const counts: Record<Biome, number> = {
    water: 0,
    plains: 0,
    forest: 0,
    hills: 0,
  };
  if (width <= 0 || height <= 0) {
    return counts;
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      counts[getBiomeAt(seed, x, y)]++;
    }
  }
  return counts;
}
