/**
 * Player inventory operations.
 *
 * The inventory is stored on the player as a partial record of resource to
 * integer amount. It is intentionally kept separate from village stock so the
 * two can evolve independently. All functions are pure (aside from mutating the
 * passed-in player for add/remove) and deterministic.
 */

import type { PlayerState, Resource } from "../core/types";

/**
 * Add a positive amount of a resource to the player's inventory.
 * Non-finite or non-positive amounts are ignored. The amount is floored.
 */
export function addItem(player: PlayerState, resource: Resource, amount: number): void {
  if (!Number.isFinite(amount) || amount <= 0) {
    return;
  }
  const add = Math.floor(amount);
  if (add <= 0) {
    return;
  }
  player.inventory[resource] = (player.inventory[resource] ?? 0) + add;
}

/**
 * Remove a positive amount of a resource from the player's inventory.
 * Returns true on success and false if the amount is invalid or insufficient.
 * On failure no state is changed.
 */
export function removeItem(player: PlayerState, resource: Resource, amount: number): boolean {
  if (!Number.isFinite(amount) || amount <= 0) {
    return false;
  }
  const need = Math.floor(amount);
  if (need <= 0) {
    return false;
  }
  const current = player.inventory[resource] ?? 0;
  if (current < need) {
    return false;
  }
  player.inventory[resource] = current - need;
  return true;
}

/**
 * Check whether the player has at least the given amount of a resource.
 * Returns false for non-finite or non-positive amounts. The amount is floored.
 */
export function hasItem(player: PlayerState, resource: Resource, amount: number): boolean {
  if (!Number.isFinite(amount) || amount <= 0) {
    return false;
  }
  const need = Math.floor(amount);
  if (need <= 0) {
    return false;
  }
  return (player.inventory[resource] ?? 0) >= need;
}

/**
 * Sum all finite inventory amounts across every resource.
 */
export function inventoryTotal(player: PlayerState): number {
  let total = 0;
  for (const key in player.inventory) {
    const value = player.inventory[key as Resource];
    if (typeof value === "number" && Number.isFinite(value)) {
      total += value;
    }
  }
  return total;
}
