import type { EventArchive } from "../persistence/archive";

export type Profession = "farmer" | "merchant" | "hunter" | "miner" | "guard" | "craftsman";
export type Resource = "food" | "wood" | "stone" | "iron" | "water" | "gold" | "tools" | "medicine";
export type GameMode = "mortal" | "observer";

export interface Needs {
  hunger: number;
  thirst: number;
  health: number;
  safety: number;
}

export interface Memory {
  eventId: string;
  day: number;
  type: string;
  summary: string;
  importance: number;
}

export interface NPC {
  id: string;
  name: string;
  age: number;
  x: number;
  y: number;
  villageId: string;
  factionId: string;
  profession: Profession;
  needs: Needs;
  inventory: Partial<Record<Resource, number>>;
  relationships: Record<string, number>;
  /**
   * Last day this NPC interacted with each other NPC id (Tahap B, agent B6,
   * FROZEN_CONTRACTS §12.3). OPTIONAL: old saves load with `undefined`
   * (treated as "no record" — the pair is eligible for decay, see
   * `simulateRelationships`). Stamped by `applyInteraction` /
   * `adjustRelationship` whenever a day is supplied. Version stays 1 —
   * this field is additive only.
   */
  lastInteractionDay?: Record<string, number>;
  /**
   * Stamina 0..100 (Tahap C, agent C1, combat). OPTIONAL: old saves load
   * with `undefined` (treated as 100, fully rested). Spent by fighting
   * (-20 per combat participant, -10 per player attack) and regenerated
   * (+20/day for NPCs that did not fight, cap 100). Version stays 1 —
   * this field is additive only.
   */
  stamina?: number;
  /**
   * Wounds (Tahap C, agent C1, combat). OPTIONAL: old saves load with
   * `undefined` (treated as 0, unhurt). Each wound lowers effective max
   * health by 5 (floor 10): effectiveMaxHealth = max(10, 100 - 5*wounds).
   * Gained when an NPC ends a fight with health < 30; heals -1 per 10 days
   * while health >= 80. Version stays 1 — this field is additive only.
   */
  wounds?: number;
  memories: Memory[];
  alive: boolean;
  /**
   * Equipped weapon/armor by exact name string (Tahap C, agent C2,
   * crafting). OPTIONAL: old saves load with `undefined` (treated as
   * unequipped). Weapons: "wooden sword" | "iron sword" | "steel sword";
   * armor: "leather armor" | "iron armor" | "steel armor". Crafting a
   * new item replaces (and loses) the old one. Version stays 1 — this
   * field is additive only.
   */
  equipment?: { weapon?: string; armor?: string };
  /**
   * Per-profession skill XP, 0..100 (Tahap C, agent C2, progression).
   * OPTIONAL: old saves load with `undefined` (treated as 0 in every
   * profession). Level = 1 + floor(xp / 25), levels 1..5; see
   * progression.ts. Version stays 1 — this field is additive only.
   */
  skills?: Partial<Record<Profession, number>>;
}

export interface Village {
  id: string;
  name: string;
  x: number;
  y: number;
  population: number;
  stock: Record<Resource, number>;
  foodCapacity: number;
}

export interface Faction {
  id: string;
  name: string;
  villageId: string;
  influence: number;
  treasury: number;
}

export interface WorldEvent {
  id: string;
  day: number;
  type: string;
  actorId?: string;
  targetId?: string;
  locationId?: string;
  data: Record<string, string | number | boolean>;
  consequences: string[];
}

/**
 * One permanent chronicle line (Tahap B, agent B7, FROZEN_CONTRACTS §12.3).
 * Recorded once per MAJOR event and never trimmed by the 5000-event ledger
 * cap, so history stays readable 100+ days later. `season` holds the Season
 * name ("spring" | "summer" | "autumn" | "winter") as a plain string so this
 * core type stays free of imports from the simulation layer; `text` is the
 * frozen line produced by `formatEventLine` at record time (names are
 * resolved then, so the line stays readable even after the NPC dies).
 */
export interface ChronicleEntry {
  day: number;
  year: number;
  season: string;
  text: string;
}

export interface QuestObjective {
  kind: "deliver" | "gather" | "defend" | "talk";
  resource?: Resource;
  amount?: number;
  targetId?: string;
  villageId?: string;
}

export interface QuestReward {
  gold?: number;
  resource?: Resource;
  amount?: number;
  reputation?: { factionId: string; amount: number };
}

export interface Quest {
  id: string;
  giverId: string;
  title: string;
  objective: QuestObjective;
  reward: QuestReward;
  deadlineDay: number;
  status: "offered" | "active" | "completed" | "failed";
  createdDay: number;
}

export interface WorldState {
  version: 1;
  seed: number;
  day: number;
  tick: number;
  mode: GameMode;
  paused: boolean;
  mapWidth: number;
  mapHeight: number;
  npcs: NPC[];
  villages: Village[];
  factions: Faction[];
  events: WorldEvent[];
  nextEventNumber: number;
  /**
   * Permanent chronicle of major events (Tahap B, agent B7, §12.3).
   * OPTIONAL: old saves load with `undefined` (treated as empty; the
   * integrator backfills via `buildChronicle`). Cap 200, oldest dropped.
   * Version stays 1 — this field is additive only.
   */
  chronicle?: ChronicleEntry[];
  /**
   * Quests offered/active/completed/failed in this world (Tahap C, agent C3).
   * OPTIONAL: old saves load with `undefined` (treated as empty).
   * Version stays 1 — this field is additive only.
   */
  quests?: Quest[];
  /**
   * Archived overflow events (Tahap D, D3). OPTIONAL: old saves load with
   * `undefined` (treated as empty). The engine moves events past the
   * 5000-event live cap here instead of dropping them (see
   * `src/persistence/archive.ts`); the 200-entry chronicle remains the
   * permanent record of major events. The archive is a pure deterministic
   * function of the event stream, so it never changes the trajectory.
   * Version stays 1 — this field is additive only.
   */
  eventArchive?: EventArchive;
}

/**
 * PlayerState (Tahap A, Mandat Playable 2 Des 2026).
 * The player IS one NPC (npcId — the first living NPC in Mortal mode).
 * Position lives on that NPC (x, y). The player's inventory is SEPARATE
 * from village stock. Reputation is per faction id. Held OUTSIDE WorldState
 * (the v2 GameSave envelope holds world + player + savedDay) so P1
 * world saves (v1) keep loading with a default player.
 */
export interface PlayerState {
  npcId: string;
  inventory: Partial<Record<Resource, number>>;
  gold: number;
  reputation: Record<string, number>;
  /** Last day the player worked at a village (1/day cooldown). */
  lastWorkDay?: number;
  /** Day the take ledger below belongs to. */
  takeLedgerDay?: number;
  /** Amount taken per village id on takeLedgerDay (max 5/day/village). */
  takeLedger?: Record<string, number>;
  /**
   * Equipped weapon/armor by exact name string (Tahap C, agent C2,
   * crafting). OPTIONAL: old saves load with `undefined` (treated as
   * unequipped). Same name strings and replace-loses-old rule as NPC.
   */
  equipment?: { weapon?: string; armor?: string };
  /**
   * Per-profession skill XP, 0..100 (Tahap C, agent C2, progression).
   * OPTIONAL: old saves load with `undefined` (treated as 0 in every
   * profession). Level = 1 + floor(xp / 25), levels 1..5; see
   * progression.ts.
   */
  skills?: Partial<Record<Profession, number>>;
}

export function defaultPlayerState(npcId: string): PlayerState {
  return { npcId, inventory: {}, gold: 0, reputation: {} };
}
