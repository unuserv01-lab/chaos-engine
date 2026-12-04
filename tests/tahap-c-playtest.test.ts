/**
 * CHAOS ENGINE — Tahap C independent QA (Agent C6): headless Mortal playtest.
 *
 * Drives a real world (createWorld, seed 731942) for ~200 days in Mortal
 * mode through the same functions the shell (src/main.ts step()) uses —
 * SimulationEngine.stepDay, checkQuestProgress, playerAttack,
 * craftPlayerItem, talkTo, resolveLegacy — with the same pre/post-step
 * player<->NPC sync main.ts performs. It does NOT drive the DOM shell
 * itself: main.ts exports nothing and runs `void init()` (document access)
 * at module load, so the shell can only be exercised in a live browser
 * (flagged as an open item in the verification report).
 *
 * Scripted path, in order: attack a hostile NPC -> craft an item -> accept
 * + complete a quest -> die and inherit -> keep playing to day 200.
 * Each milestone is recorded with its day and asserted at the end, so a
 * failure names the path that broke instead of failing silently.
 */
import { describe, it, expect } from "vitest";
import type { PlayerState, Quest, WorldEvent, WorldState } from "../src/core/types";
import { createWorld } from "../src/world/generator/createWorld";
import { SimulationEngine } from "../src/simulation/engine";
import { playerAttack } from "../src/simulation/combat/combat";
import { craftPlayerItem } from "../src/simulation/crafting/crafting";
import {
  acceptQuest,
  availableQuests,
  checkQuestProgress,
} from "../src/simulation/quests/quests";
import { resolveLegacy } from "../src/simulation/legacy/legacy";
import { talkTo } from "../src/player/actions";

const PROFESSIONS = ["farmer", "merchant", "hunter", "miner", "guard", "craftsman"] as const;

describe("C6 headless Mortal playtest (~200 days)", () => {
  it("attack -> craft -> quest accept+complete -> death+inherit -> day 200, no errors", () => {
    const world: WorldState = createWorld(731942);
    world.mode = "mortal";
    const engine = new SimulationEngine(world);
    let player: PlayerState = {
      npcId: world.npcs[0].id,
      gold: 0,
      inventory: {},
      reputation: {},
    };
    const milestones: string[] = [];
    const log = (text: string) => milestones.push(`day ${world.day}: ${text}`);

    const playerNpc = () => world.npcs.find((n) => n.id === player.npcId)!;

    // One Mortal day, mirroring main.ts step(): player -> NPC sync,
    // engine step, quest-progress check, NPC -> player sync, death/legacy.
    // Returns true when the player NPC died on this step.
    const stepMortalDay = (): boolean => {
      engine.excludeNpcId = player.npcId;
      const before = playerNpc();
      if (before?.alive) {
        before.inventory = { ...player.inventory };
        before.equipment = player.equipment ? { ...player.equipment } : undefined;
        if (player.skills) {
          before.skills = before.skills ?? {};
          for (const prof of PROFESSIONS) {
            const xp = player.skills[prof];
            if (xp !== undefined) before.skills[prof] = Math.max(before.skills[prof] ?? 0, xp);
          }
        }
      }
      engine.stepDay();
      const questEvents: WorldEvent[] = [];
      checkQuestProgress(world, player, (e) => questEvents.push(e));
      for (const e of questEvents) world.events.push(e);
      const npc = playerNpc();
      if (npc) {
        player.inventory = { ...npc.inventory };
        player.equipment = npc.equipment ? { ...npc.equipment } : undefined;
        player.skills = npc.skills ? { ...npc.skills } : undefined;
      }
      if (npc && !npc.alive) {
        const dead = npc;
        const legacy = resolveLegacy(world, dead.id, player);
        player = {
          ...player,
          npcId: legacy.newPlayerNpcId,
          gold: legacy.inheritedGold,
          inventory: { ...legacy.inheritedItems },
        };
        world.events.push({
          id: `event_${String(world.nextEventNumber++).padStart(6, "0")}`,
          day: world.day,
          type: "LEGACY",
          actorId: dead.id,
          targetId: legacy.newPlayerNpcId,
          data: { from: dead.id, to: legacy.newPlayerNpcId, gold: legacy.inheritedGold },
          consequences: [],
        });
        return true;
      }
      return false;
    };

    // --- 1. ATTACK a hostile NPC (day 1) -------------------------------
    const me = playerNpc();
    const victim = world.npcs.find(
      (n) => n.alive && n.id !== me.id && n.villageId === me.villageId,
    )!;
    const attackEvents: WorldEvent[] = [];
    const attack = playerAttack(world, me.id, victim.id, (e) => attackEvents.push(e));
    expect(attack.ok).toBe(true);
    expect(attackEvents.some((e) => e.type === "COMBAT")).toBe(true);
    expect(me.stamina).toBe(90); // PLAYER_ATTACK_STAMINA_COST = 10
    log(`attacked ${victim.name} (${victim.id}), damage ${attack.damage}, target died: ${attack.targetDied}`);

    // --- 2. CRAFT an item, then sync it onto the NPC through a step ----
    player.inventory = { wood: 3, tools: 1 };
    expect(craftPlayerItem(player, "wooden-sword").ok).toBe(true);
    expect(player.equipment?.weapon).toBe("wooden sword");
    stepMortalDay();
    expect(playerNpc().equipment?.weapon).toBe("wooden sword");
    log(`crafted wooden sword; still equipped after a step`);

    // --- 3. QUEST: accept the first offered quest, then complete it ----
    let quest: Quest | undefined;
    let acceptedDay = -1;
    for (let guard = 0; guard < 60 && quest === undefined; guard++) {
      const offered = availableQuests(world);
      if (offered.length > 0) {
        quest = offered[0];
        expect(acceptQuest(world, quest.id, player.npcId).ok).toBe(true);
        acceptedDay = world.day;
        log(`accepted quest ${quest.id} "${quest.title}" (${quest.objective.kind})`);
      } else {
        stepMortalDay();
      }
    }
    expect(quest).toBeDefined();
    const q = quest!;
    // Complete it by the honest mechanism for its kind, within its
    // 30-day deadline (deadlineDay = createdDay + 30).
    if (q.objective.kind === "deliver" || q.objective.kind === "gather") {
      const resource = q.objective.resource!;
      const needed = q.objective.amount ?? 0;
      player.inventory[resource] = (player.inventory[resource] ?? 0) + needed + 5; // surplus: the NPC may eat one
      const goldBefore = player.gold;
      checkQuestProgress(world, player, (e) => world.events.push(e));
      expect(q.status).toBe("completed");
      expect(player.gold).toBeGreaterThan(goldBefore);
      log(`completed ${q.objective.kind} quest, gold ${goldBefore} -> ${player.gold}`);
    } else if (q.objective.kind === "defend") {
      const target = world.npcs.find((n) => n.id === q.objective.targetId)!;
      let days = 0;
      while (target.alive && days < 25) {
        const npc = playerNpc();
        npc.needs.health = 100; // harness heal: keeps the playtest on the attack path instead of dying to counter-damage
        if ((npc.stamina ?? 100) >= 10) {
          playerAttack(world, npc.id, target.id);
        } else {
          stepMortalDay();
          days++;
        }
        if (target.alive && (playerNpc().stamina ?? 0) < 10) {
          stepMortalDay();
          days++;
        }
      }
      expect(target.alive).toBe(false);
      checkQuestProgress(world, player, (e) => world.events.push(e));
      expect(q.status).toBe("completed");
      log(`completed defend quest by killing ${target.name} in ${days} days`);
    } else {
      // talk: daily talkTo next to the target, +4 relationship per CHAT
      // (symmetric), until the 50 threshold is reached.
      const target = world.npcs.find((n) => n.id === q.objective.targetId)!;
      let talks = 0;
      while ((playerNpc().relationships[target.id] ?? 0) < 50 && talks < 25) {
        const npc = playerNpc();
        npc.x = target.x;
        npc.y = target.y; // stand next to the target (TALK_MAX_DISTANCE 1)
        expect(talkTo(world, player, target.id)).not.toBeNull();
        talks++;
        stepMortalDay();
      }
      expect(playerNpc().relationships[target.id] ?? 0).toBeGreaterThanOrEqual(50);
      checkQuestProgress(world, player, (e) => world.events.push(e));
      expect(q.status).toBe("completed");
      log(`completed talk quest after ${talks} daily talks with ${target.name}`);
    }
    expect(world.day).toBeLessThanOrEqual(acceptedDay + 30);

    // --- 4. DIE and inherit --------------------------------------------
    player.gold = 77;
    player.inventory = { wood: 4, gold: 6 };
    const deadId = player.npcId;
    // Set the fatal needs ONCE: each day REST heals +10 and then the
    // hunger/thirst check takes -12, so health walks 5 -> 3 -> 1 -> 0.
    // (Resetting health every iteration would loop forever.) Village food
    // and water are re-zeroed every iteration because the economy gathers
    // more each day — with no food or water anywhere, EAT/DRINK fail.
    const doomed = playerNpc();
    doomed.needs.health = 5;
    doomed.needs.hunger = 100;
    doomed.needs.thirst = 100;
    let died = false;
    for (let guard = 0; guard < 10 && !died; guard++) {
      for (const v of world.villages) {
        v.stock.food = 0;
        v.stock.water = 0;
      }
      died = stepMortalDay();
    }
    expect(died).toBe(true);
    const corpse = world.npcs.find((n) => n.id === deadId)!;
    expect(corpse.alive).toBe(false);
    // No duplication: the corpse still holds the pockets (the engine sweep
    // skips the player NPC), and the heir received the same items verbatim.
    expect(corpse.inventory).toEqual({ wood: 4, gold: 6 });
    expect(player.npcId).not.toBe(deadId);
    expect(playerNpc().alive).toBe(true);
    expect(player.gold).toBe(77);
    expect(player.inventory).toEqual({ wood: 4, gold: 6 });
    expect(
      world.events.some((e) => e.type === "LEGACY" && e.actorId === deadId && e.targetId === player.npcId),
    ).toBe(true);
    log(`died as ${corpse.name}, inherited by ${playerNpc().name} (${player.npcId})`);

    // --- 5. Keep playing to day 200 -------------------------------------
    while (world.day < 200) {
      const diedAgain = stepMortalDay();
      if (diedAgain) log(`died again, now ${playerNpc().name} (${player.npcId})`);
    }
    expect(world.day).toBeGreaterThanOrEqual(200);
    expect(world.npcs.some((n) => n.alive)).toBe(true);
    log(`reached day ${world.day} with ${world.npcs.filter((n) => n.alive).length} NPCs alive`);

    // The milestones are the evidence: a failure above names the path,
    // this log names the days each path worked.
    expect(milestones.length).toBeGreaterThanOrEqual(5);
    // eslint-disable-next-line no-console
    console.log("C6 playtest milestones:\n" + milestones.join("\n"));
  }, 120_000);
});
