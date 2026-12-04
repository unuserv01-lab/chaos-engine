import type { NPC, Village, WorldEvent, WorldState } from "../../core/types";
import type { SeededRandom } from "../../core/seed";
import { isWanderTargetValid } from "../agents/wander";
import { getFactionRelation } from "../politics/politics";
import { shortageThreshold } from "../economy/economySystem";
import { VILLAGE_BIRTH_CAP } from "../lifecycle/lifecycle";

/**
 * Migration (Tahap B, Agent B3, 2 Des 2026) — NPCs change village when
 * pushed out of their home village and pulled toward another one.
 *
 * PUSH (home village, any one suffices; priority famine > shortage >
 * hostile):
 *   - famine: home food stock is exactly 0, or a FAMINE event fired for
 *     the village strictly within the last PUSH_WINDOW_DAYS days
 *     (event day > world.day - PUSH_WINDOW_DAYS — the same boundary
 *     convention as the economy's lastEventDay).
 *   - shortage: home food stock is below the economy shortage threshold,
 *     or a FOOD_SHORTAGE event fired for the village within the same
 *     lookback.
 *   - hostile: a living NPC of a faction hostile to this NPC's faction
 *     shares this NPC's village (co-residence, not faction home — a
 *     faction's home villageId is static, its members move).
 * PULL (destination village): food stock at or above PULL_FOOD_MIN and
 * water at or above PULL_WATER_MIN, AND living population below the
 * village birth cap (see ROOM below). Among pull villages the NPC prefers
 * one where it has a positive relationship with a living resident;
 * otherwise any pull village will do (see DEVIATION note below).
 *
 * ROOM (fix saga, Muse, 3 Dec 2026, Wave 2 gate): a village at/above the
 * birth cap (70) is NOT a pull village, however much food it holds. The
 * cap is the same VILLAGE_BIRTH_CAP births use, by design: a village at
 * the cap is demographically full — it cannot take more people, and it
 * cannot have children either. Without this, migration concentrates the
 * whole world into one village (measured in all four Wave 2 gate
 * failures: small-pop seed 7, recovery seeds 1234 + 99, peaceful seed
 * 1234 — the losing village empties by ~day 2000-5200, the surviving
 * village sits at/above the cap so births are blocked for thousands of
 * days, food grinds down on one village's production, and the old-age
 * cliff + a food-0 stretch finish the world at day ~5000-9200). With
 * room enforced, the outflow stops as soon as the destination fills:
 * the remaining residents stay, keep farming, and the home village
 * recovers instead of emptying — both villages stay populated and both
 * keep birthing. A pushed NPC with no pull village stays home (the push
 * is moot that day); it is not forced into a famine village.
 *
 * DEVIATION from the literal §12.3 wording ("surplus + ada relasi"):
 * relationships can only form between NPCs of the SAME village
 * (agentSystem SOCIALIZE peers are filtered by villageId, and villages
 * are 30+ tiles apart, so no cross-village contact ever happens). Making
 * ties a hard requirement would make migration unreachable in live play
 * — a placeholder, which the mandate forbids. Ties are therefore a
 * PREFERENCE (tie villages are chosen first), not a gate. Integrator may
 * overrule this and make ties mandatory once cross-village contact exists.
 *
 * Relocation is instant (the journey is represented by the two events):
 * MIGRATION_STARTED (locationId = home, data {from, to, reason}) then
 * MIGRATION_ARRIVED (locationId = destination, same data). The NPC is
 * placed within Chebyshev 3 of the destination centre, on a valid wander
 * tile (in bounds, not water); the wander system then treats the new
 * village as home. factionId is UNCHANGED — faction is identity, not
 * residence. village.population is NOT updated: it is already a stale
 * creation-time field (deaths never decrement it) and the economy derives
 * live population from NPC village membership instead.
 *
 * CAP: at most MAX_MIGRANTS_PER_VILLAGE_PER_DAY leave one source village
 * per simulateMigration call. The engine calls this once per day, so the
 * cap is per day in production. Each NPC is evaluated once per call, in
 * fixed array order: an NPC that migrates into a village is NOT
 * re-evaluated as a resident of that village in the same call.
 * (Events fired earlier in the same step by the economy phase live in the
 * engine's `emitted` array, not yet in world.events, so a FAMINE fired
 * today is only visible to the event-based push check tomorrow — the
 * stock-based check covers today immediately. An event already in the
 * ledger DOES count, including one dated today.)
 *
 * Determinism: only the passed rng is used, in fixed NPC array order, and
 * only for NPCs that actually migrate (destination pick among several
 * equal candidates + arrival scatter). No Math.random / Date.now.
 */

/** Days back a FAMINE / FOOD_SHORTAGE event still counts as a push. */
export const PUSH_WINDOW_DAYS = 10;
/** Max NPCs leaving one source village per call (= per day in production). */
export const MAX_MIGRANTS_PER_VILLAGE_PER_DAY = 2;
/** Food stock a destination village needs to count as surplus. */
export const PULL_FOOD_MIN = 100;
/** Water stock a destination village needs to count as survivable. */
export const PULL_WATER_MIN = 30;
/** Arrival scatter radius around the destination centre (== WANDER_RADIUS). */
export const ARRIVAL_SCATTER = 3;
/** Scatter attempts before the deterministic fallback scan runs. */
export const ARRIVAL_MAX_ATTEMPTS = 8;

export type MigrationReason = "famine" | "shortage" | "hostile";

export interface MigrationOptions {
  /** Skip one NPC entirely (the player NPC in Mortal mode). Mirrors the
   *  excludeNpcId option of simulateAgents / wanderNPCs. */
  excludeNpcId?: string;
}

export interface PushAssessment {
  pushed: boolean;
  reason: MigrationReason | null;
}

/** Village-level push (famine / shortage); the hostile push is per-NPC. */
export interface VillagePush {
  pushed: boolean;
  reason: "famine" | "shortage" | null;
}

function countLiving(world: WorldState, villageId: string): number {
  let n = 0;
  for (const npc of world.npcs) {
    if (npc.alive && npc.villageId === villageId) n++;
  }
  return n;
}

/**
 * True when an event of `type` fired for `locationId` strictly within the
 * last PUSH_WINDOW_DAYS days (event day > world.day - PUSH_WINDOW_DAYS;
 * an event exactly PUSH_WINDOW_DAYS old does NOT count — the same boundary
 * convention as the economy's lastEventDay). Scans backwards and stops at
 * the lookback edge (events are day-ordered, append-only) — the same
 * assumption the economy's scan makes. Only events already in world.events
 * are visible; events emitted earlier in the current step are not yet in
 * the ledger.
 */
export function recentEvent(
  world: WorldState,
  type: string,
  locationId: string,
): boolean {
  const cutoff = world.day - PUSH_WINDOW_DAYS;
  for (let i = world.events.length - 1; i >= 0; i--) {
    const e = world.events[i];
    if (e.day <= cutoff) return false;
    if (e.type === type && e.locationId === locationId) return true;
  }
  return false;
}

/**
 * True when a living NPC of a faction hostile to this NPC's faction shares
 * this NPC's village. Co-residence is checked on living NPCs, not on the
 * static faction home village: after migration a faction's members may
 * live elsewhere, and a hostile faction with no one left in the village
 * pushes nobody. Reads the diplomatic ledger (getFactionRelation); a fresh
 * world has no relation events, so this is neutral (false) until diplomacy
 * turns hostile.
 */
export function isHostilePush(world: WorldState, npc: NPC): boolean {
  for (const other of world.npcs) {
    if (!other.alive || other.id === npc.id) continue;
    if (other.villageId !== npc.villageId) continue;
    if (other.factionId === npc.factionId) continue;
    if (getFactionRelation(world, npc.factionId, other.factionId).kind === "hostile") {
      return true;
    }
  }
  return false;
}

/**
 * Village-level push assessment (famine / shortage only). Pure read;
 * computed once per village per call by simulateMigration.
 */
export function assessVillagePush(world: WorldState, village: Village): VillagePush {
  if (
    village.stock.food === 0 ||
    recentEvent(world, "FAMINE", village.id)
  ) {
    return { pushed: true, reason: "famine" };
  }
  const livePop = countLiving(world, village.id);
  if (
    village.stock.food < shortageThreshold("food", livePop) ||
    recentEvent(world, "FOOD_SHORTAGE", village.id)
  ) {
    return { pushed: true, reason: "shortage" };
  }
  return { pushed: false, reason: null };
}

/**
 * Push assessment for one NPC. Priority: famine, then shortage (both
 * village-level), then hostile (per-NPC). Pure read (no mutation, no rng).
 */
export function assessPush(
  world: WorldState,
  home: Village,
  npc: NPC,
): PushAssessment {
  const villagePush = assessVillagePush(world, home);
  if (villagePush.pushed) {
    return { pushed: true, reason: villagePush.reason };
  }
  if (isHostilePush(world, npc)) {
    return { pushed: true, reason: "hostile" };
  }
  return { pushed: false, reason: null };
}

/**
 * True when a village can receive migrants: food comfortably above the
 * shortage threshold and water not in shortage, AND the village has room
 * (living population below the birth cap — see ROOM in the module doc).
 * Needs the world because `village.population` is a stale creation-time
 * field; the live count comes from NPC village membership.
 */
export function isPullVillage(world: WorldState, village: Village): boolean {
  return (
    village.stock.food >= PULL_FOOD_MIN &&
    village.stock.water >= PULL_WATER_MIN &&
    countLiving(world, village.id) < VILLAGE_BIRTH_CAP
  );
}

/**
 * True when the NPC has a positive relationship (> 0) with at least one
 * living resident of `villageId` (itself excluded — a positive
 * self-relationship is not a tie). Relationships only exist between
 * co-villagers in the current sim, so this is usually false across
 * villages — see the module DEVIATION note.
 */
export function hasTiesInVillage(
  npc: NPC,
  world: WorldState,
  villageId: string,
): boolean {
  for (const [otherId, value] of Object.entries(npc.relationships)) {
    if (otherId === npc.id || value <= 0) continue;
    const other = world.npcs.find((n) => n.id === otherId);
    if (other !== undefined && other.alive && other.villageId === villageId) {
      return true;
    }
  }
  return false;
}

/**
 * Pick a destination for a pushed NPC: a pull village other than home.
 * Villages where the NPC has ties are preferred; among equal candidates
 * the rng picks. Returns null when no village qualifies.
 */
export function chooseDestination(
  world: WorldState,
  rng: SeededRandom,
  npc: NPC,
  home: Village,
): Village | null {
  const pulls = world.villages.filter(
    (v) => v.id !== home.id && isPullVillage(world, v),
  );
  if (pulls.length === 0) return null;
  const withTies = pulls.filter((v) => hasTiesInVillage(npc, world, v.id));
  const pool = withTies.length > 0 ? withTies : pulls;
  if (pool.length === 1) return pool[0];
  return rng.pick(pool);
}

/**
 * Arrival tile for a migrant: a valid wander tile near the destination
 * centre. First tries ARRIVAL_MAX_ATTEMPTS scattered offsets from the rng;
 * if all fail (e.g. the centre is hemmed in by water), falls back to a
 * deterministic row-major scan (dy, then dx) for the first valid tile;
 * the centre itself is the last resort (valid by construction in
 * generated worlds — createWorld places villages on land, and the wander
 * suite pins it). The returned tile is always in bounds and not water
 * unless even the centre is water in a hand-built world.
 */
export function arrivalTile(
  world: WorldState,
  rng: SeededRandom,
  dest: Village,
): [number, number] {
  for (let attempt = 0; attempt < ARRIVAL_MAX_ATTEMPTS; attempt++) {
    const x = dest.x + rng.int(-ARRIVAL_SCATTER, ARRIVAL_SCATTER);
    const y = dest.y + rng.int(-ARRIVAL_SCATTER, ARRIVAL_SCATTER);
    if (isWanderTargetValid(world, dest, x, y)) return [x, y];
  }
  for (let dy = -ARRIVAL_SCATTER; dy <= ARRIVAL_SCATTER; dy++) {
    for (let dx = -ARRIVAL_SCATTER; dx <= ARRIVAL_SCATTER; dx++) {
      const x = dest.x + dx;
      const y = dest.y + dy;
      if (isWanderTargetValid(world, dest, x, y)) return [x, y];
    }
  }
  return [dest.x, dest.y];
}

function makeEvent(
  world: WorldState,
  type: string,
  fields: {
    actorId?: string;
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
  if (fields.locationId !== undefined) event.locationId = fields.locationId;
  return event;
}

/**
 * Factions that have a hostile co-resident, per village — computed ONCE
 * per simulateMigration call.
 *
 * PERF (Muse, 3 Des 2026): the hostile push predicate is identical for
 * every NPC of a faction in a village, but the old code evaluated it per
 * NPC via isHostilePush, which calls getFactionRelation once per
 * co-villager of another faction — and getFactionRelation scans the WHOLE
 * event ledger (a fresh world has no TREATY_SIGNED / RELATION_CHANGED
 * events, so every call walks all ~5000 events). That was ~6,300
 * full-ledger scans/day: migration cost grew linearly with the ledger
 * (probe-fix1-profile, peaceful seed 731942: 0.21 ms/day at days 1-500
 * → 132.39 ms/day at days 4501-5000, ~96% of step time). Hoisting the
 * check to one getFactionRelation call per faction pair present in a
 * village (max 3 pairs x 2 villages = 6 calls/day) collapses it.
 *
 * BEHAVIOUR-IDENTICAL: getFactionRelation is symmetric (the pair is
 * normalised, either direction matches), and a faction counts as present
 * exactly when it has >= 1 living member in the village — the same
 * existence the per-NPC loop checked. No rng is involved, so the
 * simulation trajectory is unchanged (verified: post-fix 10,000-day
 * peaceful probe reproduces the pre-fix result exactly).
 */
function hostileFactionsByVillage(world: WorldState): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const village of world.villages) {
    const present: string[] = [];
    for (const npc of world.npcs) {
      if (npc.alive && npc.villageId === village.id && !present.includes(npc.factionId)) {
        present.push(npc.factionId);
      }
    }
    const hostile = new Set<string>();
    for (let i = 0; i < present.length; i++) {
      for (let j = i + 1; j < present.length; j++) {
        if (getFactionRelation(world, present[i], present[j]).kind === "hostile") {
          hostile.add(present[i]);
          hostile.add(present[j]);
        }
      }
    }
    out.set(village.id, hostile);
  }
  return out;
}

/**
 * One day of migration, in fixed NPC array order. Living NPCs pushed out
 * of their home village move to a pull village (max
 * MAX_MIGRANTS_PER_VILLAGE_PER_DAY per source village per call), emitting
 * MIGRATION_STARTED then MIGRATION_ARRIVED each. NPCs with no pull
 * destination stay. The player NPC can be excluded via
 * options.excludeNpcId. Village-level push is assessed once per village
 * per call; only the hostile check runs per NPC.
 */
export function simulateMigration(
  world: WorldState,
  rng: SeededRandom,
  emit: (event: WorldEvent) => void,
  options?: MigrationOptions,
): void {
  const villagePushes = new Map<string, VillagePush>(
    world.villages.map((v) => [v.id, assessVillagePush(world, v)]),
  );
  // Hostile push is per-(village, faction), not per NPC — see
  // hostileFactionsByVillage. One lookup per NPC instead of a
  // full-ledger scan per co-villager (perf fix, 3 Des 2026).
  const hostileByVillage = hostileFactionsByVillage(world);
  const movedPerSource = new Map<string, number>();
  for (const npc of world.npcs) {
    if (!npc.alive) continue;
    if (options?.excludeNpcId !== undefined && npc.id === options.excludeNpcId) {
      continue;
    }
    const home = world.villages.find((v) => v.id === npc.villageId);
    if (home === undefined) continue;
    const moved = movedPerSource.get(home.id) ?? 0;
    if (moved >= MAX_MIGRANTS_PER_VILLAGE_PER_DAY) continue;
    const villagePush = villagePushes.get(home.id);
    let reason: MigrationReason | null = null;
    if (villagePush !== undefined && villagePush.pushed) {
      reason = villagePush.reason;
    } else if (hostileByVillage.get(home.id)?.has(npc.factionId)) {
      reason = "hostile";
    }
    if (reason === null) continue;
    const dest = chooseDestination(world, rng, npc, home);
    if (dest === null) continue;

    const fromId = home.id;
    const [x, y] = arrivalTile(world, rng, dest);
    npc.villageId = dest.id;
    npc.x = x;
    npc.y = y;
    movedPerSource.set(home.id, moved + 1);

    emit(
      makeEvent(world, "MIGRATION_STARTED", {
        actorId: npc.id,
        locationId: fromId,
        data: { from: fromId, to: dest.id, reason },
        consequences: ["population_shift"],
      }),
    );
    emit(
      makeEvent(world, "MIGRATION_ARRIVED", {
        actorId: npc.id,
        locationId: dest.id,
        data: { from: fromId, to: dest.id, reason },
        consequences: ["population_shift"],
      }),
    );
  }
}
