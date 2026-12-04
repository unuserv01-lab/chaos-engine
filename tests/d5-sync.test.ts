import { describe, expect, it } from 'vitest';
import type { PlayerState, WorldState } from '../src/core/types';
import { createWorld } from '../src/world/generator/createWorld';
import { syncNpcToPlayer, syncPlayerToNpc } from '../src/rendering/playerApi';

function makeSetup(): { world: WorldState; player: PlayerState } {
  const world = createWorld(731942);
  world.mode = 'mortal';
  const player: PlayerState = {
    npcId: world.npcs[0].id,
    inventory: {},
    gold: 0,
    reputation: {},
  };
  return { world, player };
}

function playerNpc(world: WorldState, player: PlayerState) {
  return world.npcs.find((n) => n.id === player.npcId);
}

describe('D5 player/NPC sync helpers', () => {
  it('syncPlayerToNpc copies inventory and equipment onto the player NPC', () => {
    const { world, player } = makeSetup();
    const npc = playerNpc(world, player);
    expect(npc).toBeDefined();

    player.inventory = { food: 3, wood: 2 };
    player.equipment = { weapon: 'wooden sword' };
    syncPlayerToNpc(world, player);
    expect(npc?.inventory).toEqual({ food: 3, wood: 2 });
    expect(npc?.equipment).toEqual({ weapon: 'wooden sword' });

    player.equipment = undefined;
    syncPlayerToNpc(world, player);
    expect(npc?.equipment).toBeUndefined();
  });

  it('syncPlayerToNpc applies the MAX skill rule and never lowers NPC skills', () => {
    const { world, player } = makeSetup();
    const npc = playerNpc(world, player);
    expect(npc).toBeDefined();

    npc!.skills = { farmer: 10, merchant: 20 };
    player.skills = { farmer: 30, merchant: 5 };
    syncPlayerToNpc(world, player);
    expect(npc!.skills.farmer).toBe(30);
    expect(npc!.skills.merchant).toBe(20);

    player.skills = undefined;
    npc!.skills = { hunter: 7 };
    syncPlayerToNpc(world, player);
    expect(npc!.skills).toEqual({ hunter: 7 });
  });

  it('syncNpcToPlayer copies inventory, equipment and skills back to the player', () => {
    const { world, player } = makeSetup();
    const npc = playerNpc(world, player);
    expect(npc).toBeDefined();

    npc!.inventory = { food: 1, gold: 4 };
    npc!.equipment = { armor: 'leather armor' };
    npc!.skills = { guard: 12 };
    syncNpcToPlayer(world, player);
    expect(player.inventory).toEqual({ food: 1, gold: 4 });
    expect(player.equipment).toEqual({ armor: 'leather armor' });
    expect(player.skills).toEqual({ guard: 12 });

    npc!.skills = undefined;
    npc!.equipment = undefined;
    syncNpcToPlayer(world, player);
    expect(player.skills).toBeUndefined();
    expect(player.equipment).toBeUndefined();
  });

  it('round-trip: equipment survives a two-way sync and NPC skill gains reach the player', () => {
    const { world, player } = makeSetup();
    const npc = playerNpc(world, player);
    expect(npc).toBeDefined();

    player.inventory = { wood: 3, tools: 1 };
    player.equipment = { weapon: 'wooden sword' };
    player.skills = { craftsman: 2 };
    syncPlayerToNpc(world, player);

    npc!.skills = { ...npc!.skills, craftsman: 5 };
    npc!.inventory = { ...npc!.inventory, food: 2 };
    syncNpcToPlayer(world, player);

    expect(player.equipment).toEqual({ weapon: 'wooden sword' });
    expect(player.skills).toEqual({ craftsman: 5 });
    expect(player.inventory.food).toBe(2);
  });

  it('sync copies values, it does not alias the objects', () => {
    const { world, player } = makeSetup();
    const npc = playerNpc(world, player);
    expect(npc).toBeDefined();

    player.inventory = { food: 3 };
    syncPlayerToNpc(world, player);
    player.inventory.food = 99;
    expect(npc!.inventory.food).toBe(3);

    npc!.inventory = { food: 5 };
    syncNpcToPlayer(world, player);
    npc!.inventory.food = 42;
    expect(player.inventory.food).toBe(5);
  });

  it('a missing player NPC is a no-op for both helpers', () => {
    const { world, player } = makeSetup();
    player.npcId = 'npc_9999';
    expect(() => syncPlayerToNpc(world, player)).not.toThrow();
    expect(() => syncNpcToPlayer(world, player)).not.toThrow();
    expect(player.inventory).toEqual({});
  });

  // A dead NPC: the post-step sync still copies from the corpse — exactly
  // like the old main.ts inline block. This is load-bearing for legacy:
  // the heir inherits player.inventory, which must be the corpse's
  // POST-step pockets; skipping a dead NPC would hand the heir the
  // PRE-step pockets and duplicate anything the engine consumed from the
  // body during the death step (Tahap C no-duplication, C6-04).
  // Coordinator decision, Tahap D integration (overrides the D5 brief's
  // literal "no-op if dead", which conflicted with "behaviour IDENTICAL").
  it('a dead NPC: post-step sync still copies from the corpse (legacy needs post-step pockets)', () => {
    const { world, player } = makeSetup();
    const npc = playerNpc(world, player);
    expect(npc).toBeDefined();

    npc!.alive = false;
    player.inventory = { food: 9 };
    npc!.inventory = { food: 1 };

    syncNpcToPlayer(world, player);
    expect(player.inventory).toEqual({ food: 1 });

    syncPlayerToNpc(world, player);
    expect(npc!.inventory).toEqual({ food: 1 });
  });

  // Mode gating is the caller's job (main.ts calls syncPlayerToNpc only in Mortal mode).
  it('the helpers do not check the game mode; the caller gates Mortal pre-step', () => {
    const { world, player } = makeSetup();
    const npc = playerNpc(world, player);
    expect(npc).toBeDefined();

    world.mode = 'observer';
    player.inventory = { food: 4 };
    syncPlayerToNpc(world, player);
    expect(npc!.inventory).toEqual({ food: 4 });
  });
});
