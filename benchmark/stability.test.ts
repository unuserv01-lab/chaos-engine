/**
 * CHAOS ENGINE — P2.1 stability benchmark entry point (Agent 07, QA).
 *
 * Runs the full matrix (every scenario x every seed x 10,000 days) and
 * writes `benchmark/results/<basename>.json` + `<basename>.md`.
 *
 * Basename/label come from env so the SAME file can produce the P1
 * reproduction run (on P1 code) and the final P2.1 run (on integrated code):
 *   P21_OUT_BASENAME=p21-p1-reproduction P21_CODE_LABEL="P1 (tag p1)" npx vitest run benchmark/stability.test.ts
 *
 * THESE TESTS DO NOT ASSERT ACCEPTANCE CRITERIA. The numbers are the
 * deliverable; whether P2.1 passes is evaluated with evidence in
 * docs/QA/p21-verification-report.md. Only structural sanity is asserted
 * here (samples exist, stocks never negative, runs recorded). This is
 * deliberate: a benchmark must report what the world actually does, never
 * be tuned to go green (FROZEN_CONTRACTS.md §10.7).
 */
import { describe, expect, it } from "vitest";
import { VILLAGE_BIRTH_CAP } from "../src/simulation/lifecycle/lifecycle";
import {
  P21_SEEDS,
  SCENARIOS,
  runStabilityMatrix,
  runStabilityScenario,
} from "./stability";

describe("P2.1 stability benchmark", () => {
  it(
    "runs the full matrix (scenarios x seeds x 10,000 days) and writes results",
    () => {
      const basename = process.env.P21_OUT_BASENAME ?? "p21-stability";
      const codeLabel = process.env.P21_CODE_LABEL ?? "P2.1";
      const report = runStabilityMatrix(P21_SEEDS, SCENARIOS, 10000, basename, codeLabel);

      expect(report.results).toHaveLength(P21_SEEDS.length * SCENARIOS.length);
      for (const r of report.results) {
        // Structural sanity only — never acceptance criteria.
        expect(r.samples.length).toBeGreaterThan(0);
        expect(r.finalAlive).toBeGreaterThanOrEqual(0);
        expect(r.finalFood).toBeGreaterThanOrEqual(0);
        expect(r.minFood).toBeGreaterThanOrEqual(0);
        for (const s of r.samples) {
          expect(s.food).toBeGreaterThanOrEqual(0);
          expect(s.alive).toBeGreaterThanOrEqual(0);
          // Structural max is 2 villages x the birth cap (70/village):
          // births (B2, Wave 1) made the old P1 max of 100 obsolete — a
          // healthy run ends with both villages at cap (alive 140).
          // Bound is derived from the frozen cap, not from observed data.
          expect(s.alive).toBeLessThanOrEqual(2 * VILLAGE_BIRTH_CAP);
          expect(s.deathsInWindow).toBeGreaterThanOrEqual(0);
        }
        if (r.extinctDay >= 0) {
          expect(r.endedEarlyAtExtinction).toBe(true);
          expect(r.finalAlive).toBe(0);
        } else {
          expect(r.endedEarlyAtExtinction).toBe(false);
        }
      }
    },
    600_000,
  );

  it(
    "harness is deterministic: same scenario+seed twice gives identical results",
    () => {
      const a = runStabilityScenario("peaceful", 731942, 10000);
      const b = runStabilityScenario("peaceful", 731942, 10000);
      // Exclude wall-clock timing from the comparison.
      expect({ ...b, totalMs: a.totalMs, msPerDay: a.msPerDay }).toEqual(a);
    },
    300_000,
  );
});
