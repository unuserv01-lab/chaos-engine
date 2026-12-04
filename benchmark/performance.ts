/**
 * CHAOS ENGINE — simulation benchmark harness (Agent 07, QA).
 *
 * Purpose: measure wall-clock cost per simulated day and heap growth for
 * 100 / 500 / 1,000 game days, and record the population / stock trajectory
 * so balance problems (e.g. resource collapse) are visible as data, not
 * opinion. 10,000 days is intentionally NOT run here — that is Phase D,
 * after integration (see FROZEN_CONTRACTS.md §6 and MUSE_COMMAND.md Phase D).
 *
 * This file is a plain module (no vitest import) so it can be reused by any
 * runner. `benchmark/performance.test.ts` is the vitest entry point that
 * calls `runBenchmark()` and asserts the loose invariants.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createWorld } from "../src/world/generator/createWorld";
import { SimulationEngine } from "../src/simulation/engine";
import type { Resource, WorldState } from "../src/core/types";

export interface DaySample {
  day: number;
  alive: number;
  food: number;
  water: number;
  gold: number;
}

export interface BenchmarkResult {
  seed: number;
  days: number;
  totalMs: number;
  msPerDay: number;
  heapBeforeMB: number;
  heapAfterMB: number;
  heapDeltaMB: number;
  finalDay: number;
  alive: number;
  totalEvents: number;
  /** Summed across all villages. */
  stocks: Record<Resource, number>;
  /** Trajectory samples (initial state + every `sampleEvery` days). */
  samples: DaySample[];
}

const RESOURCES: Resource[] = ["food", "wood", "stone", "iron", "water", "gold", "tools", "medicine"];

function totalStock(world: WorldState, resource: Resource): number {
  return world.villages.reduce((sum, village) => sum + village.stock[resource], 0);
}

function sample(world: WorldState): DaySample {
  return {
    day: world.day,
    alive: world.npcs.filter((npc) => npc.alive).length,
    food: totalStock(world, "food"),
    water: totalStock(world, "water"),
    gold: totalStock(world, "gold"),
  };
}

function heapMB(): number {
  return process.memoryUsage().heapUsed / (1024 * 1024);
}

/** Run `days` simulation steps from `seed` and measure cost + trajectory. */
export function runDays(seed: number, days: number, sampleEvery = 100): BenchmarkResult {
  const world = createWorld(seed);
  const engine = new SimulationEngine(world);
  const samples: DaySample[] = [sample(world)];

  const heapBeforeMB = heapMB();
  const t0 = performance.now();
  for (let i = 0; i < days; i += 1) {
    engine.stepDay();
    if ((i + 1) % sampleEvery === 0 || i === days - 1) samples.push(sample(world));
  }
  const totalMs = performance.now() - t0;
  const heapAfterMB = heapMB();

  const stocks = {} as Record<Resource, number>;
  for (const resource of RESOURCES) stocks[resource] = totalStock(world, resource);

  return {
    seed,
    days,
    totalMs,
    msPerDay: totalMs / days,
    heapBeforeMB,
    heapAfterMB,
    heapDeltaMB: heapAfterMB - heapBeforeMB,
    finalDay: world.day,
    alive: world.npcs.filter((npc) => npc.alive).length,
    totalEvents: world.events.length,
    stocks,
    samples,
  };
}

function toMarkdown(results: BenchmarkResult[]): string {
  const lines: string[] = [
    "# CHAOS ENGINE — benchmark results",
    "",
    `Generated: ${new Date().toISOString()} (seed 731942, 100 NPCs, 2 villages)`,
    "",
    "| Days | Total ms | ms/day | Heap Δ MB | Alive at end | Events | Food | Water | Gold |",
    "|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
  ];
  for (const r of results) {
    lines.push(
      `| ${r.days} | ${r.totalMs.toFixed(1)} | ${r.msPerDay.toFixed(3)} | ${r.heapDeltaMB.toFixed(2)} | ${r.alive} | ${r.totalEvents} | ${r.stocks.food} | ${r.stocks.water} | ${r.stocks.gold} |`,
    );
  }
  lines.push("", "## Trajectory (alive / food / water / gold per sample)", "");
  for (const r of results) {
    lines.push(`### ${r.days} days`);
    lines.push("| Day | Alive | Food | Water | Gold |");
    lines.push("|---:|---:|---:|---:|---:|");
    for (const s of r.samples) {
      lines.push(`| ${s.day} | ${s.alive} | ${s.food} | ${s.water} | ${s.gold} |`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

/**
 * Run the standard benchmark (100 / 500 / 1,000 days), print a table,
 * and write `benchmark/results/latest.json` + `latest.md`. Returns results.
 */
export function runBenchmark(dayCounts: number[] = [100, 500, 1000], seed = 731942): BenchmarkResult[] {
  // Sample every 10 days so the collapse trajectory (if any) is visible.
  const results = dayCounts.map((days) => runDays(seed, days, 10));

  const table = results
    .map(
      (r) =>
        `${String(r.days).padStart(5)} days | ${r.totalMs.toFixed(1).padStart(9)} ms total | ` +
        `${r.msPerDay.toFixed(3)} ms/day | heap Δ ${r.heapDeltaMB.toFixed(2)} MB | ` +
        `alive ${r.alive}/100 | events ${r.totalEvents}`,
    )
    .join("\n");
  console.log(`\nCHAOS ENGINE benchmark (seed ${seed}):\n${table}\n`);

  const dir = join(dirname(fileURLToPath(import.meta.url)), "results");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "latest.json"), `${JSON.stringify(results, null, 2)}\n`);
  writeFileSync(join(dir, "latest.md"), `${toMarkdown(results)}\n`);
  return results;
}
