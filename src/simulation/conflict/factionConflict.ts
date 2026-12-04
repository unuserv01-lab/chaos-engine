/**
 * Inter-faction conflict (Chaos Engine Tahap C, Agent C4).
 *
 * Decides whether a hostile faction pair escalates to a raid on the current day
 * and, if so, resolves the raid deterministically. At most ONE raid happens per
 * day per world; the only randomness comes from the injected SeededRandom.
 *
 * HOSTILITY SIGNAL
 * A pair is hostile exactly when `getFactionRelation(world, a, b).kind === "hostile"`.
 * That relation is the single canonical diplomatic state: it is derived from the
 * append-only event ledger (TREATY_SIGNED => "allied", RELATION_CHANGED with
 * data.kind => that kind), so treaty partners never raid each other, and
 * RELATION_CHANGED "hostile" is written by evaluateDiplomacy from the live
 * computeRelationScore, meaning the stored relation is at most one day stale and
 * never contradicts the politics phase that runs just before us.
 * The contract's fallback definition of hostility (no treaty in 120 days AND
 * influence < 30) is therefore unnecessary — this signal already exists and is
 * authoritative.
 *
 * DESIGN DECISIONS
 * - One raid per day: we scan faction pairs in a fixed order and return after the
 *   first direction that satisfies every precondition.
 * - Cooldown is tracked through the event ledger (lastRaidDay), mirroring the
 *   REBELLION_COOLDOWN_DAYS convention: a raid on day D blocks D+1..D+30.
 * - The stability gate is protected: a lethal blow only kills when the target
 *   village keeps more than MIN_VILLAGE_LIVING_AFTER_RAID living NPCs; otherwise
 *   the blow is capped so the defender survives with at least 1 health.
 * - Attackers never die in a raid: the contract specifies death only in the
 *   defender-damage context, the loot condition keys on defender deaths, and
 *   attacker death would need extra rules (killerId semantics, deaths-count
 *   semantics) the contract does not define. The coordinator may extend this.
 * - `raidPower` delegates to Agent C1's combatPower (single formula).
 */

import type { NPC, WorldEvent, WorldState } from "../../core/types";
import type { SeededRandom } from "../../core/seed";
import { getFactionRelation } from "../politics/politics";
import { ADULT_AGE } from "../lifecycle/lifecycle";
import { combatPower } from "../combat/combat";

/** Minimum number of days between two raids of the same attacker on the same village. */
export const RAID_COOLDOWN_DAYS = 30;

/** Hard cap on raids resolved per day per world. */
export const MAX_RAIDS_PER_DAY = 1;

/** Maximum number of combatants drawn from each side of a raid. */
export const MAX_COMBATANTS_PER_SIDE = 3;

/** Minimum living adult members a faction needs to launch a raid. */
export const MIN_ATTACKERS = 3;

/** Minimum living NPCs (any age) a target village needs to be raidable. */
export const MIN_TARGET_VILLAGE_LIVING = 5;

/** A raid never drops a village below this many living NPCs. */
export const MIN_VILLAGE_LIVING_AFTER_RAID = 2;

/** Maximum food looted from a target village in a single raid. */
export const RAID_LOOT_MAX = 10;

/**
 * Combat power of an NPC during a raid.
 * Tahap C integration: delegates to Agent C1's `combatPower` (single source
 * of truth — no second formula to keep in sync). The weapon name is
 * normalized (trim + lowercase) exactly as before, so existing behavior is
 * preserved except one deliberate change: wounds now reduce raid power too
 * (combatPower subtracts 1 per wound), so wounded raiders hit weaker.
 */
export function raidPower(npc: NPC): number {
  return combatPower(npc, {
    weapon: npc.equipment?.weapon?.trim().toLowerCase(),
    armor: npc.equipment?.armor,
  });
}

/** True exactly when the stored diplomatic relation between the two factions is hostile. */
export function isHostilePair(world: WorldState, a: string, b: string): boolean {
  return getFactionRelation(world, a, b).kind === "hostile";
}

/**
 * Day of the most recent raid by `attackerFactionId` on `defenderVillageId`,
 * or null when the pair has no raid history.
 */
export function lastRaidDay(
  world: WorldState,
  attackerFactionId: string,
  defenderVillageId: string,
): number | null {
  for (let i = world.events.length - 1; i >= 0; i--) {
    const event = world.events[i];
    if (event.type !== "RAID") {
      continue;
    }
    if (
      event.data.attackerFactionId === attackerFactionId &&
      event.data.defenderVillageId === defenderVillageId
    ) {
      return event.day;
    }
  }
  return null;
}

interface EventFields {
  actorId?: string;
  targetId?: string;
  locationId?: string;
  data: Record<string, string | number | boolean>;
  consequences: string[];
}

function makeEvent(world: WorldState, type: string, fields: EventFields): WorldEvent {
  const event: WorldEvent = {
    id: `event_${String(world.nextEventNumber++).padStart(6, "0")}`,
    day: world.day,
    type,
    data: fields.data,
    consequences: fields.consequences,
  };
  if (fields.actorId !== undefined) {
    event.actorId = fields.actorId;
  }
  if (fields.targetId !== undefined) {
    event.targetId = fields.targetId;
  }
  if (fields.locationId !== undefined) {
    event.locationId = fields.locationId;
  }
  return event;
}

function isLivingAdult(npc: NPC): boolean {
  return npc.alive && npc.age >= ADULT_AGE;
}

function byPowerDescThenId(a: NPC, b: NPC): number {
  const diff = raidPower(b) - raidPower(a);
  if (diff !== 0) {
    return diff;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function countLivingInVillage(world: WorldState, villageId: string): number {
  let count = 0;
  for (const npc of world.npcs) {
    if (npc.alive && npc.villageId === villageId) {
      count += 1;
    }
  }
  return count;
}

interface DirectionCheck {
  attackerFactionId: string;
  defenderFactionId: string;
  attackerVillageId: string;
  defenderVillageId: string;
}

function canRaid(world: WorldState, dir: DirectionCheck): boolean {
  if (!isHostilePair(world, dir.attackerFactionId, dir.defenderFactionId)) {
    return false;
  }
  if (dir.attackerVillageId === dir.defenderVillageId) {
    return false;
  }
  const previous = lastRaidDay(world, dir.attackerFactionId, dir.defenderVillageId);
  if (previous !== null && world.day - previous <= RAID_COOLDOWN_DAYS) {
    return false;
  }
  let attackers = 0;
  for (const npc of world.npcs) {
    if (npc.factionId === dir.attackerFactionId && isLivingAdult(npc)) {
      attackers += 1;
    }
  }
  if (attackers < MIN_ATTACKERS) {
    return false;
  }
  if (countLivingInVillage(world, dir.defenderVillageId) < MIN_TARGET_VILLAGE_LIVING) {
    return false;
  }
  return true;
}

function resolveRaid(
  world: WorldState,
  rng: SeededRandom,
  emit: (event: WorldEvent) => void,
  dir: DirectionCheck,
): void {
  const attackerFaction = world.factions.find((f) => f.id === dir.attackerFactionId);
  const targetVillage = world.villages.find((v) => v.id === dir.defenderVillageId);
  const attackerVillage = world.villages.find((v) => v.id === dir.attackerVillageId);
  if (attackerFaction === undefined || targetVillage === undefined || attackerVillage === undefined) {
    return;
  }

  const attackers: NPC[] = [];
  for (const npc of world.npcs) {
    if (npc.factionId === dir.attackerFactionId && isLivingAdult(npc)) {
      attackers.push(npc);
    }
  }
  attackers.sort(byPowerDescThenId);

  const defenders: NPC[] = [];
  for (const npc of world.npcs) {
    if (npc.villageId === dir.defenderVillageId && isLivingAdult(npc)) {
      defenders.push(npc);
    }
  }
  defenders.sort(byPowerDescThenId);

  const pairs = Math.min(
    attackers.length,
    defenders.length,
    MAX_COMBATANTS_PER_SIDE,
  );

  let deaths = 0;

  for (let i = 0; i < pairs; i++) {
    const attacker = attackers[i];
    const defender = defenders[i];
    let damage =
      5 + Math.floor(rng.next() * 8) + Math.max(0, raidPower(attacker) - raidPower(defender));

    if (defender.needs.health - damage <= 0) {
      const livingInVillage = countLivingInVillage(world, dir.defenderVillageId);
      if (livingInVillage > MIN_VILLAGE_LIVING_AFTER_RAID) {
        defender.needs.health = 0;
        defender.alive = false;
        deaths += 1;
        emit(
          makeEvent(world, "NPC_DIED", {
            actorId: defender.id,
            targetId: attacker.id,
            locationId: dir.defenderVillageId,
            data: { cause: "raid", killerId: attacker.id },
            consequences: [],
          }),
        );
      } else {
        damage = Math.max(0, defender.needs.health - 1);
        defender.needs.health -= damage;
      }
    } else {
      defender.needs.health -= damage;
    }

    if (defender.alive && defender.needs.health > 30) {
      const counterDamage = 2 + Math.floor(rng.next() * 4);
      attacker.needs.health = Math.max(1, attacker.needs.health - counterDamage);
    }
  }

  let loot = 0;
  if (deaths > 0) {
    loot = Math.min(RAID_LOOT_MAX, targetVillage.stock.food);
    targetVillage.stock.food -= loot;
    attackerVillage.stock.food += loot;
  }

  emit(
    makeEvent(world, "RAID", {
      actorId: attackerFaction.id,
      locationId: dir.defenderVillageId,
      data: {
        attackerFactionId: dir.attackerFactionId,
        defenderVillageId: dir.defenderVillageId,
        deaths,
        loot,
      },
      consequences: ["raid"],
    }),
  );
}

/**
 * Attempt to escalate one hostile faction pair to a raid on the current day.
 * Pairs and directions are visited in deterministic order; the first direction
 * that satisfies every precondition is resolved and the function returns.
 */
export function simulateFactionConflict(
  world: WorldState,
  rng: SeededRandom,
  emit: (event: WorldEvent) => void,
): void {
  const factions = [...world.factions].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );

  for (let i = 0; i < factions.length; i++) {
    for (let j = i + 1; j < factions.length; j++) {
      const a = factions[i];
      const b = factions[j];

      const forward: DirectionCheck = {
        attackerFactionId: a.id,
        defenderFactionId: b.id,
        attackerVillageId: a.villageId,
        defenderVillageId: b.villageId,
      };
      if (canRaid(world, forward)) {
        resolveRaid(world, rng, emit, forward);
        return;
      }

      const backward: DirectionCheck = {
        attackerFactionId: b.id,
        defenderFactionId: a.id,
        attackerVillageId: b.villageId,
        defenderVillageId: a.villageId,
      };
      if (canRaid(world, backward)) {
        resolveRaid(world, rng, emit, backward);
        return;
      }
    }
  }
}