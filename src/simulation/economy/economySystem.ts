import type { Resource, Village, WorldEvent, WorldState } from "../../core/types";
import {
  DECAY_PER_DAY,
  FOOD_SHORTAGE_THRESHOLD,
  GATHERING_PER_CAPITA,
  SHORTAGE_COOLDOWN_DAYS,
  SHORTAGE_DAYS,
  SHORTAGE_MIN,
} from "./balance";
import { dailyDemand, priceOf } from "./pricing";
import { gatherMultiplier } from "../ecology/seasons";

/**
 * EconomySystem (P2.1) — resource flows, market prices, scarcity signals.
 *
 * Step order inside one day, per village, per resource (fixed RESOURCES
 * order, so the step is stable and replayable):
 *   0. storage loss — a fraction of the stock is lost to spoilage / rust /
 *      rot / wear / expiry / evaporation / tribute (DECAY_PER_DAY). This
 *      is what breaks the P1 surplus-lock: without it every stock drifts
 *      to the cap and sits there forever, so no scarcity signal can fire.
 *      The loss is a floor of (stock x rate), so it vanishes below ~20
 *      units and can never finish off a recovering village by itself.
 *   1. gathering — village-level extraction (wells, woodcut, quarrying,
 *      herbalism, foraging). Food/iron/gold/tools are ALSO produced by NPC
 *      professions in the agent phase, which runs before this system;
 *      gathering is only a baseline (food foraging is 0.1/capita/day).
 *   2. demand — per-capita consumption (food keeps the P1 formula 0.5;
 *      gold 0.15 and iron 0.10 were retuned in P2.1 — see balance.ts).
 *   3. stock constraint — stock is clamped to [0, stockCap]; nothing goes
 *      negative and nothing exceeds warehouse capacity.
 *   4. signals — a signal fires on crossing, OR while its condition
 *      persists with no same signal for this village in the last
 *      SHORTAGE_COOLDOWN_DAYS (10) days (level-trigger with cooldown,
 *      so agent-phase crossings are not missed and persistent shortages
 *      still report without spamming the ledger):
 *      - `<RESOURCE>_SHORTAGE` when stock is below its threshold
 *        (FOOD_SHORTAGE keeps the P0 threshold of 30 and its consequences).
 *        Note: "before" for the crossing check is the stock AFTER storage
 *        loss, so a crossing caused by decay alone is still reported.
 *      - `RESOURCE_SURPLUS` when stock is at the cap.
 *      - `FAMINE` / `DROUGHT` when food / water is exactly 0.
 *        Storage loss alone can never zero a stock (floor), so FAMINE /
 *        DROUGHT still require demand to drain the last units.
 *
 * Prices are NOT stored (types.ts is frozen): they are derived from stock
 * by pricing.priceOf, so the price automatically rises on scarcity and
 * falls on surplus. Shortage events carry the current price in `data.price`.
 *
 * No randomness is used here at all: given the same world state, this step
 * is pure arithmetic and therefore trivially deterministic. Gathering is
 * scaled by seasons.gatherMultiplier — itself a pure function of
 * (seed, day), so determinism is preserved. No Phaser, DOM,
 * or browser imports; no hidden global state.
 */

export const RESOURCES: Resource[] = [
  "food",
  "wood",
  "stone",
  "iron",
  "water",
  "gold",
  "tools",
  "medicine",
];

/** Storage cap for every resource in a village. Food keeps P0's
 * village.foodCapacity; the other resources share the same warehouse size. */
export function stockCap(village: Village): number {
  return village.foodCapacity;
}

/**
 * Units of `resource` lost from `stock` to storage loss in one day:
 * floor(stock x DECAY_PER_DAY). Zero for stocks below ~20 units (the
 * floor), so decay can never finish off a recovering village by itself.
 * Pure and deterministic.
 */
export function storageLoss(resource: Resource, stock: number): number {
  if (stock <= 0) return 0;
  return Math.floor(stock * DECAY_PER_DAY[resource]);
}

/** Stock level below which a resource counts as scarce in this village.
 * Food keeps the P0 threshold of 30; others use SHORTAGE_DAYS of demand. */
export function shortageThreshold(resource: Resource, population: number): number {
  if (resource === "food") return FOOD_SHORTAGE_THRESHOLD;
  return Math.max(SHORTAGE_MIN, SHORTAGE_DAYS * dailyDemand(resource, population));
}

function emitEvent(
  world: WorldState,
  emit: (event: WorldEvent) => void,
  type: string,
  locationId: string,
  data: Record<string, string | number | boolean>,
  consequences: string[],
): void {
  emit({
    id: `event_${String(world.nextEventNumber++).padStart(6, "0")}`,
    day: world.day,
    type,
    locationId,
    data,
    consequences,
  });
}

/**
 * Most recent day a given event type fired for a location, or -1 if none
 * fired in the last SHORTAGE_COOLDOWN_DAYS days. Scans backwards and
 * stops at the 10-day boundary: events are day-ordered (append-only), so
 * anything older cannot satisfy the cooldown check anyway. This keeps the
 * scan O(events in the last 10 days) instead of O(whole ledger) — the
 * unbounded version cost ~10x simulation time on 10,000-day runs.
 */
function lastEventDay(
  world: WorldState,
  type: string,
  locationId: string,
): number {
  const cutoff = world.day - SHORTAGE_COOLDOWN_DAYS;
  for (let i = world.events.length - 1; i >= 0; i--) {
    const e = world.events[i];
    if (e.day <= cutoff) return -1;
    if (e.type === type && e.locationId === locationId) return e.day;
  }
  return -1;
}

export function simulateEconomy(world: WorldState, emit: (event: WorldEvent) => void): void {
  for (const village of world.villages) {
    const population = world.npcs.filter(
      (n) => n.alive && n.villageId === village.id,
    ).length;
    const cap = stockCap(village);

    for (const resource of RESOURCES) {
      // 0. Storage loss (P2.1): spoilage / rust / rot / wear / expiry /
      //    evaporation / tribute, applied before the day's flows.
      village.stock[resource] -= storageLoss(resource, village.stock[resource]);
      const before = village.stock[resource];

      // 1. Village-level gathering (no profession produces these).
      // Tahap B (B1): scaled by the seasonal/weather multiplier
      // (seasons.gatherMultiplier, pure function of seed + day), so winter
      // gathers less food and storms cut every yield. Still deterministic.
      const gathered = Math.floor(
        population * GATHERING_PER_CAPITA[resource] * gatherMultiplier(world.seed, world.day, resource),
      );
      // 2. Daily demand.
      const demand = dailyDemand(resource, population);
      // 3. Stock constraint: never negative, never above capacity.
      const after = Math.min(cap, Math.max(0, before + gathered - demand));
      village.stock[resource] = after;

      // 4. Edge-triggered signals + cooldown level-trigger (P2.1):
      //    a signal fires when its condition is newly true (crossing), OR
      //    when the condition PERSISTS and no same signal fired for this
      //    village in the last SHORTAGE_COOLDOWN_DAYS days. The second
      //    clause matters: the agent phase (eating, production) can move a
      //    stock across a threshold WITHOUT the economy phase seeing a
      //    crossing — in P1 a village could sit at food 28, NPCs starving,
      //    with no FOOD_SHORTAGE ever firing, because the crossing happened
      //    while NPCs ate. The cooldown (10 days) bounds the re-fire rate
      //    so a persistent shortage reports ~once per 10 days, not daily.
      const threshold = shortageThreshold(resource, population);
      const shortageType = `${resource.toUpperCase()}_SHORTAGE`;
      const lastShortage = lastEventDay(world, shortageType, village.id);
      if (
        after < threshold &&
        (before >= threshold ||
          lastShortage < 0 ||
          world.day - lastShortage >= SHORTAGE_COOLDOWN_DAYS)
      ) {
        emitEvent(
          world,
          emit,
          shortageType,
          village.id,
          {
            resource,
            stock: after,
            price: priceOf(resource, after, population),
            population,
            threshold,
          },
          ["prices_rise", "migration_risk"],
        );
      }

      const lastSurplus = lastEventDay(world, "RESOURCE_SURPLUS", village.id);
      if (
        after >= cap &&
        (before < cap ||
          lastSurplus < 0 ||
          world.day - lastSurplus >= SHORTAGE_COOLDOWN_DAYS)
      ) {
        emitEvent(
          world,
          emit,
          "RESOURCE_SURPLUS",
          village.id,
          { resource, stock: after, cap },
          ["prices_fall"],
        );
      }

      const lastFamine = lastEventDay(world, "FAMINE", village.id);
      if (
        after === 0 &&
        resource === "food" &&
        (before > 0 ||
          lastFamine < 0 ||
          world.day - lastFamine >= SHORTAGE_COOLDOWN_DAYS)
      ) {
        emitEvent(
          world,
          emit,
          "FAMINE",
          village.id,
          { resource, stock: 0, population },
          ["starvation", "migration_risk"],
        );
      }

      const lastDrought = lastEventDay(world, "DROUGHT", village.id);
      if (
        after === 0 &&
        resource === "water" &&
        (before > 0 ||
          lastDrought < 0 ||
          world.day - lastDrought >= SHORTAGE_COOLDOWN_DAYS)
      ) {
        emitEvent(
          world,
          emit,
          "DROUGHT",
          village.id,
          { resource, stock: 0, population },
          ["dehydration", "migration_risk"],
        );
      }
    }
  }
}
