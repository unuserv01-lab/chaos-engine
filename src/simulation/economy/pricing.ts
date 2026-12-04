import type { Resource } from "../../core/types";
import {
  BASE_PRICE,
  DEMAND_PER_CAPITA,
  PRICE_MAX_MULTIPLIER,
  PRICE_MIN_MULTIPLIER,
  PRICE_REFERENCE_DAYS,
} from "./balance";

/**
 * Pure market-price math. No state, no randomness: the price of a resource
 * in a village is a deterministic function of its current stock, so the
 * same world state always yields the same prices (replay-safe).
 */

/** Daily demand for a resource at a given alive population. Food keeps the
 * P0 minimum of 1 unit/day even for a nearly empty village. */
export function dailyDemand(resource: Resource, population: number): number {
  const demand = Math.floor(Math.max(0, population) * DEMAND_PER_CAPITA[resource]);
  return resource === "food" ? Math.max(1, demand) : demand;
}

/** "Normal" stock level for pricing: PRICE_REFERENCE_DAYS days of demand. */
export function referenceStock(resource: Resource, population: number): number {
  return dailyDemand(resource, population) * PRICE_REFERENCE_DAYS;
}

/**
 * Market price of one unit of a resource in a village (gold).
 *
 *   price = base * clamp(reference / stock, 0.25, 4)
 *
 * - stock == reference  -> exactly the base price.
 * - stock falls to 1/4 of reference (or 0) -> 4x base (price ceiling).
 * - stock rises to 4x reference -> 0.25x base (price floor).
 * - gold is the unit of account, so its price is always 1.
 *
 * Rounded to 2 decimals so event data stays clean.
 */
export function priceOf(resource: Resource, stock: number, population: number): number {
  const base = BASE_PRICE[resource];
  if (resource === "gold") return 1;
  const reference = referenceStock(resource, population);
  if (reference <= 0) return base;
  const ratio = reference / Math.max(1, stock);
  const multiplier = Math.min(
    PRICE_MAX_MULTIPLIER,
    Math.max(PRICE_MIN_MULTIPLIER, ratio),
  );
  return Math.round(base * multiplier * 100) / 100;
}

/** Current price of every resource in a village, in RESOURCES order. */
export function pricesOf(
  stock: Record<Resource, number>,
  population: number,
): Record<Resource, number> {
  return {
    food: priceOf("food", stock.food, population),
    wood: priceOf("wood", stock.wood, population),
    stone: priceOf("stone", stock.stone, population),
    iron: priceOf("iron", stock.iron, population),
    water: priceOf("water", stock.water, population),
    gold: priceOf("gold", stock.gold, population),
    tools: priceOf("tools", stock.tools, population),
    medicine: priceOf("medicine", stock.medicine, population),
  };
}
