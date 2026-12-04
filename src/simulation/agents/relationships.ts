import type { NPC, WorldEvent, WorldState } from "../../core/types";
import { recordMemory } from "./memory";

/** Minimum possible relationship value. */
export const REL_MIN = -100;

/** Maximum possible relationship value. */
export const REL_MAX = 100;

/** Qualitative bucket describing a relationship value. */
export type RelationshipStatus = "ENEMY" | "COLD" | "NEUTRAL" | "WARM" | "FRIEND";

/** Maps a relationship value to its qualitative status bucket. */
export function relationshipStatus(value: number): RelationshipStatus {
  if (value <= -50) {
    return "ENEMY";
  }
  if (value < -10) {
    return "COLD";
  }
  if (value < 10) {
    return "NEUTRAL";
  }
  if (value < 50) {
    return "WARM";
  }
  return "FRIEND";
}

/** Clamps a relationship value into the [-100, 100] range. */
export function clampRelationship(value: number): number {
  return Math.min(REL_MAX, Math.max(REL_MIN, value));
}

/** Reads an NPC's relationship toward another NPC, defaulting to 0 (neutral) when unrecorded. */
export function getRelationship(npc: NPC, otherId: string): number {
  return npc.relationships[otherId] ?? 0;
}

/** Adjusts an NPC's relationship toward another NPC by delta, clamps it, stores it, and returns the new value. When `day` is supplied the pair's last-interaction record is stamped (B6 decay clock); callers that do not know the current day omit it and the record is left untouched. */
export function adjustRelationship(
  npc: NPC,
  otherId: string,
  delta: number,
  day?: number,
): number {
  const next = clampRelationship(getRelationship(npc, otherId) + delta);
  npc.relationships[otherId] = next;
  if (day !== undefined) {
    if (!npc.lastInteractionDay) npc.lastInteractionDay = {};
    npc.lastInteractionDay[otherId] = day;
  }
  return next;
}

/** Kinds of interactions that can shift a relationship. */
export type InteractionKind = "HELP" | "CHAT" | "TRADE" | "ATTACK" | "DECEIVE";

/**
 * Relationship delta applied by each interaction kind.
 *
 * FIX3 (Muse, 3 Des 2026): CHAT was 2 — in a full world (100 NPCs,
 * ~2500 pairs/village) chats are frequent enough that bonds reach the
 * birth threshold, but in a tiny world (20 NPCs, ~45 pairs/village)
 * SOCIALIZE is rare and the strongest mutual bond measured in 3000
 * days was 8 (tiny seed 1234: 0 births, extinct day 5403). CHAT 4
 * doubles bond formation speed per chat without touching WORK scores
 * (unlike the reverted fix3a SOCIALIZE_BASE raise, which starved
 * single villages). HELP stays distinctly stronger (8) than a chat.
 */
export const INTERACTION_DELTAS: Readonly<Record<InteractionKind, number>> = {
  HELP: 8,
  CHAT: 4,
  TRADE: 3,
  ATTACK: -25,
  DECEIVE: -15,
};

/**
 * Applies an interaction's delta symmetrically to both NPCs' views of each
 * other and returns the new stored values. When `day` is supplied, both
 * sides' last-interaction records are stamped with it (B6 decay clock).
 * Callers that do not know the current day omit it; the record is then left
 * untouched and the pair is treated as stale by decay (see
 * `daysSinceInteraction`).
 */
export function applyInteraction(
  actor: NPC,
  target: NPC,
  kind: InteractionKind,
  day?: number,
): { actorValue: number; targetValue: number } {
  if (actor.id === target.id) {
    return {
      actorValue: getRelationship(actor, target.id),
      targetValue: getRelationship(target, actor.id),
    };
  }
  const delta = INTERACTION_DELTAS[kind];
  const actorValue = adjustRelationship(actor, target.id, delta, day);
  const targetValue = adjustRelationship(target, actor.id, delta, day);
  return { actorValue, targetValue };
}

/** Detects whether a value change crossed the FRIEND (>=50) or ENEMY (<=-50) milestone threshold. */
export function crossedMilestone(before: number, after: number): "FRIEND" | "ENEMY" | null {
  if (before < 50 && after >= 50) {
    return "FRIEND";
  }
  if (before > -50 && after <= -50) {
    return "ENEMY";
  }
  return null;
}
/* ==========================================================================
 * B6 — Living relations (Tahap B, FROZEN_CONTRACTS §12.3).
 *
 * Two mechanisms, both deterministic (no RNG, fixed NPC array order):
 *
 * 1. DECAY — a stored relationship drifts toward 0 by DECAY_PER_DAY per
 *    day, but ONLY while |value| >= DECAY_MIN_ABS and the pair has had no
 *    interaction for at least DECAY_IDLE_DAYS days. The clock is the
 *    `lastInteractionDay` record stamped by `applyInteraction` /
 *    `adjustRelationship` whenever the caller supplies the day. A pair
 *    with no record at all (old saves, direct test fixtures, one-sided
 *    adjustments made without a day) is treated as stale and IS eligible
 *    — decay is the default for a forgotten tie, not a reward for never
 *    stamping. Consequence of the |value| >= 10 gate: ties settle at +9 /
 *    -9 (NEUTRAL band) and never drift to exactly 0 on their own; only a
 *    fresh interaction (or an ATTACK/DECEIVE) moves them again. A
 *    RELATION_DECAYED event fires only when the drift crosses a status
 *    threshold (FRIEND->WARM, WARM->NEUTRAL, COLD->NEUTRAL, ENEMY->COLD).
 *
 * 2. FRIEND HELP — a nearby friend automatically shares 1 food with a
 *    starving NPC (hunger >= STARVING_HUNGER), event HELP. "Nearby" means
 *    same village and Chebyshev distance <= FRIEND_HELP_MAX_DISTANCE
 *    (villages are 30+ tiles apart, so this is strictly intra-village).
 *    "Friend" is the DONOR's view: donor's relationship toward the
 *    recipient >= FRIEND_THRESHOLD (one-way; a friend helps because THEY
 *    consider you a friend). The food is real and conserved: the donor's
 *    own inventory first, else one unit from the shared village stock;
 *    no help fires when neither has food (friends cannot conjure food).
 *    The donor must not be starving themselves (hunger < 90). One help
 *    per donor and one per recipient per call; donors are picked in fixed
 *    NPC array order. The help also applies the HELP interaction (+8 both
 *    ways, interaction clock stamped) and a HELP memory on both sides.
 *
 * LOAD-BEARING VALUES (Wave 1 fixes — DO NOT change): INTERACTION_DELTAS
 * CHAT stays 4 (fix3 bond fix, gate 20/30) and BIRTH_BOND_THRESHOLD stays
 * 12 in lifecycle.ts. Decay CAN push a ONE-SIDED bond below the birth
 * threshold — that is the intended living-relations cost — but a MUTUAL
 * bond (both sides at/above 12) never decays below 12 (MUTUAL_BOND_FLOOR):
 * the Wave 2 gate failure proved a maintained-contact requirement kills
 * births in low-contact worlds (see the floor's comment), so a bond only
 * counts for birth while it is maintained OR was once mutually earned.
 * ======================================================================= */

/** Relationship drift toward 0 per eligible day. */
export const DECAY_PER_DAY = 1;

/** Decay only applies while |value| is at least this (ties settle at ±9). */
export const DECAY_MIN_ABS = 10;

/**
 * Floor for a MUTUAL positive bond under decay: a pair that holds each
 * other at or above this value never decays below it.
 *
 * FIX SAGA (Muse, 3 Dec 2026, Wave 2 gate failure): the value EQUALS
 * BIRTH_BOND_THRESHOLD (lifecycle.ts) by design — a mutually bonded pair
 * stays birth-eligible forever once it has earned the bond. Measured
 * cause of the two new extinctions (small-pop seed 7, day 9210;
 * recovery seed 1234, day 8683): decay melted mutual bonds below 12
 * during long low-contact stretches (probe-wave2-bond divergence:
 * first bite day 190, bondMass -14, one eligible pair lost; by day
 * 9000 eligible pairs 1086 in fix3 vs 1 in Wave 2; births 232 vs 134
 * small-pop, 116 vs 69 recovery). Once the old-age cliff hit (~day
 * 8600) there were no eligible pairs left to rebuild with, and with the
 * population concentrated in one over-cap village births were doubly
 * blocked — extinction. Proof it is decay and nothing else: with decay
 * disabled the same small-pop seed 7 run reproduces the fix3 baseline
 * exactly (alive 133, births 232; trade and friend-help were still on).
 * One-sided warmth still fades to ±9 as before (only the reverse side
 * at/above the floor protects a bond); FRIEND/ENEMY status still fades
 * (a 50 decays toward 12, a -50 toward -9 — the negative side has no
 * floor, by design: only the birth loop is load-bearing). DECAY_PER_DAY,
 * DECAY_IDLE_DAYS (120) and DECAY_MIN_ABS are unchanged.
 */
export const MUTUAL_BOND_FLOOR = 12;

/**
 * Days without interaction before a pair becomes eligible for decay.
 *
 * INTEGRATION CORRECTION (Muse, 3 Des 2026, Wave 2): the frozen §12.3
 * value was 5. Measured in live play (probe-wave2-bond, seed 731942,
 * 2000 days) a 5-day grace caps every bond at ~20: the best-connected
 * pair chats about once every 9 days, so at 1/day after 5 idle days
 * each +4 CHAT is eaten by ~4 decay days and no bond ever reaches the
 * FRIEND threshold (50) — NPC_BEFRIENDED 0 in 2000 days, friend-help
 * never fires, and §12.4.6 ("teman menolong") is dead. A 30-day grace
 * was tried next and ALSO failed (same ~20 cap, befriended still 0):
 * the ~20 ceiling is the parent-child birth bond (CHILD_PARENT_BOND),
 * and per-pair CHAT contact is rare — ~4 SOCIALIZE/day spread over
 * ~1225 pairs per village, so most pairs meet once per 100+ days and
 * any grace far below that erases each +4 before the next meeting.
 * A 120-day grace (one sim-year of silence) matches the contact
 * timescale: pairs that actually meet keep accumulating like the
 * pre-decay world (FRIEND reachable, proven by the fix3 baseline),
 * while a truly forgotten tie — e.g. separated by migration, since
 * SOCIALIZE is same-village only — still fades at 1/day. The 1/day
 * rate and the |10| floor are unchanged.
 */
export const DECAY_IDLE_DAYS = 120;

/** Relationship value at/above which the donor counts as a friend. */
export const FRIEND_THRESHOLD = 50;

/** Relationship value at/below which an NPC is an enemy (mirrors relationshipStatus). */
export const ENEMY_THRESHOLD = -50;

/** Hunger at/above which an NPC counts as starving for friend help. */
export const STARVING_HUNGER = 90;

/** Food units a friend shares per help (one unit, eaten at inventory value). */
export const FRIEND_HELP_AMOUNT = 1;

/** Hunger relieved by eating one unit of shared food (same as EAT from own inventory). */
export const FRIEND_HELP_HUNGER_RELIEF = 48;

/** Max Chebyshev distance between donor and recipient ("nearby"). */
export const FRIEND_HELP_MAX_DISTANCE = 5;

/**
 * Days since `npc` last interacted with `otherId` as of `day`.
 * Returns Infinity when no interaction was ever recorded for the pair
 * (old save, direct fixture, dateless adjustment) — decay treats that as
 * stale, not as fresh.
 */
export function daysSinceInteraction(npc: NPC, otherId: string, day: number): number {
  const last = npc.lastInteractionDay?.[otherId];
  if (last === undefined) return Number.POSITIVE_INFINITY;
  return day - last;
}

/** One decay step toward 0 (never overshoots past 0). */
export function decayStep(value: number): number {
  if (value > 0) return Math.max(0, value - DECAY_PER_DAY);
  if (value < 0) return Math.min(0, value + DECAY_PER_DAY);
  return 0;
}

/**
 * Whether the stored directional entry `value` (npc's view of otherId)
 * decays on `day`: |value| >= DECAY_MIN_ABS and no interaction with that
 * pair for at least DECAY_IDLE_DAYS days.
 */
export function isDecayEligible(npc: NPC, otherId: string, value: number, day: number): boolean {
  if (Math.abs(value) < DECAY_MIN_ABS) return false;
  return daysSinceInteraction(npc, otherId, day) >= DECAY_IDLE_DAYS;
}

/**
 * Daily living-relations step: friend help first, then decay.
 *
 * Order matters: help stamps today's interaction, so a pair that shares
 * food today does NOT also decay today. No RNG is used; all scans run in
 * fixed NPC array order, so the step is fully deterministic.
 *
 * The parent (integrator) wires this into engine.stepDay; recommended
 * position is right after seasons and before agents, so a fed NPC chooses
 * the day's action with the lower hunger and decayed ties already weigh
 * into SOCIALIZE peer choice.
 */
export function simulateRelationships(world: WorldState, emit: (event: WorldEvent) => void): void {
  const nextEventId = (): string =>
    `event_${String(world.nextEventNumber++).padStart(6, "0")}`;

  simulateFriendHelp(world, emit, nextEventId);
  simulateRelationshipDecay(world, emit, nextEventId);
}

/**
 * FRIEND HELP pass: each starving NPC (hunger >= 90) receives at most 1
 * food from the first eligible friend donor in array order. See the B6
 * header comment for the full rule set.
 */
export function simulateFriendHelp(
  world: WorldState,
  emit: (event: WorldEvent) => void,
  nextEventId: () => string = (): string =>
    `event_${String(world.nextEventNumber++).padStart(6, "0")}`,
): void {
  const helpedDonors = new Set<string>();
  const helpedRecipients = new Set<string>();

  for (const recipient of world.npcs) {
    if (!recipient.alive) continue;
    if (recipient.needs.hunger < STARVING_HUNGER) continue;
    if (helpedRecipients.has(recipient.id)) continue;

    const village = world.villages.find((v) => v.id === recipient.villageId);
    if (!village) continue;

    for (const donor of world.npcs) {
      if (!donor.alive) continue;
      if (donor.id === recipient.id) continue;
      if (donor.villageId !== recipient.villageId) continue;
      if (helpedDonors.has(donor.id)) continue;
      if (donor.needs.hunger >= STARVING_HUNGER) continue;
      if (getRelationship(donor, recipient.id) < FRIEND_THRESHOLD) continue;
      const dx = Math.abs(donor.x - recipient.x);
      const dy = Math.abs(donor.y - recipient.y);
      if (Math.max(dx, dy) > FRIEND_HELP_MAX_DISTANCE) continue;

      const fromInventory = (donor.inventory.food ?? 0) >= FRIEND_HELP_AMOUNT;
      const fromVillage = village.stock.food >= FRIEND_HELP_AMOUNT;
      if (!fromInventory && !fromVillage) continue;

      if (fromInventory) {
        donor.inventory.food = (donor.inventory.food ?? 0) - FRIEND_HELP_AMOUNT;
      } else {
        village.stock.food -= FRIEND_HELP_AMOUNT;
      }
      recipient.needs.hunger = Math.max(
        0,
        recipient.needs.hunger - FRIEND_HELP_HUNGER_RELIEF,
      );

      applyInteraction(donor, recipient, "HELP", world.day);
      recordMemory(donor, {
        eventId: `mem_${donor.id}_${world.day}_${recipient.id}`,
        day: world.day,
        type: "HELP",
        summary: `Helped ${recipient.name}`,
        importance: 20,
      });
      recordMemory(recipient, {
        eventId: `mem_${recipient.id}_${world.day}_${donor.id}`,
        day: world.day,
        type: "HELP",
        summary: `Was helped by ${donor.name}`,
        importance: 20,
      });

      emit({
        id: nextEventId(),
        day: world.day,
        type: "HELP",
        actorId: donor.id,
        targetId: recipient.id,
        locationId: recipient.villageId,
        data: {
          resource: "food",
          amount: FRIEND_HELP_AMOUNT,
          source: fromInventory ? "inventory" : "village",
        },
        consequences: ["friend_help"],
      });

      helpedDonors.add(donor.id);
      helpedRecipients.add(recipient.id);
      break;
    }
  }
}

/**
 * DECAY pass: every stored directional relationship entry drifts 1 toward
 * 0 when eligible (see `isDecayEligible`). Emits RELATION_DECAYED only
 * when the drift crosses a status threshold. Dead NPCs and pairs with a
 * dead counterpart are skipped (their ties are moot, not news).
 */
export function simulateRelationshipDecay(
  world: WorldState,
  emit: (event: WorldEvent) => void,
  nextEventId: () => string = (): string =>
    `event_${String(world.nextEventNumber++).padStart(6, "0")}`,
): void {
  const byId = new Map(world.npcs.map((n) => [n.id, n]));
  for (const npc of world.npcs) {
    if (!npc.alive) continue;
    for (const [otherId, value] of Object.entries(npc.relationships)) {
      if (otherId === npc.id) continue;
      const other = byId.get(otherId);
      if (!other || !other.alive) continue;
      if (!isDecayEligible(npc, otherId, value, world.day)) continue;
      const before = relationshipStatus(value);
      let next = decayStep(value);
      // MUTUAL-BOND FLOOR (fix saga, 3 Dec 2026 — see MUTUAL_BOND_FLOOR):
      // a positive bond the other side also holds at/above the floor
      // never decays below it. The reverse view is read live, so an
      // asymmetric pair (one side warm, the other cold) still fades.
      if (
        value > 0 &&
        next < MUTUAL_BOND_FLOOR &&
        getRelationship(other, npc.id) >= MUTUAL_BOND_FLOOR
      ) {
        next = MUTUAL_BOND_FLOOR;
      }
      npc.relationships[otherId] = next;
      const after = relationshipStatus(next);
      if (before !== after) {
        emit({
          id: nextEventId(),
          day: world.day,
          type: "RELATION_DECAYED",
          actorId: npc.id,
          targetId: otherId,
          locationId: npc.villageId,
          data: {
            relationship: next,
            fromStatus: before,
            toStatus: after,
          },
          consequences: [],
        });
      }
    }
  }
}
