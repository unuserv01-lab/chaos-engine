import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createWorld } from '../src/world/generator/createWorld';
import { SeededRandom } from '../src/core/seed';
import { defaultPlayerState } from '../src/core/types';
import type { PlayerState, Quest, WorldEvent, WorldState } from '../src/core/types';
import {
  simulateQuests,
  acceptQuest,
  checkQuestProgress,
  availableQuests,
  activeQuestCount,
  rewardForKind,
  QUEST_GENERATION_INTERVAL_DAYS,
  QUEST_MAX_OFFERED_ACTIVE,
  QUEST_DEADLINE_DAYS,
} from '../src/simulation/quests/quests';

const SEED = 731942;

function runQuests(world: WorldState, rngSeed = 42): WorldEvent[] {
  const emitted: WorldEvent[] = [];
  simulateQuests(world, new SeededRandom(rngSeed), (e) => emitted.push(e));
  return emitted;
}

function runProgress(world: WorldState, player: PlayerState): WorldEvent[] {
  const emitted: WorldEvent[] = [];
  checkQuestProgress(world, player, (e) => emitted.push(e));
  return emitted;
}

function befriendEveryone(world: WorldState): void {
  for (const npc of world.npcs) {
    if (!npc.alive) continue;
    const other = npc.id === 'npc_0001' ? 'npc_0002' : 'npc_0001';
    npc.relationships = { [other]: 10 };
  }
}

function makeOfferedQuest(
  id: string,
  giverId: string,
  createdDay: number,
  deadlineDay: number,
): Quest {
  return {
    id,
    giverId,
    title: 'Test quest ' + id,
    objective: { kind: 'talk', targetId: giverId },
    reward: { reputation: { factionId: 'faction_01', amount: 10 } },
    deadlineDay,
    status: 'offered',
    createdDay,
  };
}

describe('quest generation — triggers', () => {
  it('famine village generates a deliver quest', () => {
    const world = createWorld(SEED);
    world.day = 5;
    const village = world.villages.find((v) => v.id === 'village_01')!;
    village.stock.food = 10;
    const emitted = runQuests(world);
    expect(world.quests).toHaveLength(1);
    const quest = world.quests![0];
    expect(quest.id).toBe('quest_1');
    expect(quest.objective.kind).toBe('deliver');
    expect(quest.objective.resource).toBe('food');
    expect(quest.objective.amount).toBe(10);
    expect(quest.objective.villageId).toBe('village_01');
    expect(quest.title).toContain('Ashford');
    expect(quest.status).toBe('offered');
    expect(quest.createdDay).toBe(5);
    expect(quest.deadlineDay).toBe(35);
    expect(quest.reward.gold).toBe(20);
    expect(quest.reward.reputation).toEqual({ factionId: 'faction_03', amount: 5 });
    expect(quest.giverId).toBe('npc_0001');
    expect(emitted).toHaveLength(1);
    expect(emitted[0].type).toBe('QUEST_OFFERED');
    expect(emitted[0].day).toBe(5);
    expect(emitted[0].data.questId).toBe('quest_1');
    expect(emitted[0].data.kind).toBe('deliver');
    expect(emitted[0].actorId).toBe('npc_0001');
  });

  it('no condition generates nothing', () => {
    const world = createWorld(SEED);
    world.day = 5;
    befriendEveryone(world);
    const emitted = runQuests(world);
    expect(world.quests ?? []).toHaveLength(0);
    expect(emitted).toHaveLength(0);
  });

  it('sick NPC with no village medicine generates a gather quest', () => {
    const world = createWorld(SEED);
    world.day = 5;
    befriendEveryone(world);
    const village = world.villages.find((v) => v.id === 'village_01')!;
    village.stock.medicine = 0;
    const sickNpc = world.npcs.find((n) => n.id === 'npc_0050')!;
    sickNpc.needs.health = 10;
    const emitted = runQuests(world);
    expect(world.quests).toHaveLength(1);
    const quest = world.quests![0];
    expect(quest.objective.kind).toBe('gather');
    expect(quest.objective.resource).toBe('medicine');
    expect(quest.objective.amount).toBe(2);
    expect(quest.objective.villageId).toBe('village_01');
    expect(quest.title).toContain(sickNpc.name);
    expect(quest.reward.gold).toBe(20);
    expect(quest.reward.reputation).toEqual({ factionId: 'faction_03', amount: 5 });
    expect(emitted).toHaveLength(1);
  });

  it('recent rebellion generates a defend quest', () => {
    const world = createWorld(SEED);
    world.day = 5;
    befriendEveryone(world);
    world.events.push({
      id: 'event_000001',
      day: 5,
      type: 'REBELLION',
      actorId: 'faction_01',
      data: { fromFaction: 'faction_01', toFaction: 'faction_02' },
      consequences: [],
    });
    world.nextEventNumber = 2;
    // Giver is npc_0001, whose faction is faction_03 (createWorld: index 0
    // lands in faction_03), so the rival target is the lowest-id living
    // villager of village_01 in any OTHER faction.
    const giverFaction = world.npcs.find((n) => n.id === 'npc_0001')!.factionId;
    const expectedTarget = world.npcs.find(
      (n) => n.alive && n.villageId === 'village_01' && n.factionId !== giverFaction,
    )!.id;
    const emitted = runQuests(world);
    expect(world.quests).toHaveLength(1);
    const quest = world.quests![0];
    expect(quest.objective.kind).toBe('defend');
    expect(quest.objective.targetId).toBe(expectedTarget);
    expect(quest.objective.villageId).toBe('village_01');
    expect(quest.title).toContain('Defend');
    expect(quest.title).toContain('Ashford');
    expect(quest.reward.gold).toBe(30);
    expect(quest.reward.reputation).toEqual({ factionId: 'faction_03', amount: 10 });
    expect(emitted).toHaveLength(1);
  });

  it('lonely NPC generates a talk quest', () => {
    const world = createWorld(SEED);
    world.day = 5;
    const emitted = runQuests(world);
    expect(world.quests).toHaveLength(1);
    const quest = world.quests![0];
    expect(quest.objective.kind).toBe('talk');
    expect(quest.objective.targetId).toBe('npc_0001');
    // Tahap C integration: the giver must not be the target.
    expect(quest.giverId).not.toBe('npc_0001');
    const giver = world.npcs.find((n) => n.id === quest.giverId)!;
    const target = world.npcs.find((n) => n.id === quest.objective.targetId)!;
    expect(giver.alive).toBe(true);
    expect(giver.age).toBeGreaterThanOrEqual(16);
    expect(giver.villageId).toBe(target.villageId);
    expect(quest.title).toContain('Befriend');
    expect(quest.reward.gold).toBeUndefined();
    expect(quest.reward.reputation).toEqual({ factionId: giver.factionId, amount: 10 });
    expect(emitted).toHaveLength(1);
  });

  it('priority: famine beats sickness', () => {
    const world = createWorld(SEED);
    world.day = 5;
    const village = world.villages.find((v) => v.id === 'village_01')!;
    village.stock.food = 10;
    village.stock.medicine = 0;
    const sickNpc = world.npcs.find((n) => n.id === 'npc_0050')!;
    sickNpc.needs.health = 10;
    runQuests(world);
    expect(world.quests).toHaveLength(1);
    expect(world.quests![0].objective.kind).toBe('deliver');
  });
});

describe('quest generation — pacing and caps', () => {
  it('at most one new quest per 5 days', () => {
    const world = createWorld(SEED);
    world.day = 5;
    const village = world.villages.find((v) => v.id === 'village_01')!;
    village.stock.food = 10;
    runQuests(world);
    expect(world.quests).toHaveLength(1);
    world.day = 6;
    const emitted6 = runQuests(world);
    expect(world.quests).toHaveLength(1);
    expect(emitted6.filter((e) => e.type === 'QUEST_OFFERED')).toHaveLength(0);
    world.day = 10;
    runQuests(world);
    expect(world.quests).toHaveLength(2);
    expect(world.quests![1].id).toBe('quest_2');
  });

  it('generation only on days divisible by 5', () => {
    const world = createWorld(SEED);
    world.day = 6;
    const village = world.villages.find((v) => v.id === 'village_01')!;
    village.stock.food = 10;
    runQuests(world);
    expect(world.quests ?? []).toHaveLength(0);
    world.day = 7;
    runQuests(world);
    expect(world.quests ?? []).toHaveLength(0);
    world.day = 10;
    runQuests(world);
    expect(world.quests).toHaveLength(1);
  });

  it('max 3 offered/active cap blocks generation', () => {
    const world = createWorld(SEED);
    world.day = 5;
    world.quests = [
      makeOfferedQuest('quest_1', 'npc_0001', 5, 35),
      makeOfferedQuest('quest_2', 'npc_0002', 5, 35),
      makeOfferedQuest('quest_3', 'npc_0003', 5, 35),
    ];
    const village = world.villages.find((v) => v.id === 'village_01')!;
    village.stock.food = 10;
    const emitted = runQuests(world);
    expect(world.quests).toHaveLength(3);
    expect(emitted.filter((e) => e.type === 'QUEST_OFFERED')).toHaveLength(0);
  });

  it('cap counts active quests too', () => {
    const world = createWorld(SEED);
    world.day = 5;
    const active = makeOfferedQuest('quest_3', 'npc_0003', 5, 35);
    active.status = 'active';
    world.quests = [
      makeOfferedQuest('quest_1', 'npc_0001', 5, 35),
      makeOfferedQuest('quest_2', 'npc_0002', 5, 35),
      active,
    ];
    const village = world.villages.find((v) => v.id === 'village_01')!;
    village.stock.food = 10;
    runQuests(world);
    expect(world.quests).toHaveLength(3);
  });

  it('deadline is createdDay + 30', () => {
    const world = createWorld(SEED);
    world.day = 10;
    const village = world.villages.find((v) => v.id === 'village_01')!;
    village.stock.food = 10;
    runQuests(world);
    expect(world.quests).toHaveLength(1);
    expect(world.quests![0].deadlineDay).toBe(40);
    expect(world.quests![0].createdDay).toBe(10);
    expect(QUEST_DEADLINE_DAYS).toBe(30);
    expect(QUEST_GENERATION_INTERVAL_DAYS).toBe(5);
    expect(QUEST_MAX_OFFERED_ACTIVE).toBe(3);
  });

  it('second call on the same day generates nothing (Tahap C integration)', () => {
    const world = createWorld(SEED);
    world.day = 5;
    const village = world.villages.find((v) => v.id === 'village_01')!;
    village.stock.food = 10;
    runQuests(world);
    expect(world.quests).toHaveLength(1);
    const emitted = runQuests(world);
    expect(world.quests).toHaveLength(1);
    expect(emitted.filter((e) => e.type === 'QUEST_OFFERED')).toHaveLength(0);
  });
});

describe('acceptQuest', () => {
  it('accepts an offered quest', () => {
    const world = createWorld(SEED);
    world.day = 5;
    const village = world.villages.find((v) => v.id === 'village_01')!;
    village.stock.food = 10;
    runQuests(world);
    const result = acceptQuest(world, 'quest_1', 'npc_0001');
    expect(result).toEqual({ ok: true });
    expect(world.quests![0].status).toBe('active');
  });

  it('not-found for unknown id', () => {
    const world = createWorld(SEED);
    expect(acceptQuest(world, 'quest_999', 'npc_0001')).toEqual({ ok: false, reason: 'not-found' });
  });

  it('not-offered when already active', () => {
    const world = createWorld(SEED);
    world.day = 5;
    const village = world.villages.find((v) => v.id === 'village_01')!;
    village.stock.food = 10;
    runQuests(world);
    acceptQuest(world, 'quest_1', 'npc_0001');
    expect(acceptQuest(world, 'quest_1', 'npc_0001')).toEqual({ ok: false, reason: 'not-offered' });
  });

  it('not-offered when completed/failed', () => {
    const world = createWorld(SEED);
    world.day = 5;
    const village = world.villages.find((v) => v.id === 'village_01')!;
    village.stock.food = 10;
    runQuests(world);
    world.quests![0].status = 'completed';
    expect(acceptQuest(world, 'quest_1', 'npc_0001')).toEqual({ ok: false, reason: 'not-offered' });
  });

  it('player-dead when the player NPC is dead', () => {
    const world = createWorld(SEED);
    world.day = 5;
    const village = world.villages.find((v) => v.id === 'village_01')!;
    village.stock.food = 10;
    runQuests(world);
    const npc = world.npcs.find((n) => n.id === 'npc_0001')!;
    npc.alive = false;
    expect(acceptQuest(world, 'quest_1', 'npc_0001')).toEqual({ ok: false, reason: 'player-dead' });
    expect(world.quests![0].status).toBe('offered');
  });

  it('player-dead for unknown player NPC id', () => {
    const world = createWorld(SEED);
    world.day = 5;
    const village = world.villages.find((v) => v.id === 'village_01')!;
    village.stock.food = 10;
    runQuests(world);
    expect(acceptQuest(world, 'quest_1', 'npc_9999')).toEqual({ ok: false, reason: 'player-dead' });
  });
});

describe('checkQuestProgress — completion', () => {
  it('deliver completes and consumes inventory + grants gold and reputation', () => {
    const world = createWorld(SEED);
    world.day = 5;
    const village = world.villages.find((v) => v.id === 'village_01')!;
    village.stock.food = 10;
    runQuests(world);
    acceptQuest(world, 'quest_1', 'npc_0001');
    const player = defaultPlayerState('npc_0001');
    player.inventory = { food: 12 };
    player.gold = 0;
    const emitted = runProgress(world, player);
    expect(world.quests![0].status).toBe('completed');
    expect(player.inventory.food).toBe(2);
    expect(player.gold).toBe(20);
    expect(player.reputation['faction_03']).toBe(5);
    expect(emitted).toHaveLength(1);
    expect(emitted[0].type).toBe('QUEST_COMPLETED');
    expect(emitted[0].data.questId).toBe('quest_1');
    expect(emitted[0].data.kind).toBe('deliver');
  });

  it('deliver does not complete below the required amount', () => {
    const world = createWorld(SEED);
    world.day = 5;
    const village = world.villages.find((v) => v.id === 'village_01')!;
    village.stock.food = 10;
    runQuests(world);
    acceptQuest(world, 'quest_1', 'npc_0001');
    const player = defaultPlayerState('npc_0001');
    player.inventory = { food: 9 };
    player.gold = 0;
    const emitted = runProgress(world, player);
    expect(world.quests![0].status).toBe('active');
    expect(player.inventory.food).toBe(9);
    expect(player.gold).toBe(0);
    expect(emitted).toHaveLength(0);
  });

  it('deliver removes the inventory key at exactly the required amount', () => {
    const world = createWorld(SEED);
    world.day = 5;
    const village = world.villages.find((v) => v.id === 'village_01')!;
    village.stock.food = 10;
    runQuests(world);
    acceptQuest(world, 'quest_1', 'npc_0001');
    const player = defaultPlayerState('npc_0001');
    player.inventory = { food: 10 };
    runProgress(world, player);
    expect(world.quests![0].status).toBe('completed');
    expect('food' in player.inventory).toBe(false);
    expect(player.gold).toBe(20);
  });

  it('gather completes like deliver', () => {
    const world = createWorld(SEED);
    world.day = 5;
    befriendEveryone(world);
    const village = world.villages.find((v) => v.id === 'village_01')!;
    village.stock.medicine = 0;
    const npc = world.npcs.find((n) => n.id === 'npc_0050')!;
    npc.needs.health = 10;
    runQuests(world);
    expect(world.quests![0].objective.kind).toBe('gather');
    acceptQuest(world, 'quest_1', 'npc_0001');
    const player = defaultPlayerState('npc_0001');
    player.inventory = { medicine: 2 };
    const emitted = runProgress(world, player);
    expect(world.quests![0].status).toBe('completed');
    expect('medicine' in player.inventory).toBe(false);
    expect(player.gold).toBe(20);
    expect(player.reputation['faction_03']).toBe(5);
    expect(emitted).toHaveLength(1);
    expect(emitted[0].type).toBe('QUEST_COMPLETED');
    expect(emitted[0].data.kind).toBe('gather');
  });

  it('defend completes only when the target is dead', () => {
    const world = createWorld(SEED);
    world.day = 5;
    befriendEveryone(world);
    world.events.push({
      id: 'event_000001',
      day: 5,
      type: 'REBELLION',
      actorId: 'faction_01',
      data: { fromFaction: 'faction_01', toFaction: 'faction_02' },
      consequences: [],
    });
    world.nextEventNumber = 2;
    runQuests(world);
    expect(world.quests![0].objective.kind).toBe('defend');
    const targetId = world.quests![0].objective.targetId!;
    acceptQuest(world, 'quest_1', 'npc_0001');
    const player = defaultPlayerState('npc_0001');
    const emitted1 = runProgress(world, player);
    expect(world.quests![0].status).toBe('active');
    expect(player.gold).toBe(0);
    expect(emitted1).toHaveLength(0);
    const target = world.npcs.find((n) => n.id === targetId)!;
    target.alive = false;
    const emitted2 = runProgress(world, player);
    expect(world.quests![0].status).toBe('completed');
    expect(player.gold).toBe(30);
    expect(player.reputation['faction_03']).toBe(10);
    expect(emitted2).toHaveLength(1);
    expect(emitted2[0].type).toBe('QUEST_COMPLETED');
    expect(emitted2[0].data.kind).toBe('defend');
  });

  it('talk completes at relationship >= 50', () => {
    const world = createWorld(SEED);
    world.day = 5;
    runQuests(world);
    const quest = world.quests![0];
    expect(quest.objective.kind).toBe('talk');
    const player = defaultPlayerState('npc_0002');
    acceptQuest(world, 'quest_1', 'npc_0002');
    const playerNpc = world.npcs.find((n) => n.id === 'npc_0002')!;
    playerNpc.relationships['npc_0001'] = 49;
    const emitted1 = runProgress(world, player);
    expect(world.quests![0].status).toBe('active');
    expect(emitted1).toHaveLength(0);
    playerNpc.relationships['npc_0001'] = 50;
    const emitted2 = runProgress(world, player);
    expect(world.quests![0].status).toBe('completed');
    expect(player.gold).toBe(0);
    // Tahap C integration: the reward goes to the giver's faction, which
    // is no longer npc_0001's faction (the giver is no longer the target).
    const repFaction = quest.reward.reputation!.factionId;
    expect(player.reputation[repFaction]).toBe(10);
    expect(emitted2).toHaveLength(1);
    expect(emitted2[0].type).toBe('QUEST_COMPLETED');
    expect(emitted2[0].data.kind).toBe('talk');
  });

  it('checkQuestProgress ignores offered and completed quests', () => {
    const world = createWorld(SEED);
    world.day = 5;
    const village = world.villages.find((v) => v.id === 'village_01')!;
    village.stock.food = 10;
    runQuests(world);
    expect(world.quests![0].status).toBe('offered');
    const player = defaultPlayerState('npc_0001');
    player.inventory = { food: 20 };
    const emitted = runProgress(world, player);
    expect(world.quests![0].status).toBe('offered');
    expect(player.inventory.food).toBe(20);
    expect(emitted).toHaveLength(0);
  });

  it('availableQuests returns only offered quests', () => {
    const world = createWorld(SEED);
    const q1 = makeOfferedQuest('quest_1', 'npc_0001', 5, 35);
    const q2 = makeOfferedQuest('quest_2', 'npc_0002', 5, 35);
    q2.status = 'active';
    const q3 = makeOfferedQuest('quest_3', 'npc_0003', 5, 35);
    q3.status = 'completed';
    const q4 = makeOfferedQuest('quest_4', 'npc_0004', 5, 35);
    q4.status = 'failed';
    world.quests = [q1, q2, q3, q4];
    expect(availableQuests(world).map((q) => q.id)).toEqual(['quest_1']);
    expect(activeQuestCount(world)).toBe(2);
  });
});

describe('expiry', () => {
  it('overdue offered quest fails with QUEST_FAILED', () => {
    const world = createWorld(SEED);
    world.day = 11;
    world.quests = [makeOfferedQuest('quest_1', 'npc_0001', 5, 10)];
    const emitted = runQuests(world);
    expect(world.quests![0].status).toBe('failed');
    const failed = emitted.find((e) => e.type === 'QUEST_FAILED');
    expect(failed).toBeDefined();
    expect(failed!.data.questId).toBe('quest_1');
    expect(failed!.data.giverId).toBe('npc_0001');
    expect(failed!.day).toBe(11);
  });

  it('overdue active quest fails too', () => {
    const world = createWorld(SEED);
    world.day = 11;
    const quest = makeOfferedQuest('quest_1', 'npc_0001', 5, 10);
    quest.status = 'active';
    world.quests = [quest];
    runQuests(world);
    expect(world.quests![0].status).toBe('failed');
  });

  it('quest on its deadline day does not expire', () => {
    const world = createWorld(SEED);
    world.day = 10;
    befriendEveryone(world);
    world.quests = [makeOfferedQuest('quest_1', 'npc_0001', 5, 10)];
    runQuests(world);
    expect(world.quests![0].status).toBe('offered');
  });

  it('failed and completed quests are never re-failed', () => {
    const world = createWorld(SEED);
    world.day = 50;
    const q1 = makeOfferedQuest('quest_1', 'npc_0001', 5, 10);
    q1.status = 'failed';
    const q2 = makeOfferedQuest('quest_2', 'npc_0002', 5, 10);
    q2.status = 'completed';
    world.quests = [q1, q2];
    const emitted = runQuests(world);
    expect(emitted.filter((e) => e.type === 'QUEST_FAILED')).toHaveLength(0);
    expect(q1.status).toBe('failed');
    expect(q2.status).toBe('completed');
  });
});

describe('determinism', () => {
  it('same seed and same setup produce identical quest sets', () => {
    const worldA = createWorld(SEED);
    const worldB = createWorld(SEED);
    for (const world of [worldA, worldB]) {
      world.day = 5;
      const village = world.villages.find((v) => v.id === 'village_01')!;
      village.stock.food = 10;
    }
    const emittedA = runQuests(worldA);
    const emittedB = runQuests(worldB);
    expect(JSON.stringify(worldA.quests)).toBe(JSON.stringify(worldB.quests));
    expect(JSON.stringify(emittedA)).toBe(JSON.stringify(emittedB));
  });

  it('quest ids derive from world state, not randomness', () => {
    const world = createWorld(SEED);
    world.day = 5;
    const village = world.villages.find((v) => v.id === 'village_01')!;
    village.stock.food = 10;
    runQuests(world);
    expect(world.quests![0].id).toBe('quest_1');
    world.day = 10;
    runQuests(world);
    expect(world.quests![1].id).toBe('quest_2');
  });

  it('rewardForKind table', () => {
    expect(rewardForKind('deliver', 'faction_02')).toEqual({
      gold: 20,
      reputation: { factionId: 'faction_02', amount: 5 },
    });
    expect(rewardForKind('gather', 'faction_02')).toEqual({
      gold: 20,
      reputation: { factionId: 'faction_02', amount: 5 },
    });
    expect(rewardForKind('defend', 'faction_02')).toEqual({
      gold: 30,
      reputation: { factionId: 'faction_02', amount: 10 },
    });
    expect(rewardForKind('talk', 'faction_02')).toEqual({
      reputation: { factionId: 'faction_02', amount: 10 },
    });
  });
});

describe('static checks', () => {
  it('quests.ts contains no Math.random or Date.now', () => {
    const src = readFileSync('src/simulation/quests/quests.ts', 'utf8');
    expect(src).not.toContain('Math.random');
    expect(src).not.toContain('Date.now');
    // The `any` TYPE is banned (strict mode); the plain English word "any"
    // in comments is fine, so match only type-position uses.
    expect(src).not.toMatch(/:\s*any\b/);
    expect(src).not.toContain('as any');
  });
});
