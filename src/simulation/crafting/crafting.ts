/**
 * Crafting system for the Chaos Engine.
 *
 * Crafting turns raw resources into tools, medicine, weapons and armor. It is
 * fully deterministic: the same world state and recipe always produce the same
 * result, and the daily auto-crafting pass depends only on state (the RNG
 * parameter is intentionally unused). All randomness-free ordering is fixed:
 * recipes are checked against a canonical resource order and craftsmen are
 * processed by sorted npc id, so missing-resource reasons and event streams are
 * reproducible across runs.
 *
 * Equipment rule: crafting a weapon or armor REPLACES the currently equipped
 * item of that slot. The old equipment is LOST — it is not returned to the
 * inventory and no event records it.
 *
 * This module only mutates inventories/equipment and (via the caller-supplied
 * emit callback) produces events. It never touches world.events directly.
 */

import type { NPC, PlayerState, Resource, WorldEvent, WorldState } from "../../core/types";
import type { SeededRandom } from "../../core/seed";

/**
 * A crafting recipe: a set of resource inputs producing a resource, weapon or
 * armor output.
 */
export interface Recipe {
  id: string;
  inputs: Partial<Record<Resource, number>>;
  output: string;
  outputKind: "resource" | "weapon" | "armor";
}

/**
 * Canonical resource iteration order. Used for deterministic missing-resource
 * reporting when several inputs are missing.
 */
export const RESOURCE_ORDER: Resource[] = [
  "food",
  "wood",
  "stone",
  "iron",
  "water",
  "gold",
  "tools",
  "medicine",
];

/**
 * All crafting recipes, in canonical order. Weapon and armor `output` strings
 * are exact identifiers read by other systems.
 */
export const RECIPES: Recipe[] = [
  { id: "tools", inputs: { wood: 2, iron: 1 }, output: "tools", outputKind: "resource" },
  { id: "medicine", inputs: { food: 2, water: 1 }, output: "medicine", outputKind: "resource" },
  { id: "wooden-sword", inputs: { wood: 3, tools: 1 }, output: "wooden sword", outputKind: "weapon" },
  { id: "iron-sword", inputs: { iron: 2, tools: 1 }, output: "iron sword", outputKind: "weapon" },
  { id: "steel-sword", inputs: { iron: 3, tools: 1, gold: 1 }, output: "steel sword", outputKind: "weapon" },
  { id: "leather-armor", inputs: { wood: 3, water: 1 }, output: "leather armor", outputKind: "armor" },
  { id: "iron-armor", inputs: { iron: 3, tools: 1 }, output: "iron armor", outputKind: "armor" },
  { id: "steel-armor", inputs: { iron: 4, gold: 1, tools: 1 }, output: "steel armor", outputKind: "armor" },
];

/**
 * Looks up a recipe by its id.
 *
 * @param recipeId - The recipe id to find.
 * @returns The matching recipe, or undefined if none exists.
 */
export function findRecipe(recipeId: string): Recipe | undefined {
  return RECIPES.find((recipe) => recipe.id === recipeId);
}

/**
 * Validates and deducts a recipe's inputs from an inventory (pure helper shared
 * by the NPC and player crafting paths). On success the inputs are deducted and
 * the output is NOT added — the caller adds it. Zeroed keys are kept at 0.
 *
 * @param inventory - The inventory to check and mutate.
 * @param recipeId - The recipe to craft.
 * @returns `{ ok: true }` on success, otherwise `{ ok: false, reason }` where
 * reason is "unknown-recipe" or "missing:<resource>" (first missing resource in
 * RESOURCE_ORDER).
 */
export function craftFromInventory(
  inventory: Partial<Record<Resource, number>>,
  recipeId: string
): { ok: boolean; reason?: string } {
  const recipe = findRecipe(recipeId);
  if (recipe === undefined) {
    return { ok: false, reason: "unknown-recipe" };
  }
  for (const resource of RESOURCE_ORDER) {
    const required = recipe.inputs[resource];
    if (required === undefined) {
      continue;
    }
    const available = inventory[resource] ?? 0;
    if (available < required) {
      return { ok: false, reason: `missing:${resource}` };
    }
  }
  for (const resource of RESOURCE_ORDER) {
    const required = recipe.inputs[resource];
    if (required === undefined) {
      continue;
    }
    inventory[resource] = (inventory[resource] ?? 0) - required;
  }
  return { ok: true };
}

/**
 * Crafts an item for an NPC from its own inventory. On success a resource
 * output is added to the inventory; a weapon or armor output is equipped,
 * REPLACING (and thereby losing) any previously equipped item in that slot.
 * Emits nothing.
 *
 * @param world - The world containing the npc.
 * @param npcId - The crafting npc's id.
 * @param recipeId - The recipe to craft.
 * @returns `{ ok: true }` on success, otherwise `{ ok: false, reason }`.
 */
export function craftItem(
  world: WorldState,
  npcId: string,
  recipeId: string
): { ok: boolean; reason?: string } {
  const npc: NPC | undefined = world.npcs.find((candidate) => candidate.id === npcId);
  if (npc === undefined || !npc.alive) {
    return { ok: false, reason: "npc-not-found" };
  }
  const recipe = findRecipe(recipeId);
  if (recipe === undefined) {
    return { ok: false, reason: "unknown-recipe" };
  }
  const result = craftFromInventory(npc.inventory, recipeId);
  if (!result.ok) {
    return result;
  }
  if (recipe.outputKind === "resource") {
    const resource = recipe.output as Resource;
    npc.inventory[resource] = (npc.inventory[resource] ?? 0) + 1;
  } else if (recipe.outputKind === "weapon") {
    npc.equipment = { ...(npc.equipment ?? {}), weapon: recipe.output };
  } else {
    npc.equipment = { ...(npc.equipment ?? {}), armor: recipe.output };
  }
  return { ok: true };
}

/**
 * Crafts an item for the player from the player's inventory. On success a
 * resource output is added to the inventory; a weapon or armor output is
 * equipped, REPLACING (and thereby losing) any previously equipped item in that
 * slot. Emits nothing.
 *
 * @param player - The player state to craft with.
 * @param recipeId - The recipe to craft.
 * @returns `{ ok: true }` on success, otherwise `{ ok: false, reason }`.
 */
export function craftPlayerItem(
  player: PlayerState,
  recipeId: string
): { ok: boolean; reason?: string } {
  const recipe = findRecipe(recipeId);
  if (recipe === undefined) {
    return { ok: false, reason: "unknown-recipe" };
  }
  const result = craftFromInventory(player.inventory, recipeId);
  if (!result.ok) {
    return result;
  }
  if (recipe.outputKind === "resource") {
    const resource = recipe.output as Resource;
    player.inventory[resource] = (player.inventory[resource] ?? 0) + 1;
  } else if (recipe.outputKind === "weapon") {
    player.equipment = { ...(player.equipment ?? {}), weapon: recipe.output };
  } else {
    player.equipment = { ...(player.equipment ?? {}), armor: recipe.output };
  }
  return { ok: true };
}

/**
 * Daily auto-crafting pass. Only living adult craftsmen (age >= 16) act, in
 * sorted npc-id order, each crafting at most one item. Preferences are tried in
 * order and the first craftable one wins: "tools" when the village has no
 * tools, else "medicine" when a same-village npc is below 50 health, else
 * "wooden-sword" when unarmed. Successful crafts emit one CRAFTED event through
 * the supplied callback.
 *
 * @param world - The world to simulate.
 * @param _rng - Seeded RNG (intentionally unused; crafting is deterministic).
 * @param emit - Callback receiving each produced event.
 */
export function simulateCrafting(
  world: WorldState,
  _rng: SeededRandom,
  emit: (e: WorldEvent) => void
): void {
  const craftsmen = world.npcs
    .filter((npc) => npc.alive && npc.profession === "craftsman" && npc.age >= 16)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  for (const craftsman of craftsmen) {
    const village = world.villages.find((candidate) => candidate.id === craftsman.villageId);
    const preferences: string[] = [];
    if (village !== undefined && village.stock.tools === 0) {
      preferences.push("tools");
    }
    const woundedNeighbor = world.npcs.some(
      (npc) =>
        npc.alive &&
        npc.villageId === craftsman.villageId &&
        npc.needs.health < 50
    );
    if (woundedNeighbor) {
      preferences.push("medicine");
    }
    if (craftsman.equipment?.weapon === undefined) {
      preferences.push("wooden-sword");
    }

    for (const recipeId of preferences) {
      const recipe = findRecipe(recipeId);
      if (recipe === undefined) {
        continue;
      }
      const result = craftItem(world, craftsman.id, recipeId);
      if (result.ok) {
        emit({
          id: `event_${String(world.nextEventNumber++).padStart(6, "0")}`,
          day: world.day,
          type: "CRAFTED",
          actorId: craftsman.id,
          locationId: craftsman.villageId,
          data: { recipe: recipe.id, output: recipe.output },
          consequences: [],
        });
        break;
      }
    }
  }
}
