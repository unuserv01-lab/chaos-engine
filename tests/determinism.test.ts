/**
 * CHAOS ENGINE — deep determinism tests (Agent 07, QA — INDEPENDENT).
 *
 * Why this matters: the whole game promise ("same seed + same steps =
 * identical world", GDD design principle) rests on determinism. The P0 test
 * only checked ONE day. These tests attack determinism harder: 30 days,
 * 400 days (past the first deaths, ~day 331), engine re-instantiation
 * mid-run, and JSON save/load round-trips followed by continued play.
 *
 * NOTE on the moving ground: Agents 02/03 rewrote agentSystem.ts and
 * economySystem.ts during this session (14:31–14:32 UTC, 2 Dec). These tests
 * were written against the CURRENT code as read at 14:37 UTC and pin the
 * BEHAVIOUR (same seed + same steps = identical state), not the internals
 * of any one agent's module — so they stay valid when an agent refactors,
 * and fail loudly only if determinism itself breaks. (One historical note:
 * an early version also asserted deaths by day 400 — the 2 Dec economy
 * rebalance removed starvation deaths entirely, so that check is gone.)
 */
import { describe, expect, it } from "vitest";
import { createWorld } from "../src/world/generator/createWorld";
import { SimulationEngine } from "../src/simulation/engine";
import type { WorldState } from "../src/core/types";

/** Step a fresh world `days` times and return it. */
function runDays(seed: number, days: number): WorldState {
  const world = createWorld(seed);
  const engine = new SimulationEngine(world);
  for (let i = 0; i < days; i++) engine.stepDay();
  return world;
}

describe("determinism — deep", () => {
  it("same seed + 30 steps = identical state (deeper than the P0 1-day check)", () => {
    const a = runDays(731942, 30);
    const b = runDays(731942, 30);
    expect(a).toEqual(b);
    expect(a.day).toBe(31);
    expect(a.tick).toBe(30);
  });

  it("same seed + 400 steps = identical state (long-run determinism)", () => {
    const a = runDays(731942, 400);
    const b = runDays(731942, 400);
    expect(a).toEqual(b);
    // Sanity: the run really advanced and produced history. Tahap B
    // (lifecycle): old-age deaths begin ~day 241 (oldest NPCs start at 68,
    // +1 age per 120 days, hazard from 70), and births can add NPCs — so
    // the population is no longer pinned at exactly 100. The determinism
    // property itself is the toEqual above; this just bounds the drift.
    expect(a.day).toBe(401);
    expect(a.tick).toBe(400);
    expect(a.events.length).toBeGreaterThan(0);
    const alive400 = a.npcs.filter((n) => n.alive).length;
    expect(alive400).toBeGreaterThanOrEqual(80);
    expect(alive400).toBeLessThanOrEqual(140);
  });

  it("different seeds produce different worlds", () => {
    expect(createWorld(1)).not.toEqual(createWorld(2));
    expect(runDays(11, 10)).not.toEqual(runDays(12, 10));
  });

  it("seed 0: generation collides with seed 1 (SeededRandom coerces 0 to 1), but the recorded seed — and therefore the engine stream — differs", () => {
    // SeededRandom: `seed >>> 0 || 1`, so createWorld(0) generates the same
    // NPCs/villages as createWorld(1). BUT WorldState.seed stores the raw
    // seed, and the engine re-seeds from (seed + day*17) — so the two runs
    // diverge from day 1. A world that claims seed 0 behaves in generation
    // like seed 1 and in the engine like seed 0. Documented, not fixed.
    const a = createWorld(0);
    const b = createWorld(1);
    expect(a.npcs).toEqual(b.npcs);
    expect(a.villages).toEqual(b.villages);
    expect(a.factions).toEqual(b.factions);
    expect(a.seed).toBe(0);
    expect(b.seed).toBe(1);
    expect(runDays(0, 5)).not.toEqual(runDays(1, 5));
  });

  it("negative seeds work and are deterministic", () => {
    expect(() => createWorld(-7)).not.toThrow();
    expect(runDays(-7, 10)).toEqual(runDays(-7, 10));
    expect(runDays(-7, 10)).not.toEqual(runDays(7, 10));
  });

  it("re-instantiating the engine mid-run continues identically (load path)", () => {
    // main.ts builds a FRESH engine on load. The engine re-seeds its RNG
    // from (seed, day) on construction, so a fresh engine at day N must
    // behave exactly like the original engine reaching day N.
    const a = runDays(731942, 30);

    const b = createWorld(731942);
    const engineB1 = new SimulationEngine(b);
    for (let i = 0; i < 15; i++) engineB1.stepDay();
    expect(b.day).toBe(16);
    const engineB2 = new SimulationEngine(b); // <-- fresh engine, as on load
    for (let i = 0; i < 15; i++) engineB2.stepDay();

    expect(b).toEqual(a);
  });

  it("JSON save/load round-trip at day 10, then 10 more days, stays identical", () => {
    const control = runDays(731942, 20);

    const world = runDays(731942, 10);
    const restored = JSON.parse(JSON.stringify(world)) as WorldState;
    expect(restored).toEqual(world); // the snapshot itself is exact
    expect(restored.nextEventNumber).toBe(world.nextEventNumber);

    const engine = new SimulationEngine(restored);
    for (let i = 0; i < 10; i++) engine.stepDay();
    expect(restored).toEqual(control);
  });

  it("event sequence (id, day, type, actor, location) is identical across runs", () => {
    // 100 days, not 30: the first events only appear once a stock crosses
    // its cap in the economy phase (measured: 26 RESOURCE_SURPLUS by day
    // 101, 0 events at day 61 — agent-phase production can push food to
    // the cap without tripping the economy's edge detector; see OBS-08).
    const a = runDays(731942, 100);
    const b = runDays(731942, 100);
    const sig = (w: WorldState) =>
      w.events.map((e) => `${e.id}|${e.day}|${e.type}|${e.actorId ?? ""}|${e.locationId ?? ""}`);
    expect(sig(a)).toEqual(sig(b));
    expect(a.events.length).toBeGreaterThan(0);
  });
});
