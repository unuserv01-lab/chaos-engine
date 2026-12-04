import type { NPC, Resource, WorldState } from "../core/types";

/**
 * Returns the current player character in Mortal mode.
 * PLACEHOLDER: until a real Mortal spawn / character-creation system exists,
 * the player character is temporarily defined as the first living NPC in
 * world.npcs order. Deterministic: depends only on array order.
 * Returns undefined when nobody is alive.
 */
export function getPlayerCharacter(world: WorldState): NPC | undefined {
  for (const npc of world.npcs) {
    if (npc.alive) {
      return npc;
    }
  }
  return undefined;
}

/**
 * True when the player character is dead (no living NPC remains).
 * Note: the world keeps running when the player dies; death ends the
 * character, not the world.
 */
export function isPlayerDead(world: WorldState): boolean {
  return getPlayerCharacter(world) === undefined;
}

/**
 * Builds the status lines for the Mortal panel, in fixed order.
 * Read-only: never mutates the NPC or the world.
 */
export function playerStatusLines(npc: NPC, world: WorldState): string[] {
  const village = world.villages.find((v) => v.id === npc.villageId);
  const faction = world.factions.find((f) => f.id === npc.factionId);

  const lines: string[] = [];
  lines.push(`You are ${npc.name}, ${npc.age}, ${npc.profession}`);

  const health = Math.round(npc.needs.health);
  const hunger = Math.round(npc.needs.hunger);
  const thirst = Math.round(npc.needs.thirst);
  const safety = Math.round(npc.needs.safety);
  // Tahap C (combat): stamina + wounds live on the same line so the
  // 6-line shape this panel has always had is preserved.
  const stamina = npc.stamina ?? 100;
  const wounds = npc.wounds ?? 0;
  lines.push(
    `Health ${health} · Hunger ${hunger} · Thirst ${thirst} · Safety ${safety} · Stamina ${stamina} · Wounds ${wounds}`,
  );

  lines.push(`Home: ${village ? village.name : "the wilds"}`);
  lines.push(`Faction: ${faction ? faction.name : "No faction"}`);

  const held = Object.entries(npc.inventory)
    .filter((entry): entry is [Resource, number] => {
      const amount = entry[1];
      return typeof amount === "number" && amount !== 0;
    })
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([resource, amount]) => `${resource} ${amount}`);
  lines.push(`Carrying: ${held.length > 0 ? held.join(", ") : "Empty"}`);

  lines.push(`Position: (${npc.x}, ${npc.y})`);

  return lines;
}