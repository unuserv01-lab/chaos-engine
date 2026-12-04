/**
 * Player module.
 *
 * The "player" is not a separate entity — it is one of the NPCs in the world.
 * The player's position lives on that NPC (npc.x / npc.y). Death does not reset
 * the world: when the current player NPC dies, `reselectPlayer` picks the next
 * living NPC so play continues from that body.
 */

import type { NPC, PlayerState, WorldState } from "../core/types";
import { defaultPlayerState } from "../core/types";
import { getBiomeAt } from "../world/terrain/biomes";

/**
 * Create a fresh player state pointing at the first living NPC.
 *
 * Degenerate fallback: if no NPC is alive, the id falls back to
 * `world.npcs[0]?.id ?? "npc_0000"`. In that case the player NPC may be
 * missing until `reselectPlayer` runs again.
 */
export function createPlayer(world: WorldState): PlayerState {
  const firstLiving = world.npcs.find((n) => n.alive);
  const npcId = firstLiving ? firstLiving.id : world.npcs[0]?.id ?? "npc_0000";
  const player = defaultPlayerState(npcId);
  // The player IS this NPC: start with the body's pockets, so the inventory
  // panel and the character panel's "Carrying" line agree from minute one.
  // (Playtest: "Carrying food 2, water 2" vs "Inventory is empty", and Eat
  // failing on day one.) The per-step sync in main.ts keeps the two in
  // agreement afterwards; reselectPlayer preserves the player's inventory
  // across bodies (frozen by the reselect test).
  if (firstLiving) player.inventory = { ...firstLiving.inventory };
  return player;
}

/** Return the NPC currently controlled by the player, or undefined if absent. */
export function getPlayerNpc(
  world: WorldState,
  player: PlayerState,
): NPC | undefined {
  return world.npcs.find((n) => n.id === player.npcId);
}

/**
 * Move the player one orthogonal tile (dx/dy each -1, 0, or 1; exactly one
 * nonzero). Returns true on success, false otherwise. No event is emitted —
 * movement is not consequential.
 */
export function movePlayer(
  world: WorldState,
  player: PlayerState,
  dx: number,
  dy: number,
): boolean {
  const validDelta =
    (dx === -1 || dx === 0 || dx === 1) &&
    (dy === -1 || dy === 0 || dy === 1) &&
    (dx !== 0) !== (dy !== 0);
  if (!validDelta) return false;

  const npc = getPlayerNpc(world, player);
  if (!npc || !npc.alive) return false;

  const targetX = npc.x + dx;
  const targetY = npc.y + dy;

  if (targetX < 0 || targetX >= world.mapWidth) return false;
  if (targetY < 0 || targetY >= world.mapHeight) return false;
  if (getBiomeAt(world.seed, targetX, targetY) === "water") return false;

  npc.x = targetX;
  npc.y = targetY;
  return true;
}

/**
 * Ensure the player points at a living NPC.
 *
 * If the current player NPC is alive, the same player object is returned.
 * Otherwise the first living NPC becomes the new player body. Design choice:
 * the player's possessions are the player's, not the body's — inventory, gold,
 * reputation, and work/take ledgers are inherited by the new body. If nobody is
 * alive, the same player object is returned unchanged.
 */
export function reselectPlayer(
  world: WorldState,
  player: PlayerState,
): PlayerState {
  const current = getPlayerNpc(world, player);
  if (current && current.alive) return player;

  const next = world.npcs.find((n) => n.alive);
  if (!next) return player;

  return { ...player, npcId: next.id };
}