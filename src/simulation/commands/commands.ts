/**
 * Observer-mode command system.
 *
 * The Observer (a player in observer mode) intervenes in the living world via
 * validated WorldCommands. Each accepted command mutates village stock AND
 * appends an append-only history event (OBSERVER_INTERVENTION, plus extra
 * consequence events where documented). Rejected commands change nothing.
 *
 * Fully deterministic: no RNG, no Phaser/DOM imports. Pure of (world, command)
 * apart from the documented mutations (village stock, world.events,
 * world.nextEventNumber).
 *
 * NOTE on gold: gold is capped at stockCap(village) because the economy clamps
 * EVERY resource stock to [0, stockCap] each day. An uncapped gold grant would
 * silently evaporate on the next simulation step, so the command clamps too.
 * (The task brief said "no cap if no goldCapacity field exists" — there is
 * no goldCapacity on Village, but economySystem.stockCap is the real cap.)
 */
import type { WorldState, WorldEvent, Village, Resource } from "../../core/types";
import type { WorldCommand, CommandResult } from "../contracts";
import { stockCap } from "../economy/economySystem";

export const BLESS_CURSE_COOLDOWN_DAYS = 10;
export const GRANT_FOOD_MAX = 100;
export const GRANT_GOLD_MAX = 50;
export const BLESS_AMOUNT = 20;
export const CURSE_AMOUNT = 20;
export const SPAWN_RESOURCE_MAX = 30;

const RESOURCES: readonly Resource[] = [
  "food",
  "wood",
  "stone",
  "iron",
  "water",
  "gold",
  "tools",
  "medicine",
];

const COMMAND_TYPES = [
  "GRANT_FOOD",
  "GRANT_GOLD",
  "BLESS_VILLAGE",
  "CURSE_VILLAGE",
  "SPAWN_RESOURCE",
] as const;

export interface ValidationResult {
  ok: boolean;
  reason?: string;
}

function isResource(value: unknown): value is Resource {
  return typeof value === "string" && (RESOURCES as readonly string[]).includes(value);
}

function findVillage(world: WorldState, targetId: string): Village | undefined {
  return world.villages.find((v) => v.id === targetId);
}

function isFiniteInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Number.isInteger(value);
}

function clampStock(value: number, cap: number): number {
  if (value < 0) return 0;
  if (value > cap) return cap;
  return value;
}

/**
 * Scan intervention history backwards for a matching command on the same
 * village within the cooldown period. Events are day-ordered and append-only,
 * so we can stop as soon as we pass the cooldown boundary.
 */
function isOnCooldown(
  world: WorldState,
  commandType: string,
  targetId: string
): boolean {
  for (let i = world.events.length - 1; i >= 0; i--) {
    const event = world.events[i];
    if (event.day <= world.day - BLESS_CURSE_COOLDOWN_DAYS) {
      break;
    }
    if (
      event.type === "OBSERVER_INTERVENTION" &&
      event.data.commandType === commandType &&
      event.data.targetId === targetId
    ) {
      return true;
    }
  }
  return false;
}

function amountMaxFor(type: string): number | undefined {
  switch (type) {
    case "GRANT_FOOD":
      return GRANT_FOOD_MAX;
    case "GRANT_GOLD":
      return GRANT_GOLD_MAX;
    case "SPAWN_RESOURCE":
      return SPAWN_RESOURCE_MAX;
    default:
      return undefined;
  }
}

export function validateCommand(world: WorldState, command: WorldCommand): ValidationResult {
  // OBS-TA-02: a null/non-object command must be rejected, never throw.
  if (!command || typeof command !== "object") {
    return { ok: false, reason: "command is required" };
  }
  const type = command.type;
  if (!(COMMAND_TYPES as readonly string[]).includes(type)) {
    return { ok: false, reason: `unknown command: ${type}` };
  }

  // Defensive: the type guarantees payload exists, but a malformed runtime
  // caller must get a clean rejection, never a TypeError.
  const payload = command.payload ?? {};
  const rawTargetId = payload.targetId;
  const targetId = typeof rawTargetId === "string" ? rawTargetId : "";
  const village = targetId.length > 0 ? findVillage(world, targetId) : undefined;
  if (!village) {
    return { ok: false, reason: `unknown village: ${targetId}` };
  }

  const amountMax = amountMaxFor(type);
  if (amountMax !== undefined) {
    const amount = payload.amount;
    if (!isFiniteInteger(amount) || amount < 1 || amount > amountMax) {
      return { ok: false, reason: `amount must be an integer between 1 and ${amountMax}` };
    }
  }

  if (type === "SPAWN_RESOURCE") {
    const resource = payload.resource;
    if (!isResource(resource)) {
      const shown = typeof resource === "string" ? resource : String(resource);
      return { ok: false, reason: `unknown resource: ${shown}` };
    }
  }

  if (type === "BLESS_VILLAGE" || type === "CURSE_VILLAGE") {
    if (isOnCooldown(world, type, targetId)) {
      return { ok: false, reason: `${type} on ${targetId} is on cooldown (10 days)` };
    }
  }

  return { ok: true };
}

function nextEventId(world: WorldState): string {
  const id = `event_${String(world.nextEventNumber++).padStart(6, "0")}`;
  return id;
}

function makeInterventionEvent(
  world: WorldState,
  command: WorldCommand,
  targetId: string,
  data: Record<string, string | number | boolean>,
  consequences: string[]
): WorldEvent {
  const event: WorldEvent = {
    id: nextEventId(world),
    day: world.day,
    type: "OBSERVER_INTERVENTION",
    targetId,
    locationId: targetId,
    data,
    consequences,
  };
  if (command.actorId !== undefined) {
    event.actorId = command.actorId;
  }
  return event;
}

export function executeCommand(world: WorldState, command: WorldCommand): CommandResult {
  const validation = validateCommand(world, command);
  if (!validation.ok) {
    return { accepted: false, reason: validation.reason, events: [] };
  }

  const targetId = command.payload.targetId as string;
  const village = findVillage(world, targetId);
  if (!village) {
    // Defensive: validateCommand already guaranteed existence.
    return { accepted: false, reason: `unknown village: ${targetId}`, events: [] };
  }

  const cap = stockCap(village);
  const baseData: Record<string, string | number | boolean> = {
    commandType: command.type,
    targetId,
  };

  switch (command.type) {
    case "GRANT_FOOD": {
      const amount = command.payload.amount as number;
      const before = village.stock.food;
      const after = clampStock(before + amount, cap);
      village.stock.food = after;
      const event = makeInterventionEvent(
        world,
        command,
        targetId,
        { ...baseData, amount, foodBefore: before, foodAfter: after },
        ["food_granted", "neighbours_notice_the_favour"]
      );
      world.events.push(event);
      return { accepted: true, events: [event] };
    }

    case "GRANT_GOLD": {
      const amount = command.payload.amount as number;
      const before = village.stock.gold;
      const after = clampStock(before + amount, cap);
      village.stock.gold = after;
      const event = makeInterventionEvent(
        world,
        command,
        targetId,
        { ...baseData, amount, goldBefore: before, goldAfter: after },
        ["gold_granted", "neighbours_notice_the_favour"]
      );
      world.events.push(event);
      return { accepted: true, events: [event] };
    }

    case "BLESS_VILLAGE": {
      const foodBefore = village.stock.food;
      const waterBefore = village.stock.water;
      const foodAfter = clampStock(foodBefore + BLESS_AMOUNT, cap);
      const waterAfter = clampStock(waterBefore + BLESS_AMOUNT, cap);
      village.stock.food = foodAfter;
      village.stock.water = waterAfter;
      const event = makeInterventionEvent(
        world,
        command,
        targetId,
        {
          ...baseData,
          amount: BLESS_AMOUNT,
          foodBefore,
          foodAfter,
          waterBefore,
          waterAfter,
        },
        ["village_blessed", "harvest_improves"]
      );
      world.events.push(event);
      return { accepted: true, events: [event] };
    }

    case "CURSE_VILLAGE": {
      const foodBefore = village.stock.food;
      const foodAfter = clampStock(foodBefore - CURSE_AMOUNT, cap);
      village.stock.food = foodAfter;
      const intervention = makeInterventionEvent(
        world,
        command,
        targetId,
        { ...baseData, amount: CURSE_AMOUNT, foodBefore, foodAfter },
        ["village_cursed", "fear_spreads"]
      );
      world.events.push(intervention);

      const rebellionRisk: WorldEvent = {
        id: nextEventId(world),
        day: world.day,
        type: "REBELLION_RISK",
        actorId: command.actorId,
        locationId: targetId,
        data: {
          commandType: "CURSE_VILLAGE",
          targetId,
          foodLost: CURSE_AMOUNT,
        },
        consequences: ["fear_spreads"],
      };
      world.events.push(rebellionRisk);

      return { accepted: true, events: [intervention, rebellionRisk] };
    }

    case "SPAWN_RESOURCE": {
      const amount = command.payload.amount as number;
      const resource = command.payload.resource as Resource;
      const before = village.stock[resource];
      const after = clampStock(before + amount, cap);
      village.stock[resource] = after;
      const event = makeInterventionEvent(
        world,
        command,
        targetId,
        { ...baseData, amount, resource, stockBefore: before, stockAfter: after },
        ["resource_appeared"]
      );
      world.events.push(event);
      return { accepted: true, events: [event] };
    }

    default:
      // validateCommand already rejected unknown types.
      return { accepted: false, reason: `unknown command: ${command.type}`, events: [] };
  }
}
