/**
 * Deterministic dialogue derived from NPC and world state.
 *
 * Lines are a pure function of state: no LLM calls inside the game, no RNG,
 * no Math.random. Talk effects (relationship gain + memory) are applied by a
 * separate function and are independent of line generation, so dialogue can
 * still be shown when a talk yields no mechanical effect.
 */

import type { NPC, WorldState, Memory } from "../../core/types";
import { getRelationship, applyInteraction, relationshipStatus } from "../agents/relationships";
import { recordMemory } from "../agents/memory";

/**
 * Refusal reason returned by `applyTalkEffects` (and surfaced as a null
 * return by the player `talkTo`) when the NPC is the player's enemy.
 * Exported so callers can distinguish an enemy refusal (no dialogue at
 * all) from a mere cooldown decline (dialogue still shown).
 */
export const ENEMY_REFUSAL_REASON = "enemy refuses to talk";

export const DIALOGUE_TOPICS = ["greet", "how-are-you", "village", "faction"] as const;
export type DialogueTopic = (typeof DIALOGUE_TOPICS)[number];

export interface DialogueLine {
  speakerId: string;
  text: string;
  topic: DialogueTopic;
}

function firstName(name: string): string {
  const space = name.indexOf(" ");
  return space === -1 ? name : name.slice(0, space);
}

function greetingLine(npc: NPC, playerNpc: NPC): string {
  const status = relationshipStatus(getRelationship(npc, playerNpc.id));
  const playerFirst = firstName(playerNpc.name);
  switch (status) {
    case "FRIEND":
      return `Ah, ${playerFirst}, good to see you again.`;
    case "WARM":
      return `Hello there, ${playerFirst}.`;
    case "COLD":
      return `${playerFirst}. What is it?`;
    case "ENEMY":
      return `You again, ${playerFirst}. Watch yourself.`;
    case "NEUTRAL":
    default:
      return `Greetings, stranger. I am ${firstName(npc.name)}.`;
  }
}

function conditionLine(npc: NPC, world: WorldState): string {
  if (npc.needs.hunger >= 80) {
    return "Sorry, my stomach is growling louder than me.";
  }
  if (npc.needs.thirst >= 80) {
    return "Sorry, my throat is too dry to talk much.";
  }
  return `Day ${world.day} already, and still a ${npc.profession} to be.`;
}

function hungerWord(hunger: number): string {
  if (hunger >= 80) return "starving";
  if (hunger >= 50) return "hungry";
  if (hunger < 20) return "well fed";
  return "a bit peckish";
}

function thirstWord(thirst: number): string {
  if (thirst >= 80) return "parched";
  if (thirst >= 50) return "thirsty";
  if (thirst < 20) return "well watered";
  return "a little dry";
}

function needsLine(npc: NPC): string {
  return `I am ${hungerWord(npc.needs.hunger)} and ${thirstWord(npc.needs.thirst)}.`;
}

function healthSafetyLine(npc: NPC, playerNpc: NPC): string {
  const parts: string[] = [];
  if (npc.needs.health < 50) {
    parts.push("I am hurt and need rest.");
  }
  if (npc.needs.safety < 50) {
    parts.push("I do not feel safe here.");
  }
  if (parts.length === 0) {
    parts.push("I am holding up.");
  }
  const status = relationshipStatus(getRelationship(npc, playerNpc.id));
  if (status === "FRIEND") {
    parts.push("Good to see you, friend.");
  } else if (status === "ENEMY") {
    parts.push("Not that it is your business.");
  }
  return parts.join(" ");
}

function villageFoodLine(world: WorldState, npc: NPC): string {
  const village = world.villages.find((v) => v.id === npc.villageId);
  if (!village) {
    return "I have no village to speak of.";
  }
  const ratio = village.foodCapacity > 0 ? village.stock.food / village.foodCapacity : 0;
  let food: string;
  if (ratio >= 0.8) {
    food = "The granary is full";
  } else if (ratio >= 0.4) {
    food = "We have enough food for now";
  } else if (ratio > 0) {
    food = "Food is running low";
  } else {
    food = "The granary is empty";
  }
  return `${food} in ${village.name}.`;
}

function villageWaterGoldLine(world: WorldState, npc: NPC): string {
  const village = world.villages.find((v) => v.id === npc.villageId);
  if (!village) {
    return "Ask someone else about home.";
  }
  let water: string;
  if (village.stock.water > 150) {
    water = "water plentiful";
  } else if (village.stock.water > 50) {
    water = "water enough";
  } else {
    water = "water scarce";
  }
  let gold: string;
  if (village.stock.gold > 100) {
    gold = "the coffers are rich";
  } else if (village.stock.gold > 30) {
    gold = "we get by";
  } else {
    gold = "we are poor";
  }
  return `Here ${water} and ${gold}.`;
}

function factionInfluenceLine(world: WorldState, npc: NPC): string {
  const faction = world.factions.find((f) => f.id === npc.factionId);
  if (!faction) {
    return "I owe allegiance to no one.";
  }
  let stance: string;
  if (faction.influence >= 70) {
    stance = "stands strong";
  } else if (faction.influence >= 30) {
    stance = "holds its ground";
  } else {
    stance = "is fading";
  }
  return `${faction.name} ${stance}.`;
}

function factionTreasuryLine(world: WorldState, npc: NPC): string {
  const faction = world.factions.find((f) => f.id === npc.factionId);
  if (!faction) {
    return "Factions are for other people.";
  }
  let treasury: string;
  if (faction.treasury > 200) {
    treasury = "Its treasury is deep.";
  } else if (faction.treasury > 50) {
    treasury = "Its coffers are modest.";
  } else {
    treasury = "Its treasury is nearly empty.";
  }
  const seat =
    faction.villageId === npc.villageId
      ? "Its banners fly over my home."
      : "Its seat lies elsewhere.";
  return `${treasury} ${seat}`;
}

/**
 * Builds the eight deterministic dialogue lines for an NPC addressing the player.
 * Lines only reflect state already present in the world and NPC records.
 */
export function generateDialogueLines(
  world: WorldState,
  npc: NPC,
  playerNpc: NPC,
): DialogueLine[] {
  const speakerId = npc.id;
  return [
    { speakerId, topic: "greet", text: greetingLine(npc, playerNpc) },
    { speakerId, topic: "greet", text: conditionLine(npc, world) },
    { speakerId, topic: "how-are-you", text: needsLine(npc) },
    { speakerId, topic: "how-are-you", text: healthSafetyLine(npc, playerNpc) },
    { speakerId, topic: "village", text: villageFoodLine(world, npc) },
    { speakerId, topic: "village", text: villageWaterGoldLine(world, npc) },
    { speakerId, topic: "faction", text: factionInfluenceLine(world, npc) },
    { speakerId, topic: "faction", text: factionTreasuryLine(world, npc) },
  ];
}

function hasChatToday(npc: NPC, otherId: string, day: number): boolean {
  const a = `chat_${npc.id}_${otherId}_${day}`;
  const b = `chat_${otherId}_${npc.id}_${day}`;
  return npc.memories.some(
    (m) => m.type === "CHAT" && m.day === day && (m.eventId === a || m.eventId === b),
  );
}

/**
 * Applies the mechanical effect of a talk: a symmetric relationship bump and a
 * CHAT memory on both NPCs. At most once per pair per day.
 *
 * B6 (ENEMY effect, §12.3): when the NPC's relationship toward the player
 * is at or below -50 (ENEMY), the NPC refuses to talk at all — no bump, no
 * memory, `{ applied: false, reason: ENEMY_REFUSAL_REASON }`. The player
 * `talkTo` turns this into a null return (no dialogue lines); a mere
 * cooldown decline still shows lines, as before. Refusal is the NPC's
 * choice, so only the NPC's view of the player is checked — the player's
 * view of the NPC does not matter.
 */
export function applyTalkEffects(
  world: WorldState,
  npcId: string,
  playerNpcId: string,
): { applied: boolean; reason?: string } {
  if (npcId === playerNpcId) {
    return { applied: false, reason: "cannot talk to yourself" };
  }
  const npc = world.npcs.find((n) => n.id === npcId);
  const playerNpc = world.npcs.find((n) => n.id === playerNpcId);
  if (!npc || !playerNpc) {
    return { applied: false, reason: "npc not found" };
  }
  if (!npc.alive || !playerNpc.alive) {
    return { applied: false, reason: "npc is dead" };
  }
  if (getRelationship(npc, playerNpcId) <= -50) {
    return { applied: false, reason: ENEMY_REFUSAL_REASON };
  }
  if (hasChatToday(npc, playerNpcId, world.day)) {
    return { applied: false, reason: "already talked today" };
  }

  // B6: pass the day so the pair's last-interaction record is stamped
  // (decay clock). Without it, every player talk would look stale to decay.
  applyInteraction(npc, playerNpc, "CHAT", world.day);

  const npcMemory: Memory = {
    eventId: `chat_${npcId}_${playerNpcId}_${world.day}`,
    day: world.day,
    type: "CHAT",
    summary: `Chatted with ${playerNpc.name}`,
    importance: 5,
  };
  const playerMemory: Memory = {
    eventId: `chat_${playerNpcId}_${npcId}_${world.day}`,
    day: world.day,
    type: "CHAT",
    summary: `Chatted with ${npc.name}`,
    importance: 5,
  };
  recordMemory(npc, npcMemory);
  recordMemory(playerNpc, playerMemory);

  return { applied: true };
}