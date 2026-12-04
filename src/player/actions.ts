// src/player/actions.ts
//
// Player action resolvers: pure, deterministic functions of (world, player).
// Every function validates inputs, mutates only the relevant slices of world/
// player state on success, and returns a discriminated result. No Math.random,
// no Date.now, no DOM.
//
// NOTE: the dialogue module (src/simulation/dialogue/dialogue.ts) is being built
// in parallel against the frozen interface imported below.

import type { NPC, PlayerState, Resource, Village, WorldState } from "../core/types";
import { VILLAGE_FLATTEN_RADIUS } from "../world/terrain/biomes";
import { getPlayerNpc } from "./player";
import { addItem, removeItem } from "./inventory";
import { adjustRelationship } from "../simulation/agents/relationships";
import { recordMemory } from "../simulation/agents/memory";
import type { DialogueLine } from "../simulation/dialogue/dialogue";
import { applyTalkEffects, ENEMY_REFUSAL_REASON, generateDialogueLines } from "../simulation/dialogue/dialogue";
import { gainPlayerSkillXp, playerSkillMultiplier } from "../simulation/progression/progression";

/** Gold earned by the player for one successful work day. */
export const WORK_GOLD_EARNED = 5;

/** Maximum units (across all resources) the player may take from a single village per day. */
export const TAKE_MAX_PER_DAY_PER_VILLAGE = 5;

/** Relationship delta applied to an NPC when the player gives them a gift. */
export const GIFT_RELATIONSHIP_DELTA = 5;

/** Hunger relief from eating one food unit. Matches the sim EAT effect
 * (agentSystem.ts: inventory eat −48). */
export const EAT_HUNGER_RELIEF = 48;

/** Thirst relief from drinking one water unit. Matches the sim DRINK effect
 * (agentSystem.ts: −55). */
export const DRINK_THIRST_RELIEF = 55;

/** Maximum Manhattan distance at which the player may initiate dialogue. */
export const TALK_MAX_DISTANCE = 1;

/**
 * Player work production per profession: added to the village stock on a
 * successful work day. Aligned to the NPC sim table in agentSystem.ts
 * (merchant +3 gold; guard has no production — protection, not goods).
 */
export const WORK_PRODUCTION: Readonly<Record<string, { resource: Resource; amount: number }>> = {
  farmer: { resource: "food", amount: 6 },
  hunter: { resource: "food", amount: 3 },
  miner: { resource: "iron", amount: 2 },
  craftsman: { resource: "tools", amount: 1 },
  merchant: { resource: "gold", amount: 3 },
};

function findVillage(world: WorldState, villageId: string): Village | undefined {
  return world.villages.find((v) => v.id === villageId);
}

/**
 * Settlement footprint test. Villages carry no radius field; the footprint is
 * the flatten radius used by terrain generation (VILLAGE_FLATTEN_RADIUS = 3),
 * measured as Chebyshev distance so the footprint is a square of side
 * 2 * VILLAGE_FLATTEN_RADIUS + 1.
 */
function isInsideVillage(npc: NPC, village: Village): boolean {
  const dx = Math.abs(npc.x - village.x);
  const dy = Math.abs(npc.y - village.y);
  return Math.max(dx, dy) <= VILLAGE_FLATTEN_RADIUS;
}

function manhattan(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

function eventId(world: WorldState): string {
  return `event_${String(world.nextEventNumber++).padStart(6, "0")}`;
}

/**
 * Talk to an adjacent NPC. Delegates cooldown/rejection logic and dialogue
 * generation to the dialogue module; returns null when the interaction is not
 * possible (missing/dead actor or out of range). A declined talk effect
 * (e.g. the once-per-day cooldown) still shows dialogue lines — EXCEPT the
 * B6 enemy refusal (§12.3): when the NPC is the player's enemy, talkTo
 * returns null (no dialogue at all); the reason string lives in the
 * dialogue module's result (ENEMY_REFUSAL_REASON) for the UI to surface.
 */
export function talkTo(
  world: WorldState,
  player: PlayerState,
  npcId: string,
): DialogueLine[] | null {
  const playerNpc = getPlayerNpc(world, player);
  if (!playerNpc || !playerNpc.alive) return null;

  const target = world.npcs.find((n) => n.id === npcId);
  if (!target || !target.alive) return null;

  if (manhattan(playerNpc, target) > TALK_MAX_DISTANCE) return null;

  const result = applyTalkEffects(world, npcId, playerNpc.id);
  // B6: an enemy refuses outright — no lines. Any other decline (e.g. the
  // once-per-day cooldown) still shows dialogue; the mechanical effect is
  // simply skipped that day. This matches the dialogue module's design
  // (line generation is independent of talk effects).
  if (!result.applied && result.reason === ENEMY_REFUSAL_REASON) return null;

  return generateDialogueLines(world, target, playerNpc);
}

/**
 * Spend the day working at a village. Once per day; requires the player to be
 * inside the village footprint. Grants gold and deposits the player's
 * profession production into the village stock.
 *
 * Emits a PLAYER_WORK event on success (FROZEN_CONTRACTS §11.2).
 */
export function workAtVillage(
  world: WorldState,
  player: PlayerState,
  villageId: string,
): { ok: boolean; reason?: string; goldEarned?: number } {
  const playerNpc = getPlayerNpc(world, player);
  if (!playerNpc || !playerNpc.alive) return { ok: false, reason: "no player npc" };

  const village = findVillage(world, villageId);
  if (!village) return { ok: false, reason: "village not found" };

  if (!isInsideVillage(playerNpc, village)) return { ok: false, reason: "not in village" };

  if (player.lastWorkDay === world.day) return { ok: false, reason: "already worked today" };

  player.gold += WORK_GOLD_EARNED;
  player.lastWorkDay = world.day;

  const job = WORK_PRODUCTION[playerNpc.profession];
  // Tahap C: skilled players produce more (1.0x–1.4x by level) and gain
  // 1 XP in their profession per successful work day.
  if (job) village.stock[job.resource] += Math.floor(job.amount * playerSkillMultiplier(player, playerNpc.profession));
  gainPlayerSkillXp(player, playerNpc.profession, 1);

  world.events.push({
    id: eventId(world),
    day: world.day,
    type: "PLAYER_WORK",
    actorId: playerNpc.id,
    targetId: villageId,
    locationId: villageId,
    data: { profession: playerNpc.profession, goldEarned: WORK_GOLD_EARNED },
    consequences: [],
  });

  return { ok: true, goldEarned: WORK_GOLD_EARNED };
}

/**
 * Take a resource from the village stock into the player inventory. Requires
 * the player to be inside the village footprint and respects a per-village
 * daily take cap. A rejected take leaves zero state change: the day ledger
 * is only rolled over and written on success (OBS-TA-06).
 *
 * Emits a PLAYER_TAKE event on success.
 */
export function takeFromVillage(
  world: WorldState,
  player: PlayerState,
  villageId: string,
  resource: Resource,
  amount: number,
): { ok: boolean; reason?: string } {
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, reason: "invalid amount" };
  const take = Math.floor(amount);
  if (take <= 0) return { ok: false, reason: "invalid amount" };

  const playerNpc = getPlayerNpc(world, player);
  if (!playerNpc || !playerNpc.alive) return { ok: false, reason: "no player npc" };

  const village = findVillage(world, villageId);
  if (!village) return { ok: false, reason: "village not found" };

  if (!isInsideVillage(playerNpc, village)) return { ok: false, reason: "not in village" };

  // Day rollover is computed WITHOUT mutating: a rejected take must leave
  // zero state change (OBS-TA-06). The ledger fields are written only on
  // success, below.
  const takenToday =
    player.takeLedgerDay === world.day ? (player.takeLedger?.[villageId] ?? 0) : 0;
  if (takenToday + take > TAKE_MAX_PER_DAY_PER_VILLAGE) {
    return { ok: false, reason: "daily take limit reached" };
  }

  if ((village.stock[resource] ?? 0) < take) return { ok: false, reason: "not enough stock" };

  if (player.takeLedgerDay !== world.day) {
    player.takeLedgerDay = world.day;
    player.takeLedger = {};
  }
  village.stock[resource] -= take;
  addItem(player, resource, take);
  const ledger = player.takeLedger ?? {};
  ledger[villageId] = takenToday + take;
  player.takeLedger = ledger;

  world.events.push({
    id: eventId(world),
    day: world.day,
    type: "PLAYER_TAKE",
    actorId: playerNpc.id,
    targetId: villageId,
    locationId: villageId,
    data: { resource, amount: take },
    consequences: [],
  });

  return { ok: true };
}

/**
 * Give a resource from the player inventory to an NPC. Removes the items,
 * raises the NPC's relationship toward the player, and records a GIFT memory
 * on the recipient.
 *
 * Emits a PLAYER_GIVE event on success (FROZEN_CONTRACTS §11.2).
 */
export function giveToNpc(
  world: WorldState,
  player: PlayerState,
  npcId: string,
  resource: Resource,
  amount: number,
): { ok: boolean; reason?: string } {
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, reason: "invalid amount" };
  const give = Math.floor(amount);
  if (give <= 0) return { ok: false, reason: "invalid amount" };

  const playerNpc = getPlayerNpc(world, player);
  if (!playerNpc || !playerNpc.alive) return { ok: false, reason: "no player npc" };

  const target = world.npcs.find((n) => n.id === npcId);
  if (!target || !target.alive) return { ok: false, reason: "npc not found" };

  if (playerNpc.id === npcId) return { ok: false, reason: "cannot give to self" };

  if (!removeItem(player, resource, give)) return { ok: false, reason: "not enough in inventory" };

  // Wave 2 (B6): stamp the gift's day so the pair's interaction clock
  // records it — otherwise a gift-only bond decays as if stale.
  adjustRelationship(target, playerNpc.id, GIFT_RELATIONSHIP_DELTA, world.day);
  recordMemory(target, {
    eventId: `gift_${playerNpc.id}_${world.day}_${npcId}_${resource}`,
    day: world.day,
    type: "GIFT",
    summary: `Received ${give} ${resource} from ${playerNpc.name}`,
    importance: 15,
  });

  world.events.push({
    id: eventId(world),
    day: world.day,
    type: "PLAYER_GIVE",
    actorId: playerNpc.id,
    targetId: npcId,
    data: { resource, amount: give },
    consequences: [],
  });

  return { ok: true };
}

/**
 * Eat one food unit from the player inventory, relieving hunger.
 *
 * No event (silent, like P1 EAT).
 */
export function eatFromInventory(
  world: WorldState,
  player: PlayerState,
): { ok: boolean; reason?: string } {
  const playerNpc = getPlayerNpc(world, player);
  if (!playerNpc || !playerNpc.alive) return { ok: false, reason: "no player npc" };

  if (!removeItem(player, "food", 1)) return { ok: false, reason: "no food" };

  playerNpc.needs.hunger = Math.max(0, playerNpc.needs.hunger - EAT_HUNGER_RELIEF);
  return { ok: true };
}

/**
 * Drink one water unit from the player inventory, relieving thirst.
 *
 * No event (silent, like P1 DRINK).
 */
export function drinkFromInventory(
  world: WorldState,
  player: PlayerState,
): { ok: boolean; reason?: string } {
  const playerNpc = getPlayerNpc(world, player);
  if (!playerNpc || !playerNpc.alive) return { ok: false, reason: "no player npc" };

  if (!removeItem(player, "water", 1)) return { ok: false, reason: "no water" };

  playerNpc.needs.thirst = Math.max(0, playerNpc.needs.thirst - DRINK_THIRST_RELIEF);
  return { ok: true };
}
