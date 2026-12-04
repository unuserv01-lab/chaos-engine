import type { Memory, NPC, Profession, Resource, WorldEvent, WorldState } from "../core/types";

const UNKNOWN_NPC = "Unknown";
const WILDS = "the wilds";
const NO_FACTION = "No faction";

/**
 * Returns the display name of the NPC with the given id, or "Unknown" when the
 * id is undefined or no such NPC exists.
 */
export function npcName(world: WorldState, npcId: string | undefined): string {
  if (npcId === undefined) return UNKNOWN_NPC;
  const npc = world.npcs.find((n) => n.id === npcId);
  return npc !== undefined ? npc.name : UNKNOWN_NPC;
}

/**
 * Returns the display name of the village with the given id, or "the wilds"
 * when the id is undefined or no such village exists.
 */
export function villageName(world: WorldState, villageId: string | undefined): string {
  if (villageId === undefined) return WILDS;
  const village = world.villages.find((v) => v.id === villageId);
  return village !== undefined ? village.name : WILDS;
}

/**
 * Returns the display name of the faction with the given id, or "No faction"
 * when the id is undefined or no such faction exists.
 */
export function factionName(world: WorldState, factionId: string | undefined): string {
  if (factionId === undefined) return NO_FACTION;
  const faction = world.factions.find((f) => f.id === factionId);
  return faction !== undefined ? faction.name : NO_FACTION;
}

/**
 * Formats a single world event as one informative line, e.g.
 * "Day 3 · DROUGHT — The world at the wilds (crop failure) → Anna".
 */
export function formatEventLine(event: WorldEvent, world: WorldState): string {
  const type = event.type.replace(/_/g, " ");
  // OBS-C6-03 (Tahap D, D3): RAID events carry actorId = a faction id, not
  // an NPC id, so npcName alone rendered "Unknown". Fall back to the
  // faction name only when the id is not an NPC but is a faction.
  let actor = "The world";
  if (event.actorId !== undefined) {
    const npc = npcName(world, event.actorId);
    if (npc === UNKNOWN_NPC && world.factions.some((f) => f.id === event.actorId)) {
      actor = factionName(world, event.actorId);
    } else {
      actor = npc;
    }
  }
  const location = villageName(world, event.locationId);
  let line = `Day ${event.day} · ${type} — ${actor} at ${location}`;
  const cause = event.data["cause"];
  if (cause !== undefined) {
    line += ` (${String(cause)})`;
  }
  if (event.targetId !== undefined && event.targetId !== event.actorId) {
    line += ` → ${npcName(world, event.targetId)}`;
  }
  return line;
}

/**
 * Formats an NPC's needs as a single human-readable line, values rounded to
 * integers.
 */
export function formatNeeds(npc: NPC): string {
  const hunger = Math.round(npc.needs.hunger);
  const thirst = Math.round(npc.needs.thirst);
  const health = Math.round(npc.needs.health);
  const safety = Math.round(npc.needs.safety);
  return `Hunger ${hunger} · Thirst ${thirst} · Health ${health} · Safety ${safety}`;
}

/**
 * Derives a short current-goal string for an NPC. PLACEHOLDER: this is a simple
 * heuristic until Agent 02 delivers real goal planning. First matching rule wins.
 */
export function deriveGoal(npc: NPC): string {
  if (!npc.alive) return "Dead";
  if (npc.needs.hunger >= 85) return "Find food urgently";
  if (npc.needs.thirst >= 85) return "Find water urgently";
  if (npc.needs.health < 50) return "Recover health";
  if (npc.needs.hunger >= 55) return "Find food";
  if (npc.needs.thirst >= 55) return "Find water";
  const goalByProfession: Record<Profession, string> = {
    farmer: "Tend the fields",
    merchant: "Trade goods",
    hunter: "Hunt for food",
    miner: "Mine resources",
    guard: "Patrol the village",
    craftsman: "Craft tools",
  };
  return goalByProfession[npc.profession] ?? "Survive the day";
}

/**
 * Maps a numeric relationship value to a short qualitative label.
 */
export function relationshipLabel(value: number): string {
  if (value >= 50) return "Trusted";
  if (value >= 20) return "Friendly";
  if (value > -20) return "Neutral";
  if (value >= -50) return "Wary";
  return "Hostile";
}

/**
 * Formats a memory as a single human-readable line, e.g.
 * "Day 4 · TRADE — Sold grain (importance 2)".
 */
export function formatMemory(memory: Memory): string {
  const type = memory.type.replace(/_/g, " ");
  return `Day ${memory.day} · ${type} — ${memory.summary} (importance ${memory.importance})`;
}

/**
 * Formats an NPC's non-zero inventory entries sorted by resource name, or
 * "Empty" when nothing (or only zero amounts) is held.
 */
export function formatInventory(npc: NPC): string {
  const entries = Object.entries(npc.inventory)
    .filter((entry): entry is [Resource, number] => typeof entry[1] === "number" && entry[1] !== 0)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  if (entries.length === 0) return "Empty";
  return entries.map(([resource, amount]) => `${resource} ${amount}`).join(", ");
}