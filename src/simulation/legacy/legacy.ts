/**
 * Legacy / inheritance — consequences of death (Chaos Engine Tahap C, Agent C4).
 *
 * Two pure helpers, no event emission, no randomness:
 *  - settleDeadNpcInventory: moves a dead NPC's carried inventory into its village stock.
 *  - resolveLegacy: selects an heir and reports what the caller must carry over.
 *
 * Design decisions:
 *  - `settleDeadNpcInventory` transfers the corpse's inventory into the village stock.
 *    Gold is treated as a Resource like any other and lands in village.stock.gold,
 *    NOT in any faction.treasury: a dead NPC's pockets belong to the village that fed
 *    them, not to the ruling faction — the treasury is faction tax money, untouched here.
 *  - `resolveLegacy` is PURE selection: it does NOT mutate the player, does NOT emit
 *    events, and takes no `emit` parameter by design. It returns what the caller must
 *    carry over. The caller (main.ts reselection, wired by the coordinator) builds the
 *    new PlayerState and emits the LEGACY event { from: deadPlayerNpcId, to:
 *    newPlayerNpcId, gold: player.gold } itself.
 *  - CALL ORDER (important, corrected at Tahap C integration): for a NON-PLAYER
 *    NPC death, the caller settles the corpse's inventory into village stock
 *    (the engine's death sweep in stepDay does this). For the PLAYER NPC's
 *    death, do NOT settle: the player's pockets and the body's pockets are the
 *    same items (main.ts syncs player.inventory onto the player NPC), so
 *    settling them and then inheriting them via resolveLegacy would duplicate
 *    the items. The engine sweep already excludes the player NPC
 *    (excludeNpcId); main.ts calls resolveLegacy only, and the 100%
 *    inheritance below moves the player's possessions to the heir.
 *  - Heir selection reads each candidate's OWN relationships map:
 *    candidate.relationships[deadPlayerNpcId] ?? 0 is how much the candidate valued the
 *    dead NPC. (The dead NPC's own relationships map is NOT read.)
 */

import type { NPC, PlayerState, Resource, WorldState } from "../../core/types";

/**
 * Outcome of legacy resolution: the id of the NPC the player continues as, the chosen
 * heir (if any), and the player's possessions that must be carried over verbatim.
 */
export interface LegacyResult {
  newPlayerNpcId: string;
  heirId: string | null;
  inheritedGold: number;
  inheritedItems: Partial<Record<Resource, number>>;
}

/**
 * Moves a dead NPC's carried inventory into its village's stock.
 *
 * Gold is a Resource like any other here: it goes into village.stock.gold, never into
 * a faction treasury (the treasury is faction tax money and stays untouched).
 *
 * No-op when the NPC carries nothing or its village cannot be found. After moving
 * everything the source inventory is cleared, making the transfer a true MOVE and the
 * function idempotent (a second call on the same corpse transfers nothing). Emits
 * nothing — pure state transfer only.
 */
export function settleDeadNpcInventory(world: WorldState, npc: NPC): void {
  const entries = Object.entries(npc.inventory) as Array<[Resource, number]>;
  if (entries.length === 0) {
    return;
  }

  const village = world.villages.find((v) => v.id === npc.villageId);
  if (village === undefined) {
    return;
  }

  for (const [resource, amount] of entries) {
    if (amount > 0) {
      village.stock[resource] = (village.stock[resource] ?? 0) + amount;
    }
  }

  npc.inventory = {};
}

/**
 * Resolves what happens to the PLAYER when their NPC dies.
 *
 * Pure: does not mutate `player`, `world`, or any NPC. Returns a fresh inheritedItems
 * object (a shallow copy of player.inventory).
 *
 * Heir selection is deterministic: among living NPCs in the dead NPC's village, the
 * candidate with the highest candidate.relationships[deadPlayerNpcId] ?? 0 wins, ties
 * broken by lowest id, and only values > 0 qualify. Failing that, the same rule applies
 * to any living NPC in any village. If no living NPC anywhere valued the dead NPC,
 * heirId is null and the new id is the first living NPC by id. If no NPC is alive at
 * all, the dead id is returned with heirId null (the caller keeps it and the shell
 * reports the world as ended).
 *
 * Inheritance is 100%: inheritedGold = player.gold and inheritedItems is a copy of
 * player.inventory. This function does NOT build the new PlayerState — it only returns
 * the values. The caller (main.ts, owned by the coordinator) builds it, e.g. by
 * spreading the old PlayerState ({ ...player, npcId: newPlayerNpcId }): the spread
 * carries reputation, the work/take ledgers, and the optional equipment/skills
 * fields Agent C2 added to PlayerState, so nothing the player owned is lost.
 */
export function resolveLegacy(
  world: WorldState,
  deadPlayerNpcId: string,
  player: PlayerState,
): LegacyResult {
  const inheritedGold = player.gold;
  const inheritedItems: Partial<Record<Resource, number>> = { ...player.inventory };

  const living = world.npcs.filter((npc) => npc.alive);

  if (living.length === 0) {
    return {
      newPlayerNpcId: deadPlayerNpcId,
      heirId: null,
      inheritedGold,
      inheritedItems,
    };
  }

  const dead = world.npcs.find((npc) => npc.id === deadPlayerNpcId);

  if (dead !== undefined) {
    const localHeir = pickHeir(
      living.filter((npc) => npc.villageId === dead.villageId),
      deadPlayerNpcId,
    );
    if (localHeir !== null) {
      return {
        newPlayerNpcId: localHeir,
        heirId: localHeir,
        inheritedGold,
        inheritedItems,
      };
    }
  }

  const globalHeir = pickHeir(living, deadPlayerNpcId);
  if (globalHeir !== null) {
    return {
      newPlayerNpcId: globalHeir,
      heirId: globalHeir,
      inheritedGold,
      inheritedItems,
    };
  }

  const firstLivingId = [...living].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0]
    .id;

  return {
    newPlayerNpcId: firstLivingId,
    heirId: null,
    inheritedGold,
    inheritedItems,
  };
}

/**
 * Picks the candidate with the highest relationship toward the dead NPC, ties to the
 * lowest id, requiring a value > 0. Returns null when no candidate qualifies.
 */
function pickHeir(candidates: NPC[], deadPlayerNpcId: string): string | null {
  let bestId: string | null = null;
  let bestValue = 0;

  for (const candidate of candidates) {
    const value = candidate.relationships[deadPlayerNpcId] ?? 0;
    if (value <= 0) {
      continue;
    }
    if (
      bestId === null ||
      value > bestValue ||
      (value === bestValue && candidate.id < bestId)
    ) {
      bestId = candidate.id;
      bestValue = value;
    }
  }

  return bestId;
}