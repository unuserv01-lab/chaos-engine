import type { NPC, Village } from "../../core/types";
import { chooseAction, type ActionId } from "./utility";

/**
 * Transient per-tick intent derived from the Utility AI choice.
 * IDLE means the NPC has no active goal (e.g. dead NPCs).
 */
export type Goal =
  | "SEEK_FOOD"
  | "SEEK_WATER"
  | "WORK"
  | "REST"
  | "SOCIALIZE"
  | "AVOID_DANGER"
  | "IDLE";

/**
 * Deterministic mapping from a chosen ActionId to its corresponding Goal.
 */
export const GOAL_FOR_ACTION: Readonly<Record<ActionId, Goal>> = {
  EAT: "SEEK_FOOD",
  DRINK: "SEEK_WATER",
  WORK: "WORK",
  REST: "REST",
  SOCIALIZE: "SOCIALIZE",
  AVOID_DANGER: "AVOID_DANGER",
};

/**
 * Maps an ActionId to its Goal.
 */
export function goalForAction(action: ActionId): Goal {
  return GOAL_FOR_ACTION[action];
}

/**
 * Computes the current goal for an NPC from the Utility AI choice.
 * Returns IDLE for dead NPCs; otherwise delegates to chooseAction.
 */
export function selectGoal(npc: NPC, village: Village): Goal {
  if (!npc.alive) {
    return "IDLE";
  }
  return goalForAction(chooseAction(npc, village));
}