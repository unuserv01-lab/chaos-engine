/**
 * Strict validation of untrusted save data.
 *
 * `validateWorld` takes an `unknown` value (typically the result of
 * `JSON.parse` on a save file) and either returns it as a `WorldState` or
 * throws a `PersistenceError` describing the first problem found. It never
 * crashes on hostile input: every access is guarded.
 *
 * Rules:
 * - The value must be an object with `version === 1` (version dispatch for
 *   other versions lives in `migration.ts`, not here).
 * - Every field the simulation depends on is checked for presence and type.
 * - Unknown extra fields are allowed (forward compatibility); missing or
 *   mistyped known fields are rejected.
 * - Validation is pure: it never mutates the input and never touches
 *   storage, randomness, or the DOM.
 */
import type { Faction, NPC, Village, WorldEvent, WorldState } from "../core/types";
import { PersistenceError } from "./errors";
import { validateArchive } from "./archive";

const PROFESSIONS = ["farmer", "merchant", "hunter", "miner", "guard", "craftsman"] as const;
const WEAPONS = ["wooden sword", "iron sword", "steel sword"] as const;
const ARMORS = ["leather armor", "iron armor", "steel armor"] as const;
const QUEST_KINDS = ["deliver", "gather", "defend", "talk"] as const;
const QUEST_STATUSES = ["offered", "active", "completed", "failed"] as const;
const RESOURCES = ["food", "wood", "stone", "iron", "water", "gold", "tools", "medicine"] as const;
const GAME_MODES = ["mortal", "observer"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function fail(message: string): never {
  throw new PersistenceError(message);
}

function requireField(record: Record<string, unknown>, field: string, label: string): unknown {
  const value = record[field];
  if (value === undefined) fail(`${label} is missing required field "${field}"`);
  return value;
}

function requireString(record: Record<string, unknown>, field: string, label: string): string {
  const value = requireField(record, field, label);
  if (!isNonEmptyString(value)) fail(`${label} field "${field}" must be a non-empty string`);
  return value;
}

function requireInteger(record: Record<string, unknown>, field: string, label: string, min: number): number {
  const value = requireField(record, field, label);
  if (!isInteger(value) || value < min) fail(`${label} field "${field}" must be an integer >= ${min}`);
  return value;
}

function requireFiniteNumber(record: Record<string, unknown>, field: string, label: string): number {
  const value = requireField(record, field, label);
  if (!isFiniteNumber(value)) fail(`${label} field "${field}" must be a finite number`);
  return value;
}

function validateEquipment(value: unknown, label: string): void {
  if (value === undefined) return;
  if (!isRecord(value)) fail(`${label} must be an object`);
  if (value.weapon !== undefined) {
    if (typeof value.weapon !== "string" || !(WEAPONS as readonly string[]).includes(value.weapon)) {
      fail(`${label} field "weapon" must be one of: ${WEAPONS.join(", ")}`);
    }
  }
  if (value.armor !== undefined) {
    if (typeof value.armor !== "string" || !(ARMORS as readonly string[]).includes(value.armor)) {
      fail(`${label} field "armor" must be one of: ${ARMORS.join(", ")}`);
    }
  }
}

function validateSkills(value: unknown, label: string): void {
  if (value === undefined) return;
  if (!isRecord(value)) fail(`${label} must be an object`);
  for (const [key, amount] of Object.entries(value)) {
    if (!(PROFESSIONS as readonly string[]).includes(key)) {
      fail(`${label} has unknown profession "${key}"`);
    }
    if (!isFiniteNumber(amount) || amount < 0 || amount > 100) {
      fail(`${label} profession "${key}" must be a finite number between 0 and 100`);
    }
  }
}

function validateChronicleEntry(value: unknown, index: number): void {
  const label = `chronicle[${index}]`;
  if (!isRecord(value)) fail(`${label} must be an object`);
  const day = value.day;
  if (!isInteger(day) || day < 1) fail(`${label} field "day" must be an integer >= 1`);
  const year = value.year;
  if (!isInteger(year) || year < 1) fail(`${label} field "year" must be an integer >= 1`);
  requireString(value, "season", label);
  requireString(value, "text", label);
}

function validateQuest(value: unknown, index: number): void {
  const label = `quest[${index}]`;
  if (!isRecord(value)) fail(`${label} must be an object`);
  requireString(value, "id", label);
  requireString(value, "giverId", label);
  requireString(value, "title", label);
  const objective = requireField(value, "objective", label);
  if (!isRecord(objective)) fail(`${label} field "objective" must be an object`);
  const kind = objective.kind;
  if (typeof kind !== "string" || !(QUEST_KINDS as readonly string[]).includes(kind)) {
    fail(`${label}.objective field "kind" must be one of: ${QUEST_KINDS.join(", ")}`);
  }
  const reward = requireField(value, "reward", label);
  if (!isRecord(reward)) fail(`${label} field "reward" must be an object`);
  requireInteger(value, "deadlineDay", label, 1);
  const status = requireField(value, "status", label);
  if (typeof status !== "string" || !(QUEST_STATUSES as readonly string[]).includes(status)) {
    fail(`${label} field "status" must be one of: ${QUEST_STATUSES.join(", ")}`);
  }
  requireInteger(value, "createdDay", label, 1);
}

function validateMemory(value: unknown, label: string): void {
  if (!isRecord(value)) fail(`${label} must be an object`);
  requireString(value, "eventId", label);
  requireInteger(value, "day", label, 1);
  requireString(value, "type", label);
  requireString(value, "summary", label);
  requireFiniteNumber(value, "importance", label);
}

function validateNpc(value: unknown, index: number): NPC {
  const label = `npc[${index}]`;
  if (!isRecord(value)) fail(`${label} must be an object`);
  const profession = requireField(value, "profession", label);
  if (typeof profession !== "string" || !(PROFESSIONS as readonly string[]).includes(profession)) {
    fail(`${label} field "profession" must be one of: ${PROFESSIONS.join(", ")}`);
  }
  const needs = requireField(value, "needs", label);
  if (!isRecord(needs)) fail(`${label} field "needs" must be an object`);
  for (const field of ["hunger", "thirst", "health", "safety"]) {
    requireFiniteNumber(needs, field, `${label}.needs`);
  }
  const inventory = requireField(value, "inventory", label);
  if (!isRecord(inventory)) fail(`${label} field "inventory" must be an object`);
  for (const [key, amount] of Object.entries(inventory)) {
    if (!(RESOURCES as readonly string[]).includes(key)) fail(`${label}.inventory has unknown resource "${key}"`);
    if (!isFiniteNumber(amount)) fail(`${label}.inventory resource "${key}" must be a finite number`);
  }
  const relationships = requireField(value, "relationships", label);
  if (!isRecord(relationships)) fail(`${label} field "relationships" must be an object`);
  for (const [key, amount] of Object.entries(relationships)) {
    if (!isFiniteNumber(amount)) fail(`${label}.relationships["${key}"] must be a finite number`);
  }
  const memories = requireField(value, "memories", label);
  if (!Array.isArray(memories)) fail(`${label} field "memories" must be an array`);
  memories.forEach((memory, i) => validateMemory(memory, `${label}.memories[${i}]`));
  requireString(value, "id", label);
  requireString(value, "name", label);
  requireFiniteNumber(value, "age", label);
  requireFiniteNumber(value, "x", label);
  requireFiniteNumber(value, "y", label);
  requireString(value, "villageId", label);
  requireString(value, "factionId", label);
  const alive = requireField(value, "alive", label);
  if (typeof alive !== "boolean") fail(`${label} field "alive" must be a boolean`);
  // Optional Tahap B/C fields (D1): validated only when present; undefined
  // means an old save and still passes.
  if (value.lastInteractionDay !== undefined) {
    if (!isRecord(value.lastInteractionDay)) {
      fail(`${label} field "lastInteractionDay" must be an object`);
    }
    for (const [key, day] of Object.entries(value.lastInteractionDay)) {
      if (!isInteger(day) || day < 0) {
        fail(`${label}.lastInteractionDay["${key}"] must be an integer >= 0`);
      }
    }
  }
  if (value.stamina !== undefined) {
    if (!isFiniteNumber(value.stamina) || value.stamina < 0 || value.stamina > 100) {
      fail(`${label} field "stamina" must be a finite number between 0 and 100`);
    }
  }
  if (value.wounds !== undefined) {
    if (!isInteger(value.wounds) || value.wounds < 0) {
      fail(`${label} field "wounds" must be an integer >= 0`);
    }
  }
  validateEquipment(value.equipment, `${label}.equipment`);
  validateSkills(value.skills, `${label}.skills`);
  return value as unknown as NPC;
}

function validateVillage(value: unknown, index: number): Village {
  const label = `village[${index}]`;
  if (!isRecord(value)) fail(`${label} must be an object`);
  const stock = requireField(value, "stock", label);
  if (!isRecord(stock)) fail(`${label} field "stock" must be an object`);
  for (const resource of RESOURCES) {
    requireFiniteNumber(stock, resource, `${label}.stock`);
  }
  requireString(value, "id", label);
  requireString(value, "name", label);
  requireFiniteNumber(value, "x", label);
  requireFiniteNumber(value, "y", label);
  requireInteger(value, "population", label, 0);
  const foodCapacity = requireField(value, "foodCapacity", label);
  if (!isFiniteNumber(foodCapacity) || foodCapacity < 0) {
    fail(`${label} field "foodCapacity" must be a finite number >= 0`);
  }
  return value as unknown as Village;
}

function validateFaction(value: unknown, index: number): Faction {
  const label = `faction[${index}]`;
  if (!isRecord(value)) fail(`${label} must be an object`);
  requireString(value, "id", label);
  requireString(value, "name", label);
  requireString(value, "villageId", label);
  requireFiniteNumber(value, "influence", label);
  requireFiniteNumber(value, "treasury", label);
  return value as unknown as Faction;
}

function validateEvent(value: unknown, index: number): WorldEvent {
  const label = `event[${index}]`;
  if (!isRecord(value)) fail(`${label} must be an object`);
  const data = requireField(value, "data", label);
  if (!isRecord(data)) fail(`${label} field "data" must be an object`);
  for (const [key, entry] of Object.entries(data)) {
    if (typeof entry !== "string" && typeof entry !== "boolean" && !isFiniteNumber(entry)) {
      fail(`${label}.data["${key}"] must be a string, boolean, or finite number`);
    }
  }
  const consequences = requireField(value, "consequences", label);
  if (!Array.isArray(consequences) || !consequences.every((c) => typeof c === "string")) {
    fail(`${label} field "consequences" must be an array of strings`);
  }
  for (const field of ["actorId", "targetId", "locationId"]) {
    const entry = value[field];
    if (entry !== undefined && typeof entry !== "string") {
      fail(`${label} field "${field}" must be a string when present`);
    }
  }
  requireString(value, "id", label);
  requireInteger(value, "day", label, 1);
  requireString(value, "type", label);
  return value as unknown as WorldEvent;
}

function validateArray(value: unknown, field: string, label: string): unknown[] {
  const array = requireField(value as Record<string, unknown>, field, label);
  if (!Array.isArray(array)) fail(`${label} field "${field}" must be an array`);
  return array;
}

/**
 * Validate untrusted data as a complete v1 `WorldState`.
 * @throws PersistenceError on the first invalid field found.
 */
export function validateWorld(value: unknown): WorldState {
  if (!isRecord(value)) fail("Save data must be an object");
  if (value.version !== 1) fail(`Save data has unsupported version ${String(value.version)}; expected version 1`);
  const seed = requireField(value, "seed", "world");
  if (!isInteger(seed)) fail(`world field "seed" must be an integer`);
  requireInteger(value, "day", "world", 1);
  requireInteger(value, "tick", "world", 0);
  const mode = requireField(value, "mode", "world");
  if (typeof mode !== "string" || !(GAME_MODES as readonly string[]).includes(mode)) {
    fail(`world field "mode" must be one of: ${GAME_MODES.join(", ")}`);
  }
  const paused = requireField(value, "paused", "world");
  if (typeof paused !== "boolean") fail(`world field "paused" must be a boolean`);
  requireInteger(value, "mapWidth", "world", 1);
  requireInteger(value, "mapHeight", "world", 1);
  requireInteger(value, "nextEventNumber", "world", 1);

  validateArray(value, "npcs", "world").forEach((npc, i) => validateNpc(npc, i));
  validateArray(value, "villages", "world").forEach((village, i) => validateVillage(village, i));
  validateArray(value, "factions", "world").forEach((faction, i) => validateFaction(faction, i));
  validateArray(value, "events", "world").forEach((event, i) => validateEvent(event, i));

  // Optional Tahap B/C fields (D1): validated only when present; undefined
  // means an old save and still passes. Unknown extra fields stay allowed.
  // Optional Tahap D field (D3): the event archive, validated only when
  // present via validateArchive; undefined means an old save and passes.
  if (value.chronicle !== undefined) {
    if (!Array.isArray(value.chronicle)) fail(`world field "chronicle" must be an array`);
    if (value.chronicle.length > 200) fail(`world field "chronicle" must have at most 200 entries`);
    value.chronicle.forEach((entry, i) => validateChronicleEntry(entry, i));
  }
  if (value.quests !== undefined) {
    if (!Array.isArray(value.quests)) fail(`world field "quests" must be an array`);
    value.quests.forEach((quest, i) => validateQuest(quest, i));
  }
  if (value.eventArchive !== undefined && validateArchive(value.eventArchive) === null) {
    fail(`world field "eventArchive" is invalid`);
  }

  return value as unknown as WorldState;
}
