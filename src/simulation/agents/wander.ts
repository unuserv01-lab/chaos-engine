import type { Village, WorldState } from "../../core/types";
import type { SeededRandom } from "../../core/seed";
import { getBiomeAt } from "../../world/terrain/biomes";

/**
 * NPC wander simulation.
 *
 * Each living NPC has a home village. Wandering has two modes:
 *
 * 1. AT HOME — when the NPC's Chebyshev distance to its village centre is
 *    within WANDER_RADIUS, the NPC wanders as before: with probability
 *    WANDER_CHANCE per day it attempts to step to a random neighbouring tile
 *    that stays within the radius, is in bounds, and is not water.
 *
 * 2. ASTRAY — when the NPC is further than WANDER_RADIUS from its village
 *    centre, it walks home: every day it takes one step that strictly reduces
 *    its Chebyshev distance to the centre, onto a non-water tile. This exists
 *    because createWorld scatters spawns up to Chebyshev distance 5 from the
 *    centre (village.x + rng.int(-5, 5)); the old single-mode wander only
 *    accepted targets within radius 3, so an NPC spawning at distance 4-5
 *    could never legally move and stayed stranded forever. Astray NPCs reach
 *    the home range within at most 2 days and then wander normally, so the
 *    steady state keeps everyone within WANDER_RADIUS.
 *
 * Determinism: only the world SeededRandom is used, and draws happen in fixed
 * NPC array order. An astray NPC consumes exactly 1 draw per day; an at-home
 * NPC consumes 1 draw for the chance roll plus 0-WANDER_MAX_ATTEMPTS draws
 * when it does wander. Same seed plus same steps therefore yields the same
 * positions. NPCs may share tiles — villages are crowded by design.
 */

export const WANDER_CHANCE = 0.3;
export const WANDER_RADIUS = 3;
export const WANDER_MAX_ATTEMPTS = 4;

/** The eight neighbour offsets, in fixed order. */
const NEIGHBOUR_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [-1, 0],
  [1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
];

function chebyshev(ax: number, ay: number, bx: number, by: number): number {
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by));
}

/**
 * A wander target is valid when it is in bounds, within WANDER_RADIUS
 * (Chebyshev) of the village centre, and not water.
 */
export function isWanderTargetValid(
  world: WorldState,
  village: Village,
  x: number,
  y: number,
): boolean {
  if (x < 0 || y < 0 || x >= world.mapWidth || y >= world.mapHeight) {
    return false;
  }
  if (chebyshev(x, y, village.x, village.y) > WANDER_RADIUS) {
    return false;
  }
  if (getBiomeAt(world.seed, x, y) === "water") {
    return false;
  }
  return true;
}

/**
 * Advance every living NPC's wander behaviour by one day, in array order.
 * The optional excludeNpcId skips one NPC entirely (no rng draws for it).
 */
export function wanderNPCs(
  world: WorldState,
  rng: SeededRandom,
  excludeNpcId?: string,
): void {
  for (const npc of world.npcs) {
    if (!npc.alive) continue;
    if (excludeNpcId !== undefined && npc.id === excludeNpcId) continue;

    const village = world.villages.find((v) => v.id === npc.villageId);
    if (village === undefined) continue;

    const d = chebyshev(npc.x, npc.y, village.x, village.y);

    if (d > WANDER_RADIUS) {
      // Astray: walk home, one strictly-closer step per day.
      const homeward: Array<readonly [number, number]> = [];
      for (const offset of NEIGHBOUR_OFFSETS) {
        const dx = offset[0];
        const dy = offset[1];
        const nd = chebyshev(npc.x + dx, npc.y + dy, village.x, village.y);
        if (nd < d) {
          homeward.push(offset);
        }
      }
      if (homeward.length === 0) {
        // Impossible while d > 0, but stay put defensively.
        continue;
      }
      const r = rng.next();
      const start = Math.floor(r * homeward.length);
      for (let i = 0; i < homeward.length; i++) {
        const offset = homeward[(start + i) % homeward.length];
        const tx = npc.x + offset[0];
        const ty = npc.y + offset[1];
        // Homeward targets are always in bounds (centre is in bounds and we
        // step toward it), so only the water check remains.
        if (getBiomeAt(world.seed, tx, ty) !== "water") {
          npc.x = tx;
          npc.y = ty;
          break;
        }
      }
      // If every homeward tile is water, the NPC stays and retries tomorrow.
      continue;
    }

    // At home: chance-gated random wander within the home range.
    const chanceRoll = rng.next();
    if (chanceRoll >= WANDER_CHANCE) continue;

    for (let attempt = 0; attempt < WANDER_MAX_ATTEMPTS; attempt++) {
      const pick = rng.next();
      const offset = NEIGHBOUR_OFFSETS[Math.floor(pick * 8)];
      const cx = npc.x + offset[0];
      const cy = npc.y + offset[1];
      if (isWanderTargetValid(world, village, cx, cy)) {
        npc.x = cx;
        npc.y = cy;
        break;
      }
    }
  }
}