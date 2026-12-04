import type { Village, WorldEvent, WorldState } from "../../core/types";

/**
 * Cultural belief axes for a village, each on a 0..100 integer scale.
 *
 * - `sharing`: willingness to redistribute stock and tolerate taxation.
 * - `martial`: appetite for armed conflict and defense.
 * - `piety`: attachment to ritual and tradition.
 */
export interface BeliefProfile {
  sharing: number;
  martial: number;
  piety: number;
}

/**
 * Per-village baseline beliefs used before any world facts shift them.
 * Villages absent from this map fall back to {@link DEFAULT_BELIEF}.
 */
export const BELIEF_BASELINES: Readonly<Record<string, BeliefProfile>> = {
  village_01: { sharing: 55, martial: 40, piety: 50 },
  village_02: { sharing: 45, martial: 55, piety: 35 },
};

/** Neutral belief profile used for unknown villages and default comparisons. */
export const DEFAULT_BELIEF: BeliefProfile = { sharing: 50, martial: 50, piety: 50 };

/**
 * Counts dead NPCs belonging to a village, split by likely cause.
 *
 * An NPC counts as a starvation death when its hunger is at least 95, and as a
 * dehydration death when its thirst is at least 98 (hunger is checked first).
 * `total` counts every dead NPC of the village regardless of cause.
 *
 * Pure read: the world state is not mutated.
 *
 * @param world - World state to scan.
 * @param villageId - Village whose dead are counted.
 * @returns Starvation, dehydration and total death counts.
 */
export function countDeaths(
  world: WorldState,
  villageId: string,
): { starvation: number; dehydration: number; total: number } {
  let starvation = 0;
  let dehydration = 0;
  let total = 0;
  for (const npc of world.npcs) {
    if (npc.villageId !== villageId || npc.alive) {
      continue;
    }
    total += 1;
    if (npc.needs.hunger >= 95) {
      starvation += 1;
    } else if (npc.needs.thirst >= 98) {
      dehydration += 1;
    }
  }
  return { starvation, dehydration, total };
}

/**
 * Incremental index over one event ledger (E5, Tahap E).
 *
 * Before E5, `countFoodShortages` scanned the whole `world.events` array and
 * `lastRecordedBelief` scanned it backwards, once per village per day — so a
 * run's cost grew with the square of its length. This index folds each event
 * exactly once, the first time it is seen, and answers both queries from the
 * folded totals; later calls only fold the newly appended tail.
 *
 * The index holds NO authoritative data: it is a pure memo of a deterministic
 * function of the ledger, so dropping it can never change a result. It is
 * keyed by ledger array identity in a WeakMap, so a discarded ledger (engine
 * archive swap, save/load round-trip, fresh world) drops its index
 * automatically and the next query rebuilds from scratch.
 *
 * Correctness rests on the frozen append-only ledger contract
 * (FROZEN_CONTRACTS §5): events are only ever appended to `world.events`;
 * the engine's 5000-event cap replaces the array with a fresh one
 * (`archiveOverflow` returns a new `kept` array), which the WeakMap sees as
 * a new key. Two cheap guards catch in-place edits anyway: a shorter ledger
 * than the folded prefix, or a changed id at either end of the folded
 * prefix, both trigger a full rebuild. An in-place interior swap that kept
 * the length and both boundary ids would slip past the guards — that cannot
 * happen under the append-only contract, and the golden trajectory test
 * (`tests/e5-trajectory.test.ts`) pins the behaviour end to end.
 */
interface BeliefEventIndex {
  /** Number of leading events already folded into this index. */
  scanned: number;
  /** Id of the first event folded; guards against in-place ledger edits. */
  firstId: string | undefined;
  /** Id of the last event folded; guards against in-place ledger edits. */
  lastScannedId: string | undefined;
  /** FOOD_SHORTAGE counts per village over the folded prefix. */
  shortages: Map<string, number>;
  /** Newest BELIEF_SHIFTED profile per village over the folded prefix. */
  lastShift: Map<string, BeliefProfile>;
}

/** One memoised index per ledger array identity; see {@link BeliefEventIndex}. */
const eventIndexes = new WeakMap<readonly WorldEvent[], BeliefEventIndex>();

/** Reads an axis from event data, falling back when absent or non-numeric. */
function readAxis(data: Record<string, string | number | boolean>, key: string, fallback: number): number {
  const value = data[key];
  return typeof value === "number" ? value : fallback;
}

/** Folds one event into the index. Events without a location can never match a village query. */
function foldEvent(index: BeliefEventIndex, event: WorldEvent): void {
  const locationId = event.locationId;
  if (locationId === undefined) {
    return;
  }
  if (event.type === "FOOD_SHORTAGE") {
    index.shortages.set(locationId, (index.shortages.get(locationId) ?? 0) + 1);
  } else if (event.type === "BELIEF_SHIFTED") {
    const baseline = BELIEF_BASELINES[locationId] ?? DEFAULT_BELIEF;
    index.lastShift.set(locationId, {
      sharing: readAxis(event.data, "sharing", baseline.sharing),
      martial: readAxis(event.data, "martial", baseline.martial),
      piety: readAxis(event.data, "piety", baseline.piety),
    });
  }
}

/**
 * Returns the index for a ledger, folding only events appended since the
 * last call (or rebuilding from scratch when the ledger was replaced or
 * edited in place — see {@link BeliefEventIndex}).
 */
function indexFor(events: readonly WorldEvent[]): BeliefEventIndex {
  let index = eventIndexes.get(events);
  if (index === undefined) {
    index = {
      scanned: 0,
      firstId: undefined,
      lastScannedId: undefined,
      shortages: new Map<string, number>(),
      lastShift: new Map<string, BeliefProfile>(),
    };
    eventIndexes.set(events, index);
  }
  const stale =
    events.length < index.scanned ||
    (index.scanned > 0 &&
      (events[0]?.id !== index.firstId || events[index.scanned - 1]?.id !== index.lastScannedId));
  if (stale) {
    index.scanned = 0;
    index.firstId = undefined;
    index.lastScannedId = undefined;
    index.shortages.clear();
    index.lastShift.clear();
  }
  for (let i = index.scanned; i < events.length; i += 1) {
    foldEvent(index, events[i]);
  }
  if (events.length > 0) {
    index.firstId = events[0]?.id;
    index.lastScannedId = events[events.length - 1]?.id;
  }
  index.scanned = events.length;
  return index;
}

/**
 * Counts recorded FOOD_SHORTAGE events located in a village.
 *
 * Answered from the incremental ledger index (see {@link BeliefEventIndex}):
 * identical result to a full scan, but each event is folded only once.
 *
 * Pure read: the world state is not mutated.
 *
 * @param world - World state whose event log is counted.
 * @param villageId - Village whose shortages are counted.
 * @returns Number of matching events.
 */
export function countFoodShortages(world: WorldState, villageId: string): number {
  return indexFor(world.events).shortages.get(villageId) ?? 0;
}

/** Clamps a numeric value to the inclusive integer range 0..100. */
function clampAxis(value: number): number {
  const rounded = Math.round(value);
  if (rounded < 0) {
    return 0;
  }
  if (rounded > 100) {
    return 100;
  }
  return rounded;
}

/**
 * Derives the current belief profile of a village from world facts.
 *
 * Starts from the village baseline (or {@link DEFAULT_BELIEF} for unknown
 * villages) and applies deterministic shifts: starvation deaths raise sharing,
 * food shortages lower it, and any deaths raise martial and piety. The result
 * is clamped to 0..100 and rounded to integers.
 *
 * Pure function: the world state is not mutated.
 *
 * @param world - World state supplying the underlying facts.
 * @param villageId - Village whose beliefs are derived.
 * @returns The derived belief profile.
 */
export function getBelief(world: WorldState, villageId: string): BeliefProfile {
  const baseline = BELIEF_BASELINES[villageId] ?? DEFAULT_BELIEF;
  const deaths = countDeaths(world, villageId);
  const shortages = countFoodShortages(world, villageId);

  const sharing = baseline.sharing + Math.min(20, 2 * deaths.starvation) - Math.min(10, shortages);
  const martial = baseline.martial + Math.min(15, deaths.total);
  const piety = baseline.piety + Math.min(10, deaths.total);

  return {
    sharing: clampAxis(sharing),
    martial: clampAxis(martial),
    piety: clampAxis(piety),
  };
}

/**
 * Computes the per-citizen tax multiplier implied by a belief profile.
 *
 * Ranges from 0.75 for a maximally hoarding village to 1.25 for a maximally
 * sharing one, centred on 1.0 at a sharing value of 50.
 *
 * @param profile - Belief profile to evaluate.
 * @returns Tax multiplier in the range 0.75..1.25.
 */
export function taxPerCitizen(profile: BeliefProfile): number {
  return 1 + (profile.sharing - 50) / 200;
}

/**
 * Finds the most recently recorded BELIEF_SHIFTED event for a village.
 *
 * Answered from the incremental ledger index (see {@link BeliefEventIndex}):
 * the newest matching event's recorded profile. Missing or non-numeric
 * fields fall back to the village baseline. Returns `null` when the village
 * has no recorded shift. Identical result to the previous backwards scan.
 *
 * Pure read: the world state is not mutated.
 *
 * @param world - World state whose event log is searched.
 * @param villageId - Village whose latest recorded belief is sought.
 * @returns The recorded profile, or `null` if none exists.
 */
export function lastRecordedBelief(world: WorldState, villageId: string): BeliefProfile | null {
  return indexFor(world.events).lastShift.get(villageId) ?? null;
}

/**
 * Advances belief simulation for every village, emitting shift events.
 *
 * Villages are processed in stable id order. For each village the derived
 * belief is compared against the last recorded belief (or its baseline); when
 * any axis moved by at least 10, a single BELIEF_SHIFTED event is emitted.
 * At most one event is produced per village per call.
 *
 * Mutates only `world.nextEventNumber` via event id allocation; emitted events
 * are handed to `emit` and not appended to the world.
 *
 * @param world - World state supplying facts and event numbering.
 * @param emit - Callback receiving each generated event.
 */
export function simulateBeliefs(world: WorldState, emit: (event: WorldEvent) => void): void {
  const villages: Village[] = [...world.villages].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const village of villages) {
    const current = getBelief(world, village.id);
    const previous = lastRecordedBelief(world, village.id) ?? BELIEF_BASELINES[village.id] ?? DEFAULT_BELIEF;
    const shifted =
      Math.abs(current.sharing - previous.sharing) >= 10 ||
      Math.abs(current.martial - previous.martial) >= 10 ||
      Math.abs(current.piety - previous.piety) >= 10;
    if (!shifted) {
      continue;
    }
    const event: WorldEvent = {
      id: `event_${String(world.nextEventNumber++).padStart(6, "0")}`,
      day: world.day,
      type: "BELIEF_SHIFTED",
      locationId: village.id,
      data: {
        sharing: current.sharing,
        martial: current.martial,
        piety: current.piety,
      },
      consequences: ["tax_tolerance_changed"],
    };
    emit(event);
  }
}
