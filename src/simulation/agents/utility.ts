import type { NPC, Village } from "../../core/types";

/**
 * Utility-based action scoring for NPC decision making.
 *
 * P2.1 FIX — "SOCIAL TRAP":
 * In P1, SOCIALIZE scored 25 + min(10, closeTies), which climbed to 35 as
 * relationships accumulated (CHAT +2, HELP +8 per interaction). Typical WORK
 * was ~30, so around day 1500 SOCIALIZE started beating WORK almost every day,
 * NPCs stopped working, food production collapsed, and all tested seeds went
 * extinct around day 1813-1874. The scoring landscape had an absorbing state:
 * once ties saturated, SOCIALIZE always won.
 *
 * Two changes break the trap:
 *
 * 1. SOCIALIZE — diminishing returns, bounded asymptote at 30.
 *    score = 25 + 5 * closeTies / (1 + closeTies)
 *    Causal reason: social satisfaction SATURATES — the first friend matters
 *    most, the twentieth acquaintance barely moves the needle. 0 ties -> 25,
 *    1 tie -> 27.5, 2 ties -> 28.33, 10 ties -> 29.55, limit -> 30 (never
 *    reached). Max SOCIALIZE = 30.
 *
 * 2. WORK — scarcity response, bounded bonus of +15.
 *    base = 20 + max(0, 100 - hunger - thirst) * 0.25
 *    scarcityBonus = 15 * max(0, 1 - food / (0.5 * foodCapacity))
 *    score = clamp(base + scarcityBonus)
 *    Causal reason: when the granary runs low, producing food becomes urgent.
 *    This is a NEGATIVE feedback loop (less food -> harder work -> recovery),
 *    the opposite of the P1 positive feedback (less food -> same behaviour ->
 *    collapse). The bonus is bounded so it can never swamp EAT/DRINK urgency
 *    (50-100 when a need is desperate) or REST/AVOID_DANGER when hurt/unsafe.
 *
 * Resulting score ranges: WORK 20..60, SOCIALIZE 25..30. Neither action can
 * permanently dominate: WORK wins when fresh or when food is scarce,
 * SOCIALIZE wins at moderate needs, EAT/DRINK win when a need is urgent.
 *
 * The file is pure and deterministic: no Math.random, no Date, no imports
 * besides the types import.
 */

export type ActionId = "EAT" | "DRINK" | "WORK" | "REST" | "SOCIALIZE" | "AVOID_DANGER";

export const ACTION_ORDER: readonly ActionId[] = [
  "EAT",
  "DRINK",
  "AVOID_DANGER",
  "REST",
  "WORK",
  "SOCIALIZE",
];

/**
 * Base SOCIALIZE score — unchanged from P1 so early social behaviour stays alive.
 *
 * NOTE (Muse, 3 Des 2026): raising this to 30 was tried as fix3a and
 * REVERTED the same day — it bootstrapped bonds in tiny worlds, but the
 * extra SOCIALIZE share starved single villages (OBS-P21-03 extinct in
 * 3000 days, was alive 70/50) and thinned the food margin everywhere
 * (wipe rebuild past 100: 6 days -> never in 60; winter shock: absorbed
 * -> 23 shortage signals). The social bootstrap is fixed instead by
 * faster bond formation (INTERACTION_DELTAS CHAT 2 -> 4) and a lower
 * birth bond threshold (20 -> 12) — WORK scores untouched.
 */
export const SOCIALIZE_BASE = 25;

/** Asymptotic maximum bonus from close ties. */
export const SOCIALIZE_BONUS_MAX = 5;

/** A relationship at or above this value counts as a close tie. */
export const SOCIALIZE_CLOSE_TIE_THRESHOLD = 20;

/** Base WORK score constant — unchanged from P1. */
export const WORK_BASE = 20;

/** Weight applied to the "free capacity" term in the WORK base formula. */
export const WORK_NEED_WEIGHT = 0.25;

/** Maximum scarcity bonus added to WORK when the granary is empty. */
export const WORK_SCARCITY_BONUS_MAX = 15;

/** Fraction of food capacity below which the scarcity bonus kicks in. */
export const WORK_SCARCITY_THRESHOLD_RATIO = 0.5;

function clampScore(value: number): number {
  return Math.min(100, Math.max(0, value));
}

/**
 * Count how many of the NPC's relationships qualify as close ties
 * (value >= SOCIALIZE_CLOSE_TIE_THRESHOLD). Pure helper used by the SOCIALIZE
 * scoring case and by tests.
 */
export function countCloseTies(npc: NPC): number {
  let closeTies = 0;
  for (const value of Object.values(npc.relationships)) {
    if (value >= SOCIALIZE_CLOSE_TIE_THRESHOLD) closeTies++;
  }
  return closeTies;
}

export function scoreAction(npc: NPC, village: Village, action: ActionId): number {
  switch (action) {
    case "EAT": {
      const foodAvailable = (npc.inventory.food ?? 0) > 0 || village.stock.food > 0;
      if (!foodAvailable) return 0;
      const raw =
        npc.needs.hunger >= 50 ? npc.needs.hunger : npc.needs.hunger * 0.4;
      return clampScore(raw);
    }
    case "DRINK": {
      const waterAvailable = village.stock.water > 0;
      if (!waterAvailable) return 0;
      const raw =
        npc.needs.thirst >= 50 ? npc.needs.thirst : npc.needs.thirst * 0.4;
      return clampScore(raw);
    }
    case "WORK": {
      // Wave 1 fix (3 Des 2026, Owner-approved rebalance): children MAY
      // work. The age-gate made every birth food-negative for 1920 days
      // (child eats but never produces), which starved the birth loop and
      // drove the demographic spiral (peaceful 5/5 -> 2/5 in the Wave 1
      // matrix). A child with a latent farmer/hunter profession produces
      // through the normal WORK path below.
      const base =
        WORK_BASE +
        Math.max(0, 100 - npc.needs.hunger - npc.needs.thirst) * WORK_NEED_WEIGHT;
      let scarcityBonus = 0;
      if (village.foodCapacity > 0) {
        const threshold = WORK_SCARCITY_THRESHOLD_RATIO * village.foodCapacity;
        const ratio = village.stock.food / threshold;
        scarcityBonus = WORK_SCARCITY_BONUS_MAX * Math.max(0, 1 - ratio);
      }
      return clampScore(base + scarcityBonus);
    }
    case "REST": {
      const raw =
        (100 - npc.needs.health) * 0.8 + (100 - npc.needs.safety) * 0.2;
      return clampScore(raw);
    }
    case "SOCIALIZE": {
      const closeTies = countCloseTies(npc);
      const raw = SOCIALIZE_BASE + (SOCIALIZE_BONUS_MAX * closeTies) / (1 + closeTies);
      return clampScore(raw);
    }
    case "AVOID_DANGER": {
      if (npc.needs.safety >= 90) return 0;
      const raw = Math.min(100, (100 - npc.needs.safety) * 1.2);
      return clampScore(raw);
    }
  }
}

export function scoreAllActions(npc: NPC, village: Village): Record<ActionId, number> {
  const scores = {} as Record<ActionId, number>;
  for (const action of ACTION_ORDER) {
    scores[action] = scoreAction(npc, village, action);
  }
  return scores;
}

export function chooseAction(npc: NPC, village: Village): ActionId {
  const scores = scoreAllActions(npc, village);
  let best: ActionId = ACTION_ORDER[0];
  let bestScore = scores[best];
  for (const action of ACTION_ORDER) {
    const score = scores[action];
    if (score > bestScore) {
      best = action;
      bestScore = score;
    }
  }
  return best;
}
