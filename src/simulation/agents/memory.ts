import type { Memory, NPC } from "../../core/types";

/**
 * Per-memory-type time-to-live in days. A memory of a given type expires
 * once currentDay exceeds memory.day + its TTL.
 */
export const MEMORY_TTL_DAYS: Readonly<Record<string, number>> = {
  GOSSIP: 3,
  GRUDGE: 30,
  HELP: 14,
  TRADE: 7,
  DEATH_WITNESSED: 60,
  FRIENDSHIP: 30,
};

/**
 * Fallback TTL (in days) used for memory types not present in MEMORY_TTL_DAYS.
 */
export const DEFAULT_MEMORY_TTL_DAYS = 7;

/**
 * Hard cap on the number of memories an NPC may retain; overflow is evicted
 * by lowest importance, then oldest, then earliest in array order.
 */
export const MAX_MEMORIES_PER_NPC = 50;

/**
 * Resolves the TTL in days for a memory type, falling back to the default.
 */
export function ttlForMemoryType(type: string): number {
  const ttl = MEMORY_TTL_DAYS[type];
  return ttl === undefined ? DEFAULT_MEMORY_TTL_DAYS : ttl;
}

/**
 * Determines whether a memory has expired relative to the current day.
 * Expired when currentDay > memory.day + ttlForMemoryType(memory.type).
 */
export function isMemoryExpired(memory: Memory, currentDay: number): boolean {
  return currentDay > memory.day + ttlForMemoryType(memory.type);
}

/**
 * Appends a memory to the NPC and enforces the per-NPC cap by evicting a
 * single worst memory (lowest importance, then oldest day, then earliest
 * array index) while the cap is exceeded.
 *
 * OBS-TA-01 (Tahap A integration): CHAT memories from the same day as the
 * memory being recorded are NEVER evicted — they are the storage of the
 * once-per-day talk cooldown (dialogue.ts checks for a CHAT memory with
 * day === world.day). Evicting one silently drops the cooldown and lets
 * talk spam +2 without limit. If every memory is a protected same-day
 * CHAT (only possible after ~50 talks in one day), the oldest CHAT is
 * evicted as a last resort.
 */
export function recordMemory(npc: NPC, memory: Memory): void {
  npc.memories.push(memory);

  while (npc.memories.length > MAX_MEMORIES_PER_NPC) {
    let worstIndex = -1;
    let worst: Memory | undefined;

    for (let i = 0; i < npc.memories.length; i++) {
      const candidate = npc.memories[i];
      // Same-day CHAT memories carry the talk cooldown — do not evict them.
      if (candidate.type === "CHAT" && candidate.day === memory.day) continue;
      if (
        worst === undefined ||
        candidate.importance < worst.importance ||
        (candidate.importance === worst.importance && candidate.day < worst.day)
      ) {
        worst = candidate;
        worstIndex = i;
      }
    }

    // All memories are protected same-day CHAT: evict the oldest one.
    if (worstIndex < 0) {
      let oldestIndex = 0;
      for (let i = 1; i < npc.memories.length; i++) {
        if (npc.memories[i].day < npc.memories[oldestIndex].day) oldestIndex = i;
      }
      worstIndex = oldestIndex;
    }

    npc.memories.splice(worstIndex, 1);
  }
}

/**
 * Removes all expired memories from the NPC in place, preserving survivor
 * order, and returns the removed memories in their original order.
 */
export function expireMemories(npc: NPC, currentDay: number): Memory[] {
  const survivors: Memory[] = [];
  const removed: Memory[] = [];

  for (const memory of npc.memories) {
    if (isMemoryExpired(memory, currentDay)) {
      removed.push(memory);
    } else {
      survivors.push(memory);
    }
  }

  npc.memories.length = 0;
  for (const memory of survivors) {
    npc.memories.push(memory);
  }

  return removed;
}

/**
 * Counts how many of the NPC's memories have the given type (pure read).
 */
export function memorySummary(npc: NPC, type: string): number {
  let count = 0;
  for (const memory of npc.memories) {
    if (memory.type === type) {
      count++;
    }
  }
  return count;
}