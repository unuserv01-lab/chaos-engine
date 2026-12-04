import type { Resource } from "../../core/types";

/**
 * Economic tuning constants (P2.1 — LIVING WORLD STABILITY).
 * All numbers are explicit and documented so balancing can be reasoned
 * about and tested — no hidden magic values in the simulation code.
 * Change a number here, re-run tests/economy.test.ts.
 *
 * Design notes:
 * - Agent professions (agentSystem.ts) produce food / gold / iron / tools.
 *   Village-level gathering below covers ONLY the resources no profession
 *   produces (water / wood / stone / medicine) — there is no double counting.
 * - Every flow is per alive villager per day, so a shrinking village
 *   consumes and gathers less (no death spiral from fixed costs).
 * - Prices are DERIVED from stock (see pricing.ts), not stored: types.ts is
 *   frozen, so the economy keeps no price state of its own.
 * - P2.1 adds STORAGE LOSS (DECAY_PER_DAY): every stored good loses a
 *   fraction of its stock each day to spoilage, rust, rot, wear, expiry,
 *   evaporation, or tribute. This is the mechanism that breaks the P1
 *   surplus-lock: without it every resource drifts to the cap and sits
 *   there forever, so no scarcity signal can ever fire. With it each
 *   resource settles at an equilibrium BELOW the cap, where inflow =
 *   outflow + loss — so stocks move, prices move, and a production
 *   drop can push a village into real (and recoverable) shortage.
 *   The loss is a FLOOR of (stock x rate), so it vanishes below ~20 units:
 *   a recovering village is never finished off by decay alone.
 */

/** Base price in gold per unit, when stock equals the reference stock
 * (PRICE_REFERENCE_DAYS days of demand). Gold is the unit of account: 1. */
export const BASE_PRICE: Record<Resource, number> = {
  food: 2,
  water: 1,
  wood: 3,
  stone: 4,
  iron: 8,
  gold: 1,
  tools: 12,
  medicine: 15,
};

/** Days of demand that define "normal" stock for pricing. */
export const PRICE_REFERENCE_DAYS = 5;

/** Price multiplier clamp: price always stays in [0.25x, 4x] of base. */
export const PRICE_MIN_MULTIPLIER = 0.25;
export const PRICE_MAX_MULTIPLIER = 4;

/**
 * Daily per-capita demand (units per alive villager per day).
 *
 * FOOD DEMAND WAS REBALANCED 2 Dec 2026 (measured, not guessed):
 * P0's 0.7 was calibrated when every producer worked every day
 * (food production ~62/day/village). Under Agent 02's Utility AI an NPC
 * chooses ONE action/day (WORK vs SOCIALIZE vs REST...), so effective
 * food production is only ~37/day/village (measured days 1-100, seed
 * 731942: prod 36.6, demand 35.0, NPC village eating 6.5 -> net -4.9/day).
 * At 0.7 the village starves to 0 around day 52 and goes extinct around
 * day 828. At 0.5, demand is 25/day/village and the balance is
 * +36.6 (production) + 5.0 (foraging) - 25.0 (demand) - ~6.5 (eating)
 * = ~+10/day/village: a stable surplus with margin for producer loss.
 * Individual NPC eating (~0.14/capita/day from village stock, agent
 * phase) is modelled separately, so communal demand is the remainder
 * (spoilage, animals, guests, trade) — not the full ration.
 *
 * P2.1 CHANGES (2 Dec 2026, measured — see DECAY_PER_DAY below):
 * - gold 0.05 -> 0.15: merchant production is ~14/day/village against
 *   2/day outflow, so gold sat at the cap 96-97% of days in P1 (the
 *   worst surplus-lock of any resource). Gold "demand" is outflow: trade
 *   for imports, faction tribute, temple tithes — gold LEAVES the village.
 *   At 0.15 (7.5/day) plus the 3% hoard tithe, gold settles ~213/village.
 * - iron 0.08 -> 0.10: smithing consumes iron to make tools (the
 *   craftsman's output has to come from somewhere). Miner production is
 *   ~9.4/day/village against 4/day demand, so iron sat at the cap
 *   85-92% of days in P1. At 0.10 (5/day) plus 2% rust, iron settles
 *   ~220/village.
 * Food (0.5) and water (0.5) demand are UNCHANGED — food was confirmed
 * by Muse at integration (OBS-13) and water is balanced by evaporation.
 */
export const DEMAND_PER_CAPITA: Record<Resource, number> = {
  food: 0.5,
  water: 0.5,
  wood: 0.15,
  stone: 0.05,
  iron: 0.1,
  gold: 0.15,
  tools: 0.04,
  medicine: 0.03,
};

/**
 * Daily per-capita village gathering (economy phase): baseline extraction
 * that does not depend on any single NPC's daily choice — wells, woodcut,
 * quarrying, herbalism, and foraging/gleaning. Food foraging (0.1) is a
 * subsistence floor: it keeps a village from instant collapse if its
 * farmers are lost, but at 5/day/village it cannot replace farming
 * (demand is 25/day/village) — the death spiral is still possible if
 * producers die, it is just no longer triggered by normal days.
 * Net per villager per day vs demand: food -0.4 (covered by agent
 * production, ~+0.73/capita), water +0.2, wood +0.03, stone +0.01,
 * medicine +0.01 — deliberately small surpluses so stocks grow slowly
 * toward the cap instead of exploding, and a population drop can still
 * tip a village into shortage (scarcity stays possible).
 */
export const GATHERING_PER_CAPITA: Record<Resource, number> = {
  food: 0.1,
  water: 0.7,
  wood: 0.18,
  stone: 0.06,
  iron: 0,
  gold: 0,
  tools: 0,
  medicine: 0.04,
};

/**
 * Daily storage loss: fraction of a village's stock of each resource that
 * is lost every day in the economy phase (applied BEFORE gathering/demand,
 * as a floor of stock x rate, so it vanishes below ~20 units).
 *
 * Causal reason per resource (this is a real mechanism, not a fudge
 * factor — stored goods genuinely decay):
 * - food 0.05 — SPOILAGE: grain rots, fruit spoils, meat spoils. The
 *   strongest loss, because food is the most perishable stock and the
 *   one whose cap-lock hides the most information.
 * - water 0.01 — EVAPORATION + spillage + leaks from open clay vessels.
 * - wood 0.01 — ROT: damp storage, termites, firewood used for upkeep.
 * - stone 0.005 — BREAKAGE: cutting, chipping, rubble; the slowest loss,
 *   because stone is nearly inert.
 * - iron 0.02 — RUST: uncovered bars and tools in a damp climate.
 * - gold 0.03 — TRIBUTE: the faction + temple take a cut proportional
 *   to the hoard (a rich village pays more). Gold does not rot, so its
 *   sink is institutional, not physical — paired with the 0.15 outflow
 *   in DEMAND_PER_CAPITA above.
 * - tools 0.015 — WEAR: tools break and wear out with use.
 * - medicine 0.02 — EXPIRY: herbs lose potency, poultices go stale.
 *
 * MEASURED EQUILIBRIA (per village, population 50, healthy WORK share
 * ~60% — measured agent-phase flows over 200 days, seed 731942:
 * food net +30.1, water drinking -8.3, gold +13.9, iron +9.4,
 * tools +4.4; economy gathering/demand as in the tables above).
 * Equilibrium is where inflow = demand + eating/drinking + loss:
 * - food:    30.1 + 5 - 25 = 10.1/day surplus -> S* = 10.1/0.05 = ~202
 * - water:   35 - 25 - 8.3 = 1.7/day surplus -> S* = 1.7/0.01 = ~170
 * - wood:    9 - 7 = 2/day surplus -> S* = 2/0.01 = ~200
 * - stone:   3 - 2 = 1/day surplus -> S* = 1/0.005 = ~200
 * - iron:    9.4 - 5 = 4.4/day surplus -> S* = 4.4/0.02 = ~220
 * - gold:    13.9 - 7.5 = 6.4/day surplus -> S* = 6.4/0.03 = ~213
 * - tools:   4.4 - 2 = 2.4/day surplus -> S* = 2.4/0.015 = ~160
 * - medicine: 2 - 1 = 1/day surplus -> S* = 1/0.02 = ~50
 * All equilibria sit at 17-73% of the 300 cap: stocks move, prices move,
 * surplus events become occasional instead of constant, and a production
 * drop of ~30% pushes a resource toward its shortage threshold instead
 * of being invisible behind a full warehouse. Recovery: at stock 50 the
 * loss is only ~2.5/day for food, so a restored producer base rebuilds
 * the stock at ~+8/day — a wiped food stock recovers past the shortage
 * threshold (30) in ~4 days and toward equilibrium in ~20 days.
 */
export const DECAY_PER_DAY: Record<Resource, number> = {
  food: 0.05,
  water: 0.01,
  wood: 0.01,
  stone: 0.005,
  iron: 0.02,
  gold: 0.03,
  tools: 0.015,
  medicine: 0.02,
};

/** Food shortage threshold keeps the exact P0 value (30). */
export const FOOD_SHORTAGE_THRESHOLD = 30;

/**
 * Cooldown (days) for the level-triggered shortage/surplus/famine/drought
 * signals: while a condition persists, the same signal for the same
 * village re-fires at most once per this many days. Bounds the OBS-04
 * ledger spam while still reporting a shortage the edge trigger missed
 * (e.g. a threshold crossed by NPC eating in the agent phase).
 */
export const SHORTAGE_COOLDOWN_DAYS = 10;

/** Other resources: shortage when stock falls below this many days of demand. */
export const SHORTAGE_DAYS = 2;

/** Shortage threshold never goes below this (protects low-demand resources). */
export const SHORTAGE_MIN = 5;
