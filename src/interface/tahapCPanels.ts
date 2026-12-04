import type { NPC, PlayerState, Profession, Quest, Resource, WorldState } from "../core/types";
import { RECIPES } from "../simulation/crafting/crafting";
import { availableQuests } from "../simulation/quests/quests";
import { playerSkillLevel } from "../simulation/progression/progression";
import { ENEMY_RELATIONSHIP_THRESHOLD, PLAYER_ATTACK_MAX_DISTANCE } from "../simulation/combat/combat";
import { escapeHtml } from "./panels";
import { npcName, villageName, factionName } from "./format";

const RESOURCE_ORDER: Resource[] = ["food", "wood", "stone", "iron", "water", "gold", "tools", "medicine"];

const PROFESSION_ORDER: Profession[] = ["farmer", "merchant", "hunter", "miner", "guard", "craftsman"];

function capitalize(value: string): string {
  if (value.length === 0) {
    return value;
  }
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function chebyshev(ax: number, ay: number, bx: number, by: number): number {
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by));
}

export function isAttackable(playerNpc: NPC, target: NPC): boolean {
  if (!playerNpc.alive || !target.alive) {
    return false;
  }
  if (target.id === playerNpc.id) {
    return false;
  }
  const playerToTarget = playerNpc.relationships[target.id] ?? 0;
  const targetToPlayer = target.relationships[playerNpc.id] ?? 0;
  const hostile = playerToTarget <= ENEMY_RELATIONSHIP_THRESHOLD || targetToPlayer <= ENEMY_RELATIONSHIP_THRESHOLD;
  if (!hostile) {
    return false;
  }
  if (playerNpc.villageId === target.villageId) {
    return true;
  }
  return chebyshev(playerNpc.x, playerNpc.y, target.x, target.y) <= PLAYER_ATTACK_MAX_DISTANCE;
}

export function combatPanelHtml(world: WorldState, player: PlayerState): string {
  const parts: string[] = [];
  parts.push('<div class="panel" id="combat-panel">');
  parts.push("<h3>COMBAT</h3>");

  const playerNpc = world.npcs.find((npc) => npc.id === player.npcId);
  if (!playerNpc || !playerNpc.alive) {
    parts.push('<div class="panel-line">You have no living character.</div>');
    parts.push('<div class="panel-msg" id="combat-msg"></div>');
    parts.push("</div>");
    return parts.join("");
  }

  const stamina = playerNpc.stamina ?? 100;
  const wounds = playerNpc.wounds ?? 0;
  parts.push('<div class="metric-row">');
  parts.push(`<span class="metric-label">Stamina</span><span class="metric-value">${escapeHtml(String(stamina))}</span>`);
  parts.push("</div>");
  parts.push('<div class="metric-row">');
  parts.push(`<span class="metric-label">Wounds</span><span class="metric-value">${escapeHtml(String(wounds))}</span>`);
  parts.push("</div>");

  const targets = world.npcs.filter((npc) => isAttackable(playerNpc, npc));

  if (targets.length === 0) {
    parts.push('<div class="panel-line">No hostile inhabitants within reach.</div>');
  } else {
    for (const target of targets) {
      const distance = chebyshev(playerNpc.x, playerNpc.y, target.x, target.y);
      const health = Math.round(target.needs.health);
      parts.push('<div class="target-row">');
      parts.push(`<span class="target-name">${escapeHtml(npcName(world, target.id))}</span>`);
      parts.push(`<span class="target-profession">${escapeHtml(capitalize(target.profession))}</span>`);
      parts.push(`<span class="target-health">HP ${escapeHtml(String(health))}</span>`);
      parts.push(`<span class="target-distance">Dist ${escapeHtml(String(distance))}</span>`);
      parts.push(
        `<button data-action="attack" data-target="${escapeHtml(target.id)}" id="btn-attack-${escapeHtml(target.id)}">Attack</button>`,
      );
      parts.push("</div>");
    }
  }

  parts.push('<div class="panel-msg" id="combat-msg"></div>');
  parts.push("</div>");
  return parts.join("");
}

export function craftingPanelHtml(player: PlayerState): string {
  const parts: string[] = [];
  parts.push('<div class="panel" id="crafting-panel">');
  parts.push("<h3>CRAFTING</h3>");

  for (const recipe of RECIPES) {
    const costParts: string[] = [];
    let affordable = true;
    for (const resource of RESOURCE_ORDER) {
      const amount = recipe.inputs[resource];
      if (amount === undefined) {
        continue;
      }
      costParts.push(`${amount} ${resource}`);
      const have = player.inventory[resource] ?? 0;
      if (amount > have) {
        affordable = false;
      }
    }
    const costText = costParts.join(", ");
    parts.push('<div class="recipe-row">');
    parts.push(`<span class="recipe-label">${escapeHtml(recipe.id)}</span>`);
    parts.push(`<span class="recipe-output">${escapeHtml(recipe.output)}</span>`);
    parts.push(`<span class="recipe-cost">${escapeHtml(costText)}</span>`);
    const disabled = affordable ? "" : " disabled";
    parts.push(
      `<button data-action="craft" data-recipe="${escapeHtml(recipe.id)}" id="btn-craft-${escapeHtml(recipe.id)}"${disabled}>Craft</button>`,
    );
    parts.push("</div>");
  }

  parts.push('<div class="panel-msg" id="crafting-msg"></div>');
  parts.push("</div>");
  return parts.join("");
}

function objectiveText(world: WorldState, quest: Quest): string {
  const objective = quest.objective;
  let base: string;
  if (objective.kind === "deliver" || objective.kind === "gather") {
    const amount = objective.amount ?? 0;
    const resource = objective.resource ?? "food";
    base = `${objective.kind} ${amount} ${resource}`;
  } else if (objective.kind === "defend") {
    const targetName = objective.targetId ? npcName(world, objective.targetId) : "Unknown";
    base = `defend ${targetName}`;
  } else {
    const targetName = objective.targetId ? npcName(world, objective.targetId) : "Unknown";
    base = `befriend ${targetName}`;
  }
  if (objective.villageId) {
    base += ` in ${villageName(world, objective.villageId)}`;
  }
  return base;
}

function rewardText(world: WorldState, quest: Quest): string {
  const rewardParts: string[] = [];
  if (quest.reward.gold !== undefined) {
    rewardParts.push(`+${quest.reward.gold} gold`);
  }
  if (quest.reward.reputation) {
    rewardParts.push(`+${quest.reward.reputation.amount} reputation with ${factionName(world, quest.reward.reputation.factionId)}`);
  }
  if (rewardParts.length === 0) {
    return "No reward";
  }
  return rewardParts.join(", ");
}

export function questLogPanelHtml(world: WorldState, player: PlayerState): string {
  const parts: string[] = [];
  parts.push('<div class="panel" id="quest-panel">');
  parts.push("<h3>QUEST LOG</h3>");
  parts.push(`<div class="panel-line">Your gold: ${escapeHtml(String(player.gold))}</div>`);

  parts.push("<h4>Available</h4>");
  const offered = availableQuests(world);
  if (offered.length === 0) {
    parts.push('<div class="panel-line">No quests offered right now.</div>');
  } else {
    for (const quest of offered) {
      parts.push('<div class="quest-row">');
      parts.push(`<span class="quest-title">${escapeHtml(quest.title)}</span>`);
      parts.push(`<span class="quest-giver">${escapeHtml(npcName(world, quest.giverId))}</span>`);
      parts.push(`<span class="quest-objective">${escapeHtml(objectiveText(world, quest))}</span>`);
      parts.push(`<span class="quest-reward">${escapeHtml(rewardText(world, quest))}</span>`);
      parts.push(`<span class="quest-deadline">Day ${escapeHtml(String(quest.deadlineDay))}</span>`);
      parts.push(
        `<button data-action="accept-quest" data-quest="${escapeHtml(quest.id)}" id="btn-accept-${escapeHtml(quest.id)}">Accept</button>`,
      );
      parts.push("</div>");
    }
  }

  parts.push("<h4>Active</h4>");
  const active = (world.quests ?? []).filter((quest) => quest.status === "active");
  if (active.length === 0) {
    parts.push('<div class="panel-line">No active quests.</div>');
  } else {
    for (const quest of active) {
      const daysLeft = quest.deadlineDay - world.day;
      const daysText = daysLeft < 0 ? "overdue" : `${daysLeft} days left`;
      parts.push('<div class="quest-row">');
      parts.push(`<span class="quest-title">${escapeHtml(quest.title)}</span>`);
      parts.push(`<span class="quest-objective">${escapeHtml(objectiveText(world, quest))}</span>`);
      parts.push(`<span class="quest-days">${escapeHtml(daysText)}</span>`);
      parts.push("</div>");
    }
  }

  parts.push('<div class="panel-msg" id="quest-msg"></div>');
  parts.push("</div>");
  return parts.join("");
}

export function progressionPanelHtml(player: PlayerState, profession: Profession): string {
  const parts: string[] = [];
  parts.push('<div class="panel" id="progression-panel">');
  parts.push("<h3>SKILLS &amp; EQUIPMENT</h3>");

  parts.push('<div class="equipment-row">');
  parts.push(`<span class="equipment-label">Weapon</span><span class="equipment-value">${escapeHtml(player.equipment?.weapon ?? "None")}</span>`);
  parts.push("</div>");
  parts.push('<div class="equipment-row">');
  parts.push(`<span class="equipment-label">Armor</span><span class="equipment-value">${escapeHtml(player.equipment?.armor ?? "None")}</span>`);
  parts.push("</div>");

  for (const prof of PROFESSION_ORDER) {
    const level = playerSkillLevel(player, prof);
    const xp = player.skills?.[prof] ?? 0;
    const yours = prof === profession ? " (yours)" : "";
    parts.push('<div class="skill-row">');
    parts.push(
      `<span class="skill-label">${escapeHtml(capitalize(prof))} — Level ${escapeHtml(String(level))}${escapeHtml(yours)} (${escapeHtml(String(xp))} XP)</span>`,
    );
    parts.push("</div>");
  }

  parts.push("</div>");
  return parts.join("");
}

export function legacyPanelHtml(
  legacy: { deadName: string; heirName: string; inheritedGold: number; day: number } | null,
): string {
  if (legacy === null) {
    return "";
  }
  const parts: string[] = [];
  parts.push('<div class="panel" id="legacy-panel">');
  parts.push("<h3>A LIFE ENDS — A LEGACY BEGINS</h3>");
  parts.push(`<div class="panel-line">${escapeHtml(legacy.deadName)} has died on day ${escapeHtml(String(legacy.day))}.</div>`);
  parts.push(`<div class="panel-line">You are now ${escapeHtml(legacy.heirName)}.</div>`);
  parts.push(`<div class="panel-line">Inherited gold: ${escapeHtml(String(legacy.inheritedGold))}.</div>`);
  parts.push(
    `<button data-action="close-legacy" id="btn-close-legacy">Continue as ${escapeHtml(legacy.heirName)}</button>`,
  );
  parts.push("</div>");
  return parts.join("");
}
