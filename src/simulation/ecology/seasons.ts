/**
 * Seasonal calendar and weather multipliers for CHAOS ENGINE.
 *
 * CALENDAR: a year is 120 days long and is divided into four 30-day seasons
 * (spring, summer, autumn, winter). Day numbers are 1-based and repeat yearly;
 * `seasonOf` and `yearOf` clamp days below 1 to 1 so callers never see nonsense.
 *
 * MULTIPLIER DESIGN: every seasonal and weather multiplier is a small factor
 * around 1.0. The full-year average of each resource's seasonal multiplier is
 * kept within ±5% of 1.0, so seasons create oscillation in gathering rates
 * without drifting the long-run equilibrium of the economy. Weather multipliers
 * are likewise centered on 1.0 (clear is neutral, rain helps only water, storm
 * penalizes everything) so weather adds variance, not bias.
 *
 * CAUSAL REASONING: spring boosts food (new growth) and medicine (fresh
 * herbs); summer peaks food (long daylight) but dries water; autumn peaks
 * wood (leaf-fall and felling season) while food normalizes and medicine
 * fades; winter suppresses food, wood and medicine (cold, dormancy, snow
 * cover) and mildly reduces stone (frozen ground). Water moves LITTLE:
 * its baseline gathering (35/day) already sits just above demand + drinking
 * (~33/day), so a strong spring surge would push the stock to the cap and
 * re-create the surplus-lock P2.1 fixed — spring water is only 1.05 and
 * rain only 1.1, enough to feel without flooding the warehouse. Iron, gold
 * and tools gather at zero in villages, so their multipliers are inert 1.0
 * placeholders kept for table completeness. Rain raises water yield;
 * storms cut all yields.
 *
 * INTEGRATION: the economy applies `gatherMultiplier` at its gathering step as
 * the single combined factor for a village resource yield. The engine calls
 * `simulateSeasons` before `simulateAgents` so the day's season is settled
 * before any agent acts. Season changes are emitted as SEASON_CHANGED events;
 * daily weather is not emitted (it would flood the event ledger cap).
 */
import type { Resource, WorldEvent, WorldState } from "../../core/types";
import { SeededRandom } from "../../core/seed";

/** The four seasons of the game year. */
export type Season = "spring" | "summer" | "autumn" | "winter";

/** Daily weather states; derived deterministically from seed and day. */
export type Weather = "clear" | "rain" | "storm";

/** Ordered list of seasons, matching calendar order. */
export const SEASONS: Season[] = ["spring", "summer", "autumn", "winter"];

/** Length of one season in days. */
export const SEASON_LENGTH_DAYS = 30;

/** Length of a full year in days (4 seasons). */
export const DAYS_PER_YEAR = 120;

/** Clamp a 1-based day to at least 1. */
function clampDay(day: number): number {
  return day < 1 ? 1 : day;
}

/**
 * Season for a 1-based day. Days 1-30 spring, 31-60 summer, 61-90 autumn,
 * 91-120 winter, then repeats yearly. Days below 1 are treated as day 1.
 */
export function seasonOf(day: number): Season {
  const d = clampDay(day);
  const index = Math.floor(((d - 1) % DAYS_PER_YEAR) / SEASON_LENGTH_DAYS);
  return SEASONS[index]!;
}

/** 1-based year for a day: floor((day-1)/120)+1, clamped to day 1 minimum. */
export function yearOf(day: number): number {
  const d = clampDay(day);
  return Math.floor((d - 1) / DAYS_PER_YEAR) + 1;
}

/**
 * Gathering multipliers per resource for a season. Values stay in [0.5, 1.3]
 * and average within ±5% of 1.0 across the year. Iron, gold and tools gather
 * at zero in villages, so their 1.0 entries are inert.
 */
export function seasonMultipliers(season: Season): Record<Resource, number> {
  switch (season) {
    case "spring":
      return {
        food: 1.2,
        water: 1.05,
        wood: 1.0,
        stone: 1.0,
        iron: 1.0,
        gold: 1.0,
        tools: 1.0,
        medicine: 1.2,
      };
    case "summer":
      return {
        food: 1.3,
        water: 0.95,
        wood: 1.1,
        stone: 1.0,
        iron: 1.0,
        gold: 1.0,
        tools: 1.0,
        medicine: 1.1,
      };
    case "autumn":
      return {
        food: 1.0,
        water: 1.0,
        wood: 1.2,
        stone: 1.0,
        iron: 1.0,
        gold: 1.0,
        tools: 1.0,
        medicine: 1.0,
      };
    case "winter":
      return {
        food: 0.6,
        water: 1.0,
        wood: 0.8,
        stone: 0.9,
        iron: 1.0,
        gold: 1.0,
        tools: 1.0,
        medicine: 0.85,
      };
  }
}

/**
 * Deterministic weather for a seed and day, derived purely from SeededRandom.
 * Storm probability rises in colder seasons. Days below 1 clamp to day 1.
 */
export function weatherOf(seed: number, day: number): Weather {
  const d = clampDay(day);
  const rng = new SeededRandom(seed + d * 101 + 7);
  const roll = rng.next();
  const season = seasonOf(d);
  switch (season) {
    case "spring":
      return roll < 0.55 ? "clear" : roll < 0.9 ? "rain" : "storm";
    case "summer":
      return roll < 0.7 ? "clear" : roll < 0.95 ? "rain" : "storm";
    case "autumn":
      return roll < 0.5 ? "clear" : roll < 0.85 ? "rain" : "storm";
    case "winter":
      return roll < 0.45 ? "clear" : roll < 0.75 ? "rain" : "storm";
  }
}

/**
 * Gathering multipliers per resource for a weather state. Clear is neutral,
 * rain helps only water, storm penalizes everything.
 */
export function weatherMultipliers(weather: Weather): Record<Resource, number> {
  switch (weather) {
    case "clear":
      return {
        food: 1.0,
        water: 1.0,
        wood: 1.0,
        stone: 1.0,
        iron: 1.0,
        gold: 1.0,
        tools: 1.0,
        medicine: 1.0,
      };
    case "rain":
      return {
        food: 1.0,
        water: 1.1,
        wood: 1.0,
        stone: 1.0,
        iron: 1.0,
        gold: 1.0,
        tools: 1.0,
        medicine: 1.0,
      };
    case "storm":
      return {
        food: 0.8,
        water: 0.8,
        wood: 0.8,
        stone: 0.8,
        iron: 0.8,
        gold: 0.8,
        tools: 0.8,
        medicine: 0.8,
      };
  }
}

/**
 * Combined season and weather gathering multiplier for a resource, clamped to
 * [0.4, 1.5]. This is the single factor the economy applies when gathering.
 */
export function gatherMultiplier(seed: number, day: number, resource: Resource): number {
  const season = seasonOf(day);
  const combined =
    seasonMultipliers(season)[resource] * weatherMultipliers(weatherOf(seed, day))[resource];
  return Math.min(1.5, Math.max(0.4, combined));
}

/**
 * Emit a SEASON_CHANGED event when the season differs from the previous day.
 * Emits nothing on day 1 or when the season is unchanged. Daily weather is not
 * emitted to avoid flooding the event ledger.
 */
export function simulateSeasons(world: WorldState, emit: (event: WorldEvent) => void): void {
  if (world.day <= 1) {
    return;
  }
  const current = seasonOf(world.day);
  const previous = seasonOf(world.day - 1);
  if (current === previous) {
    return;
  }
  emit({
    id: `event_${String(world.nextEventNumber++).padStart(6, "0")}`,
    day: world.day,
    type: "SEASON_CHANGED",
    data: {
      season: current,
      previous,
      year: yearOf(world.day),
    },
    consequences: ["season_change"],
  });
}
