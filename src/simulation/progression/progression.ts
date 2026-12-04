/**
 * Progression system for the Chaos Engine.
 *
 * This module owns per-profession skill XP and the derived level bands for
 * both NPCs and the player. XP is stored on a 0..100 scale per profession;
 * every XP_PER_LEVEL (25) points form one level band, yielding levels 1..5
 * (0..24 -> 1, 25..49 -> 2, 50..74 -> 3, 75..99 -> 4, 100 -> 5). XP is
 * clamped to [0, MAX_SKILL_XP] and gains are floored before being applied.
 *
 * The daily progression pass (simulateProgression) is fully deterministic
 * from world state: living adults gain 1 XP in their own profession per day,
 * and craftsmen who already have a weapon or armor equipped gain 1 extra XP
 * (the daily crafting pass runs before progression in the engine step order,
 * so an equipped craftsman is one who has crafted). A SKILL_LEVEL_UP event is
 * emitted whenever an NPC crosses into a higher level band.
 *
 * skillMultiplier (and its player counterpart playerSkillMultiplier) is
 * exported for the economy system; this module never applies it itself. The
 * coordinator wires it in at two points: the PRODUCTION table application in
 * src/simulation/agents/agentSystem.ts (where `village.stock[job.resource] +=
 * job.amount` runs) and the WORK_PRODUCTION application in
 * src/player/actions.ts workAtVillage — both should multiply the produced
 * amount by skillMultiplier(npc) (or playerSkillMultiplier(player, profession))
 * and floor the result.
 */

import type { NPC, PlayerState, Profession, WorldEvent, WorldState } from "../../core/types";
import type { SeededRandom } from "../../core/seed";

/** Maximum skill XP per profession; XP is clamped to [0, MAX_SKILL_XP]. */
export const MAX_SKILL_XP = 100;

/** XP required per level band; each 25 XP is one level. */
export const XP_PER_LEVEL = 25;

/** Maximum skill level reachable (XP 100 lands exactly on this band). */
export const MAX_SKILL_LEVEL = 5;

/**
 * Returns the stored XP for the given profession on the NPC, defaulting to 0
 * when the skill record or the entry is missing. Exported for tests.
 */
export function skillXp(npc: NPC, profession: Profession): number {
  return npc.skills?.[profession] ?? 0;
}

/**
 * Adds XP to the NPC's profession skill, flooring the amount and clamping the
 * result to [0, MAX_SKILL_XP]. Non-finite amounts are ignored. Values exactly
 * at the bounds remain valid.
 */
export function gainSkillXp(npc: NPC, profession: Profession, amount: number): void {
  if (!Number.isFinite(amount)) {
    return;
  }
  const delta = Math.floor(amount);
  if (npc.skills === undefined) {
    npc.skills = {};
  }
  const current = npc.skills[profession] ?? 0;
  const next = Math.min(MAX_SKILL_XP, Math.max(0, current + delta));
  npc.skills[profession] = next;
}

/**
 * Returns the NPC's level band for the given profession: 1 + floor(xp / 25),
 * clamped to [1, MAX_SKILL_LEVEL]. XP 0..24 -> 1, 25..49 -> 2, 50..74 -> 3,
 * 75..99 -> 4, 100 -> 5.
 */
export function skillLevel(npc: NPC, profession: Profession): number {
  const level = 1 + Math.floor(skillXp(npc, profession) / XP_PER_LEVEL);
  return Math.min(MAX_SKILL_LEVEL, Math.max(1, level));
}

/**
 * Returns the NPC's production multiplier for its own profession:
 * 1 + 0.1 * (level - 1), i.e. 1.0 at level 1 up to 1.4 at level 5.
 *
 * Exported for the economy system; this module does not apply it. The
 * coordinator should multiply produced amounts by this value and floor the
 * result in the PRODUCTION table application in
 * src/simulation/agents/agentSystem.ts and in the WORK_PRODUCTION application
 * in src/player/actions.ts workAtVillage.
 */
export function skillMultiplier(npc: NPC): number {
  return 1 + 0.1 * (skillLevel(npc, npc.profession) - 1);
}

/**
 * Adds XP to the player's profession skill, flooring the amount and clamping
 * the result to [0, MAX_SKILL_XP]. Non-finite amounts are ignored. Creates
 * player.skills when undefined.
 */
export function gainPlayerSkillXp(
  player: PlayerState,
  profession: Profession,
  amount: number,
): void {
  if (!Number.isFinite(amount)) {
    return;
  }
  const delta = Math.floor(amount);
  if (player.skills === undefined) {
    player.skills = {};
  }
  const current = player.skills[profession] ?? 0;
  const next = Math.min(MAX_SKILL_XP, Math.max(0, current + delta));
  player.skills[profession] = next;
}

/**
 * Returns the player's level band for the given profession: 1 + floor(xp / 25),
 * clamped to [1, MAX_SKILL_LEVEL].
 */
export function playerSkillLevel(player: PlayerState, profession: Profession): number {
  const xp = player.skills?.[profession] ?? 0;
  const level = 1 + Math.floor(xp / XP_PER_LEVEL);
  return Math.min(MAX_SKILL_LEVEL, Math.max(1, level));
}

/**
 * Returns the player's production multiplier for the given profession:
 * 1 + 0.1 * (level - 1). The caller passes the player NPC's profession, since
 * PlayerState carries no profession field.
 */
export function playerSkillMultiplier(player: PlayerState, profession: Profession): number {
  return 1 + 0.1 * (playerSkillLevel(player, profession) - 1);
}

/**
 * Runs the progression pass over all NPCs in array order.
 *
 * Living adults (age >= 16) gain 1 XP in their own profession on even
 * days (world.day % 2 === 0); craftsmen who already have a weapon or armor
 * equipped gain 1 extra XP on those days. A single SKILL_LEVEL_UP event is
 * emitted per NPC that crossed into a higher level band. The pass is
 * deterministic, so the RNG parameter is unused.
 *
 * Tahap C integration tuning (coordinator, 4 Dec): XP every day let the
 * whole workforce hit level 5 by day 100, and the 1.4x production tail
 * broke the P1 economy invariants (food pinned at the 300 cap, 12
 * RESOURCE_SURPLUS in 100 days vs the <10 the tests allow; Tahap B
 * measured 6). But cutting the multiplier slope instead broke shock
 * absorption (the day-570 producer-shock trough crossed the shortage
 * threshold). Pacing the XP — same 1.0-1.4x reward, reached at day ~200
 * instead of day ~100 — matches the demographic curve: skills stay low
 * while the population is still growing into demand, and reach full
 * strength once the villages are at cap and shocks need the buffer.
 */
export function simulateProgression(
  world: WorldState,
  _rng: SeededRandom,
  emit: (e: WorldEvent) => void,
): void {
  // XP days only: the grant happens every other day, deterministically
  // from world.day (the engine steps one day per call, so parity flips
  // every step regardless of the starting day).
  if (world.day % 2 !== 0) {
    return;
  }
  for (const npc of world.npcs) {
    if (!npc.alive || npc.age < 16) {
      continue;
    }
    const profession = npc.profession;
    const levelBefore = skillLevel(npc, profession);
    gainSkillXp(npc, profession, 1);
    if (
      profession === "craftsman" &&
      (npc.equipment?.weapon !== undefined || npc.equipment?.armor !== undefined)
    ) {
      gainSkillXp(npc, profession, 1);
    }
    const levelAfter = skillLevel(npc, profession);
    if (levelAfter > levelBefore) {
      emit({
        id: `event_${String(world.nextEventNumber++).padStart(6, "0")}`,
        day: world.day,
        type: "SKILL_LEVEL_UP",
        actorId: npc.id,
        locationId: npc.villageId,
        data: { profession, level: levelAfter },
        consequences: [],
      });
    }
  }
}
