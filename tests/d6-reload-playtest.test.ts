/**
 * D6 reload playtest — headless Mortal playtest WITH a persistence cycle
 * (Tahap D; DoD item 8, extended beyond D5).
 *
 * D5 proved twin control vs save/load at day 50 -> identical at day 100.
 * This playtest drives ONE continuous Mortal game to ~day 200 and puts a
 * persistence operation at every leg of the journey, so a bug in any
 * single leg (slot, snapshot, export/import) breaks the run instead of
 * hiding behind the next leg:
 *
 *   day 1..50  act + step (talk/work/take/craft/eat/drink, accept quests)
 *   day 50     save to SLOT-1 + record snapshot + export to a string
 *   day 50..80 continue playing (the world must actually move on)
 *   day 80     LOAD slot-1 -> back at day 50, deep-equal to the saved state
 *   day 50..100 continue from the loaded world
 *   day 100    RESTORE snapshot index 0 -> back at day 50 again, deep-equal
 *   day 100    EXPORT the day-100 world -> IMPORT -> deep-equal, then
 *   day 100..200 continue from the imported world
 *
 * The harness mirrors src/main.ts step() (pre/post-step sync, quest
 * progress check, legacy on player death, reselect otherwise) minus DOM
 * rendering and minus autosave (which has its own D5 test). A real
 * browser reload / click-through remains a parent-agent item (main.ts
 * cannot be imported in node).
 *
 * No `any`, no Math.random / Date.now: all randomness is the seeded engine.
 */
import { describe, expect, it } from "vitest";
import type { PlayerState, WorldEvent, WorldState } from "../src/core/types";
import { createWorld } from "../src/world/generator/createWorld";
import { SimulationEngine } from "../src/simulation/engine";
import { syncNpcToPlayer, syncPlayerToNpc } from "../src/rendering/playerApi";
import { InMemoryAdapter } from "../src/persistence/adapter";
import {
  listSlots,
  loadFromSlot,
  saveToSlot,
} from "../src/persistence/slots";
import {
  listSnapshots,
  recordSnapshot,
  restoreSnapshotFromRing,
} from "../src/persistence/snapshotStore";
import { exportSave, importSave } from "../src/persistence/export";
import { createPlayer } from "../src/player/player";
import {
  drinkFromInventory,
  eatFromInventory,
  takeFromVillage,
  talkTo,
  workAtVillage,
} from "../src/player/actions";
import { craftPlayerItem } from "../src/simulation/crafting/crafting";
import { gainPlayerSkillXp } from "../src/simulation/progression/progression";
import {
  acceptQuest,
  availableQuests,
  checkQuestProgress,
} from "../src/simulation/quests/quests";
import { resolveLegacy } from "../src/simulation/legacy/legacy";

interface Harness {
  getPlayer(): PlayerState;
  getWorld(): WorldState;
  playerNpc(): WorldState["npcs"][number] | undefined;
  actForDay(): void;
  /** Steps one Mortal day; returns true when the player NPC died that day. */
  stepMortalDay(): boolean;
}

function makeHarness(world: WorldState, player: PlayerState): Harness {
  let current: PlayerState = player;
  const engine = new SimulationEngine(world);

  const playerNpc = (): WorldState["npcs"][number] | undefined =>
    world.npcs.find((n) => n.id === current.npcId);

  const actForDay = (): void => {
    const npc = playerNpc();
    if (!npc || !npc.alive) return;

    // Talk to the active talk-quest target first (otherwise the quest
    // target never gains relationship and every talk quest fails at its
    // 30-day deadline, leaving no live quest to carry through save/load).
    const questTargetId = (world.quests ?? []).find(
      (q) => q.status === "active" && q.objective.kind === "talk",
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
      takeFromVillage(world, current, village.id, "food", 1);
      if (world.day % 2 === 1) takeFromVillage(world, current, village.id, "wood", 1);
      if ((current.inventory.tools ?? 0) < 1) {
        takeFromVillage(world, current, village.id, "tools", 1);
      }
    }

    if (
      !current.equipment?.weapon &&
      (current.inventory.wood ?? 0) >= 3 &&
      (current.inventory.tools ?? 0) >= 1
    ) {
      const r = craftPlayerItem(current, "wooden-sword");
      if (r.ok) gainPlayerSkillXp(current, "craftsman", 2);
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
      const next = world.npcs.find((n) => n.alive);
      if (next) {
        current = { ...current, npcId: next.id };
        current.inventory = { ...next.inventory };
        current.equipment = next.equipment ? { ...next.equipment } : undefined;
        current.skills = next.skills ? { ...next.skills } : undefined;
      }
    }
    return false;
  };

  return { getPlayer: () => current, getWorld: () => world, playerNpc, actForDay, stepMortalDay };
}

function stepUntil(h: Harness, targetDay: number): number {
  let deaths = 0;
  while (h.getWorld().day < targetDay) {
    h.actForDay();
    if (h.stepMortalDay()) deaths += 1;
  }
  return deaths;
}

function countEvents(world: WorldState, type: string): number {
  return world.events.filter((e) => e.type === type).length;
}

describe("D6 reload playtest: save / load / snapshot / export / import across ~200 days", () => {
  it("survives the full persistence cycle and stays consistent to day 200", async () => {
    const world = createWorld(731942);
    world.mode = "mortal";
    const player = createPlayer(world);
    const h = makeHarness(world, player);
    const adapter = new InMemoryAdapter();
    let deaths = 0;

    // Leg 1: play to day 50.
    deaths += stepUntil(h, 50);
    expect(h.getWorld().day).toBe(50);
    expect(h.playerNpc()?.alive).toBe(true);
    const aliveAt50 = h.getWorld().npcs.filter((n) => n.alive).length;
    expect(aliveAt50).toBeGreaterThan(0);
    const questsAt50 = (h.getWorld().quests ?? []).filter((q) => q.status === "active");
    expect(questsAt50.length).toBeGreaterThan(0);
    expect(h.getWorld().events.length).toBeGreaterThan(0);

    // Freeze the day-50 state for deep-equal checks after every reload.
    const worldJsonAt50 = JSON.stringify(h.getWorld());
    const playerJsonAt50 = JSON.stringify(h.getPlayer());

    // Persistence actions at day 50: slot-1 + snapshot ring + export.
    await saveToSlot(adapter, "slot-1", h.getWorld(), h.getPlayer());
    await recordSnapshot(adapter, h.getWorld());
    const exportedAt50 = exportSave(h.getWorld(), h.getPlayer());
    const slotsAt50 = await listSlots(adapter);
    expect(slotsAt50.map((m) => m.slot)).toEqual(["slot-1"]);
    expect(slotsAt50[0].savedDay).toBe(50);
    const snapsAt50 = await listSnapshots(adapter);
    expect(snapsAt50).toHaveLength(1);
    expect(snapsAt50[0].day).toBe(50);

    // Leg 2: keep playing to day 80 — the world must genuinely move on,
    // so loading slot-1 afterwards is a real rewind, not a no-op.
    deaths += stepUntil(h, 80);
    expect(h.getWorld().day).toBe(80);
    expect(h.getWorld().events.length).toBeGreaterThan(JSON.parse(worldJsonAt50).events.length);
    expect(JSON.stringify(h.getWorld())).not.toBe(worldJsonAt50);

    // Leg 3: LOAD slot-1 -> back at day 50, bit-identical to the save.
    const loaded = await loadFromSlot(adapter, "slot-1");
    expect(loaded).not.toBeNull();
    expect(loaded!.world.day).toBe(50);
    expect(JSON.stringify(loaded!.world)).toBe(worldJsonAt50);
    expect(JSON.stringify(loaded!.player)).toBe(playerJsonAt50);

    // Leg 4: continue from the loaded world to day 100.
    const h2 = makeHarness(loaded!.world, loaded!.player);
    deaths += stepUntil(h2, 100);
    expect(h2.getWorld().day).toBe(100);
    expect(h2.playerNpc()?.alive).toBe(true);
    const worldJsonAt100 = JSON.stringify(h2.getWorld());

    // Leg 5: RESTORE snapshot index 0 -> back at day 50 again, identical.
    const restored = await restoreSnapshotFromRing(adapter, 0);
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.world.day).toBe(50);
      expect(JSON.stringify(restored.world)).toBe(worldJsonAt50);
    }

    // Leg 6: EXPORT the day-100 world -> IMPORT -> identical, then play on.
    const imported = importSave(exportSave(h2.getWorld(), h2.getPlayer()));
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(JSON.stringify(imported.world)).toBe(worldJsonAt100);
    const h3 = makeHarness(imported.world, imported.player);
    deaths += stepUntil(h3, 200);
    expect(h3.getWorld().day).toBe(200);
    const finalWorld = h3.getWorld();
    const finalPlayer = h3.getPlayer();

    // Final consistency: a living world, history recorded, quests flowing.
    const aliveAt200 = finalWorld.npcs.filter((n) => n.alive).length;
    expect(aliveAt200).toBeGreaterThan(0);
    expect(h3.playerNpc()?.alive).toBe(true);
    expect(finalWorld.events.length).toBeGreaterThan(0);
    expect((finalWorld.chronicle ?? []).length).toBeGreaterThan(0);
    expect(countEvents(finalWorld, "QUEST_OFFERED")).toBeGreaterThan(0);
    // Every player death in this run produced exactly one LEGACY event.
    expect(countEvents(finalWorld, "LEGACY")).toBe(deaths);
    // The slot-1 save from day 50 was never disturbed by later play.
    const slotStill = await loadFromSlot(adapter, "slot-1");
    expect(slotStill?.world.day).toBe(50);
    expect(JSON.stringify(slotStill?.world)).toBe(worldJsonAt50);
    // The day-50 export string still imports to the same state.
    const reimported = importSave(exportedAt50);
    expect(reimported.ok).toBe(true);
    if (reimported.ok) expect(JSON.stringify(reimported.world)).toBe(worldJsonAt50);

    console.log(
      `D6 reload playtest: day 200, deaths ${deaths}, alive ${aliveAt200}, ` +
        `events ${finalWorld.events.length}, chronicle ${(finalWorld.chronicle ?? []).length}, ` +
        `quests ${(finalWorld.quests ?? []).length}, player ${finalPlayer.npcId} ` +
        `gold ${finalPlayer.gold}, archive ${finalWorld.eventArchive ? "present" : "absent"}`,
    );
  }, 180000);
});
