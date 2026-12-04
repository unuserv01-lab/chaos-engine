/**
 * E5 trajectory golden test (Tahap E, Chaos Engine).
 *
 * Pins the simulation trajectory end to end so the beliefs refactor (full
 * event-ledger scans replaced by an incremental index) cannot silently
 * change behaviour: same seed + same steps must produce the same event
 * stream, byte for byte.
 *
 * GOLDEN VALUE — captured from the PRE-REFACTOR code (tag tahap-d, HEAD
 * e0085bf) on 2026-12-04, before any beliefs.ts change: seed 731942,
 * 200 days, no player actions, sha256 over JSON.stringify(world.events).
 * That run had 490 events, day 201, 139 NPCs alive. If this test fails,
 * the refactor changed the trajectory and must be reverted, not re-pinned.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createWorld } from "../src/world/generator/createWorld";
import { SimulationEngine } from "../src/simulation/engine";
import type { WorldState } from "../src/core/types";

/** Pre-refactor golden event-stream hash (seed 731942, 200 days, no player actions). */
const GOLDEN_EVENT_STREAM_HASH_200D =
  "dd3b74f9ba87d9e005f4a141139e272874379918688055aafad040c4068c3146";

/** Step a fresh world `days` times with no player actions and return it. */
function runDays(seed: number, days: number): WorldState {
  const world = createWorld(seed);
  const engine = new SimulationEngine(world);
  for (let i = 0; i < days; i++) engine.stepDay();
  return world;
}

/** SHA-256 over the full serialised event stream (id, day, type, actor, location, data, consequences). */
function eventStreamHash(world: WorldState): string {
  return createHash("sha256").update(JSON.stringify(world.events)).digest("hex");
}

describe("e5 trajectory — golden event stream", () => {
  it("seed 731942, 200 days, no player actions: event stream hash matches the pre-refactor golden", () => {
    const world = runDays(731942, 200);
    expect(world.day).toBe(201);
    expect(world.events.length).toBe(490);
    expect(world.npcs.filter((n) => n.alive).length).toBe(139);
    expect(eventStreamHash(world)).toBe(GOLDEN_EVENT_STREAM_HASH_200D);
  });

  it("two identical 200-day runs produce byte-identical event streams (no cache cross-talk between ledgers)", () => {
    const a = runDays(731942, 200);
    const b = runDays(731942, 200);
    expect(a.events).toEqual(b.events);
    expect(eventStreamHash(a)).toBe(eventStreamHash(b));
    expect(eventStreamHash(a)).toBe(GOLDEN_EVENT_STREAM_HASH_200D);
  });
});
