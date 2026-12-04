import { describe, it, expect } from 'vitest';
import { SeededRandom } from '../src/core/seed';
import type { NPC, WorldState, WorldEvent } from '../src/core/types';
import {
  combatPower,
  resolveFight,
  simulateCombat,
  playerAttack,
  effectiveMaxHealth,
  MAX_FIGHTS_PER_DAY,
} from '../src/simulation/combat/combat';
import { readFileSync } from 'node:fs';

function makeNpc(overrides: Partial<NPC> & { id: string }): NPC {
  const base: NPC = {
    id: overrides.id,
    name: 'Test',
    age: 30,
    x: 17,
    y: 19,
    villageId: 'village_01',
    factionId: 'faction_01',
    profession: 'farmer',
    needs: { hunger: 0, thirst: 0, health: 100, safety: 100 },
    inventory: {},
    relationships: {},
    memories: [],
    alive: true,
  };
  const merged: NPC = { ...base, ...overrides } as NPC;
  if (overrides.needs) {
    merged.needs = { ...overrides.needs };
  }
  return merged;
}

function makeWorld(npcs: NPC[], day = 1, seed = 731942): WorldState {
  return {
    version: 1,
    seed,
    day,
    tick: 0,
    mode: 'mortal',
    paused: false,
    mapWidth: 64,
    mapHeight: 64,
    npcs,
    villages: [
      {
        id: 'village_01',
        name: 'Village One',
        x: 17,
        y: 19,
        population: 0,
        stock: { food: 100, wood: 0, stone: 0, iron: 0, water: 100, gold: 0, tools: 0, medicine: 0 },
        foodCapacity: 500,
      },
      {
        id: 'village_02',
        name: 'Village Two',
        x: 47,
        y: 43,
        population: 0,
        stock: { food: 100, wood: 0, stone: 0, iron: 0, water: 100, gold: 0, tools: 0, medicine: 0 },
        foodCapacity: 500,
      },
    ],
    factions: [
      { id: 'faction_01', name: 'Faction One', villageId: 'village_01', influence: 0, treasury: 100 },
      { id: 'faction_02', name: 'Faction Two', villageId: 'village_02', influence: 0, treasury: 100 },
    ],
    events: [],
    nextEventNumber: 1,
  };
}

function makeEnemies(aId: string, bId: string, villageId = 'village_01'): [NPC, NPC] {
  const a = makeNpc({ id: aId, factionId: 'faction_01', villageId });
  const b = makeNpc({ id: bId, factionId: 'faction_02', villageId });
  a.relationships[bId] = -60;
  return [a, b];
}

function runCombat(world: WorldState, rngSeed = 42): WorldEvent[] {
  const events: WorldEvent[] = [];
  const rng = new SeededRandom(rngSeed);
  simulateCombat(world, rng, (e: WorldEvent) => events.push(e));
  return events;
}

function cloneWorld(world: WorldState): WorldState {
  return structuredClone(world);
}

describe('combatPower', () => {
  it('base power by profession', () => {
    expect(combatPower(makeNpc({ id: 'a', profession: 'farmer' }))).toBe(10);
    expect(combatPower(makeNpc({ id: 'b', profession: 'guard' }))).toBe(15);
    expect(combatPower(makeNpc({ id: 'c', profession: 'hunter' }))).toBe(13);
    expect(combatPower(makeNpc({ id: 'd', profession: 'merchant' }))).toBe(10);
  });

  it('weapon bonuses', () => {
    const n = makeNpc({ id: 'a' });
    expect(combatPower(n, { weapon: 'wooden sword' })).toBe(12);
    expect(combatPower(n, { weapon: 'iron sword' })).toBe(14);
    expect(combatPower(n, { weapon: 'steel sword' })).toBe(16);
    expect(combatPower(n, { weapon: 'bronze sword' })).toBe(10);
    expect(combatPower(n)).toBe(10);
  });

  it('wounds reduce power', () => {
    expect(combatPower(makeNpc({ id: 'a', wounds: 3 }))).toBe(7);
    expect(combatPower(makeNpc({ id: 'b', profession: 'guard', wounds: 2 }), { weapon: 'iron sword' })).toBe(17);
  });
});

describe('resolveFight purity and determinism', () => {
  it('same seed gives identical result and no mutation', () => {
    const a = makeNpc({ id: 'a' });
    const b = makeNpc({ id: 'b' });
    const before = JSON.stringify({ a, b });
    const r1 = resolveFight(a, b, new SeededRandom(7));
    const r2 = resolveFight(a, b, new SeededRandom(7));
    expect(r1).toEqual(r2);
    expect(JSON.stringify({ a, b })).toBe(before);
  });

  it('damage bounds across seeds', () => {
    for (let seed = 0; seed < 200; seed++) {
      const a = makeNpc({ id: 'a' });
      const b = makeNpc({ id: 'b' });
      const r = resolveFight(a, b, new SeededRandom(seed));
      if (!r.hit) {
        expect(r.damageToDefender).toBe(0);
      } else {
        expect(r.damageToDefender).toBeGreaterThanOrEqual(1);
        expect(r.damageToDefender).toBeLessThanOrEqual(14);
      }
      if (r.damageToAttacker > 0) {
        expect(r.damageToAttacker).toBeGreaterThanOrEqual(2);
        expect(r.damageToAttacker).toBeLessThanOrEqual(5);
      }
    }
  });

  it('armor reduces damage by exact value', () => {
    const findSeed = (armor: string | undefined): number => {
      for (let seed = 0; seed < 50; seed++) {
        const a = makeNpc({ id: 'a' });
        const b = makeNpc({ id: 'b' });
        const r = resolveFight(a, b, new SeededRandom(seed), armor ? { defender: { armor } } : undefined);
        if (r.hit) return seed;
      }
      throw new Error('no hit seed found');
    };
    const baseSeed = findSeed(undefined);
    const base = resolveFight(makeNpc({ id: 'a' }), makeNpc({ id: 'b' }), new SeededRandom(baseSeed));
    const steel = resolveFight(
      makeNpc({ id: 'a' }),
      makeNpc({ id: 'b' }),
      new SeededRandom(baseSeed),
      { defender: { armor: 'steel armor' } },
    );
    expect(steel.damageToDefender).toBe(base.damageToDefender - 3);

    const leather = resolveFight(
      makeNpc({ id: 'a' }),
      makeNpc({ id: 'b' }),
      new SeededRandom(baseSeed),
      { defender: { armor: 'leather armor' } },
    );
    expect(leather.damageToDefender).toBe(base.damageToDefender - 1);

    const iron = resolveFight(
      makeNpc({ id: 'a' }),
      makeNpc({ id: 'b' }),
      new SeededRandom(baseSeed),
      { defender: { armor: 'iron armor' } },
    );
    expect(iron.damageToDefender).toBe(base.damageToDefender - 2);
  });

  it('steel sword raises damage on same seed', () => {
    const seed = 11;
    const base = resolveFight(makeNpc({ id: 'a' }), makeNpc({ id: 'b' }), new SeededRandom(seed));
    const armed = resolveFight(
      makeNpc({ id: 'a' }),
      makeNpc({ id: 'b' }),
      new SeededRandom(seed),
      { attacker: { weapon: 'steel sword' } },
    );
    expect(armed.damageToDefender).toBeGreaterThanOrEqual(base.damageToDefender);
  });

  it('death flags', () => {
    let found = false;
    for (let seed = 0; seed < 50; seed++) {
      const a = makeNpc({ id: 'a', profession: 'guard' });
      const b = makeNpc({ id: 'b', needs: { hunger: 0, thirst: 0, health: 5, safety: 100 } });
      const r = resolveFight(a, b, new SeededRandom(seed), { attacker: { weapon: 'steel sword' } });
      if (r.hit) {
        expect(r.defenderDied).toBe(true);
        expect(r.damageToDefender).toBeGreaterThanOrEqual(5);
        found = true;
        break;
      }
    }
    expect(found).toBe(true);
  });
});

describe('effectiveMaxHealth', () => {
  it('computes max health from wounds', () => {
    expect(effectiveMaxHealth(makeNpc({ id: 'a' }))).toBe(100);
    expect(effectiveMaxHealth(makeNpc({ id: 'a', wounds: 3 }))).toBe(85);
    expect(effectiveMaxHealth(makeNpc({ id: 'a', wounds: 20 }))).toBe(10);
    expect(effectiveMaxHealth(makeNpc({ id: 'a', wounds: undefined }))).toBe(100);
  });
});

describe('simulateCombat', () => {
  it('no fight without enemies', () => {
    const a = makeNpc({ id: 'a' });
    const b = makeNpc({ id: 'b', factionId: 'faction_02' });
    const world = makeWorld([a, b]);
    const events = runCombat(world);
    expect(events).toEqual([]);
    expect(a.stamina).toBeUndefined();
    expect(b.stamina).toBeUndefined();
    expect(a.needs.health).toBe(100);
  });

  it('one fight for hostile pair', () => {
    const [a, b] = makeEnemies('npc_a', 'npc_b');
    const neutral = makeNpc({ id: 'npc_c', factionId: 'faction_01', stamina: 50 });
    const capped = makeNpc({ id: 'npc_d', factionId: 'faction_01', stamina: 95 });
    const world = makeWorld([a, b, neutral, capped]);
    const events = runCombat(world);
    expect(events.length).toBe(1);
    const ev = events[0];
    expect(ev.type).toBe('COMBAT');
    expect(ev.actorId).toBe('npc_a');
    expect(ev.targetId).toBe('npc_b');
    const data = ev.data as { attackerId: string; defenderId: string; damage: number };
    expect(data.attackerId).toBe('npc_a');
    expect(data.defenderId).toBe('npc_b');
    expect(typeof data.damage).toBe('number');
    expect(a.stamina).toBe(80);
    expect(b.stamina).toBe(80);
    expect(neutral.stamina).toBe(70);
    expect(capped.stamina).toBe(100);
  });

  it('simulateCombat reads equipped gear by default (Tahap C integration)', () => {
    // Same hostile pair, same rng seed: equipped attacker must deal at
    // least as much damage as the unequipped one (steel sword +6 power:
    // same hit/damage draws, higher hit chance, +6 damage on a hit).
    const armed = makeEnemies('npc_a', 'npc_b');
    armed[0].equipment = { weapon: 'steel sword' };
    const armedWorld = makeWorld(armed);
    const armedEvents = runCombat(armedWorld, 7);
    const armedDamage = (armedEvents[0].data as { damage: number }).damage;

    const bare = makeEnemies('npc_a', 'npc_b');
    const bareWorld = makeWorld(bare);
    const bareEvents = runCombat(bareWorld, 7);
    const bareDamage = (bareEvents[0].data as { damage: number }).damage;

    expect(armedDamage).toBeGreaterThanOrEqual(bareDamage);
    // And the equipped run matches resolveFight called with the gear
    // explicitly, proving the default path uses npc.equipment.
    const direct = resolveFight(armed[0], armed[1], new SeededRandom(7), {
      attacker: { weapon: 'steel sword' },
    });
    expect(armedDamage).toBe(direct.damageToDefender);
  });

  it('one fight per NPC per day picks smaller id', () => {
    const a = makeNpc({ id: 'npc_a' });
    const b = makeNpc({ id: 'npc_b', factionId: 'faction_02' });
    const c = makeNpc({ id: 'npc_c', factionId: 'faction_02' });
    a.relationships['npc_b'] = -60;
    a.relationships['npc_c'] = -60;
    const world = makeWorld([a, b, c]);
    const events = runCombat(world);
    expect(events.length).toBe(1);
    expect(events[0].targetId).toBe('npc_b');
  });

  it('max fights per day', () => {
    const npcs: NPC[] = [];
    for (let i = 0; i < 12; i++) {
      const atk = makeNpc({ id: `atk_${String(i).padStart(2, '0')}`, factionId: 'faction_01' });
      const def = makeNpc({ id: `def_${String(i).padStart(2, '0')}`, factionId: 'faction_02' });
      atk.relationships[def.id] = -60;
      npcs.push(atk, def);
    }
    const world = makeWorld(npcs);
    const events = runCombat(world);
    expect(events.length).toBe(MAX_FIGHTS_PER_DAY);
    const fighters = npcs.filter((n) => n.stamina === 80);
    expect(fighters.length).toBe(10);
  });

  it('death sets alive false and emits NPC_DIED', () => {
    let found = false;
    for (let seed = 0; seed < 50; seed++) {
      const [a, b] = makeEnemies('npc_a', 'npc_b');
      b.needs.health = 5;
      const world = makeWorld([a, b]);
      const events = runCombat(world, seed);
      if (!b.alive) {
        expect(b.alive).toBe(false);
        const died = events.find((e) => e.type === 'NPC_DIED');
        expect(died).toBeDefined();
        const data = died!.data as { cause: string; killerId: string };
        expect(data.cause).toBe('combat');
        expect(data.killerId).toBe('npc_a');
        found = true;
        break;
      }
    }
    expect(found).toBe(true);
  });

  it('wound gained when health below threshold', () => {
    const [a, b] = makeEnemies('npc_a', 'npc_b');
    b.needs.health = 25;
    const world = makeWorld([a, b]);
    runCombat(world);
    expect(b.wounds).toBe(1);
  });

  it('wound heal rule', () => {
    const n1 = makeNpc({ id: 'npc_a', wounds: 2, needs: { hunger: 0, thirst: 0, health: 90, safety: 100 } });
    runCombat(makeWorld([n1], 10));
    expect(n1.wounds).toBe(1);

    const n2 = makeNpc({ id: 'npc_b', wounds: 2, needs: { hunger: 0, thirst: 0, health: 90, safety: 100 } });
    runCombat(makeWorld([n2], 11));
    expect(n2.wounds).toBe(2);

    const n3 = makeNpc({ id: 'npc_c', wounds: 2, needs: { hunger: 0, thirst: 0, health: 79, safety: 100 } });
    runCombat(makeWorld([n3], 10));
    expect(n3.wounds).toBe(2);
  });

  it('determinism across identical worlds', () => {
    const [a, b] = makeEnemies('npc_a', 'npc_b');
    const [c, d] = makeEnemies('npc_c', 'npc_d');
    const w1 = makeWorld([a, b, c, d]);
    const w2 = cloneWorld(w1);
    const e1 = runCombat(w1, 42);
    const e2 = runCombat(w2, 42);
    expect(JSON.stringify(w1.npcs)).toBe(JSON.stringify(w2.npcs));
    expect(JSON.stringify(e1)).toBe(JSON.stringify(e2));
  });
});

describe('playerAttack', () => {
  it('rejects dead target', () => {
    const p = makeNpc({ id: 'p' });
    const t = makeNpc({ id: 't', factionId: 'faction_02', alive: false });
    const world = makeWorld([p, t]);
    const before = JSON.stringify({ p, t });
    const res = playerAttack(world, 'p', 't');
    expect(res).toEqual({ ok: false, reason: 'target is dead' });
    expect(JSON.stringify({ p, t })).toBe(before);
    expect(world.nextEventNumber).toBe(1);
  });

  it('rejects far target', () => {
    const p = makeNpc({ id: 'p', x: 17, y: 19, villageId: 'village_01' });
    const t = makeNpc({ id: 't', factionId: 'faction_02', x: 37, y: 19, villageId: 'village_02' });
    const world = makeWorld([p, t]);
    const before = JSON.stringify({ p, t });
    expect(playerAttack(world, 'p', 't')).toEqual({ ok: false, reason: 'target too far' });
    expect(JSON.stringify({ p, t })).toBe(before);
    expect(world.nextEventNumber).toBe(1);
  });

  it('rejects low stamina', () => {
    const p = makeNpc({ id: 'p', stamina: 5 });
    const t = makeNpc({ id: 't' });
    const world = makeWorld([p, t]);
    const before = JSON.stringify({ p, t });
    expect(playerAttack(world, 'p', 't')).toEqual({ ok: false, reason: 'not enough stamina' });
    expect(JSON.stringify({ p, t })).toBe(before);
  });

  it('rejects dead player', () => {
    const p = makeNpc({ id: 'p', alive: false });
    const t = makeNpc({ id: 't' });
    const world = makeWorld([p, t]);
    expect(playerAttack(world, 'p', 't')).toEqual({ ok: false, reason: 'player is dead' });
  });

  it('rejects unknown target', () => {
    const p = makeNpc({ id: 'p' });
    const world = makeWorld([p]);
    expect(playerAttack(world, 'p', 'ghost')).toEqual({ ok: false, reason: 'target not found' });
  });

  it('rejects self attack', () => {
    const p = makeNpc({ id: 'p' });
    const world = makeWorld([p]);
    expect(playerAttack(world, 'p', 'p')).toEqual({ ok: false, reason: 'cannot attack self' });
  });

  it('success path', () => {
    const p = makeNpc({ id: 'p' });
    const t = makeNpc({ id: 't' });
    const world = makeWorld([p, t]);
    const events: WorldEvent[] = [];
    const res = playerAttack(world, 'p', 't', (e) => events.push(e));
    expect(res.ok).toBe(true);
    expect(typeof res.damage).toBe('number');
    expect(res.damage).toBeGreaterThanOrEqual(0);
    expect(typeof res.targetDied).toBe('boolean');
    expect(p.stamina).toBe(90);
    expect(t.stamina).toBe(80);
    const combatEvents = events.filter((e) => e.type === 'COMBAT');
    expect(combatEvents).toHaveLength(1);
    expect(combatEvents[0].actorId).toBe('p');
    expect(combatEvents[0].targetId).toBe('t');
    expect(combatEvents[0].data.damage).toBe(res.damage);
    const diedEvents = events.filter((e) => e.type === 'NPC_DIED');
    if (res.targetDied) {
      expect(diedEvents).toHaveLength(1);
      expect(diedEvents[0].data.cause).toBe('combat');
    } else {
      expect(diedEvents).toHaveLength(0);
    }
  });

  it('cross-village distance boundary', () => {
    const p1 = makeNpc({ id: 'p', x: 17, y: 19, villageId: 'village_01' });
    const t1 = makeNpc({ id: 't', factionId: 'faction_02', x: 22, y: 19, villageId: 'village_02' });
    const w1 = makeWorld([p1, t1]);
    expect(playerAttack(w1, 'p', 't').ok).toBe(true);

    const p2 = makeNpc({ id: 'p', x: 17, y: 19, villageId: 'village_01' });
    const t2 = makeNpc({ id: 't', factionId: 'faction_02', x: 23, y: 19, villageId: 'village_02' });
    const w2 = makeWorld([p2, t2]);
    expect(playerAttack(w2, 'p', 't')).toEqual({ ok: false, reason: 'target too far' });
  });

  it('determinism', () => {
    const p = makeNpc({ id: 'p' });
    const t = makeNpc({ id: 't' });
    const w1 = makeWorld([p, t]);
    const w2 = cloneWorld(w1);
    const r1 = playerAttack(w1, 'p', 't');
    const r2 = playerAttack(w2, 'p', 't');
    expect(r1).toEqual(r2);
    expect(JSON.stringify(w1.npcs)).toBe(JSON.stringify(w2.npcs));
  });

  it('no-emit path still mutates, emits nothing', () => {
    const p = makeNpc({ id: 'p' });
    const t = makeNpc({ id: 't' });
    const world = makeWorld([p, t]);
    const res = playerAttack(world, 'p', 't');
    expect(res.ok).toBe(true);
    expect(p.stamina).toBe(90);
    expect(world.events).toEqual([]);
    expect(world.nextEventNumber).toBe(1);
  });
});

describe('static checks', () => {
  it('combat.ts contains no Math.random or Date.now', () => {
    const text = readFileSync(new URL('../src/simulation/combat/combat.ts', import.meta.url), 'utf-8');
    expect(text).not.toContain('Math.random');
    expect(text).not.toContain('Date.now');
  });
});
