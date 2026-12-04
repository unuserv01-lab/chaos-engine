import { describe, it, expect } from 'vitest';
import { hash2, smoothstep, valueNoise, fbm } from '../src/world/terrain/noise';
import {
  getBiomeAt,
  getTerrainAt,
  countBiomes,
  VILLAGE_SITES,
  VILLAGE_FLATTEN_RADIUS,
  type Biome,
} from '../src/world/terrain/biomes';
import {
  CHUNK_SIZE,
  getChunkCoord,
  getChunkCount,
  getChunkBounds,
  getTilesInChunk,
  queryChunk,
  getChunksInRadius,
  isValidTile,
} from '../src/world/chunks/chunks';
import { createWorld } from '../src/world/generator/createWorld';

const SEED = 731942;

describe('terrain noise', () => {
  it('hash2 is in [0,1) and deterministic', () => {
    for (let i = 0; i < 16; i++) {
      const v = hash2(SEED, i, i * 3);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      expect(hash2(SEED, i, i * 3)).toBe(v);
    }
    const probes = [hash2(SEED, 0, 0), hash2(SEED, 1, 0), hash2(SEED, 2, 0)];
    expect(new Set(probes).size).toBeGreaterThan(1);
  });

  it('smoothstep clamps correctly', () => {
    expect(smoothstep(0)).toBe(0);
    expect(smoothstep(1)).toBe(1);
    expect(smoothstep(0.5)).toBe(0.5);
    expect(smoothstep(-2)).toBe(0);
    expect(smoothstep(5)).toBe(1);
  });

  it('valueNoise is in [0,1] and deterministic', () => {
    for (let i = 0; i < 16; i++) {
      const v = valueNoise(SEED, i * 1.7, i * 2.3);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      expect(valueNoise(SEED, i * 1.7, i * 2.3)).toBe(v);
    }
  });

  it('fbm is in [0,1], deterministic, octaves 0 equals 1', () => {
    for (let i = 0; i < 8; i++) {
      const v = fbm(SEED, i * 3.1, i * 1.9, 4);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
      expect(fbm(SEED, i * 3.1, i * 1.9, 4)).toBe(v);
    }
    expect(fbm(SEED, 5.5, 7.25, 0)).toBe(fbm(SEED, 5.5, 7.25, 1));
  });
});

describe('biomes', () => {
  it('getBiomeAt is deterministic', () => {
    for (let i = 0; i < 10; i++) {
      expect(getBiomeAt(SEED, i, i * 2)).toBe(getBiomeAt(SEED, i, i * 2));
    }
  });

  it('getTerrainAt returns elevation and moisture in [0,1]', () => {
    for (let i = 0; i < 20; i++) {
      const t = getTerrainAt(SEED, i, i * 3);
      expect(t.elevation).toBeGreaterThanOrEqual(0);
      expect(t.elevation).toBeLessThanOrEqual(1);
      expect(t.moisture).toBeGreaterThanOrEqual(0);
      expect(t.moisture).toBeLessThanOrEqual(1);
    }
  });

  it('village sites and their flatten radius are plains', () => {
    expect(VILLAGE_SITES).toEqual([
      { x: 17, y: 19 },
      { x: 47, y: 43 },
    ]);
    expect(VILLAGE_FLATTEN_RADIUS).toBe(3);
    for (const site of VILLAGE_SITES) {
      for (let dy = -VILLAGE_FLATTEN_RADIUS; dy <= VILLAGE_FLATTEN_RADIUS; dy++) {
        for (let dx = -VILLAGE_FLATTEN_RADIUS; dx <= VILLAGE_FLATTEN_RADIUS; dx++) {
          expect(getBiomeAt(SEED, site.x + dx, site.y + dy)).toBe('plains');
        }
      }
    }
  });

  it('countBiomes sums to 4096, has all keys, deterministic, all > 0', () => {
    const counts = countBiomes(SEED, 64, 64);
    const keys: Biome[] = ['water', 'hills', 'forest', 'plains'];
    for (const k of keys) {
      expect(counts[k]).toBeGreaterThan(0);
    }
    const sum = keys.reduce((acc, k) => acc + counts[k], 0);
    expect(sum).toBe(4096);
    expect(countBiomes(SEED, 64, 64)).toEqual(counts);
  });

  it('countBiomes with zero width is all zeros', () => {
    const counts = countBiomes(SEED, 0, 64);
    expect(counts.water).toBe(0);
    expect(counts.hills).toBe(0);
    expect(counts.forest).toBe(0);
    expect(counts.plains).toBe(0);
  });
});

describe('chunks', () => {
  it('CHUNK_SIZE and getChunkCount', () => {
    expect(CHUNK_SIZE).toBe(8);
    expect(getChunkCount(64, 64)).toBe(64);
    expect(getChunkCount(60, 60)).toBe(64);
  });

  it('getChunkCoord maps tiles correctly', () => {
    expect(getChunkCoord(17, 19)).toEqual({ cx: 2, cy: 2 });
    expect(getChunkCoord(47, 43)).toEqual({ cx: 5, cy: 5 });
    expect(getChunkCoord(0, 0)).toEqual({ cx: 0, cy: 0 });
    expect(getChunkCoord(63, 63)).toEqual({ cx: 7, cy: 7 });
  });

  it('getChunkBounds clamps to map', () => {
    expect(getChunkBounds(0, 0, 64, 64)).toEqual({ x0: 0, y0: 0, x1: 7, y1: 7 });
    expect(getChunkBounds(7, 7, 64, 64)).toEqual({ x0: 56, y0: 56, x1: 63, y1: 63 });
    expect(getChunkBounds(7, 7, 60, 60)).toEqual({ x0: 56, y0: 56, x1: 59, y1: 59 });
  });

  it('getTilesInChunk enumerates tiles', () => {
    const tiles = getTilesInChunk(0, 0, 64, 64);
    expect(tiles).toHaveLength(64);
    expect(tiles[0]).toEqual({ x: 0, y: 0 });
    expect(tiles[tiles.length - 1]).toEqual({ x: 7, y: 7 });
    expect(getTilesInChunk(8, 8, 64, 64)).toHaveLength(0);
  });

  it('queryChunk reports village-flattened plains', () => {
    const q = queryChunk(SEED, 2, 2, 64, 64);
    expect(q.tileCount).toBe(64);
    const keys: Biome[] = ['water', 'hills', 'forest', 'plains'];
    expect(keys.reduce((acc, k) => acc + q.biomes[k], 0)).toBe(64);
    expect(q.biomes.plains).toBeGreaterThanOrEqual(35);
    const q2 = queryChunk(SEED, 5, 5, 64, 64);
    expect(q2.biomes.plains).toBeGreaterThanOrEqual(28);
  });

  it('getChunksInRadius respects bounds', () => {
    expect(getChunksInRadius(4, 4, 1, 64, 64)).toHaveLength(9);
    expect(getChunksInRadius(0, 0, 1, 64, 64)).toHaveLength(4);
    expect(getChunksInRadius(4, 4, 0, 64, 64)).toHaveLength(1);
  });

  it('isValidTile checks bounds and integer coords', () => {
    expect(isValidTile(0, 0, 64, 64)).toBe(true);
    expect(isValidTile(63, 63, 64, 64)).toBe(true);
    expect(isValidTile(64, 0, 64, 64)).toBe(false);
    expect(isValidTile(-1, 0, 64, 64)).toBe(false);
    expect(isValidTile(0.5, 0, 64, 64)).toBe(false);
  });
});

describe('frozen P0 world facts', () => {
  it('createWorld matches frozen facts', () => {
    const w = createWorld(SEED);
    expect(w.npcs).toHaveLength(100);
    expect(w.villages).toHaveLength(2);
    expect(w.villages[0]).toMatchObject({ name: 'Ashford', x: 17, y: 19 });
    expect(w.villages[1]).toMatchObject({ name: 'Mossreach', x: 47, y: 43 });
    expect(w.factions).toHaveLength(3);
    expect(w.mapWidth).toBe(64);
    expect(w.mapHeight).toBe(64);
    expect(w.day).toBe(1);
  });

  it('createWorld is deterministic', () => {
    expect(JSON.stringify(createWorld(SEED))).toBe(JSON.stringify(createWorld(SEED)));
  });
});

describe('world-gen performance', () => {
  it('countBiomes(731942, 64, 64) under 1000ms', () => {
    const start = Date.now();
    countBiomes(SEED, 64, 64);
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('100 queryChunk calls under 1000ms', () => {
    const start = Date.now();
    for (let i = 0; i < 100; i++) {
      queryChunk(SEED, 3, 3, 64, 64);
    }
    expect(Date.now() - start).toBeLessThan(1000);
  });
});