import { getBiomeAt } from "../terrain/biomes";
import type { Biome } from "../terrain/biomes";

/**
 * Number of tiles along one side of a square chunk.
 */
export const CHUNK_SIZE = 8;

/**
 * Coordinates of a chunk in chunk-space.
 */
export interface ChunkCoord {
  cx: number;
  cy: number;
}

/**
 * Inclusive tile bounds of a chunk, clamped to the map.
 */
export interface ChunkBounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Aggregated biome counts and metadata for a single chunk.
 */
export interface ChunkSummary {
  chunk: ChunkCoord;
  bounds: ChunkBounds;
  biomes: Record<Biome, number>;
  tileCount: number;
}

/**
 * Returns true iff (x, y) is an integer tile inside the map.
 */
export function isValidTile(
  x: number,
  y: number,
  mapWidth: number,
  mapHeight: number,
): boolean {
  return (
    Number.isInteger(x) &&
    Number.isInteger(y) &&
    x >= 0 &&
    y >= 0 &&
    x < mapWidth &&
    y < mapHeight
  );
}

/**
 * Returns the chunk coordinate containing tile (x, y). Does not clamp.
 */
export function getChunkCoord(x: number, y: number): ChunkCoord {
  return {
    cx: Math.floor(x / CHUNK_SIZE),
    cy: Math.floor(y / CHUNK_SIZE),
  };
}

/**
 * Returns the total number of chunks needed to cover the map.
 */
export function getChunkCount(mapWidth: number, mapHeight: number): number {
  return (
    Math.ceil(mapWidth / CHUNK_SIZE) * Math.ceil(mapHeight / CHUNK_SIZE)
  );
}

/**
 * Returns the inclusive, map-clamped tile bounds of chunk (cx, cy).
 */
export function getChunkBounds(
  cx: number,
  cy: number,
  mapWidth: number,
  mapHeight: number,
): ChunkBounds {
  const x0 = cx * CHUNK_SIZE;
  const y0 = cy * CHUNK_SIZE;
  const x1 = Math.min(x0 + CHUNK_SIZE - 1, mapWidth - 1);
  const y1 = Math.min(y0 + CHUNK_SIZE - 1, mapHeight - 1);
  return { x0, y0, x1, y1 };
}

/**
 * Returns all tiles inside the given chunk in row-major order.
 */
export function getTilesInChunk(
  cx: number,
  cy: number,
  mapWidth: number,
  mapHeight: number,
): Array<{ x: number; y: number }> {
  const bounds = getChunkBounds(cx, cy, mapWidth, mapHeight);
  const tiles: Array<{ x: number; y: number }> = [];
  if (bounds.x1 < bounds.x0 || bounds.y1 < bounds.y0) {
    return tiles;
  }
  for (let y = bounds.y0; y <= bounds.y1; y++) {
    for (let x = bounds.x0; x <= bounds.x1; x++) {
      tiles.push({ x, y });
    }
  }
  return tiles;
}

/**
 * Builds a biome-count summary for the given chunk.
 */
export function queryChunk(
  seed: number,
  cx: number,
  cy: number,
  mapWidth: number,
  mapHeight: number,
): ChunkSummary {
  const bounds = getChunkBounds(cx, cy, mapWidth, mapHeight);
  const tiles = getTilesInChunk(cx, cy, mapWidth, mapHeight);
  const biomes: Record<Biome, number> = {
    water: 0,
    plains: 0,
    forest: 0,
    hills: 0,
  };
  for (const tile of tiles) {
    const biome = getBiomeAt(seed, tile.x, tile.y);
    biomes[biome] = (biomes[biome] ?? 0) + 1;
  }
  return {
    chunk: { cx, cy },
    bounds,
    biomes,
    tileCount: tiles.length,
  };
}

/**
 * Returns chunk coordinates within Chebyshev radius of (cx, cy),
 * restricted to chunks that intersect the map, in row-major order.
 */
export function getChunksInRadius(
  cx: number,
  cy: number,
  radius: number,
  mapWidth: number,
  mapHeight: number,
): ChunkCoord[] {
  const r = Math.max(0, Math.floor(radius));
  const maxCx = Math.ceil(mapWidth / CHUNK_SIZE) - 1;
  const maxCy = Math.ceil(mapHeight / CHUNK_SIZE) - 1;
  const result: ChunkCoord[] = [];
  const startCx = Math.max(0, cx - r);
  const endCx = Math.min(maxCx, cx + r);
  const startCy = Math.max(0, cy - r);
  const endCy = Math.min(maxCy, cy + r);
  for (let dcy = startCy; dcy <= endCy; dcy++) {
    for (let dcx = startCx; dcx <= endCx; dcx++) {
      result.push({ cx: dcx, cy: dcy });
    }
  }
  return result;
}
