import { describe, expect, it } from 'vitest';
import { createWorld } from '../src/world/generator/createWorld';
import { SimulationEngine } from '../src/simulation/engine';
import type { PlayerState, WorldState } from '../src/core/types';
import { GAME_SAVE_KEY, saveGame } from '../src/persistence/gameSave';
import { InMemoryAdapter } from '../src/persistence/adapter';
import { PersistenceError } from '../src/persistence/errors';
import { exportSave, importSave, estimateSaveSize, saveWithQuotaCheck } from '../src/persistence/export';

function playedWorld(seed = 1234, days = 3): WorldState {
  const world = createWorld(seed);
  const engine = new SimulationEngine(world);
  for (let i = 0; i < days; i++) {
    engine.stepDay();
  }
  return world;
}

function makePlayer(world: WorldState): PlayerState {
  const npc = world.npcs.find((n) => n.alive);
  const faction0 = world.factions[0];
  const faction1 = world.factions[1];
  const village0 = world.villages[0];
  return {
    npcId: npc ? npc.id : world.npcs[0].id,
    inventory: { food: 3, water: 2, tools: 1 } as PlayerState['inventory'],
    gold: 42,
    reputation: { [faction0.id]: 10, [faction1.id]: -5 } as PlayerState['reputation'],
    lastWorkDay: 2,
    takeLedgerDay: 3,
    takeLedger: { [village0.id]: 2 } as PlayerState['takeLedger'],
    equipment: { weapon: 'iron sword', armor: 'leather armor' } as PlayerState['equipment'],
    skills: { farmer: 40 } as PlayerState['skills'],
  };
}

function parseEnvelope(raw: string): Record<string, unknown> {
  return JSON.parse(raw) as Record<string, unknown>;
}

describe('D4 export/import round-trip', () => {
  it('round-trips world and player through exportSave/importSave', () => {
    const world = playedWorld(1234, 5);
    const player = makePlayer(world);

    const raw = exportSave(world, player);
    const result = importSave(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.world).toEqual(world);
    expect(result.player).toEqual(player);
    expect(result.world.chronicle).toEqual(world.chronicle);
    expect(result.world.quests).toEqual(world.quests);
    expect(result.player.equipment).toEqual(player.equipment);
    expect(result.player.skills).toEqual(player.skills);

    const envelope = parseEnvelope(raw);
    expect(envelope.version).toBe(2);
    expect(envelope.savedDay).toBe(world.day);
    expect(Object.prototype.hasOwnProperty.call(envelope, 'eventArchive')).toBe(false);
  });

  it('exportSave output matches what saveGame writes to storage', async () => {
    const world = playedWorld(1234, 2);
    const player = makePlayer(world);
    const adapter = new InMemoryAdapter();
    await saveGame(adapter, world, player);
    const stored = await adapter.loadRaw(GAME_SAVE_KEY);
    expect(stored).not.toBeNull();
    expect(exportSave(world, player)).toBe(stored as string);
  });

  it('round-trips eventArchive attached inside world verbatim', () => {
    const world = playedWorld(1234, 3);
    const player = makePlayer(world);
    const eventArchive = {
      events: world.events.slice(0, 2),
      droppedCount: 3,
    };
    const worldWithArchive = { ...world, eventArchive } as unknown as WorldState;

    const raw = exportSave(worldWithArchive, player);
    const result = importSave(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const imported = result.world as unknown as { eventArchive: unknown };
    expect(imported.eventArchive).toEqual(eventArchive);
  });
});

describe('D4 importSave rejection', () => {
  const baseWorld = playedWorld(1234, 2);
  const basePlayer = makePlayer(baseWorld);

  function envelope(overrides: Record<string, unknown>): string {
    const base = parseEnvelope(exportSave(baseWorld, basePlayer));
    return JSON.stringify({ ...base, ...overrides });
  }

  const cases: Array<[string, string]> = [
    ['truncated JSON', '{"version":2,"world":'],
    ['not json', 'not json'],
    ['empty array', '[]'],
    ['null', 'null'],
    ['string', '"str"'],
    ['number', '42'],
    ['version 1', envelope({ version: 1 })],
    ['version 3', envelope({ version: 3 })],
    ['version missing', (() => {
      const e = parseEnvelope(exportSave(baseWorld, basePlayer));
      delete e.version;
      return JSON.stringify(e);
    })()],
    ['world corrupted', envelope({ world: { ...baseWorld, seed: 'x' } })],
    ['player corrupted', envelope({ player: { ...basePlayer, gold: 'lots' } })],
    ['savedDay missing', (() => {
      const e = parseEnvelope(exportSave(baseWorld, basePlayer));
      delete e.savedDay;
      return JSON.stringify(e);
    })()],
    ['savedDay 0', envelope({ savedDay: 0 })],
    ['savedDay 1.5', envelope({ savedDay: 1.5 })],
    ['savedDay mismatched', envelope({ savedDay: baseWorld.day + 1 })],
  ];

  for (const [label, raw] of cases) {
    it(`rejects ${label} without throwing`, () => {
      expect(() => importSave(raw)).not.toThrow();
      const result = importSave(raw);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(typeof result.error).toBe('string');
      expect(result.error.length).toBeGreaterThan(0);
    });
  }
});

describe('D4 exportSave / estimateSaveSize errors', () => {
  it('exportSave throws PersistenceError for bad world', () => {
    const world = playedWorld(1234, 1);
    const player = makePlayer(world);
    const badWorld = { ...world, day: 0 } as unknown as WorldState;
    expect(() => exportSave(badWorld, player)).toThrow(PersistenceError);
  });

  it('exportSave throws PersistenceError for bad player', () => {
    const world = playedWorld(1234, 1);
    const player = makePlayer(world);
    const badPlayer = { ...player, gold: 'lots' } as unknown as PlayerState;
    expect(() => exportSave(world, badPlayer)).toThrow(PersistenceError);
  });

  it('estimateSaveSize throws PersistenceError for bad world', () => {
    const world = playedWorld(1234, 1);
    const player = makePlayer(world);
    const badWorld = { ...world, day: 0 } as unknown as WorldState;
    expect(() => estimateSaveSize(badWorld, player)).toThrow(PersistenceError);
  });

  it('estimateSaveSize throws PersistenceError for bad player', () => {
    const world = playedWorld(1234, 1);
    const player = makePlayer(world);
    const badPlayer = { ...player, gold: 'lots' } as unknown as PlayerState;
    expect(() => estimateSaveSize(world, badPlayer)).toThrow(PersistenceError);
  });

  it('exportSave throws PersistenceError for non-serializable world', () => {
    const world = playedWorld(1234, 1);
    const player = makePlayer(world);
    const weirdWorld = { ...world, weird: BigInt(1) } as unknown as WorldState;
    expect(() => exportSave(weirdWorld, player)).toThrow(PersistenceError);
  });
});

class QuotaAdapter extends InMemoryAdapter {
  async seedRaw(key: string, value: string): Promise<void> {
    await super.saveRaw(key, value);
  }
  override async saveRaw(_key: string, _value: string): Promise<void> {
    const e = new Error('quota');
    e.name = 'QuotaExceededError';
    throw e;
  }
}

class BoomAdapter extends InMemoryAdapter {
  async seedRaw(key: string, value: string): Promise<void> {
    await super.saveRaw(key, value);
  }
  override async saveRaw(_key: string, _value: string): Promise<void> {
    throw new Error('boom');
  }
}

class CountingAdapter extends InMemoryAdapter {
  calls = 0;
  override async saveRaw(key: string, value: string): Promise<void> {
    this.calls++;
    await super.saveRaw(key, value);
  }
}

describe('D4 saveWithQuotaCheck', () => {
  it('reports quota when adapter throws QuotaExceededError and keeps old save', async () => {
    const world = playedWorld(1234, 1);
    const player = makePlayer(world);
    const adapter = new QuotaAdapter();
    await adapter.seedRaw(GAME_SAVE_KEY, 'OLD-SAVE');

    const result = await saveWithQuotaCheck(adapter, world, player);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('quota');
    expect(await adapter.loadRaw(GAME_SAVE_KEY)).toBe('OLD-SAVE');
  });

  it('reports unknown when adapter throws generic error and keeps old save', async () => {
    const world = playedWorld(1234, 1);
    const player = makePlayer(world);
    const adapter = new BoomAdapter();
    await adapter.seedRaw(GAME_SAVE_KEY, 'OLD-SAVE');

    const result = await saveWithQuotaCheck(adapter, world, player);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('unknown');
    expect(await adapter.loadRaw(GAME_SAVE_KEY)).toBe('OLD-SAVE');
  });

  it('reports invalid for bad player and does not call saveRaw', async () => {
    const world = playedWorld(1234, 1);
    const player = makePlayer(world);
    const badPlayer = { ...player, gold: 'lots' } as unknown as PlayerState;
    const adapter = new CountingAdapter();

    const result = await saveWithQuotaCheck(adapter, world, badPlayer);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('invalid');
    expect(adapter.calls).toBe(0);
  });

  it('succeeds on InMemoryAdapter and stores the exported envelope', async () => {
    const world = playedWorld(1234, 1);
    const player = makePlayer(world);
    const adapter = new InMemoryAdapter();

    const result = await saveWithQuotaCheck(adapter, world, player);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.sizeBytes).toBe(estimateSaveSize(world, player));

    const stored = await adapter.loadRaw(GAME_SAVE_KEY);
    expect(stored).not.toBeNull();
    const envelope = parseEnvelope(stored as string);
    expect(envelope.version).toBe(2);
    expect(envelope.savedDay).toBe(world.day);
  });
});

describe('D4 estimateSaveSize accuracy', () => {
  const encoder = new TextEncoder();

  it('matches UTF-8 byte length on a fresh world', () => {
    const world = playedWorld(1234, 0);
    const player = makePlayer(world);
    const actual = encoder.encode(exportSave(world, player)).length;
    expect(estimateSaveSize(world, player)).toBe(actual);
  });

  it('matches UTF-8 byte length on a 50-day played world', () => {
    const world = playedWorld(1234, 50);
    const player = makePlayer(world);
    const actual = encoder.encode(exportSave(world, player)).length;
    expect(estimateSaveSize(world, player)).toBe(actual);
  });
});

describe('D4 save-size measurements', () => {
  it('tracks estimate and actual byte sizes as the world grows', () => {
    const encoder = new TextEncoder();
    const world = createWorld(731942);
    const engine = new SimulationEngine(world);
    const player = makePlayer(world);

    const targets = [100, 500, 1000];
    let stepped = 0;
    for (const target of targets) {
      while (stepped < target) {
        engine.stepDay();
        stepped++;
      }
      const currentWorld = world;
      const estimate = estimateSaveSize(currentWorld, player);
      const actual = encoder.encode(exportSave(currentWorld, player)).length;
      console.log(`D4-SIZE day=${currentWorld.day} estimate=${estimate} actual=${actual}`);
      expect(estimate).toBe(actual);
      expect(actual).toBeGreaterThan(0);
    }
  });
});
