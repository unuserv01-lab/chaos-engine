import type { Faction, WorldEvent, WorldState } from "../../core/types";
import type { SeededRandom } from "../../core/seed";
import { countDeaths, getBelief, taxPerCitizen } from "../beliefs/beliefs";
import { getRelationship } from "../agents/relationships";

/**
 * The kind of diplomatic relation between two factions.
 */
export type RelationKind = "hostile" | "neutral" | "allied";

/**
 * A stored faction-to-faction relation. `a` and `b` are the two faction ids in
 * sorted (alphabetical) order.
 */
export interface FactionRelation {
  a: string;
  b: string;
  kind: RelationKind;
  sinceDay: number;
}

/**
 * Clamp a numeric value into the inclusive [min, max] range.
 */
function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * Build a fresh WorldEvent using the world's event counter.
 */
function makeEvent(
  world: WorldState,
  type: string,
  fields: {
    actorId?: string;
    targetId?: string;
    locationId?: string;
    data?: Record<string, string | number | boolean>;
    consequences?: string[];
  },
): WorldEvent {
  const id = `event_${String(world.nextEventNumber++).padStart(6, "0")}`;
  const event: WorldEvent = {
    id,
    day: world.day,
    type,
    data: fields.data ?? {},
    consequences: fields.consequences ?? [],
  };
  if (fields.actorId !== undefined) event.actorId = fields.actorId;
  if (fields.targetId !== undefined) event.targetId = fields.targetId;
  if (fields.locationId !== undefined) event.locationId = fields.locationId;
  return event;
}

/**
 * Normalize a faction pair into a stable key: the two ids sorted alphabetically
 * and joined with "|".
 */
export function relationPairKey(a: string, b: string): string {
  return a <= b ? `${a}|${b}` : `${b}|${a}`;
}

/**
 * Pure read of the current relation between two factions, derived from the
 * append-only event ledger. Scans backwards for the most recent TREATY_SIGNED
 * or RELATION_CHANGED event involving the pair. Returns a neutral relation
 * (sinceDay 1) when no such event exists.
 */
export function getFactionRelation(
  world: WorldState,
  a: string,
  b: string,
): FactionRelation {
  const sortedA = a <= b ? a : b;
  const sortedB = a <= b ? b : a;
  for (let i = world.events.length - 1; i >= 0; i--) {
    const ev = world.events[i];
    if (ev.type !== "TREATY_SIGNED" && ev.type !== "RELATION_CHANGED") continue;
    const matches =
      (ev.actorId === a && ev.targetId === b) ||
      (ev.actorId === b && ev.targetId === a);
    if (!matches) continue;
    if (ev.type === "TREATY_SIGNED") {
      return { a: sortedA, b: sortedB, kind: "allied", sinceDay: ev.day };
    }
    const rawKind = ev.data["kind"];
    if (rawKind === "hostile" || rawKind === "neutral" || rawKind === "allied") {
      return { a: sortedA, b: sortedB, kind: rawKind, sinceDay: ev.day };
    }
  }
  return { a: sortedA, b: sortedB, kind: "neutral", sinceDay: 1 };
}

/**
 * Grievance-based legitimacy of a faction, in 0..100. Starts at 100 and is
 * reduced by starvation and dehydration deaths in the faction's village, by a
 * food shortage, and by a water shortage. Returns 100 when the faction's
 * village cannot be found. Pure function.
 */
export function deriveLegitimacy(world: WorldState, faction: Faction): number {
  const village = world.villages.find((v) => v.id === faction.villageId);
  if (!village) return 100;
  let score = 100;
  const deaths = countDeaths(world, village.id);
  score -= 3 * deaths.starvation;
  score -= 2 * deaths.dehydration;
  if (village.stock.food < 30) score -= 10;
  if (village.stock.water < 30) score -= 5;
  return Math.round(clamp(score, 0, 100));
}

/**
 * Average recorded relationship of faction A's living members toward faction
 * B's living members, rounded to an integer in -100..100. Only pairs with a
 * recorded relationship count. Returns 0 when no recorded relationships exist
 * between the two factions. Pure read.
 */
export function factionAttitude(
  world: WorldState,
  a: string,
  b: string,
): number {
  const membersA = world.npcs.filter((n) => n.alive && n.factionId === a);
  const membersB = world.npcs.filter((n) => n.alive && n.factionId === b);
  if (membersA.length === 0 || membersB.length === 0) return 0;
  let sum = 0;
  let count = 0;
  for (const npc of membersA) {
    for (const other of membersB) {
      if (!(other.id in npc.relationships)) continue;
      sum += getRelationship(npc, other.id);
      count++;
    }
  }
  if (count === 0) return 0;
  return Math.round(clamp(sum / count, -100, 100));
}

/**
 * Deterministic diplomatic score in -100..100 (integer) between two factions,
 * from NPC attitude plus world facts (food asymmetry, influence gap, treasury,
 * shared village, starvation deaths). Returns 0 when either faction is missing.
 * Pure function.
 */
export function computeRelationScore(
  world: WorldState,
  a: string,
  b: string,
): number {
  const factionA = world.factions.find((f) => f.id === a);
  const factionB = world.factions.find((f) => f.id === b);
  if (!factionA || !factionB) return 0;
  let score = factionAttitude(world, a, b) * 0.5;

  const villageA = world.villages.find((v) => v.id === factionA.villageId);
  const villageB = world.villages.find((v) => v.id === factionB.villageId);
  const foodA = villageA ? villageA.stock.food : 0;
  const foodB = villageB ? villageB.stock.food : 0;

  if (foodA < 30 && foodB < 30) {
    score -= 10;
  } else if (foodA < 30 && foodB >= 100) {
    score += 15;
  } else if (foodB < 30 && foodA >= 100) {
    score += 15;
  }

  score -= Math.abs(factionA.influence - factionB.influence) / 4;

  if (factionA.treasury > 150 && factionB.treasury > 150) score += 10;

  if (factionA.villageId === factionB.villageId) score -= 15;

  let starvationPenalty = 0;
  const seenVillages = new Set<string>();
  for (const villageId of [factionA.villageId, factionB.villageId]) {
    if (seenVillages.has(villageId)) continue;
    seenVillages.add(villageId);
    const deaths = countDeaths(world, villageId);
    starvationPenalty += 2 * deaths.starvation;
  }
  score -= Math.min(20, starvationPenalty);

  return Math.round(clamp(score, -100, 100));
}

/**
 * Map a numeric relation score to a relation kind: >= 40 allied, <= -40
 * hostile, otherwise neutral.
 */
export function relationBucket(score: number): RelationKind {
  if (score >= 40) return "allied";
  if (score <= -40) return "hostile";
  return "neutral";
}

/**
 * Pure assessment of a faction's rebellion risk (0..100) and the triggers that
 * fired. Does not emit events itself — emission is performed by
 * simulatePolitics with a 10-day cooldown per faction.
 */
export function assessRebellionRisk(
  world: WorldState,
  faction: Faction,
): { risk: number; triggers: string[] } {
  const legitimacy = deriveLegitimacy(world, faction);
  const treasuryBonus = faction.treasury < 50 ? 10 : 0;
  const risk = Math.round(clamp(100 - legitimacy + treasuryBonus, 0, 100));
  const triggers: string[] = [];
  if (legitimacy < 30) triggers.push("legitimacy_below_30");
  if (faction.treasury < 50) triggers.push("treasury_below_50");
  const village = world.villages.find((v) => v.id === faction.villageId);
  if (village && village.stock.food < 30) triggers.push("food_shortage");
  return { risk, triggers };
}

/**
 * Day of the most recent event of the given type (optionally filtered by
 * actorId), or null when none exists. Pure read.
 */
export function lastEventDay(
  world: WorldState,
  type: string,
  actorId?: string,
): number | null {
  for (let i = world.events.length - 1; i >= 0; i--) {
    const ev = world.events[i];
    if (ev.type !== type) continue;
    if (actorId !== undefined && ev.actorId !== actorId) continue;
    return ev.day;
  }
  return null;
}

/**
 * Evaluate every faction pair and emit a single TREATY_SIGNED or
 * RELATION_CHANGED event when the computed relation bucket differs from the
 * current relation. ACTIVE since Agent 02's live NPC model writes real
 * relationships.
 */
export function evaluateDiplomacy(
  world: WorldState,
  emit: (event: WorldEvent) => void,
): void {
  const factions = [...world.factions].sort((x, y) =>
    x.id < y.id ? -1 : x.id > y.id ? 1 : 0,
  );
  for (let i = 0; i < factions.length; i++) {
    for (let j = i + 1; j < factions.length; j++) {
      const a = factions[i].id;
      const b = factions[j].id;
      const score = computeRelationScore(world, a, b);
      const current = getFactionRelation(world, a, b);
      const next = relationBucket(score);
      if (next === current.kind) continue;
      if (next === "allied") {
        emit(
          makeEvent(world, "TREATY_SIGNED", {
            actorId: a,
            targetId: b,
            data: { kind: "allied", score },
            consequences: ["alliance_formed"],
          }),
        );
      } else {
        emit(
          makeEvent(world, "RELATION_CHANGED", {
            actorId: a,
            targetId: b,
            data: { kind: next, score },
            consequences:
              next === "hostile" ? ["trade_suspended"] : ["tension_eased"],
          }),
        );
      }
    }
  }
}

/**
 * Tahap B (Agent B4) — rebellion constants. Thresholds are deliberately
 * conservative so a rebellion only fires in a genuinely collapsing faction:
 * legitimacy below 30 already requires heavy grievances (e.g. ~21 starvation
 * deaths plus a food shortage), and the 10k-day stability gate (20 surviving
 * scenarios must not newly go extinct) is what keeps the numbers here, not
 * the other way round.
 */
export const REBELLION_LEGITIMACY_THRESHOLD = 30;
/** A REBELLION_RISK signal counts as "recent" while it is at most this old. */
export const REBELLION_RISK_WINDOW_DAYS = 30;
/**
 * Cooldown per faction, in the same convention as the REBELLION_RISK
 * 10-day cooldown: a rebellion on day D blocks days D+1..D+30, so the next
 * one for the same faction is possible on D+31 at the earliest.
 */
export const REBELLION_COOLDOWN_DAYS = 30;
/** Influence the deposed faction loses in a rebellion. */
export const REBELLION_INFLUENCE_LOSS = 20;
/** Influence the victorious rival gains in a rebellion. */
export const REBELLION_VICTOR_INFLUENCE_GAIN = 5;
/** A treaty ally keeps at least this much food after giving aid. */
export const TREATY_AID_DONOR_FLOOR = 100;
/** Treaty aid brings a starving ally's food up to at most this much. */
export const TREATY_AID_RECIPIENT_TARGET = 30;
/** Maximum food units moved by one treaty-aid transfer per day. */
export const TREATY_AID_MAX = 20;
/** Food stock below this counts as famine for treaty aid (matches the
 *  food<30 penalty in deriveLegitimacy and the relief logic). */
export const FAMINE_FOOD_THRESHOLD = 30;

/**
 * Tahap B (Agent B4) — treaty food aid, the one mechanical effect of a
 * TREATY_SIGNED. For every allied faction pair (in deterministic id order):
 * when exactly one side's village is starving (food < 30) and the other
 * side's village holds a surplus (food >= 100), the surplus side sends food
 * to the starving side — free, no gold involved. The donor keeps at least
 * TREATY_AID_DONOR_FLOOR, the recipient is brought up to at most
 * TREATY_AID_RECIPIENT_TARGET, and at most TREATY_AID_MAX units move per
 * pair per day. Pairs sharing one village are skipped (moving food inside
 * the same village is a no-op). Aid is recorded as a HELP event with
 * treatyAid: true (no new event type exists for it; HELP is the closest
 * existing type and no reader treats HELP as an NPC-only event).
 *
 * Runs before resolveRebellions in simulatePolitics, so an ally's aid can
 * lift a village out of famine and save the regime the same day.
 * Deterministic: no randomness; pairs are visited in sorted id order.
 */
export function deliverTreatyAid(
  world: WorldState,
  emit: (event: WorldEvent) => void,
): void {
  const factions = [...world.factions].sort((x, y) =>
    x.id < y.id ? -1 : x.id > y.id ? 1 : 0,
  );
  for (let i = 0; i < factions.length; i++) {
    for (let j = i + 1; j < factions.length; j++) {
      const a = factions[i];
      const b = factions[j];
      if (getFactionRelation(world, a.id, b.id).kind !== "allied") continue;
      const villageA = world.villages.find((v) => v.id === a.villageId);
      const villageB = world.villages.find((v) => v.id === b.villageId);
      if (!villageA || !villageB || villageA.id === villageB.id) continue;
      const aStarving = villageA.stock.food < FAMINE_FOOD_THRESHOLD;
      const bStarving = villageB.stock.food < FAMINE_FOOD_THRESHOLD;
      if (aStarving === bStarving) continue;
      const donor = aStarving ? b : a;
      const recipient = aStarving ? a : b;
      const donorVillage = aStarving ? villageB : villageA;
      const recipientVillage = aStarving ? villageA : villageB;
      if (donorVillage.stock.food < TREATY_AID_DONOR_FLOOR) continue;
      const amount = Math.min(
        donorVillage.stock.food - TREATY_AID_DONOR_FLOOR,
        TREATY_AID_RECIPIENT_TARGET - recipientVillage.stock.food,
        TREATY_AID_MAX,
      );
      if (amount <= 0) continue;
      donorVillage.stock.food -= amount;
      recipientVillage.stock.food += amount;
      emit(
        makeEvent(world, "HELP", {
          actorId: donor.id,
          targetId: recipient.id,
          locationId: recipientVillage.id,
          data: { resource: "food", amount, treatyAid: true },
          consequences: ["treaty_aid", "famine_eased"],
        }),
      );
    }
  }
}

/**
 * Tahap B (Agent B4) — rebellion resolution: at most ONE rebellion per day
 * (the first qualifying faction in sorted id order). A faction rebels when
 * all three hold:
 *  1. deriveLegitimacy(faction) < REBELLION_LEGITIMACY_THRESHOLD (30);
 *  2. a REBELLION_RISK event for the faction is already in the event ledger
 *     from the last REBELLION_RISK_WINDOW_DAYS days — a risk signalled
 *     during the current day's loop is NOT visible yet (the engine only
 *     appends the day's events after the step), so a rebellion always lags
 *     its warning by at least one day;
 *  3. no REBELLION for the faction in the last REBELLION_COOLDOWN_DAYS days.
 *
 * Effects (all deterministic, no randomness):
 *  - every living member of the faction defects to the rival faction with
 *    the highest influence (tie-break: lowest faction id). Defection is by
 *    membership, not residence: in the normal case the faction's members
 *    all live in its home village, so this IS the village's population
 *    moving to the rival — "desa pindah ke faksi rival";
 *  - the seats swap: faction.villageId and rival.villageId exchange, so the
 *    rival now rules the conquered village and the deposed faction is
 *    exiled to the rival's old seat (a no-op when both already share one
 *    village, e.g. faction_01/faction_03 in village_01);
 *  - the deposed faction loses REBELLION_INFLUENCE_LOSS influence and half
 *    its treasury (rounded down); the victor gains
 *    REBELLION_VICTOR_INFLUENCE_GAIN influence;
 *  - emits REBELLION (village, from/to faction, legitimacy, defectors,
 *    influence + treasury before/after) and FACTION_INFLUENCE_CHANGED for
 *    each faction whose influence actually moved (rebellion-driven changes
 *    always emit, band crossing or not).
 *
 * Self-limiting: after a rebellion the deposed faction rules a different
 * village, so its legitimacy is re-derived from that village — in a healthy
 * world a rebellion never triggers at all, and in a totally collapsed world
 * regimes can flip back after the 30-day cooldown (documented limitation:
 * rebellion has no exhaustion beyond the cooldown).
 */
export function resolveRebellions(
  world: WorldState,
  emit: (event: WorldEvent) => void,
): void {
  const factions = [...world.factions].sort((x, y) =>
    x.id < y.id ? -1 : x.id > y.id ? 1 : 0,
  );
  for (const faction of factions) {
    const legitimacy = deriveLegitimacy(world, faction);
    if (legitimacy >= REBELLION_LEGITIMACY_THRESHOLD) continue;
    const lastRisk = lastEventDay(world, "REBELLION_RISK", faction.id);
    if (lastRisk === null || world.day - lastRisk > REBELLION_RISK_WINDOW_DAYS) {
      continue;
    }
    const lastRebellion = lastEventDay(world, "REBELLION", faction.id);
    if (
      lastRebellion !== null &&
      world.day - lastRebellion <= REBELLION_COOLDOWN_DAYS
    ) {
      continue;
    }
    const rivals = factions.filter((f) => f.id !== faction.id);
    if (rivals.length === 0) continue;
    let rival = rivals[0];
    for (const candidate of rivals) {
      if (
        candidate.influence > rival.influence ||
        (candidate.influence === rival.influence && candidate.id < rival.id)
      ) {
        rival = candidate;
      }
    }
    const village = world.villages.find((v) => v.id === faction.villageId);
    if (!village) continue;

    let defectors = 0;
    for (const npc of world.npcs) {
      if (npc.alive && npc.factionId === faction.id) {
        npc.factionId = rival.id;
        defectors++;
      }
    }

    const oldVillageId = faction.villageId;
    faction.villageId = rival.villageId;
    rival.villageId = oldVillageId;

    const influenceBefore = faction.influence;
    faction.influence = clamp(
      faction.influence - REBELLION_INFLUENCE_LOSS,
      0,
      100,
    );
    const rivalInfluenceBefore = rival.influence;
    rival.influence = clamp(
      rival.influence + REBELLION_VICTOR_INFLUENCE_GAIN,
      0,
      100,
    );
    const treasuryBefore = faction.treasury;
    faction.treasury = Math.floor(faction.treasury / 2);

    emit(
      makeEvent(world, "REBELLION", {
        actorId: faction.id,
        targetId: rival.id,
        locationId: village.id,
        data: {
          village: village.id,
          fromFaction: faction.id,
          toFaction: rival.id,
          legitimacy,
          defectors,
          influenceBefore,
          influenceAfter: faction.influence,
          treasuryBefore,
          treasuryAfter: faction.treasury,
        },
        consequences: ["village_seceded", "faction_weakened"],
      }),
    );
    emit(
      makeEvent(world, "FACTION_INFLUENCE_CHANGED", {
        actorId: faction.id,
        locationId: village.id,
        data: {
          before: influenceBefore,
          after: faction.influence,
          cause: "rebellion",
        },
        consequences: [],
      }),
    );
    if (rival.influence !== rivalInfluenceBefore) {
      emit(
        makeEvent(world, "FACTION_INFLUENCE_CHANGED", {
          actorId: rival.id,
          locationId: village.id,
          data: {
            before: rivalInfluenceBefore,
            after: rival.influence,
            cause: "rebellion_victory",
          },
          consequences: [],
        }),
      );
    }
    // At most one rebellion per day: the regime change above already
    // re-orders the world; the next qualifying faction waits until tomorrow.
    return;
  }
}

/**
 * Daily politics step. Wires diplomacy and rebellion (ACTIVE since Agent 02
 * delivered the live NPC model): calls evaluateDiplomacy once at the end and
 * emits REBELLION_RISK with a 10-day cooldown per faction. Only mutates
 * faction.influence and faction.treasury; all events go through `emit`.
 *
 * Tahap B (Agent B4): after the per-faction loop, treaty allies deliver food
 * aid to a starving ally (deliverTreatyAid — aid can ease the famine before
 * the rebellion check, so an ally can save a regime), then at most one
 * rebellion is resolved (resolveRebellions), then diplomacy is evaluated
 * against the new order.
 */
export function simulatePolitics(
  world: WorldState,
  rng: SeededRandom,
  emit: (event: WorldEvent) => void,
): void {
  const sorted = [...world.factions].sort((x, y) =>
    x.id < y.id ? -1 : x.id > y.id ? 1 : 0,
  );
  const tieValues = new Map<string, number>();
  for (const faction of sorted) {
    tieValues.set(faction.id, rng.next());
  }
  const ordered = [...sorted].sort((x, y) => {
    if (y.influence !== x.influence) return y.influence - x.influence;
    const tx = tieValues.get(x.id) ?? 0;
    const ty = tieValues.get(y.id) ?? 0;
    return tx - ty;
  });

  for (const faction of ordered) {
    const village = world.villages.find((v) => v.id === faction.villageId);
    if (!village) continue;

    let aliveCitizens = 0;
    for (const npc of world.npcs) {
      if (npc.alive && npc.villageId === village.id) aliveCitizens++;
    }

    const belief = getBelief(world, village.id);
    const taxIncome = Math.round(aliveCitizens * taxPerCitizen(belief));
    const treasuryBefore = faction.treasury;
    faction.treasury += taxIncome;

    if (village.stock.food < 30) {
      const reliefCost = aliveCitizens;
      faction.treasury = Math.max(0, faction.treasury - reliefCost);
    }

    const deaths = countDeaths(world, village.id);
    const target = clamp(
      50 +
        (village.stock.food >= 200 ? 10 : 0) -
        (village.stock.food < 30 ? 20 : 0) -
        Math.min(30, 3 * deaths.starvation) +
        (faction.treasury >= 300 ? 5 : 0),
      0,
      100,
    );
    const delta = clamp(target - faction.influence, -3, 3);
    const before = faction.influence;
    faction.influence = clamp(faction.influence + delta, 0, 100);

    if (Math.floor(before / 20) !== Math.floor(faction.influence / 20)) {
      emit(
        makeEvent(world, "FACTION_INFLUENCE_CHANGED", {
          actorId: faction.id,
          locationId: village.id,
          data: { before, after: faction.influence },
          consequences: [],
        }),
      );
    }

    if (treasuryBefore > 0 && faction.treasury === 0) {
      emit(
        makeEvent(world, "FACTION_BANKRUPT", {
          actorId: faction.id,
          locationId: village.id,
          data: { treasury: 0 },
          consequences: ["relief_unfunded"],
        }),
      );
    }

    const assessment = assessRebellionRisk(world, faction);
    if (assessment.risk >= 70) {
      const last = lastEventDay(world, "REBELLION_RISK", faction.id);
      if (last === null || last <= world.day - 11) {
        emit(
          makeEvent(world, "REBELLION_RISK", {
            actorId: faction.id,
            locationId: village.id,
            data: {
              risk: assessment.risk,
              legitimacy: deriveLegitimacy(world, faction),
            },
            consequences: ["unrest_spreads"],
          }),
        );
      }
    }
  }

  // Tahap B (Agent B4): treaty aid first (an ally can save the regime),
  // then at most one rebellion, then diplomacy against the new order.
  deliverTreatyAid(world, emit);
  resolveRebellions(world, emit);

  evaluateDiplomacy(world, emit);
}
