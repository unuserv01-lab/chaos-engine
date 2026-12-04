/**
 * combat.ts — deterministic combat resolution for the Chaos Engine.
 *
 * This module owns all hostile-encounter mechanics: power scoring, fight
 * resolution, the daily combat pass, and the validated player attack action.
 * Everything is pure w.r.t. randomness: all draws go through a caller-supplied
 * SeededRandom, so a given world seed + day reproduces identically.
 *
 * STABILITY CAPS:
 *  - simulateCombat runs at most MAX_FIGHTS_PER_DAY (5) fights per day.
 *  - Any single NPC fights at most once per day (tracked via a fought-id set).
 *  - Candidates are walked in a stable sorted order so caps are deterministic.
 *
 * EQUIPMENT:
 *  NPCs carry no equipment field, so simulateCombat and playerAttack always
 *  fight unequipped. Only resolveFight accepts optional equipment, which lets
 *  other systems (or future inventory wiring) pass weapons/armor explicitly.
 *
 * RNG DRAW ORDER in resolveFight (documented for reproducibility):
 *  (1) hit roll, (2) damage roll (only on hit), (3) counter roll (only when
 *  the defender survives above the counter threshold).
 *
 * Wounds reduce combat power and cap effective max health; combat itself never
 * heals health. REST-style systems should cap healing at effectiveMaxHealth.
 */

import type { NPC, WorldState, WorldEvent } from '../../core/types';
import { SeededRandom } from '../../core/seed';
import { getRelationship } from '../agents/relationships';

/** Maximum fights resolved per day by simulateCombat. */
export const MAX_FIGHTS_PER_DAY = 5;
/** Stamina spent by a defender in any fight. */
export const FIGHT_STAMINA_COST = 20;
/** Stamina spent by the player initiating an attack. */
export const PLAYER_ATTACK_STAMINA_COST = 10;
/** Stamina regained per day by NPCs that did not fight. */
export const STAMINA_REGEN_PER_DAY = 20;
/** Health below which a fighter accrues a wound. */
export const WOUND_HEALTH_THRESHOLD = 30;
/** Days between wound-healing ticks. */
export const WOUND_HEAL_INTERVAL_DAYS = 10;
/** Minimum health required to heal a wound on a healing tick. */
export const WOUND_HEAL_MIN_HEALTH = 80;
/** Relationship at or below which two NPCs are hostile. */
export const ENEMY_RELATIONSHIP_THRESHOLD = -50;
/** Max Chebyshev distance for a cross-village player attack. */
export const PLAYER_ATTACK_MAX_DISTANCE = 5;

/** Optional equipment carried into a fight. */
export interface EquipmentLike {
  weapon?: string;
  armor?: string;
}

/** Outcome of a single fight resolution. Pure data, no mutation. */
export interface FightResult {
  hit: boolean;
  damageToDefender: number;
  damageToAttacker: number;
  defenderDied: boolean;
  attackerDied: boolean;
}

/** Small deterministic djb2 string hash, unsigned 32-bit. */
function numericHash(s: string): number {
  let hash = 5381;
  for (let i = 0; i < s.length; i++) {
    hash = ((hash << 5) + hash + s.charCodeAt(i)) >>> 0;
  }
  return hash >>> 0;
}

/** Clamp a value into [min, max]. */
function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/** Current stamina, treating undefined as full (100). */
function staminaOf(npc: NPC): number {
  return npc.stamina ?? 100;
}

/** Weapon power bonus by exact weapon name. */
function weaponBonus(weapon: string | undefined): number {
  if (weapon === 'wooden sword') return 2;
  if (weapon === 'iron sword') return 4;
  if (weapon === 'steel sword') return 6;
  return 0;
}

/** Armor damage reduction by exact armor name. */
function armorReduction(armor: string | undefined): number {
  if (armor === 'leather armor') return 1;
  if (armor === 'iron armor') return 2;
  if (armor === 'steel armor') return 3;
  return 0;
}

/**
 * Max health an NPC can hold given their wounds. Each wound costs 5 max
 * health, floored at 10. Other systems (e.g. REST healing) should cap healing
 * at this value; combat does not heal health itself.
 */
export function effectiveMaxHealth(npc: NPC): number {
  return Math.max(10, 100 - 5 * (npc.wounds ?? 0));
}

/**
 * Combat power of an NPC. Base 10, plus profession bonus (guard +5, hunter +3),
 * plus weapon bonus, minus 1 per wound. No floor: a heavily wounded civilian
 * can score below 10. Equipment is optional; omitted means unarmed/unarmored.
 */
export function combatPower(npc: NPC, equipment?: EquipmentLike): number {
  let power = 10;
  if (npc.profession === 'guard') power += 5;
  else if (npc.profession === 'hunter') power += 3;
  power += weaponBonus(equipment?.weapon);
  power -= npc.wounds ?? 0;
  return power;
}

/**
 * Resolve a single fight between two NPCs without mutating either. Draws from
 * rng in a fixed order: hit roll, then damage roll (on hit), then counter roll
 * (only if the defender survives above WOUND_HEALTH_THRESHOLD). Death flags are
 * computed independently from pre-fight health, so both may be true in theory.
 */
export function resolveFight(
  attacker: NPC,
  defender: NPC,
  rng: SeededRandom,
  equipment?: { attacker?: EquipmentLike; defender?: EquipmentLike },
): FightResult {
  const powerDiff =
    combatPower(attacker, equipment?.attacker) - combatPower(defender, equipment?.defender);

  const hitChance = clamp(0.6 + 0.1 * clamp(powerDiff, -2, 2), 0.1, 0.95);
  const hitRoll = rng.next();
  const hit = hitRoll < hitChance;

  let damageToDefender = 0;
  if (hit) {
    const raw = 5 + Math.floor(rng.next() * 10) + Math.max(0, powerDiff);
    damageToDefender = Math.max(1, raw - armorReduction(equipment?.defender?.armor));
  }

  let damageToAttacker = 0;
  const defenderHealthAfter = defender.needs.health - damageToDefender;
  if (defenderHealthAfter > WOUND_HEALTH_THRESHOLD) {
    damageToAttacker = 2 + Math.floor(rng.next() * 4);
  }

  const defenderDied = defender.needs.health - damageToDefender <= 0;
  const attackerDied = attacker.needs.health - damageToAttacker <= 0;

  return { hit, damageToDefender, damageToAttacker, defenderDied, attackerDied };
}

/**
 * Apply a resolved fight to world state: health, stamina, wounds, deaths, and
 * (when emit is supplied) COMBAT / NPC_DIED events. Defender stamina cost
 * defaults to FIGHT_STAMINA_COST. Wounds accrue when a fighter ends below
 * WOUND_HEALTH_THRESHOLD after damage. Events are skipped entirely if emit is
 * undefined so callers can mutate state silently.
 */
function applyFight(
  world: WorldState,
  attacker: NPC,
  defender: NPC,
  result: FightResult,
  emit: ((e: WorldEvent) => void) | undefined,
  attackerStaminaCost: number,
  defenderStaminaCost?: number,
): void {
  const defenderCost = defenderStaminaCost ?? FIGHT_STAMINA_COST;

  defender.needs.health -= result.damageToDefender;
  attacker.needs.health -= result.damageToAttacker;
  attacker.stamina = Math.max(0, staminaOf(attacker) - attackerStaminaCost);
  defender.stamina = Math.max(0, staminaOf(defender) - defenderCost);

  if (defender.needs.health < WOUND_HEALTH_THRESHOLD) {
    defender.wounds = (defender.wounds ?? 0) + 1;
  }
  if (attacker.needs.health < WOUND_HEALTH_THRESHOLD) {
    attacker.wounds = (attacker.wounds ?? 0) + 1;
  }

  if (result.defenderDied) defender.alive = false;
  if (result.attackerDied) attacker.alive = false;

  if (!emit) return;

  emit({
    id: `event_${String(world.nextEventNumber++).padStart(6, '0')}`,
    day: world.day,
    type: 'COMBAT',
    actorId: attacker.id,
    targetId: defender.id,
    locationId: attacker.villageId,
    data: {
      attackerId: attacker.id,
      defenderId: defender.id,
      damage: result.damageToDefender,
    },
    consequences: [],
  });

  if (result.defenderDied) {
    emit({
      id: `event_${String(world.nextEventNumber++).padStart(6, '0')}`,
      day: world.day,
      type: 'NPC_DIED',
      actorId: defender.id,
      targetId: attacker.id,
      locationId: defender.villageId,
      data: { cause: 'combat', killerId: attacker.id },
      consequences: [],
    });
  }
  if (result.attackerDied) {
    emit({
      id: `event_${String(world.nextEventNumber++).padStart(6, '0')}`,
      day: world.day,
      type: 'NPC_DIED',
      actorId: attacker.id,
      targetId: defender.id,
      locationId: attacker.villageId,
      data: { cause: 'combat', killerId: defender.id },
      consequences: [],
    });
  }
}

/**
 * Daily combat pass. Finds hostile same-village cross-faction living pairs
 * (relationship <= ENEMY_RELATIONSHIP_THRESHOLD in either direction), sorts
 * them by (attacker id, defender id), and resolves up to MAX_FIGHTS_PER_DAY
 * fights, skipping anyone who already fought today. Afterwards, living
 * non-fighters regain stamina, and on WOUND_HEAL_INTERVAL_DAYS boundaries
 * healthy living NPCs shed one wound.
 */
export function simulateCombat(
  world: WorldState,
  rng: SeededRandom,
  emit: (e: WorldEvent) => void,
): void {
  const living = world.npcs.filter((n) => n.alive);

  const candidates: Array<{ attacker: NPC; defender: NPC }> = [];
  for (const a of living) {
    for (const b of living) {
      if (a.id === b.id) continue;
      if (a.factionId === b.factionId) continue;
      if (a.villageId !== b.villageId) continue;
      if (
        getRelationship(a, b.id) <= ENEMY_RELATIONSHIP_THRESHOLD ||
        getRelationship(b, a.id) <= ENEMY_RELATIONSHIP_THRESHOLD
      ) {
        candidates.push({ attacker: a, defender: b });
      }
    }
  }

  candidates.sort((p, q) => {
    if (p.attacker.id !== q.attacker.id) return p.attacker.id < q.attacker.id ? -1 : 1;
    if (p.defender.id !== q.defender.id) return p.defender.id < q.defender.id ? -1 : 1;
    return 0;
  });

  const fought = new Set<string>();
  let fights = 0;

  for (const pair of candidates) {
    if (fights >= MAX_FIGHTS_PER_DAY) break;
    const { attacker, defender } = pair;
    if (!attacker.alive || !defender.alive) continue;
    if (fought.has(attacker.id) || fought.has(defender.id)) continue;

    const result = resolveFight(attacker, defender, rng, {
      attacker: attacker.equipment,
      defender: defender.equipment,
    });
    applyFight(world, attacker, defender, result, emit, FIGHT_STAMINA_COST);
    fought.add(attacker.id);
    fought.add(defender.id);
    fights++;
  }

  for (const npc of world.npcs) {
    if (!npc.alive) continue;
    if (fought.has(npc.id)) continue;
    if (npc.stamina === undefined) continue;
    npc.stamina = Math.min(100, npc.stamina + STAMINA_REGEN_PER_DAY);
  }

  if (world.day % WOUND_HEAL_INTERVAL_DAYS === 0) {
    for (const npc of world.npcs) {
      if (!npc.alive) continue;
      if (npc.needs.health < WOUND_HEAL_MIN_HEALTH) continue;
      if ((npc.wounds ?? 0) > 0) {
        npc.wounds = (npc.wounds ?? 0) - 1;
      }
    }
  }
}

/**
 * Validated player-initiated attack. Checks run in fixed order and reject with
 * exact reason strings before any state change. Range: same village always
 * hits; otherwise Chebyshev distance must be <= PLAYER_ATTACK_MAX_DISTANCE.
 * Requires at least PLAYER_ATTACK_STAMINA_COST stamina. On success, resolution
 * uses a deterministic rng seeded from world.seed/day/targetId, and state is
 * mutated even when emit is omitted (events are then skipped).
 */
export function playerAttack(
  world: WorldState,
  playerNpcId: string,
  targetId: string,
  emit?: (e: WorldEvent) => void,
): { ok: boolean; reason?: string; damage?: number; targetDied?: boolean } {
  const player = world.npcs.find((n) => n.id === playerNpcId);
  if (!player) return { ok: false, reason: 'player not found' };
  if (!player.alive) return { ok: false, reason: 'player is dead' };

  const target = world.npcs.find((n) => n.id === targetId);
  if (!target) return { ok: false, reason: 'target not found' };
  if (!target.alive) return { ok: false, reason: 'target is dead' };
  if (player.id === target.id) return { ok: false, reason: 'cannot attack self' };

  if (player.villageId !== target.villageId) {
    const dist = Math.max(Math.abs(player.x - target.x), Math.abs(player.y - target.y));
    if (dist > PLAYER_ATTACK_MAX_DISTANCE) return { ok: false, reason: 'target too far' };
  }

  if (staminaOf(player) < PLAYER_ATTACK_STAMINA_COST) {
    return { ok: false, reason: 'not enough stamina' };
  }

  const rng = new SeededRandom(world.seed + world.day * 31 + numericHash(targetId));
  // Tahap C integration: fights use the combatants' equipped gear by
  // default (player.equipment is synced onto the player NPC in main.ts).
  const result = resolveFight(player, target, rng, {
    attacker: player.equipment,
    defender: target.equipment,
  });
  applyFight(world, player, target, result, emit, PLAYER_ATTACK_STAMINA_COST);

  return { ok: true, damage: result.damageToDefender, targetDied: result.defenderDied };
}
