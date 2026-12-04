# src/world — World generation, terrain & chunks (Agent 01)

## Design: terrain is a DERIVED layer, not stored state

`WorldState` v1 (`src/core/types.ts`) is FROZEN, so terrain is **not** stored
in it. Instead, the biome of any tile is a pure deterministic function of
`(seed, x, y)`. Any module — renderer, simulation, economy — can query it
with the world seed:

```ts
import { getBiomeAt, getTerrainAt } from "./terrain/biomes";
getBiomeAt(world.seed, 17, 19); // "plains"
getTerrainAt(world.seed, 30, 40); // { biome, elevation, moisture }
```

Same seed + same coordinates = same terrain, forever. No save/load cost,
no desync risk. If a stored terrain field is ever wanted, that is a
`WorldState` v2 proposal for Muse (see report §8).

## Modules

- `terrain/noise.ts` — pure spatial noise: `hash2`, `smoothstep`,
  `valueNoise`, `fbm`. No state, no `Math.random`. Coordinate-hash based
  (NOT `SeededRandom`, which is sequential and wrong for spatial queries).
- `terrain/biomes.ts` — `Biome = water | plains | forest | hills`;
  `getElevationAt` / `getMoistureAt` (fBm); `getTerrainAt` / `getBiomeAt`;
  `countBiomes`. Thresholds: elevation < 0.32 water, > 0.68 hills,
  moisture > 0.55 forest, else plains. Tiles within Chebyshev distance 3
  of a village site (Ashford 17,19; Mossreach 47,43 — frozen P0 coords)
  are forced to plains.
- `chunks/chunks.ts` — `CHUNK_SIZE = 8` (64x64 map = 64 chunks).
  `getChunkCoord`, `getChunkBounds`, `getTilesInChunk`, `queryChunk`
  (biome summary per chunk), `getChunksInRadius`, `isValidTile`,
  `getChunkCount`. All pure; map size passed as parameters.

## Verified facts (seed 731942, 64x64)

Biome mix: water 666, plains 1705, forest 1402, hills 323 (sum 4096).
`countBiomes` full map: ~30 ms. 100x `queryChunk`: ~4 ms.

## Rules

TypeScript strict. No `Math.random`, no Phaser/DOM imports, no hidden
global state. Every public export has a JSDoc comment. Tests:
`tests/world-gen.test.ts` (20 tests).
