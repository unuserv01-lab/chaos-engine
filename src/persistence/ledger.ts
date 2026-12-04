/**
 * Event ledger: read-only, append-only access to the world's event history.
 *
 * The engine owns the event array (it appends and caps it at 5000, see
 * `src/simulation/engine.ts`). This module only READS it: it never mutates
 * `world.events`, never reorders it, and never deletes entries.
 *
 * - `eventsInRange(world, fromDay, toDay)` returns a new array with the
 *   events whose `day` falls in the inclusive range, in world order.
 * - `ledgerChecksum(world)` is a checksum over the serialized event array;
 *   `verifyLedger` compares a stored checksum against the current events,
 *   so corruption or silent mutation of history is detected.
 * - `ledgerSummary(world)` gives the count and day span for HUD/QA use.
 */
import type { WorldEvent, WorldState } from "../core/types";
import { fnv1a32 } from "./checksum";

export interface LedgerSummary {
  /** Number of recorded events. */
  count: number;
  /** Day of the earliest event, or null when the ledger is empty. */
  firstDay: number | null;
  /** Day of the latest event, or null when the ledger is empty. */
  lastDay: number | null;
  /** Checksum of the current event array (see `ledgerChecksum`). */
  checksum: string;
}

/**
 * Events with `fromDay <= day <= toDay`, in world order. Returns an empty
 * array for an inverted or non-integer range instead of throwing.
 */
export function eventsInRange(world: WorldState, fromDay: number, toDay: number): WorldEvent[] {
  if (!Number.isInteger(fromDay) || !Number.isInteger(toDay) || fromDay > toDay) return [];
  return world.events.filter((event) => event.day >= fromDay && event.day <= toDay);
}

/** Checksum of the world's event array; any added, removed, or edited event changes it. */
export function ledgerChecksum(world: WorldState): string {
  return fnv1a32(JSON.stringify(world.events));
}

/** True when `checksum` matches the world's current event array. */
export function verifyLedger(world: WorldState, checksum: string): boolean {
  return ledgerChecksum(world) === checksum;
}

/** Count, day span, and checksum of the event ledger. */
export function ledgerSummary(world: WorldState): LedgerSummary {
  const days = world.events.map((event) => event.day);
  return {
    count: world.events.length,
    firstDay: days.length > 0 ? Math.min(...days) : null,
    lastDay: days.length > 0 ? Math.max(...days) : null,
    checksum: ledgerChecksum(world)
  };
}
