/**
 * CHAOS ENGINE — P2.1 LIVING WORLD STABILITY harness (Agent 07, QA).
 *
 * Purpose: run the independent P2.1 benchmark — minimum 5 seeds x 10,000
 * days across 5 scenarios (peaceful, low productivity, food-production
 * disruption, different initial population, recovery after crisis) — and
 * record every 100 days: population, food, production, consumption, deaths,
 * NPC action distribution, and events.
 *
 * HARD RULES (FROZEN_CONTRACTS.md §10.5):
 * - Scenarios are implemented at HARNESS level only: they manipulate world
 *   state before/during stepping (reassign professions, wipe stock, kill
 *   NPCs). They NEVER require production-code changes and NEVER edit src/**.
 * - No Math.random anywhere: all scenario manipulation is deterministic
 *   (index-based selection), so the same seed + scenario is reproducible.
 * - This file is a plain module (no vitest import) so any runner can use it.
 *   `benchmark/stability.test.ts` is the vitest entry point.
 * - The numbers are the deliverable. This harness does NOT assert acceptance
 *   criteria as pass/fail — the evaluation lives in the QA report
 *   (docs/QA/p21-verification-report.md). Loose structural sanity checks
 *   only (samples exist, stocks never negative).
 *
 * MEASUREMENT NOTES (read before quoting numbers):
 * - Action distribution is a PRE-STEP DECISION SNAPSHOT: at each 100-day
 *   sample we re-derive every alive NPC's action via the public
 *   `chooseAction(npc, village)` BEFORE stepping the next block of days.
 *   It is the same deterministic function the engine calls, so it is the
 *   decision landscape that drives the coming days' production. A POST-step
 *   snapshot was tried first and REJECTED: after a step, NPCs have just
 *   eaten/drunk, so their needs are at their lowest and the snapshot
 *   systematically overstates WORK (measured on P1: post-step WORK 0.89 vs
 *   pre-step WORK 0.54 on the same day) and hides the social-trap trend.
 * - Expected food production is a MODEL ESTIMATE: WORK-choosing farmers
 *   x 5 x 0.9 + hunters x 3 x 0.9 (PRODUCTION table in agentSystem.ts, 90%
 *   success roll). It is the expected value, not a measurement.
 * - Implied eating = expectedProduction + foraging - demand - decay -
 *   netFlow. It is only meaningful when food is BELOW the cap: at the cap
 *   the economy clamp discards surplus production, which inflates the
 *   implied number. Samples at the cap are flagged `foodAtCap: true`.
 *   P2.1 CORRECTION (Agent 03's flag): the P1 formula omitted storage loss,
 *   so it overcounted eating by the daily food decay (~5-10/day at
 *   equilibrium stocks). Decay is subtracted using `storageLoss("food",
 *   stock)` at sample time — an approximation, since decay varies over the
 *   100-day window as stocks move; stocks sit near equilibrium, so the
 *   approximation is good to ~1/day. The per-sample decay is recorded as
 *   `decayFoodPerDay` so the correction is auditable.
 * - SNAPSHOT BIAS (measured during P2.1 integration, see
 *   tests/stability-qa.test.ts OBS-P21-04b): BOTH pre-step and post-step
 *   snapshots score with needs 7 hunger / 9 thirst points LOWER than
 *   decision time (stepDay increments needs BEFORE choosing), so they
 *   systematically overstate WORK (pre-step mean WORK 0.90 vs TRUE executed
 *   mean 0.60 over 1800 days on integrated P2.1 code). `sampleActionShares`
 *   therefore accepts `{ decisionTime: true }`, which scores clones with
 *   the +7/+9 increments applied — the mix NPCs actually execute. The
 *   harness's own 100-day samples still use the plain pre-step snapshot
 *   (comparability with the P1 reproduction); treat harness WORK shares as
 *   UPPER bounds and use decision-time sampling where a threshold is
 *   asserted (criterion 4).
 * - Event counts per window are accumulated as the run goes (world.events
 *   is capped at 5000 and evicts old entries, so a final count would lie).
 * - A run STOPS EARLY at extinction: once alive hits 0 the world no longer
 *   exists, so further stepping is meaningless. `extinctDay` records when.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createWorld } from "../src/world/generator/createWorld";
import { SimulationEngine } from "../src/simulation/engine";
import type { NPC, Profession, Village, WorldState } from "../src/core/types";
import { chooseAction, type ActionId } from "../src/simulation/agents/utility";
import { dailyDemand } from "../src/simulation/economy/pricing";
import { storageLoss } from "../src/simulation/economy/economySystem";
import { GATHERING_PER_CAPITA } from "../src/simulation/economy/balance";

export type ScenarioId =
  | "peaceful"
  | "low-productivity"
  | "food-disruption"
  | "small-population"
  | "tiny-population"
  | "recovery-after-crisis";

export const SCENARIOS: ScenarioId[] = [
  "peaceful",
  "low-productivity",
  "food-disruption",
  "small-population",
  "tiny-population",
  "recovery-after-crisis",
];

export const P21_SEEDS = [731942, 1234, 99, 42, 7];

const FOOD_PRODUCERS: Partial<Record<Profession, number>> = {
  // Wave 1 rebalance (3 Des 2026): must match agentSystem.ts PRODUCTION.
  farmer: 6,
  hunter: 3,
};
const WORK_SUCCESS = 0.9;
const FOOD_CAP_TOTAL = 600; // 2 villages x 300

export const ACTIONS: ActionId[] = ["EAT", "DRINK", "WORK", "REST", "SOCIALIZE", "AVOID_DANGER"];

export interface ActionShares {
  EAT: number;
  DRINK: number;
  WORK: number;
  REST: number;
  SOCIALIZE: number;
  AVOID_DANGER: number;
  /** Alive NPCs sampled (0 when extinct). */
  sampleSize: number;
}

export interface StabilitySample {
  day: number;
  alive: number;
  deathsInWindow: number;
  food: number;
  foodPerVillage: Record<string, number>;
  water: number;
  gold: number;
  /** Decision snapshot shares (see header note). */
  actions: ActionShares;
  /** Model estimate: expected agent food production/day at this sample. */
  expectedFoodProductionPerDay: number;
  demandFoodPerDay: number;
  foragingFoodPerDay: number;
  /** Food storage loss/day at sample time (P2.1 decay, see header note). */
  decayFoodPerDay: number;
  netFoodFlowPerDay: number;
  /** Consistency check; meaningless when foodAtCap (see header note). */
  impliedEatingPerDay: number;
  foodAtCap: boolean;
  eventsInWindow: number;
  eventsByTypeInWindow: Record<string, number>;
}

export interface ScenarioResult {
  scenario: ScenarioId;
  seed: number;
  days: number;
  totalMs: number;
  msPerDay: number;
  extinctDay: number; // -1 = never extinct in this run
  endedEarlyAtExtinction: boolean;
  finalAlive: number;
  finalFood: number;
  minFood: number;
  maxFood: number;
  samples: StabilitySample[];
  eventTotals: Record<string, number>;
  notes: string[];
}

export interface StabilityReport {
  generatedAt: string;
  codeLabel: string;
  seeds: number[];
  days: number;
  sampleEveryDays: number;
  results: ScenarioResult[];
}

// ---------------------------------------------------------------------------
// Helpers (pure, harness-level)
// ---------------------------------------------------------------------------

function aliveNpcs(world: WorldState): NPC[] {
  return world.npcs.filter((n) => n.alive);
}

function villageOf(world: WorldState, npc: NPC): Village {
  const village = world.villages.find((v) => v.id === npc.villageId);
  if (!village) throw new Error(`harness: NPC ${npc.id} has unknown village ${npc.villageId}`);
  return village;
}

function totalStock(world: WorldState, resource: "food" | "water" | "gold"): number {
  return world.villages.reduce((sum, v) => sum + v.stock[resource], 0);
}

/** Decision snapshot: re-derive every alive NPC's action at this moment.
 *
 * By default this scores with the NPCs' CURRENT needs (pre-step snapshot).
 * With `{ decisionTime: true }` it scores clones whose needs have the
 * stepDay increments applied (+7 hunger, +9 thirst, capped at 100) — the
 * needs NPCs actually have when the engine chooses their action. The plain
 * snapshot systematically overstates WORK (see header note); use
 * decision-time sampling whenever a threshold is asserted on the mix.
 */
export function sampleActionShares(world: WorldState, opts?: { decisionTime?: boolean }): ActionShares {
  const alive = aliveNpcs(world);
  const counts: Record<ActionId, number> = {
    EAT: 0, DRINK: 0, WORK: 0, REST: 0, SOCIALIZE: 0, AVOID_DANGER: 0,
  };
  for (const npc of alive) {
    const scored: NPC = opts?.decisionTime
      ? {
          ...npc,
          needs: {
            ...npc.needs,
            hunger: Math.min(100, npc.needs.hunger + 7),
            thirst: Math.min(100, npc.needs.thirst + 9),
          },
        }
      : npc;
    counts[chooseAction(scored, villageOf(world, npc))] += 1;
  }
  const n = Math.max(1, alive.length);
  return {
    EAT: counts.EAT / n,
    DRINK: counts.DRINK / n,
    WORK: counts.WORK / n,
    REST: counts.REST / n,
    SOCIALIZE: counts.SOCIALIZE / n,
    AVOID_DANGER: counts.AVOID_DANGER / n,
    sampleSize: alive.length,
  };
}

/** Model estimate of agent food production/day from the decision snapshot. */
export function expectedFoodProduction(world: WorldState): number {
  let total = 0;
  for (const npc of aliveNpcs(world)) {
    if (chooseAction(npc, villageOf(world, npc)) !== "WORK") continue;
    const amount = FOOD_PRODUCERS[npc.profession];
    if (amount !== undefined) total += amount * WORK_SUCCESS;
  }
  return total;
}

function foodDemandPerDay(world: WorldState): number {
  let total = 0;
  for (const village of world.villages) {
    const pop = world.npcs.filter((n) => n.alive && n.villageId === village.id).length;
    total += dailyDemand("food", pop);
  }
  return total;
}

function foodForagingPerDay(world: WorldState): number {
  let total = 0;
  for (const village of world.villages) {
    const pop = world.npcs.filter((n) => n.alive && n.villageId === village.id).length;
    total += Math.floor(pop * GATHERING_PER_CAPITA.food);
  }
  return total;
}

// ---------------------------------------------------------------------------
// Scenario manipulation (harness level only — deterministic, index-based)
// ---------------------------------------------------------------------------

interface ScenarioState {
  /** Original professions, for scenarios that temporarily reassign them. */
  savedProfessions: Map<string, Profession>;
  /** Whether the food-disruption outage is currently active. */
  disruptionActive: boolean;
}

function reassignProducersToGuard(world: WorldState, state: ScenarioState, keepPerVillage: { farmers: number; hunters: number }): void {
  for (const village of world.villages) {
    let keptFarmers = 0;
    let keptHunters = 0;
    for (const npc of world.npcs) {
      if (!npc.alive || npc.villageId !== village.id) continue;
      if (npc.profession === "farmer" && keptFarmers < keepPerVillage.farmers) {
        keptFarmers += 1;
        continue;
      }
      if (npc.profession === "hunter" && keptHunters < keepPerVillage.hunters) {
        keptHunters += 1;
        continue;
      }
      if (npc.profession === "farmer" || npc.profession === "hunter") {
        if (!state.savedProfessions.has(npc.id)) state.savedProfessions.set(npc.id, npc.profession);
        npc.profession = "guard";
      }
    }
  }
}

function restoreProfessions(world: WorldState, state: ScenarioState): void {
  for (const npc of world.npcs) {
    const original = state.savedProfessions.get(npc.id);
    if (original !== undefined) npc.profession = original;
  }
  state.savedProfessions.clear();
}

/** Day-1 setup for each scenario. Returns notes describing what was done. */
function setupScenario(world: WorldState, scenario: ScenarioId, state: ScenarioState): string[] {
  const notes: string[] = [];
  switch (scenario) {
    case "peaceful":
      notes.push("No manipulation: plain createWorld(seed), stepped as-is.");
      break;
    case "low-productivity": {
      reassignProducersToGuard(world, state, { farmers: 2, hunters: 1 });
      const farmers = world.npcs.filter((n) => n.alive && n.profession === "farmer").length;
      const hunters = world.npcs.filter((n) => n.alive && n.profession === "hunter").length;
      notes.push(`Low productivity: kept ${farmers} farmers + ${hunters} hunters alive across both villages; all other food producers reassigned to guard (no production).`);
      break;
    }
    case "food-disruption":
      notes.push("Food-production disruption: at day 1000 all farmers/hunters become guards for 200 days (production stops); original professions restored at day 1200.");
      break;
    case "small-population": {
      let killed = 0;
      world.npcs.forEach((npc, i) => {
        if (i % 2 === 1) { npc.alive = false; killed += 1; }
      });
      notes.push(`Small population: ${killed} of 100 NPCs killed at day 1 (every other by index) -> ${100 - killed} alive, 25 per village.`);
      break;
    }
    case "tiny-population": {
      let killed = 0;
      world.npcs.forEach((npc, i) => {
        if (i % 5 !== 0) { npc.alive = false; killed += 1; }
      });
      notes.push(`Tiny population: ${killed} of 100 NPCs killed at day 1 (keep every 5th by index) -> ${100 - killed} alive, 10 per village.`);
      break;
    }
    case "recovery-after-crisis":
      notes.push("Recovery after crisis: at day 500 both villages' food stock is wiped to 0 AND every other farmer is killed permanently. Recovery = food back above 150/village and population stable afterwards.");
      break;
  }
  return notes;
}

/** Mid-run triggers, checked before stepping the day whose world.day is `day`. */
function applyTriggers(world: WorldState, scenario: ScenarioId, state: ScenarioState, day: number): string[] {
  const notes: string[] = [];
  if (scenario === "food-disruption" && day === 1000) {
    reassignProducersToGuard(world, state, { farmers: 0, hunters: 0 });
    state.disruptionActive = true;
    notes.push("Day 1000: food-production outage STARTED (all farmers/hunters -> guard).");
  }
  if (scenario === "food-disruption" && day === 1200) {
    restoreProfessions(world, state);
    state.disruptionActive = false;
    notes.push("Day 1200: food-production outage ENDED (original professions restored).");
  }
  if (scenario === "recovery-after-crisis" && day === 500) {
    for (const village of world.villages) village.stock.food = 0;
    const farmers = world.npcs.filter((n) => n.alive && n.profession === "farmer");
    let killed = 0;
    farmers.forEach((npc, i) => {
      if (i % 2 === 1) { npc.alive = false; killed += 1; }
    });
    notes.push(`Day 500: CRISIS — food stock wiped to 0 in both villages, ${killed} of ${farmers.length} farmers killed permanently.`);
  }
  return notes;
}

// ---------------------------------------------------------------------------
// Sampling
// ---------------------------------------------------------------------------

function takeSample(
  world: WorldState,
  prevFood: number,
  prevAlive: number,
  prevDay: number,
  prevEventCount: Record<string, number>,
): { sample: StabilitySample; eventTotals: Record<string, number> } {
  const alive = aliveNpcs(world).length;
  const food = totalStock(world, "food");
  const windowDays = Math.max(1, world.day - prevDay);
  const actions = sampleActionShares(world);
  const expectedProd = expectedFoodProduction(world);
  const demand = foodDemandPerDay(world);
  const foraging = foodForagingPerDay(world);
  // P2.1: food storage loss at sample time (sum of storageLoss over both
  // villages). The implied-eating identity is
  //   netFlow = production + foraging - demand - decay - eating
  // so eating = production + foraging - demand - decay - netFlow. Omitting
  // decay overcounted eating by ~5-10/day (Agent 03's flag).
  const decayFood = world.villages.reduce((s, v) => s + storageLoss("food", v.stock.food), 0);
  const netFlow = (food - prevFood) / windowDays;
  const foodPerVillage: Record<string, number> = {};
  for (const v of world.villages) foodPerVillage[v.id] = v.stock.food;

  // Event window: a sample at world.day D is taken AFTER the step that
  // advanced the world to D, and events emitted during a step carry the
  // day BEFORE the increment. So the block since the previous sample (day
  // P) covers event days (P-1, D-1]. (The initial sample has P == D == 1,
  // so its window is empty — nothing has been stepped yet.)
  const eventsByType: Record<string, number> = {};
  let eventsInWindow = 0;
  for (const e of world.events) {
    if (e.day > prevDay - 1 && e.day <= world.day - 1) {
      eventsInWindow += 1;
      eventsByType[e.type] = (eventsByType[e.type] ?? 0) + 1;
    }
  }
  const eventTotals = { ...prevEventCount };
  for (const [type, n] of Object.entries(eventsByType)) {
    eventTotals[type] = (eventTotals[type] ?? 0) + n;
  }

  return {
    sample: {
      day: world.day,
      alive,
      deathsInWindow: Math.max(0, prevAlive - alive),
      food,
      foodPerVillage,
      water: totalStock(world, "water"),
      gold: totalStock(world, "gold"),
      actions,
      expectedFoodProductionPerDay: expectedProd,
      demandFoodPerDay: demand,
      foragingFoodPerDay: foraging,
      decayFoodPerDay: decayFood,
      netFoodFlowPerDay: netFlow,
      impliedEatingPerDay: expectedProd + foraging - demand - decayFood - netFlow,
      foodAtCap: food >= FOOD_CAP_TOTAL,
      eventsInWindow,
      eventsByTypeInWindow: eventsByType,
    },
    eventTotals,
  };
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

/** Run one scenario x seed for `days` days, sampling every `sampleEvery` days. */
export function runStabilityScenario(
  scenario: ScenarioId,
  seed: number,
  days = 10000,
  sampleEvery = 100,
): ScenarioResult {
  const world = createWorld(seed);
  const engine = new SimulationEngine(world);
  const state: ScenarioState = { savedProfessions: new Map(), disruptionActive: false };
  const notes = setupScenario(world, scenario, state);

  const samples: StabilitySample[] = [];
  let eventTotals: Record<string, number> = {};
  let prevFood = totalStock(world, "food");
  let prevAlive = aliveNpcs(world).length;
  let prevDay = world.day;
  let minFood = prevFood;
  let maxFood = prevFood;
  let extinctDay = -1;

  // PRE-STEP sampling: the sample at world.day D is taken BEFORE stepping
  // days D..D+sampleEvery-1, so its action shares are the decision landscape
  // that drives the coming block (see header note). The window fields
  // (deaths, net flow, events) describe the block SINCE the previous sample.
  const first = takeSample(world, prevFood, prevAlive, prevDay, eventTotals);
  samples.push(first.sample);
  eventTotals = first.eventTotals;

  const t0 = performance.now();
  let steps = 0;
  for (let i = 0; i < days; i += 1) {
    notes.push(...applyTriggers(world, scenario, state, world.day));
    engine.stepDay();
    steps += 1;
    const alive = aliveNpcs(world).length;
    if (alive === 0 && extinctDay < 0) {
      extinctDay = world.day;
      notes.push(`EXTINCT at day ${world.day}: population reached 0. Run stopped early — the world no longer exists.`);
      const { sample, eventTotals: next } = takeSample(world, prevFood, prevAlive, prevDay, eventTotals);
      samples.push(sample);
      eventTotals = next;
      break;
    }
    if (steps % sampleEvery === 0 || i === days - 1) {
      const { sample, eventTotals: next } = takeSample(world, prevFood, prevAlive, prevDay, eventTotals);
      samples.push(sample);
      eventTotals = next;
      prevFood = totalStock(world, "food");
      prevAlive = alive;
      prevDay = world.day;
      minFood = Math.min(minFood, sample.food);
      maxFood = Math.max(maxFood, sample.food);
    }
  }
  const totalMs = performance.now() - t0;

  return {
    scenario,
    seed,
    days,
    totalMs,
    msPerDay: totalMs / Math.max(1, steps),
    extinctDay,
    endedEarlyAtExtinction: extinctDay >= 0,
    finalAlive: aliveNpcs(world).length,
    finalFood: totalStock(world, "food"),
    minFood,
    maxFood,
    samples,
    eventTotals,
    notes,
  };
}

/**
 * Run the full matrix (every scenario x every seed) and write
 * `benchmark/results/<basename>.json` + `<basename>.md`. Returns the report.
 */
export function runStabilityMatrix(
  seeds: number[] = P21_SEEDS,
  scenarios: ScenarioId[] = SCENARIOS,
  days = 10000,
  basename = "p21-stability",
  codeLabel = "P2.1",
): StabilityReport {
  const results: ScenarioResult[] = [];
  for (const scenario of scenarios) {
    for (const seed of seeds) {
      const r = runStabilityScenario(scenario, seed, days);
      results.push(r);
      console.log(
        `  ${scenario.padEnd(22)} seed ${seed}: ` +
        (r.extinctDay >= 0
          ? `EXTINCT day ${r.extinctDay}`
          : `alive ${r.finalAlive}/100, food ${r.finalFood}, minFood ${r.minFood}`) +
        ` (${r.totalMs.toFixed(0)} ms)`,
      );
    }
  }
  const report: StabilityReport = {
    generatedAt: new Date().toISOString(),
    codeLabel,
    seeds,
    days,
    sampleEveryDays: 100,
    results,
  };
  const dir = join(dirname(fileURLToPath(import.meta.url)), "results");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${basename}.json`), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(join(dir, `${basename}.md`), `${toMarkdown(report)}\n`);
  return report;
}

function toMarkdown(report: StabilityReport): string {
  const lines: string[] = [
    "# CHAOS ENGINE — P2.1 stability benchmark",
    "",
    `Generated: ${report.generatedAt} | code: ${report.codeLabel} | seeds: ${report.seeds.join(", ")} | ${report.days} days | sample every ${report.sampleEveryDays} days`,
    "",
    "Action shares are PRE-STEP DECISION SNAPSHOTS (re-derived via public `chooseAction` before stepping each 100-day block). Expected food production is a MODEL ESTIMATE (WORK-choosing farmers x 5 x 0.9 + hunters x 3 x 0.9). Implied eating is only meaningful when food is below cap (600).",
    "",
    "## Summary (one row per run)",
    "",
    "| Scenario | Seed | Extinct day | Final alive | Final food | Min food | ms/day |",
    "|---|---|---:|---:|---:|---:|---:|",
  ];
  for (const r of report.results) {
    lines.push(
      `| ${r.scenario} | ${r.seed} | ${r.extinctDay >= 0 ? r.extinctDay : "—"} | ${r.finalAlive} | ${r.finalFood} | ${r.minFood} | ${r.msPerDay.toFixed(3)} |`,
    );
  }
  lines.push("", "## Event totals per run", "", "| Scenario | Seed | Events by type |", "|---|---|---|");
  for (const r of report.results) {
    const totals = Object.entries(r.eventTotals).map(([t, n]) => `${t} ${n}`).join(", ") || "none";
    lines.push(`| ${r.scenario} | ${r.seed} | ${totals} |`);
  }
  lines.push("", "## Trajectories (seed 731942 only, every 100 days)", "");
  for (const scenario of SCENARIOS) {
    const r = report.results.find((x) => x.scenario === scenario && x.seed === 731942);
    if (!r) continue;
    lines.push(`### ${scenario} (seed 731942)${r.extinctDay >= 0 ? ` — EXTINCT day ${r.extinctDay}` : ""}`);
    lines.push("| Day | Alive | Deaths | Food | Water | Gold | WORK | SOC | EAT | DRINK | ExpProd/d | Demand/d | NetFlow/d | Events |");
    lines.push("|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
    for (const s of r.samples) {
      lines.push(
        `| ${s.day} | ${s.alive} | ${s.deathsInWindow} | ${s.food} | ${s.water} | ${s.gold} | ${s.actions.WORK.toFixed(2)} | ${s.actions.SOCIALIZE.toFixed(2)} | ${s.actions.EAT.toFixed(2)} | ${s.actions.DRINK.toFixed(2)} | ${s.expectedFoodProductionPerDay.toFixed(1)} | ${s.demandFoodPerDay.toFixed(1)} | ${s.netFoodFlowPerDay.toFixed(2)} | ${s.eventsInWindow} |`,
      );
    }
    lines.push("");
  }
  lines.push("## Notes per run", "");
  for (const r of report.results) {
    lines.push(`### ${r.scenario} / seed ${r.seed}`);
    for (const n of r.notes) lines.push(`- ${n}`);
    lines.push("");
  }
  return lines.join("\n");
}
