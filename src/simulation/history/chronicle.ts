/**
 * Chronicle — permanent readable history of major events (Tahap B, agent B7,
 * FROZEN_CONTRACTS §12.3).
 *
 * The event ledger (`world.events`) is capped at 5000 and trims old entries,
 * so it cannot serve as history. The chronicle records ONE line per MAJOR
 * event, keeps at most 200 lines (oldest dropped), and lives in the optional
 * `WorldState.chronicle` field — so it survives save/load round-trips
 * (validateWorld passes unknown fields through unchanged; the field is
 * additive, version stays 1) and an event from 100 days ago is still there.
 *
 * PURE + DETERMINISTIC: no randomness of any kind (no SeededRandom needed,
 * no Math.random, no Date.now). Entry text is produced by `formatEventLine`
 * at record time, so NPC/village names are resolved while the ledger still
 * holds them; the text is then frozen and stays readable even after the
 * actor dies. Entries are stored oldest-first; the panel renders newest-first.
 *
 * DEVIATION FROM §12.3 (documented, reversible — one entry in the set
 * below): the frozen list names NPC_DIED but not DEATH_OLD_AGE, yet old-age
 * deaths emit ONLY DEATH_OLD_AGE (lifecycle.ts) and never NPC_DIED
 * (agentSystem.ts emits NPC_DIED only for starvation/dehydration). A literal
 * reading would hide every old-age death — the most common death in a
 * 10,000-day run — from the history the chronicle exists to keep. DEATH_OLD_AGE
 * carries the same shape (actor + location + `data.cause: "old_age"`), so it
 * is recorded as a death on the same terms. If the chief architect wants the
 * literal list, delete the DEATH_OLD_AGE line below and its test.
 */
import type { ChronicleEntry, WorldEvent, WorldState } from "../../core/types";
import { formatEventLine } from "../../interface/format";
import { seasonOf, yearOf } from "../ecology/seasons";

/** Maximum chronicle lines kept per world; oldest entries are dropped. */
export const CHRONICLE_MAX_ENTRIES = 200;

/**
 * Major event types recorded in the chronicle (FROZEN list from §12.3, plus
 * DEATH_OLD_AGE — see the deviation note at the top of this file — and the
 * 4 Dec 2026 owner-approved amendment below).
 * Everything else — TRADE, MIGRATION_STARTED, RELATION_DECAYED, routine
 * agent/economy chatter — is deliberately NOT recorded.
 */
export const CHRONICLE_MAJOR_EVENT_TYPES: ReadonlySet<string> = new Set([
  "NPC_DIED",
  "DEATH_OLD_AGE",
  "BIRTH",
  "MIGRATION_ARRIVED",
  "REBELLION",
  "TREATY_SIGNED",
  "FAMINE",
  "DROUGHT",
  "SEASON_CHANGED",
  // AMENDMENT 4 Dec 2026 (owner-approved): the chronicle should show
  // fights, faction raids, offered quests and legacies too. Previously
  // pinned as absent by C6-10b; the owner decided to add them.
  "COMBAT",
  "RAID",
  "QUEST_OFFERED",
  "LEGACY",
]);

/** True when an event type belongs in the chronicle. */
export function isChronicleEvent(type: string): boolean {
  return CHRONICLE_MAJOR_EVENT_TYPES.has(type);
}

/** The world's chronicle lines, oldest-first; empty when never recorded. */
export function chronicleEntries(world: WorldState): ChronicleEntry[] {
  return world.chronicle ?? [];
}

/**
 * Record one event in the chronicle when it is a major event.
 * Returns true when a line was appended, false when the event was skipped.
 * Lazily creates `world.chronicle` on first use (old saves have none).
 * Enforces the 200-line cap by dropping the oldest lines.
 */
export function recordChronicle(world: WorldState, event: WorldEvent): boolean {
  if (!isChronicleEvent(event.type)) return false;
  const entries = world.chronicle ?? (world.chronicle = []);
  entries.push({
    day: event.day,
    year: yearOf(event.day),
    season: seasonOf(event.day),
    text: formatEventLine(event, world),
  });
  if (entries.length > CHRONICLE_MAX_ENTRIES) {
    entries.splice(0, entries.length - CHRONICLE_MAX_ENTRIES);
  }
  return true;
}

/**
 * Rebuild the chronicle from scratch from the world's event ledger, in
 * ledger order. Idempotent: calling it twice yields the same chronicle.
 * Use at load time to backfill worlds saved before the chronicle existed,
 * or after any ledger repair. Returns the rebuilt chronicle.
 */
export function buildChronicle(world: WorldState): ChronicleEntry[] {
  world.chronicle = [];
  for (const event of world.events) {
    recordChronicle(world, event);
  }
  return world.chronicle;
}
