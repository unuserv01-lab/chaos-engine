import type { WorldState, PlayerState, NPC } from "../core/types";
import { deriveInventoryRows, groupDialogueLines } from "../rendering/hud";
import type { HudData, InventoryRow } from "../rendering/hud";

/** Local structural type for a dialogue line view. */
export interface DialogueLineView {
  speakerId: string;
  text: string;
  topic: string;
}

/** Observer command types (frozen). */
const COMMAND_TYPES: readonly string[] = [
  "GRANT_FOOD",
  "GRANT_GOLD",
  "BLESS_VILLAGE",
  "CURSE_VILLAGE",
  "SPAWN_RESOURCE",
];

/** Resource display names. */
const RESOURCE_NAMES: Readonly<Record<string, string>> = {
  food: "Food",
  water: "Water",
  wood: "Wood",
  stone: "Stone",
  iron: "Iron",
  gold: "Gold",
  tools: "Tools",
  medicine: "Medicine",
};

/** Resources available for take/give controls (gold excluded). */
const TAKE_GIVE_RESOURCES: readonly string[] = [
  "food",
  "wood",
  "stone",
  "iron",
  "water",
  "tools",
  "medicine",
];

/**
 * Escape a string for safe inclusion in HTML.
 * Escapes & < > " ' in that order.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Build the HUD bar markup.
 */
export function hudBarHtml(data: HudData): string {
  const parts: string[] = [];
  parts.push('<div class="hud-bar" id="hud-bar">');
  parts.push(`<span id="hud-day">Day ${escapeHtml(String(data.day))}</span>`);
  parts.push(`<span id="hud-mode">${escapeHtml(data.mode.toUpperCase())}</span>`);
  parts.push(`<span id="hud-food">Food ${escapeHtml(String(data.playerFood))}</span>`);
  parts.push(`<span id="hud-water">Water ${escapeHtml(String(data.playerWater))}</span>`);
  parts.push(`<span id="hud-gold">Gold ${escapeHtml(String(data.playerGold))}</span>`);
  parts.push(
    `<span id="hud-pop">Pop ${escapeHtml(String(data.alive))}/${escapeHtml(String(data.total))}</span>`,
  );
  const youLabel = data.playerAlive
    ? `You: ${escapeHtml(data.playerName)}`
    : `You: ${escapeHtml(data.playerName)} (dead)`;
  parts.push(`<span id="hud-you">${youLabel}</span>`);
  parts.push(`<span id="hud-selected">Selected: ${escapeHtml(data.selectedName)}</span>`);
  if (data.paused) {
    parts.push('<span id="hud-paused">PAUSED</span>');
  }
  parts.push("</div>");
  return parts.join("");
}

/**
 * Build the inventory panel markup.
 */
export function inventoryPanelHtml(player: PlayerState | null): string {
  const parts: string[] = [];
  parts.push('<div class="panel" id="inventory-panel">');
  parts.push("<h3>INVENTORY</h3>");
  if (player === null) {
    parts.push('<div class="inspector-line">No player yet.</div>');
  } else {
    const gold = player.gold;
    const rows: InventoryRow[] = deriveInventoryRows(player);
    parts.push(
      `<div class="metric"><span>Gold</span><b>${escapeHtml(String(gold))}</b></div>`,
    );
    if (rows.length === 0) {
      parts.push('<div class="inspector-line">Inventory is empty.</div>');
    } else {
      for (const row of rows) {
        const name = RESOURCE_NAMES[row.resource] ?? row.resource;
        parts.push(
          `<div class="metric"><span>${escapeHtml(name)}</span><b>${escapeHtml(String(row.amount))}</b></div>`,
        );
      }
    }
    parts.push('<button data-action="eat" id="btn-eat">Eat</button>');
    parts.push('<button data-action="drink" id="btn-drink">Drink</button>');
  }
  parts.push('<div class="panel-msg" id="inventory-msg"></div>');
  parts.push(
    '<button data-action="close-inventory" id="btn-close-inventory">Close</button>',
  );
  parts.push("</div>");
  return parts.join("");
}

/**
 * Build the dialogue panel markup.
 */
export function dialoguePanelHtml(
  npc: NPC,
  villageName: string,
  lines: DialogueLineView[],
  relationDelta: number | null,
  blockedReason?: string,
): string {
  const parts: string[] = [];
  parts.push('<div class="panel" id="dialogue-panel">');
  parts.push(`<h3>${escapeHtml(npc.name)}</h3>`);
  parts.push(
    `<div class="inspector-line">${escapeHtml(npc.profession)} of ${escapeHtml(villageName)}</div>`,
  );
  if (blockedReason !== undefined) {
    parts.push(
      `<div class="panel-msg" id="dialogue-msg">${escapeHtml(blockedReason)}</div>`,
    );
  } else if (relationDelta !== null) {
    const sign = relationDelta >= 0 ? "+" : "";
    parts.push(
      `<div class="panel-msg" id="dialogue-msg">Relation ${sign}${escapeHtml(String(relationDelta))}</div>`,
    );
  } else {
    parts.push('<div class="panel-msg" id="dialogue-msg"></div>');
  }
  if (lines.length === 0) {
    parts.push('<div class="inspector-line">They have nothing to say.</div>');
  } else {
    const groups = groupDialogueLines(lines);
    for (const group of groups) {
      parts.push(`<h4>${escapeHtml(group.label)}</h4>`);
      for (const line of group.lines) {
        const speakerName = line.speakerId === npc.id ? npc.name : "You";
        parts.push(
          `<div class="dialogue-line"><b>${escapeHtml(speakerName)}</b>: ${escapeHtml(line.text)}</div>`,
        );
      }
    }
  }
  parts.push('<button data-action="close-dialogue" id="btn-close-dialogue">Close</button>');
  parts.push("</div>");
  return parts.join("");
}

/** Chebyshev distance between two points. */
function chebyshev(ax: number, ay: number, bx: number, by: number): number {
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by));
}

/** Determine whether the player's NPC is within a village (Chebyshev <= 3). */
function playerInVillage(world: WorldState, player: PlayerState): boolean {
  const npc = world.npcs.find((n) => n.id === player.npcId);
  if (npc === undefined) {
    return false;
  }
  for (const village of world.villages) {
    if (chebyshev(npc.x, npc.y, village.x, village.y) <= 3) {
      return true;
    }
  }
  return false;
}

/** Build a resource <select> for take/give controls. */
function resourceSelectHtml(id: string): string {
  const parts: string[] = [];
  parts.push(`<select id="${id}">`);
  for (const res of TAKE_GIVE_RESOURCES) {
    const name = RESOURCE_NAMES[res] ?? res;
    parts.push(`<option value="${escapeHtml(res)}">${escapeHtml(name)}</option>`);
  }
  parts.push("</select>");
  return parts.join("");
}

/**
 * Build the observer panel markup.
 */
export function observerPanelHtml(
  world: WorldState,
  player: PlayerState | null,
  selectedNpcId: string | null,
): string {
  const parts: string[] = [];
  parts.push('<div class="panel" id="observer-panel">');
  parts.push("<h3>OBSERVER COMMANDS</h3>");

  parts.push('<select id="cmd-type">');
  for (const type of COMMAND_TYPES) {
    const label = type.replace(/_/g, " ");
    parts.push(`<option value="${escapeHtml(type)}">${escapeHtml(label)}</option>`);
  }
  parts.push("</select>");

  parts.push('<select id="cmd-village">');
  for (const village of world.villages) {
    parts.push(
      `<option value="${escapeHtml(village.id)}">${escapeHtml(village.name)}</option>`,
    );
  }
  parts.push("</select>");

  parts.push('<input id="cmd-amount" type="number" min="1" max="100" value="10">');
  parts.push('<select id="cmd-resource">');
  for (const resource of ["food", "wood", "stone", "iron", "water", "gold", "tools", "medicine"]) {
    parts.push(`<option value="${resource}">${escapeHtml(resource)}</option>`);
  }
  parts.push("</select>");
  parts.push('<button data-action="execute-command" id="btn-execute-command">Execute</button>');
  parts.push('<div class="panel-msg" id="command-msg"></div>');

  parts.push("<h3>PLAYER ACTIONS</h3>");

  if (player !== null && playerInVillage(world, player)) {
    parts.push('<button data-action="work" id="btn-work">Work at village</button>');
  }

  parts.push(resourceSelectHtml("take-resource"));
  parts.push('<input id="take-amount" type="number" min="1" max="5" value="1">');
  parts.push('<button data-action="take" id="btn-take">Take from village</button>');

  if (selectedNpcId === null) {
    parts.push('<div class="inspector-line">Select an NPC to give items.</div>');
  } else {
    parts.push(resourceSelectHtml("give-resource"));
    parts.push('<input id="give-amount" type="number" min="1" max="5" value="1">');
    parts.push('<button data-action="give" id="btn-give">Give to selected NPC</button>');
  }

  parts.push('<div class="panel-msg" id="player-action-msg"></div>');
  parts.push("</div>");
  return parts.join("");
}

/**
 * Build the menu panel markup.
 */
export function menuPanelHtml(): string {
  const parts: string[] = [];
  parts.push('<div class="panel" id="menu-panel">');
  parts.push("<h3>MENU</h3>");
  parts.push('<button data-action="toggle-pause" id="btn-toggle-pause">Pause</button>');
  parts.push('<button data-action="save-game" id="btn-save-game">Save</button>');
  parts.push('<button data-action="load-game" id="btn-load-game">Load</button>');
  parts.push('<button data-action="save-slot" data-slot="slot-1" id="btn-save-slot-1">Save Slot 1</button>');
  parts.push('<button data-action="save-slot" data-slot="slot-2" id="btn-save-slot-2">Save Slot 2</button>');
  parts.push('<button data-action="save-slot" data-slot="slot-3" id="btn-save-slot-3">Save Slot 3</button>');
  parts.push('<button data-action="export-save" id="btn-export-save">Export Save</button>');
  parts.push('<button data-action="import-save" id="btn-import-save">Import Save</button>');
  parts.push('<input type="file" id="import-file" accept=".json,application/json" style="display:none">');
  parts.push('<button data-action="set-speed" data-speed="1" id="btn-speed-1">1×</button>');
  parts.push('<button data-action="set-speed" data-speed="2" id="btn-speed-2">2×</button>');
  parts.push('<button data-action="set-speed" data-speed="4" id="btn-speed-4">4×</button>');
  parts.push('<button data-action="new-world" id="btn-new-world">New World</button>');
  parts.push('<div class="panel-msg" id="menu-msg"></div>');
  parts.push(
    '<div class="inspector-line">Move: WASD / arrows · Click: walk / talk · Observer: drag to pan, scroll to zoom.</div>',
  );
  parts.push("</div>");
  return parts.join("");
}