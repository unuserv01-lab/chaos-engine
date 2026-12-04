/**
 * Agent simulation: needs decay, action selection, production, social ties, death.
 *
 * P2.1: SOCIALIZE now picks peers with a relationship-weighted roulette wheel
 * (pickSocialPeer) instead of a uniform pick, so familiar faces recur and
 * friendships can actually form in live play (fixes OBS-07: 0 befriendings/1000 days).
 */
import type { WorldState, WorldEvent, Profession, Resource, NPC } from "../../core/types";
import { SeededRandom } from "../../core/seed";
import { chooseAction } from "./utility";
import { goalForAction } from "./goals";
import { expireMemories, recordMemory } from "./memory";
import { applyInteraction, crossedMilestone, getRelationship } from "./relationships";
import { wanderNPCs } from "./wander";
import { skillMultiplier } from "../progression/progression";
import { effectiveMaxHealth } from "../combat/combat";

const PRODUCTION: Partial<Record<Profession, { resource: Resource; amount: number }>> = {
  farmer: { resource: "food", amount: 6 }, // Wave 1 rebalance 3 Des 2026 (Owner-approved): 5 -> 6
  merchant: { resource: "gold", amount: 3 },
  hunter: { resource: "food", amount: 3 },
  miner: { resource: "iron", amount: 2 },
  craftsman: { resource: "tools", amount: 1 },
};

/**
 * Deterministic relationship-weighted peer selection.
 *
 * Causal reason: people seek out friends. Repeated contact with the same people
 * is what turns acquaintances into friendships — this is what makes
 * NPC_BEFRIENDED reachable in live play (P1's uniform pick spread interactions
 * across ~49 strangers and never crossed the FRIEND milestone).
 *
 * Weight = 1 + max(0, relationship) / 20: stranger 1, WARM(20) 2, FRIEND(50) 3.5.
 * Negative ties stay at weight 1 (no penalty/boost) so enemies don't freeze an
 * NPC out of social life.
 *
 * Safety interaction with the P2.1 utility fix: SOCIALIZE score is now capped at
 * 30 by diminishing returns, so concentrating ties can no longer re-create the
 * social trap — stronger friendships cannot outscore WORK when the NPC is fresh
 * or food is scarce.
 *
 * Roulette wheel: one rng.next() draw in [0, totalWeight), walk peers in array
 * order accumulating weights, return the first peer whose cumulative weight
 * exceeds r; if float rounding lands past the end, return the last peer.
 */
export function pickSocialPeer(
  npc: NPC,
  peers: NPC[],
  rng: SeededRandom,
): NPC {
  const weights: number[] = new Array(peers.length);
  let totalWeight = 0;
  for (let i = 0; i < peers.length; i++) {
    const w = 1 + Math.max(0, getRelationship(npc, peers[i].id)) / 20;
    weights[i] = w;
    totalWeight += w;
  }
  const r = rng.next() * totalWeight;
  let cumulative = 0;
  for (let i = 0; i < peers.length; i++) {
    cumulative += weights[i];
    if (cumulative > r) return peers[i];
  }
  return peers[peers.length - 1];
}

/**
 * options.excludeNpcId — NPC id to exclude from wandering (the player NPC, whose position is player-controlled).
 */
export function simulateAgents(
  world: WorldState,
  rng: SeededRandom,
  emit: (event: WorldEvent) => void,
  options?: { excludeNpcId?: string },
): void {
  const nextEventId = (): string =>
    `event_${String(world.nextEventNumber++).padStart(6, "0")}`;

  for (const npc of world.npcs) {
    if (!npc.alive) continue;

    npc.needs.hunger = Math.min(100, npc.needs.hunger + 7);
    npc.needs.thirst = Math.min(100, npc.needs.thirst + 9);

    expireMemories(npc, world.day);

    const village = world.villages.find((v) => v.id === npc.villageId);
    if (!village) continue;

    const action = chooseAction(npc, village);
    const goal = goalForAction(action);
    void goal;

    switch (action) {
      case "EAT": {
        if ((npc.inventory.food ?? 0) > 0) {
          npc.inventory.food = (npc.inventory.food ?? 0) - 1;
          npc.needs.hunger = Math.max(0, npc.needs.hunger - 48);
        } else if (village.stock.food > 0) {
          village.stock.food -= 1;
          npc.needs.hunger = Math.max(0, npc.needs.hunger - 45);
        }
        break;
      }
      case "DRINK": {
        if (village.stock.water > 0) {
          village.stock.water -= 1;
          npc.needs.thirst = Math.max(0, npc.needs.thirst - 55);
        }
        break;
      }
      case "WORK": {
        const job = PRODUCTION[npc.profession];
        if (job && rng.next() < 0.9) {
          // Tahap C: skilled workers produce more (1.0x–1.4x by level).
          village.stock[job.resource] += Math.floor(job.amount * skillMultiplier(npc));
        }
        break;
      }
      case "REST": {
        // Tahap C: wounds lower the health ceiling (effectiveMaxHealth).
        npc.needs.health = Math.min(effectiveMaxHealth(npc), npc.needs.health + 10);
        npc.needs.safety = Math.min(100, npc.needs.safety + 5);
        break;
      }
      case "SOCIALIZE": {
        const peers = world.npcs.filter(
          (n) => n.alive && n.villageId === npc.villageId && n.id !== npc.id,
        );
        if (peers.length > 0) {
          const peer = pickSocialPeer(npc, peers, rng);
          const before = getRelationship(npc, peer.id);
          const kind = before >= 30 ? "HELP" : "CHAT";
          // B6: pass the day so the pair's last-interaction record is
          // stamped (decay clock). Without it, every SOCIALIZE bond would
          // look stale to decay the next day.
          const result = applyInteraction(npc, peer, kind, world.day);
          if (kind === "HELP") {
            recordMemory(npc, {
              eventId: `mem_${npc.id}_${world.day}_${peer.id}`,
              day: world.day,
              type: "HELP",
              summary: `Helped ${peer.name}`,
              importance: 20,
            });
          }
          const milestone = crossedMilestone(before, result.actorValue);
          if (milestone === "FRIEND") {
            emit({
              id: nextEventId(),
              day: world.day,
              type: "NPC_BEFRIENDED",
              actorId: npc.id,
              targetId: peer.id,
              locationId: village.id,
              data: { relationship: result.actorValue },
              consequences: [],
            });
          }
        }
        break;
      }
      case "AVOID_DANGER": {
        npc.needs.safety = Math.min(100, npc.needs.safety + 15);
        break;
      }
    }

    if (npc.needs.hunger >= 95 || npc.needs.thirst >= 98) {
      npc.needs.health = Math.max(0, npc.needs.health - 12);
    }

    if (npc.needs.health <= 0) {
      npc.alive = false;
      const deathId = nextEventId();
      emit({
        id: deathId,
        day: world.day,
        type: "NPC_DIED",
        actorId: npc.id,
        locationId: village.id,
        data: {
          cause: npc.needs.hunger >= 95 ? "starvation" : "dehydration",
        },
        consequences: [],
      });
      for (const w of world.npcs) {
        if (w.alive && w.villageId === npc.villageId) {
          recordMemory(w, {
            eventId: deathId,
            day: world.day,
            type: "DEATH_WITNESSED",
            summary: `Witnessed death of ${npc.name}`,
            importance: 60,
          });
        }
      }
    }
  }

  // Daily wander pass (after needs/actions/death): NPCs drift around home.
  wanderNPCs(world, rng, options?.excludeNpcId);
}
