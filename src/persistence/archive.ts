/**
 * Event archive: best-effort full history for the Chaos Engine (Tahap D,
 * agent D3).
 *
 * The engine caps the live ledger at 5000 events (see
 * `src/simulation/engine.ts`); without an archive layer the oldest history
 * is silently lost once the cap is reached. This module moves the overflow
 * into an `EventArchive` instead of dropping it.
 *
 * Trade-off (documented, FROZEN_CONTRACTS §5/§12.3 B7): the 200-entry
 * chronicle is the PERMANENT record of major events; the archive is a
 * best-effort FULL history, capped at 20000 events because localStorage
 * cannot hold unbounded data. Once the archive itself is full, its oldest
 * events are dropped and counted in `droppedCount` — history older than
 * that is gone, but the chronicle still holds the major beats.
 *
 * The archive lives INSIDE `WorldState` as the optional field
 * `eventArchive` (see `src/core/types.ts`), managed by the engine at the
 * cap point (`src/simulation/engine.ts`): when the live ledger passes
 * 5000 events, the overflow moves here instead of being dropped. Because
 * it travels inside the world, every save path (world-only, GameSave v2,
 * snapshot ring, export) carries it automatically, and old saves load
 * with `undefined` (treated as empty). The archive is a pure
 * deterministic function of the event stream, so the simulation
 * trajectory and the stability gate are untouched by archiving.
 *
 * All functions here are pure: they never mutate their inputs and depend
 * on no RNG, clock, or DOM.
 */

import type { WorldEvent } from "../core/types";
import { fnv1a32 } from "./checksum";

/**
 * The archive of world events.
 *
 * Events are stored oldest-first in world order. `droppedCount` counts
 * archive events that were discarded because the archive itself hit its
 * cap; it is a lower bound on lost history and never decreases.
 */
export interface EventArchive {
  events: WorldEvent[];
  droppedCount: number;
}

/** Live ledger cap (mirrors the engine's 5000-event cap). */
export const LIVE_EVENT_CAP = 5000;

/** Archive cap: best-effort full history; oldest events drop past this. */
export const ARCHIVE_EVENT_CAP = 20000;

/** A fresh, empty archive. */
export function emptyArchive(): EventArchive {
  return { events: [], droppedCount: 0 };
}

/**
 * Move the oldest live events exceeding `cap` into the archive, preserving
 * order. Returns a new `kept` array (the last `cap` live events) and a new
 * archive object; neither input is mutated. If the combined archive exceeds
 * ARCHIVE_EVENT_CAP, the oldest archive events are dropped and
 * `droppedCount` grows by exactly that number. A `cap` of zero or less
 * archives everything.
 */
export function archiveOverflow(
  liveEvents: WorldEvent[],
  archive: EventArchive,
  cap = LIVE_EVENT_CAP,
): { kept: WorldEvent[]; archive: EventArchive } {
  const effectiveCap = cap > 0 ? cap : 0;
  const overflowCount = liveEvents.length - effectiveCap;
  const moved = overflowCount > 0 ? liveEvents.slice(0, overflowCount) : [];
  const kept =
    effectiveCap === 0
      ? []
      : overflowCount > 0
        ? liveEvents.slice(overflowCount)
        : liveEvents.slice();

  const combined = archive.events.concat(moved);
  const excess = combined.length - ARCHIVE_EVENT_CAP;
  const dropped = excess > 0 ? excess : 0;
  const events = dropped > 0 ? combined.slice(dropped) : combined;

  return {
    kept,
    archive: { events, droppedCount: archive.droppedCount + dropped },
  };
}

/**
 * Return archive events with fromDay <= day <= toDay, in archive order.
 * Returns an empty array for non-integer or inverted ranges.
 */
export function archivedEventsInRange(
  archive: EventArchive,
  fromDay: number,
  toDay: number,
): WorldEvent[] {
  if (!Number.isInteger(fromDay) || !Number.isInteger(toDay) || fromDay > toDay) {
    return [];
  }
  return archive.events.filter((event) => event.day >= fromDay && event.day <= toDay);
}

/**
 * Return archive events in range followed by live events in range, merged
 * in day order. Archive events come first on equal days (stable), since
 * the archive holds strictly older days in practice.
 */
export function allEventsInRange(
  liveEvents: WorldEvent[],
  archive: EventArchive,
  fromDay: number,
  toDay: number,
): WorldEvent[] {
  if (!Number.isInteger(fromDay) || !Number.isInteger(toDay) || fromDay > toDay) {
    return [];
  }
  const archived = archivedEventsInRange(archive, fromDay, toDay);
  const live = liveEvents.filter((event) => event.day >= fromDay && event.day <= toDay);

  const merged: WorldEvent[] = [];
  let ai = 0;
  let li = 0;
  while (ai < archived.length && li < live.length) {
    if (archived[ai].day <= live[li].day) {
      merged.push(archived[ai]);
      ai += 1;
    } else {
      merged.push(live[li]);
      li += 1;
    }
  }
  while (ai < archived.length) {
    merged.push(archived[ai]);
    ai += 1;
  }
  while (li < live.length) {
    merged.push(live[li]);
    li += 1;
  }
  return merged;
}

/**
 * Checksum of an archive; any added, removed, or edited event — or a
 * changed droppedCount — changes it. Same FNV-1a pattern as ledger.ts.
 */
export function archiveChecksum(archive: EventArchive): string {
  return fnv1a32(
    JSON.stringify({ events: archive.events, droppedCount: archive.droppedCount }),
  );
}

/** True when `checksum` matches the archive's current contents. */
export function verifyArchive(archive: EventArchive, checksum: string): boolean {
  return archiveChecksum(archive) === checksum;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

function isValidDataValue(value: unknown): value is string | number | boolean {
  if (typeof value === "string" || typeof value === "boolean") {
    return true;
  }
  return typeof value === "number" && Number.isFinite(value);
}

function isValidEvent(value: unknown): value is WorldEvent {
  if (!isPlainObject(value)) {
    return false;
  }
  if (typeof value.id !== "string" || value.id.length === 0) {
    return false;
  }
  if (typeof value.day !== "number" || !Number.isInteger(value.day) || value.day < 1) {
    return false;
  }
  if (typeof value.type !== "string" || value.type.length === 0) {
    return false;
  }
  if (
    value.actorId !== undefined &&
    (typeof value.actorId !== "string" || value.actorId.length === 0)
  ) {
    return false;
  }
  if (
    value.targetId !== undefined &&
    (typeof value.targetId !== "string" || value.targetId.length === 0)
  ) {
    return false;
  }
  if (
    value.locationId !== undefined &&
    (typeof value.locationId !== "string" || value.locationId.length === 0)
  ) {
    return false;
  }
  if (!isPlainObject(value.data)) {
    return false;
  }
  for (const key of Object.keys(value.data)) {
    if (!isValidDataValue(value.data[key])) {
      return false;
    }
  }
  if (!Array.isArray(value.consequences)) {
    return false;
  }
  for (const consequence of value.consequences) {
    if (typeof consequence !== "string") {
      return false;
    }
  }
  return true;
}

/**
 * Strictly validate an unknown value as an `EventArchive`. Returns null
 * (never throws) for malformed input: a non-object, a non-array `events`,
 * a non-integer or negative `droppedCount`, or any event failing the same
 * rules as `validateEvent` in validate.ts (duplicated here on purpose —
 * importing validate.ts would risk a circular import, and validateEvent
 * is not exported). Unknown extra fields are allowed.
 */
export function validateArchive(value: unknown): EventArchive | null {
  if (!isPlainObject(value)) {
    return null;
  }
  if (!Array.isArray(value.events)) {
    return null;
  }
  if (
    typeof value.droppedCount !== "number" ||
    !Number.isInteger(value.droppedCount) ||
    value.droppedCount < 0
  ) {
    return null;
  }
  for (const event of value.events) {
    if (!isValidEvent(event)) {
      return null;
    }
  }
  return value as unknown as EventArchive;
}
