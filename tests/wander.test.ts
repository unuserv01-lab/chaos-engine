import { describe, it, expect } from "vitest";
import { createWorld } from "../src/world/generator/createWorld";
import { getBiomeAt } from "../src/world/terrain/biomes";
import { simulateAgents } from "../src/simulation/agents/agentSystem";
import { SeededRandom } from "../src/core/seed";
import {
  isWanderTargetValid,
  wanderNPCs,
  WANDER_CHANCE,
  WANDER_RADIUS,
  WANDER_MAX_ATTEMPTS,
} from "../src/simulation/agents/wander";
import type { WorldState, Village, NPC } from "../src/core/types";

const SEED = 731942;
const MAP_W = 64;
const MAP_H = 64;

function chebyshev(ax: number, ay: number, bx: number, by: number): number {
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by));
}

function findVillage(world: WorldState, id: string): Village {
  const v = world.villages.find((village) => village.id === id);
  if (!v) throw new Error(`village ${id} not found`);
  return v;
}

function findNpc(world: WorldState, id: string): NPC {
  const n = world.npcs.find((npc) => npc.id === id);
  if (!n) throw new Error(`npc ${id} not found`);
  return n;
}

function isWithinAnyVillage(world: WorldState, x: number, y: number, radius: number): boolean {
  return world.villages.some((v) => chebyshev(x, y, v.x, v.y) <= radius);
}

describe("wander — target validity", () => {
  it("village centre itself is valid", () => {
    const world = createWorld(SEED);
    const ashford = findVillage(world, "village_01");
    expect(isWanderTargetValid(world, ashford, ashford.x, ashford.y)).toBe(true);
  });

  it("distance exactly 3 is valid, distance 4 is invalid", () => {
    const world = createWorld(SEED);
    const ashford = findVillage(world, "village_01");
    const cx = ashford.x;
    const cy = ashford.y;
    expect(chebyshev(cx + 3, cy, cx, cy)).toBe(3);
    expect(isWanderTargetValid(world, ashford, cx + 3, cy)).toBe(true);
    expect(chebyshev(cx + 4, cy, cx, cy)).toBe(4);
    expect(isWanderTargetValid(world, ashford, cx + 4, cy)).toBe(false);
  });

  it("out of bounds is invalid", () => {
    const world = createWorld(SEED);
    const ashford = findVillage(world, "village_01");
    expect(world.mapWidth).toBe(MAP_W);
    expect(world.mapHeight).toBe(MAP_H);
    expect(isWanderTargetValid(world, ashford, -1, ashford.y)).toBe(false);
    expect(isWanderTargetValid(world, ashford, ashford.x, -1)).toBe(false);
    expect(isWanderTargetValid(world, ashford, MAP_W, ashford.y)).toBe(false);
    expect(isWanderTargetValid(world, ashford, ashford.x, MAP_H)).toBe(false);
  });

  it("water is invalid", () => {
    const world = createWorld(SEED);
    const ashford = findVillage(world, "village_01");
    let found = false;
    let wx = -1;
    let wy = -1;
    for (let y = 0; y < MAP_H && !found; y++) {
      for (let x = 0; x < MAP_W && !found; x++) {
        if (getBiomeAt(SEED, x, y) !== "water") continue;
        if (isWithinAnyVillage(world, x, y, WANDER_RADIUS)) continue;
        found = true;
        wx = x;
        wy = y;
      }
    }
    expect(found).toBe(true);
    expect(isWanderTargetValid(world, ashford, wx, wy)).toBe(false);
  });

  it("non-water tile within radius 3 is valid", () => {
    const world = createWorld(SEED);
    const ashford = findVillage(world, "village_01");
    let found = false;
    let tx = -1;
    let ty = -1;
    for (let dy = -3; dy <= 3 && !found; dy++) {
      for (let dx = -3; dx <= 3 && !found; dx++) {
        const dist = chebyshev(dx, dy, 0, 0);
        if (dist < 2 || dist > 3) continue;
        const x = ashford.x + dx;
        const y = ashford.y + dy;
        if (x < 0 || y < 0 || x >= MAP_W || y >= MAP_H) continue;
        if (getBiomeAt(SEED, x, y) === "water") continue;
        found = true;
        tx = x;
        ty = y;
      }
    }
    expect(found).toBe(true);
    expect(isWanderTargetValid(world, ashford, tx, ty)).toBe(true);
  });
});

describe("wander — wanderNPCs", () => {
  it("is deterministic given the same seed", () => {
    const a = createWorld(SEED);
    const b = createWorld(SEED);
    const rngA = new SeededRandom(7);
    const rngB = new SeededRandom(7);
    for (let i = 0; i < 30; i++) {
      wanderNPCs(a, rngA);
      wanderNPCs(b, rngB);
    }
    expect(a.npcs.length).toBe(b.npcs.length);
    for (let i = 0; i < a.npcs.length; i++) {
      expect(a.npcs[i].x).toBe(b.npcs[i].x);
      expect(a.npcs[i].y).toBe(b.npcs[i].y);
    }
  });

  it("moves each NPC by at most one tile per call", () => {
    const world = createWorld(SEED);
    const start = world.npcs.map((n) => ({ x: n.x, y: n.y }));
    wanderNPCs(world, new SeededRandom(1));
    for (let i = 0; i < world.npcs.length; i++) {
      expect(Math.abs(world.npcs[i].x - start[i].x)).toBeLessThanOrEqual(1);
      expect(Math.abs(world.npcs[i].y - start[i].y)).toBeLessThanOrEqual(1);
    }
  });

  it("stays within radius 3, in bounds, never on water", () => {
    const world = createWorld(SEED);
    for (let i = 0; i < 100; i++) {
      wanderNPCs(world, new SeededRandom(i));
      for (const npc of world.npcs) {
        if (!npc.alive) continue;
        const village = world.villages.find((v) => v.id === npc.villageId);
        if (!village) continue;
        // Radius 3 is a steady-state bound: NPCs spawn up to distance 5 and
        // walk home one tile per day, so it only holds after a 2-day warm-up.
        if (i >= 2) {
          expect(chebyshev(npc.x, npc.y, village.x, village.y)).toBeLessThanOrEqual(
            WANDER_RADIUS,
          );
        }
        expect(npc.x).toBeGreaterThanOrEqual(0);
        expect(npc.y).toBeGreaterThanOrEqual(0);
        expect(npc.x).toBeLessThan(MAP_W);
        expect(npc.y).toBeLessThan(MAP_H);
        expect(getBiomeAt(SEED, npc.x, npc.y)).not.toBe("water");
      }
    }
  });

  it("actually moves some NPCs", () => {
    const world = createWorld(SEED);
    const start = world.npcs.map((n) => ({ x: n.x, y: n.y }));
    for (let i = 0; i < 50; i++) {
      wanderNPCs(world, new SeededRandom(i));
    }
    let moved = 0;
    for (let i = 0; i < world.npcs.length; i++) {
      if (world.npcs[i].x !== start[i].x || world.npcs[i].y !== start[i].y) moved++;
    }
    expect(moved).toBeGreaterThanOrEqual(10);
  });

  it("excluded NPC never moves", () => {
    const world = createWorld(SEED);
    const first = world.npcs[0];
    const firstId = first.id;
    const startX = first.x;
    const startY = first.y;
    const othersStart = world.npcs
      .filter((n) => n.id !== firstId)
      .map((n) => ({ id: n.id, x: n.x, y: n.y }));
    for (let i = 0; i < 200; i++) {
      wanderNPCs(world, new SeededRandom(i), firstId);
    }
    const excluded = findNpc(world, firstId);
    expect(excluded.x).toBe(startX);
    expect(excluded.y).toBe(startY);
    let othersMoved = 0;
    for (const o of othersStart) {
      const cur = findNpc(world, o.id);
      if (cur.x !== o.x || cur.y !== o.y) othersMoved++;
    }
    expect(othersMoved).toBeGreaterThanOrEqual(1);
  });

  it("dead NPC never moves", () => {
    const world = createWorld(SEED);
    const npc = world.npcs[0];
    npc.alive = false;
    const startX = npc.x;
    const startY = npc.y;
    for (let i = 0; i < 50; i++) {
      wanderNPCs(world, new SeededRandom(i));
    }
    expect(npc.x).toBe(startX);
    expect(npc.y).toBe(startY);
  });

  it("NPC with unknown village never moves", () => {
    const world = createWorld(SEED);
    const npc = world.npcs[1];
    npc.villageId = "ghost_village";
    const startX = npc.x;
    const startY = npc.y;
    for (let i = 0; i < 50; i++) {
      wanderNPCs(world, new SeededRandom(i));
    }
    expect(npc.x).toBe(startX);
    expect(npc.y).toBe(startY);
  });

  it("constants have documented values", () => {
    expect(WANDER_CHANCE).toBe(0.3);
    expect(WANDER_RADIUS).toBe(3);
    expect(WANDER_MAX_ATTEMPTS).toBe(4);
  });
});

describe("wander — wired into simulateAgents", () => {
  it("simulateAgents wanders NPCs", () => {
    const world = createWorld(SEED);
    const start = world.npcs.map((n) => ({ x: n.x, y: n.y }));
    const rng = new SeededRandom(11);
    for (let i = 0; i < 30; i++) {
      simulateAgents(world, rng, () => {});
    }
    let moved = 0;
    for (let i = 0; i < world.npcs.length; i++) {
      if (world.npcs[i].x !== start[i].x || world.npcs[i].y !== start[i].y) moved++;
    }
    expect(moved).toBeGreaterThanOrEqual(5);
    for (const npc of world.npcs) {
      if (!npc.alive) continue;
      const village = world.villages.find((v) => v.id === npc.villageId);
      if (!village) continue;
      expect(chebyshev(npc.x, npc.y, village.x, village.y)).toBeLessThanOrEqual(
        WANDER_RADIUS,
      );
      expect(npc.x).toBeGreaterThanOrEqual(0);
      expect(npc.y).toBeGreaterThanOrEqual(0);
      expect(npc.x).toBeLessThan(MAP_W);
      expect(npc.y).toBeLessThan(MAP_H);
      expect(getBiomeAt(SEED, npc.x, npc.y)).not.toBe("water");
    }
  });

  it("simulateAgents respects excludeNpcId", () => {
    const world = createWorld(SEED);
    const first = world.npcs[0];
    const firstId = first.id;
    const startX = first.x;
    const startY = first.y;
    const othersStart = world.npcs
      .filter((n) => n.id !== firstId)
      .map((n) => ({ id: n.id, x: n.x, y: n.y }));
    const rng = new SeededRandom(11);
    for (let i = 0; i < 30; i++) {
      simulateAgents(world, rng, () => {}, { excludeNpcId: firstId });
    }
    const excluded = findNpc(world, firstId);
    expect(excluded.x).toBe(startX);
    expect(excluded.y).toBe(startY);
    let othersMoved = 0;
    for (const o of othersStart) {
      const cur = findNpc(world, o.id);
      if (cur.x !== o.x || cur.y !== o.y) othersMoved++;
    }
    expect(othersMoved).toBeGreaterThanOrEqual(1);
  });

  it("simulateAgents without options still wanders (backward compatible)", () => {
    const world = createWorld(SEED);
    const start = world.npcs.map((n) => ({ x: n.x, y: n.y }));
    const rng = new SeededRandom(11);
    for (let i = 0; i < 30; i++) {
      simulateAgents(world, rng, () => {});
    }
    let moved = 0;
    for (let i = 0; i < world.npcs.length; i++) {
      if (world.npcs[i].x !== start[i].x || world.npcs[i].y !== start[i].y) moved++;
    }
    expect(moved).toBeGreaterThanOrEqual(5);
  });
});