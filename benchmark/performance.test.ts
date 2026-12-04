/**
 * CHAOS ENGINE — performance benchmark (Agent 07, QA).
 *
 * What this tests and why it matters:
 * - The simulation must stay fast enough that 1,000 days is cheap on a
 *   shared VM (the P0 target is 100 NPCs; Phase D later scales to 10,000
 *   days and LOD). The time bounds here are deliberately LOOSE sanity
 *   bounds — the real deliverable is the measured table, written to
 *   `benchmark/results/latest.md` + `latest.json` for the report.
 * - Invariants that must hold at every scale: day counter advances exactly
 *   one per step, the append-only event ledger never exceeds its 5,000 cap,
 *   and every village stock stays finite and non-negative.
 *
 * NOTE: this file intentionally does NOT assert population survival — the
 * economy tests (`tests/economy.test.ts`) own that question, and the
 * benchmark trajectory samples are the evidence for it.
 */
import { describe, expect, it } from "vitest";
import { runBenchmark } from "./performance";

describe("CHAOS ENGINE benchmark", () => {
  it("runs 100 / 500 / 1,000 days, stays within loose bounds, records results", () => {
    const results = runBenchmark();

    expect(results).toHaveLength(3);
    for (const r of results) {
      // One step advances exactly one game day (world starts at day 1).
      expect(r.finalDay).toBe(1 + r.days);
      // Append-only ledger is capped at 5,000 (FROZEN_CONTRACTS.md §5).
      expect(r.totalEvents).toBeLessThanOrEqual(5000);
      // Every stock stays finite and non-negative at every scale.
      for (const value of Object.values(r.stocks)) {
        expect(Number.isFinite(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(0);
      }
      // Loose sanity bound only (shared VM is noisy): 1s/day would already
      // mean 1,000 days takes ~17 minutes. Real numbers are in results/.
      expect(r.msPerDay).toBeLessThan(1000);
    }
  }, 120000);
});
