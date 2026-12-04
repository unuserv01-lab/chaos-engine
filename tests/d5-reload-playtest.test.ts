/**
 * D5 reload playtest — proves DoD item 8 (save/load works after reload) headlessly.
 *
 * The core claim: an uninterrupted "twin control" run and a save/load/continue run
 * produce a deep-equal trajectory (world state, player state, event log,
 * chronicle, quests, deaths). Determinism is the whole point: any nondeterminism
 * introduced by serialization or reload would diverge the two runs and fail here.
 *
 * (a) Day numbering: createWorld() starts at day 1. "Day 50" is therefore reached
 *     after 49 stepped days, and "day 100" after 99. The loops below step until
 *     the world's day counter reaches the target, so the arithmetic is implicit.
 *
 * (b) Simulated reload: InMemoryAdapter storage is per-instance, so there is no
 *     shared disk to reload from. A reload is SIMULATED by copying the raw save
 *     envelope JSON string out of one adapter and loading it into a FRESH adapter.
 *     This proves save -> serialize -> load -> continue determinism. It does NOT
 *     replace a real browser reload; the live-browser reload check remains a
 *     parent-agent item.
 *
 * (c) The harness below mirrors src/main.ts step() for one day, minus autosave
 *     (which has its own dedicated test here) and minus DOM rendering.
 */

import { describe, expect, it } from 'vitest';
import type { PlayerState, WorldEvent, WorldState } from '../src/core/types';
import { createWorld } from '../src/world/generator/createWorld';
import { SimulationEngine } from '../src/simulation/engine';
import { syncNpcToPlayer, syncPlayerToNpc } from '../src/rendering/playerApi';
import { GAME_SAVE_KEY, loadGame, maybeAutosave, saveGame } from '../src/persistence/gameSave';
import { InMemoryAdapter } from '../src/persistence/adapter';
import { createPlayer, reselectPlayer } from '../src/player/player';
import { drinkFromInventory, eatFromInventory, takeFromVillage, talkTo, workAtVillage } from '../src/player/actions';
import { craftPlayerItem } from '../src/simulation/crafting/crafting';
import { gainPlayerSkillXp } from '../src/simulation/progression/progression';
import { acceptQuest, availableQuests, checkQuestProgress } from '../src/simulation/quests/quests';
import { resolveLegacy } from '../src/simulation/legacy/legacy';

interface Harness {
  getPlayer(): PlayerState;
  getWorld(): WorldState;
  playerNpc(): WorldState['npcs'][number] | undefined;
  actForDay(): void;
  stepMortalDay(): boolean;
}

function makeHarness(world: WorldState, player: PlayerState): Harness {
  let current: PlayerState = player;
  const engine = new SimulationEngine(world);

  const playerNpc = (): WorldState['npcs'][number] | undefined =>
    world.npcs.find((n) => n.id === current.npcId);

  const actForDay = (): void => {
    const npc = playerNpc();
    if (!npc || !npc.alive) return;

    // Pursue the talk-quest target first: the default daily talk always
    // picks the lowest-id same-village NPC, so without this the quest
    // target never gains relationship, every talk quest fails at its
    // 30-day deadline, and the day-50 save point has no active quest to
    // prove survival through save/load. (Probe-verified: with this block,
    // talk quests complete and one quest is still active at day 50.)
    const questTargetId = (world.quests ?? []).find(
      (q) => q.status === 'active' && q.objective.kind === 'talk',
    )?.objective.targetId;
    const questTarget = questTargetId
      ? world.npcs.find((n) => n.id === questTargetId && n.alive)
      : undefined;
    if (questTarget) {
      npc.x = questTarget.x;
      npc.y = questTarget.y;
      talkTo(world, current, questTarget.id);
    }

    const target = world.npcs
      .filter((n) => n.alive && n.id !== npc.id && n.villageId === npc.villageId)
      .sort((a, b) => (a.id < b.id ? -1 : 1))[0];
    if (target) {
      npc.x = target.x;
      npc.y = target.y;
      talkTo(world, current, target.id);
    }

    const village = world.villages.find(
      (v) => Math.max(Math.abs(v.x - npc.x), Math.abs(v.y - npc.y)) <= 3,
    );
    if (village) {
      workAtVillage(world, current, village.id);
      takeFromVillage(world, current, village.id, 'food', 1);
      if (world.day % 2 === 1) takeFromVillage(world, current, village.id, 'wood', 1);
      if ((current.inventory.tools ?? 0) < 1) takeFromVillage(world, current, village.id, 'tools', 1);
    }

    if (!current.equipment?.weapon && (current.inventory.wood ?? 0) >= 3 && (current.inventory.tools ?? 0) >= 1) {
      const r = craftPlayerItem(current, 'wooden-sword');
      if (r.ok) gainPlayerSkillXp(current, 'craftsman', 2);
    }

    if (npc.needs.hunger > 70) eatFromInventory(world, current);
    if (npc.needs.thirst > 70) drinkFromInventory(world, current);

    for (const q of availableQuests(world)) acceptQuest(world, q.id, current.npcId);
  };

  const stepMortalDay = (): boolean => {
    engine.excludeNpcId = current.npcId;
    syncPlayerToNpc(world, current);
    engine.stepDay();
    const questEvents: WorldEvent[] = [];
    checkQuestProgress(world, current, (e) => questEvents.push(e));
    for (const e of questEvents) world.events.push(e);
    syncNpcToPlayer(world, current);
    const npc = playerNpc();
    if (!npc || !npc.alive) {
      if (npc && !npc.alive) {
        const dead = npc;
        const legacy = resolveLegacy(world, dead.id, current);
        current = { ...current, npcId: legacy.newPlayerNpcId };
        world.events.push({
          id: 'event_' + String(world.nextEventNumber++).padStart(6, '0'),
          day: world.day,
          type: 'LEGACY',
          actorId: dead.id,
          targetId: legacy.newPlayerNpcId,
          data: { from: dead.id, to: legacy.newPlayerNpcId, gold: legacy.inheritedGold },
          consequences: [],
        });
        return true;
      }
      current = reselectPlayer(world, current);
      const next = playerNpc();
      if (next && next.alive) {
        current.inventory = { ...next.inventory };
        current.equipment = next.equipment ? { ...next.equipment } : undefined;
        current.skills = next.skills ? { ...next.skills } : undefined;
      }
    }
    return false;
  };

  return { getPlayer: () => current, getWorld: () => world, playerNpc, actForDay, stepMortalDay };
}

function makeFresh(): { world: WorldState; player: PlayerState } {
  const world = createWorld(731942);
  world.mode = 'mortal';
  const player: PlayerState = { npcId: world.npcs[0].id, inventory: {}, gold: 0, reputation: {} };
  return { world, player };
}

describe('D5 reload playtest (DoD item 8)', () => {
  it('twin control vs save/load at day 50: identical worlds at day 100', async () => {
    const freshA = makeFresh();
    const hA = makeHarness(freshA.world, freshA.player);
    let deathsA = 0;
    while (hA.getWorld().day < 100) {
      hA.actForDay();
      if (hA.stepMortalDay()) deathsA++;
    }

    const freshB = makeFresh();
    let hB = makeHarness(freshB.world, freshB.player);
    let deathsB = 0;
    while (hB.getWorld().day < 50) {
      hB.actForDay();
      if (hB.stepMortalDay()) deathsB++;
    }
    expect(hB.getWorld().day).toBe(50);

    const activeAtSave = (hB.getWorld().quests ?? [])
      .filter((q) => q.status === 'active')
      .map((q) => ({ id: q.id, status: q.status, deadlineDay: q.deadlineDay }));
    expect(activeAtSave.length).toBeGreaterThan(0);

    const playerAtSave = hB.getPlayer();
    const adapterB = new InMemoryAdapter();
    await saveGame(adapterB, hB.getWorld(), playerAtSave);
    const raw = await adapterB.loadRaw(GAME_SAVE_KEY);
    expect(raw).not.toBeNull();

    const adapterC = new InMemoryAdapter();
    await adapterC.saveRaw(GAME_SAVE_KEY, raw as string);
    const loaded = await loadGame(adapterC);
    expect(loaded).not.toBeNull();

    const worldB = loaded!.world;
    const playerB = loaded!.player;
    expect(worldB.day).toBe(50);
    expect(playerB.npcId).toBe(playerAtSave.npcId);
    expect(
      (worldB.quests ?? [])
        .filter((q) => q.status === 'active')
        .map((q) => ({ id: q.id, status: q.status, deadlineDay: q.deadlineDay })),
    ).toEqual(activeAtSave);

    hB = makeHarness(worldB, playerB);
    while (hB.getWorld().day < 100) {
      hB.actForDay();
      if (hB.stepMortalDay()) deathsB++;
    }

    const worldA = hA.getWorld();
    const playerA = hA.getPlayer();
    const worldB2 = hB.getWorld();
    const playerB2 = hB.getPlayer();

    expect(worldB2.day).toBe(100);
    expect(deathsA).toBe(deathsB);
    expect(worldB2.day).toEqual(worldA.day);
    expect(worldB2.npcs).toEqual(worldA.npcs);
    expect(worldB2.villages).toEqual(worldA.villages);
    expect(worldB2.factions).toEqual(worldA.factions);
    expect(worldB2.events).toEqual(worldA.events);
    expect(worldB2.nextEventNumber).toEqual(worldA.nextEventNumber);
    expect(worldB2.chronicle).toEqual(worldA.chronicle);
    expect(worldB2.quests).toEqual(worldA.quests);
    expect(worldB2).toEqual(worldA);
    expect(playerB2).toEqual(playerA);
    expect(playerB2.inventory).toEqual(playerA.inventory);
    expect(playerB2.equipment).toEqual(playerA.equipment);
    expect(playerB2.skills).toEqual(playerA.skills);
    expect(playerB2.gold).toBe(playerA.gold);

    expect(worldA.events.some((e) => e.type === 'PLAYER_WORK')).toBe(true);
    expect(worldA.events.some((e) => e.type === 'PLAYER_TAKE')).toBe(true);
    expect(worldA.events.some((e) => e.type === 'QUEST_OFFERED')).toBe(true);

    const aliveCount = worldA.npcs.filter((n) => n.alive).length;
    console.log(
      `D5 reload A/B: day ${worldA.day}, deaths ${deathsA}/${deathsB}, alive ${aliveCount}, events ${worldA.events.length}, quests ${(worldA.quests ?? []).length}, gold ${playerA.gold}, npc ${playerA.npcId}`,
    );
  }, 120000);

  it('legacy survives save/load: heir, gold and inherited inventory intact', async () => {
    const fresh = makeFresh();
    const h = makeHarness(fresh.world, fresh.player);

    for (let i = 0; i < 3; i++) {
      h.actForDay();
      h.stepMortalDay();
    }

    const before = h.getPlayer();
    before.gold = 77;
    before.inventory = { wood: 4, gold: 6 };

    const deadId = before.npcId;
    const doomed = h.playerNpc()!;
    doomed.needs.health = 5;
    doomed.needs.hunger = 100;
    doomed.needs.thirst = 100;

    let died = false;
    for (let guard = 0; guard < 10 && !died; guard++) {
      for (const v of h.getWorld().villages) {
        v.stock.food = 0;
        v.stock.water = 0;
      }
      died = h.stepMortalDay();
    }
    expect(died).toBe(true);

    const corpse = h.getWorld().npcs.find((n) => n.id === deadId)!;
    expect(corpse.alive).toBe(false);
    expect(corpse.inventory).toEqual({ wood: 4, gold: 6 });

    const heir = h.getPlayer();
    expect(heir.npcId).not.toBe(deadId);
    expect(h.playerNpc()?.alive).toBe(true);
    expect(heir.gold).toBe(77);
    expect(heir.inventory).toEqual({ wood: 4, gold: 6 });
    expect(
      h.getWorld().events.some((e) => e.type === 'LEGACY' && e.actorId === deadId && e.targetId === heir.npcId),
    ).toBe(true);

    const adapter = new InMemoryAdapter();
    await saveGame(adapter, h.getWorld(), heir);
    const raw2 = await adapter.loadRaw(GAME_SAVE_KEY);
    expect(raw2).not.toBeNull();

    const adapter2 = new InMemoryAdapter();
    await adapter2.saveRaw(GAME_SAVE_KEY, raw2 as string);
    const loaded2 = await loadGame(adapter2);
    expect(loaded2).not.toBeNull();

    expect(loaded2!.player.npcId).toBe(heir.npcId);
    expect(loaded2!.player.gold).toBe(77);
    expect(loaded2!.player.inventory).toEqual({ wood: 4, gold: 6 });
    expect(loaded2!.world.day).toBe(h.getWorld().day);

    const dayAtLoad = loaded2!.world.day;
    const h2 = makeHarness(loaded2!.world, loaded2!.player);
    while (h2.getWorld().day < dayAtLoad + 5) {
      h2.actForDay();
      h2.stepMortalDay();
    }
    expect(h2.getWorld().day).toBe(dayAtLoad + 5);
    expect(h2.playerNpc()?.alive).toBe(true);
  }, 120000);

  it('autosave slot: writes every 10 days and reads back', async () => {
    const world = createWorld(731942);
    const engine = new SimulationEngine(world);
    for (let i = 0; i < 11; i++) engine.stepDay();
    const player = createPlayer(world);

    const adapter = new InMemoryAdapter();
    const writtenDay = await maybeAutosave(adapter, world, player, world.day - 10);
    expect(writtenDay).toBe(world.day);

    const loaded = await loadGame(adapter);
    expect(loaded).not.toBeNull();
    expect(loaded!.world.day).toBe(world.day);
    expect(loaded!.player.npcId).toBe(player.npcId);

    const rawBefore = await adapter.loadRaw(GAME_SAVE_KEY);
    const again = await maybeAutosave(adapter, world, player, world.day);
    expect(again).toBe(world.day);
    expect(await adapter.loadRaw(GAME_SAVE_KEY)).toBe(rawBefore);

    const fresh = new InMemoryAdapter();
    expect(await maybeAutosave(fresh, world, player, world.day)).toBe(world.day);
    expect(await fresh.loadRaw(GAME_SAVE_KEY)).toBeNull();
  });
});
