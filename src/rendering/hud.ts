import type { WorldState, PlayerState, Resource, GameMode } from "../core/types";

/**
 * Structural view of a dialogue line as produced by the dialogue module.
 * Kept local to avoid importing the (not yet written) dialogue module.
 */
export interface DialogueLineView {
  speakerId: string;
  text: string;
  topic: string;
}

/**
 * Flattened, render-ready snapshot of the HUD.
 */
export interface HudData {
  day: number;
  mode: GameMode;
  paused: boolean;
  playerFood: number;
  playerWater: number;
  playerGold: number;
  alive: number;
  total: number;
  selectedName: string;
  selectedProfession: string;
  playerName: string;
  playerAlive: boolean;
}

/** Placeholder shown when a name/profession is unavailable. */
const EM_DASH = "\u2014";

/**
 * Derive the HUD snapshot from world and player state.
 * Pure: no mutation, no randomness, no DOM.
 */
export function deriveHud(
  world: WorldState,
  player: PlayerState | null,
  selectedNpcId: string | null,
): HudData {
  let alive = 0;
  for (const npc of world.npcs) {
    if (npc.alive) alive += 1;
  }

  let selectedName = EM_DASH;
  let selectedProfession = EM_DASH;
  if (selectedNpcId !== null) {
    const selected = world.npcs.find((npc) => npc.id === selectedNpcId);
    if (selected !== undefined) {
      selectedName = selected.name;
      selectedProfession = selected.profession;
    }
  }

  const playerNpcId = player?.npcId ?? null;
  let playerName = EM_DASH;
  let playerAlive = false;
  if (playerNpcId !== null) {
    const playerNpc = world.npcs.find((npc) => npc.id === playerNpcId);
    if (playerNpc !== undefined) {
      playerName = playerNpc.name;
      playerAlive = playerNpc.alive;
    }
  }

  return {
    day: world.day,
    mode: world.mode,
    paused: world.paused,
    playerFood: player?.inventory.food ?? 0,
    playerWater: player?.inventory.water ?? 0,
    playerGold: player?.gold ?? 0,
    alive,
    total: world.npcs.length,
    selectedName,
    selectedProfession,
    playerName,
    playerAlive,
  };
}

/**
 * A single inventory row for rendering.
 */
export interface InventoryRow {
  resource: Resource;
  amount: number;
}

/**
 * Derive sorted inventory rows (amount > 0, alphabetical by resource).
 * Returns an empty array when the player is null.
 */
export function deriveInventoryRows(player: PlayerState | null): InventoryRow[] {
  if (player === null) return [];
  const rows: InventoryRow[] = [];
  const inventory = player.inventory;
  for (const key of Object.keys(inventory)) {
    const resource = key as Resource;
    const amount = inventory[resource];
    if (amount !== undefined && amount > 0) {
      rows.push({ resource, amount });
    }
  }
  rows.sort((a, b) => (a.resource < b.resource ? -1 : a.resource > b.resource ? 1 : 0));
  return rows;
}

/**
 * Human-readable labels for known dialogue topics.
 */
export const DIALOGUE_TOPIC_LABELS: Readonly<Record<string, string>> = {
  greet: "Greeting",
  "how-are-you": "How are you",
  village: "Village",
  faction: "Faction",
};

/**
 * Group dialogue lines by topic, preserving first-seen topic order.
 * Does not mutate the input array.
 */
export function groupDialogueLines(
  lines: DialogueLineView[],
): Array<{ topic: string; label: string; lines: DialogueLineView[] }> {
  const order: string[] = [];
  const buckets = new Map<string, DialogueLineView[]>();

  for (const line of lines) {
    const existing = buckets.get(line.topic);
    if (existing === undefined) {
      buckets.set(line.topic, [line]);
      order.push(line.topic);
    } else {
      existing.push(line);
    }
  }

  return order.map((topic) => {
    const label = DIALOGUE_TOPIC_LABELS[topic] ?? topic;
    const bucket = buckets.get(topic);
    return { topic, label, lines: bucket === undefined ? [] : bucket };
  });
}

/**
 * Render the HUD snapshot as a single summary line.
 */
export function formatHudLine(data: HudData): string {
  const you = data.playerAlive
    ? `YOU: ${data.playerName} (alive)`
    : `YOU: ${EM_DASH} (dead)`;
  const base =
    `DAY ${data.day} \u00b7 ${data.mode.toUpperCase()} \u00b7 ` +
    `FOOD ${data.playerFood} \u00b7 WATER ${data.playerWater} \u00b7 GOLD ${data.playerGold} \u00b7 ` +
    `POP ${data.alive}/${data.total} \u00b7 ` +
    `${you} \u00b7 ` +
    `SELECTED: ${data.selectedName} (${data.selectedProfession})`;
  return data.paused ? `${base} \u00b7 PAUSED` : base;
}