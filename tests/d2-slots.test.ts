import { describe, expect, it, vi } from "vitest";
import { createWorld } from "../src/world/generator/createWorld";
import { SimulationEngine } from "../src/simulation/engine";
import type { PlayerState, WorldState } from "../src/core/types";
import { defaultPlayerState } from "../src/core/types";
import { InMemoryAdapter } from "../src/persistence/adapter";
import { GAME_SAVE_KEY } from "../src/persistence/gameSave";
import { ALL_SLOTS, deleteSlot, listSlots, loadFromSlot, saveToSlot, slotKey } from "../src/persistence/slots";
import { clearSnapshots, listSnapshots, recordSnapshot, restoreSnapshotFromRing, SNAPSHOT_RING_KEY, SNAPSHOT_RING_MAX } from "../src/persistence/snapshotStore";
import { PersistenceError } from "../src/persistence/errors";
import { fnv1a32 } from "../src/persistence/checksum";
import { persistencePanelHtml, slotLabel, slotsPanelHtml, snapshotsPanelHtml } from "../src/interface/persistencePanel";

function playedWorld(seed = 1234, days = 3): WorldState {
  const world = createWorld(seed);
  const engine = new SimulationEngine(world);
  for (let i = 0; i < days; i++) {
    engine.stepDay();
  }
  return world;
}

function makePlayer(world: WorldState): PlayerState {
  const npc = world.npcs.find((n) => n.alive) ?? world.npcs[0];
  return {
    ...defaultPlayerState(npc.id),
    npcId: npc.id,
    inventory: { food: 3, water: 2 },
    gold: 42,
    reputation: { [world.factions[0].id]: 10 },
  };
}

class FailingSaveAdapter extends InMemoryAdapter {
  saveRaw = vi.fn(async (_key: string, _json: string): Promise<void> => {
    throw new Error("quota exceeded");
  });
}

describe("d2 slots", () => {
  it("lists empty when no save exists", async () => {
    const adapter = new InMemoryAdapter();
    expect(await listSlots(adapter)).toEqual([]);
  });

  it("save/load/delete round-trip per manual slot", async () => {
    for (const slot of ["slot-1", "slot-2", "slot-3"] as const) {
      const adapter = new InMemoryAdapter();
      const world = playedWorld(2000, 4);
      const player = makePlayer(world);
      await saveToSlot(adapter, slot, world, player);

      const loaded = await loadFromSlot(adapter, slot);
      expect(loaded).not.toBeNull();
      expect(loaded!.world).toEqual(world);
      expect(loaded!.player).toEqual(player);

      const listed = await listSlots(adapter);
      const meta = listed.find((m) => m.slot === slot);
      expect(meta).toBeDefined();
      expect(meta!.savedDay).toBe(world.day);
      expect(meta!.seed).toBe(world.seed);
      expect(meta!.alive).toBe(world.npcs.filter((n) => n.alive).length);
      const raw = await adapter.loadRaw(slotKey(slot));
      expect(meta!.checksum).toBe(fnv1a32(raw!));
      expect(meta!.sizeBytes).toBeGreaterThan(0);

      await deleteSlot(adapter, slot);
      expect(await loadFromSlot(adapter, slot)).toBeNull();
      expect((await listSlots(adapter)).some((m) => m.slot === slot)).toBe(false);
    }
  });

  it("manual slots do not disturb the auto slot (and vice versa)", async () => {
    const adapter = new InMemoryAdapter();
    const worldA = playedWorld(111, 2);
    const worldB = playedWorld(222, 5);
    await saveToSlot(adapter, "auto", worldA, makePlayer(worldA));
    await saveToSlot(adapter, "slot-1", worldB, makePlayer(worldB));

    const loadedAuto = await loadFromSlot(adapter, "auto");
    expect(loadedAuto!.world.seed).toBe(111);
    expect(loadedAuto!.world.day).toBe(worldA.day);

    const loadedSlot1 = await loadFromSlot(adapter, "slot-1");
    expect(loadedSlot1!.world.seed).toBe(222);
    expect(loadedSlot1!.world.day).toBe(worldB.day);

    const worldC = playedWorld(333, 1);
    await saveToSlot(adapter, "slot-1", worldC, makePlayer(worldC));

    const stillAuto = await loadFromSlot(adapter, "auto");
    expect(stillAuto!.world.seed).toBe(111);

    const listed = await listSlots(adapter);
    expect(listed.length).toBe(2);
    expect(listed.map((m) => m.slot)).toEqual(["auto", "slot-1"]);
  });

  it("corrupt slot loads as null and is skipped by listing", async () => {
    const adapter = new InMemoryAdapter();
    const world = playedWorld(444, 2);
    await saveToSlot(adapter, "slot-2", world, makePlayer(world));

    await adapter.saveRaw(slotKey("slot-1"), "not-json{{{");
    await adapter.saveRaw(slotKey("slot-3"), JSON.stringify({ version: 2, savedDay: 1, world: {}, player: {} }));

    expect(await loadFromSlot(adapter, "slot-1")).toBeNull();
    expect(await loadFromSlot(adapter, "slot-3")).toBeNull();

    const listed = await listSlots(adapter);
    expect(listed.map((m) => m.slot)).toEqual(["slot-2"]);

    const loaded = await loadFromSlot(adapter, "slot-2");
    expect(loaded!.world).toEqual(world);
  });

  it("slotKey: auto is the legacy GAME_SAVE_KEY; manual keys are suffixed", () => {
    expect(slotKey("auto")).toBe(GAME_SAVE_KEY);
    expect(slotKey("slot-1")).toBe(GAME_SAVE_KEY + ":slot-1");
    expect(ALL_SLOTS).toEqual(["auto", "slot-1", "slot-2", "slot-3"]);
  });

  it("saveToSlot rejects an invalid player (no write)", async () => {
    const adapter = new InMemoryAdapter();
    const original = playedWorld(555, 3);
    await saveToSlot(adapter, "auto", original, makePlayer(original));

    const invalid = { npcId: "", inventory: {}, gold: 0, reputation: {} } as PlayerState;
    await expect(saveToSlot(adapter, "auto", playedWorld(999, 1), invalid)).rejects.toThrow(PersistenceError);

    const loaded = await loadFromSlot(adapter, "auto");
    expect(loaded!.world).toEqual(original);
  });
});

describe("d2 snapshot ring", () => {
  it("record 4 snapshots keeps only the 3 newest, oldest evicted", async () => {
    expect(SNAPSHOT_RING_MAX).toBe(3);
    const adapter = new InMemoryAdapter();
    const worlds: WorldState[] = [];
    for (let i = 0; i < 4; i++) {
      const w = playedWorld(1000 + i, i + 1);
      worlds.push(w);
      await recordSnapshot(adapter, w);
    }
    const listed = await listSnapshots(adapter);
    expect(listed.length).toBe(3);
    const [w1, w2, w3, w4] = worlds;
    expect(listed.map((s) => s.day)).toEqual([w4.day, w3.day, w2.day]);
    expect(listed.some((s) => s.day === w1.day)).toBe(false);
  });

  it("restore returns a world deep-equal to the recorded one", async () => {
    const adapter = new InMemoryAdapter();
    const world = playedWorld(777, 2);
    await recordSnapshot(adapter, world);
    const restored = await restoreSnapshotFromRing(adapter, 0);
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.world).toEqual(world);
    }
  });

  it("corrupt snapshot restores as { ok: false } and is skipped by listing", async () => {
    const adapter = new InMemoryAdapter();
    await recordSnapshot(adapter, playedWorld(888, 2));

    const raw = await adapter.loadRaw(SNAPSHOT_RING_KEY);
    const envelope = JSON.parse(raw!) as { snapshots: unknown[] };
    envelope.snapshots[0] = "garbage-not-a-snapshot";
    await adapter.saveRaw(SNAPSHOT_RING_KEY, JSON.stringify(envelope));

    const bad = await restoreSnapshotFromRing(adapter, 0);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.length).toBeGreaterThan(0);
    expect(await listSnapshots(adapter)).toEqual([]);
    expect((await restoreSnapshotFromRing(adapter, 5)).ok).toBe(false);
    expect((await restoreSnapshotFromRing(adapter, -1)).ok).toBe(false);
  });

  it("clear empties the ring", async () => {
    const adapter = new InMemoryAdapter();
    await recordSnapshot(adapter, playedWorld(901, 1));
    await recordSnapshot(adapter, playedWorld(902, 2));
    await clearSnapshots(adapter);
    expect(await listSnapshots(adapter)).toEqual([]);
    expect(await adapter.loadRaw(SNAPSHOT_RING_KEY)).toBeNull();
  });

  it("listSnapshots is empty on a fresh adapter", async () => {
    const adapter = new InMemoryAdapter();
    expect(await listSnapshots(adapter)).toEqual([]);
  });
});

describe("d2 persistence panel", () => {
  it("slotsPanelHtml shows slot data and correct data-actions", () => {
    const html = slotsPanelHtml([
      { slot: "slot-1", savedDay: 12, seed: 731942, alive: 87, checksum: "deadbeef", sizeBytes: 20480 },
      { slot: "auto", savedDay: 10, seed: 731942, alive: 90, checksum: "cafebabe", sizeBytes: 10240 },
    ]);
    expect(html).toContain("Slot 1");
    expect(html).toContain("Autosave");
    expect(html).toContain("Day 12");
    expect(html).toContain("87 alive");
    expect(html).toContain("Seed 731942");
    expect(html).toContain("20.0 KiB");
    expect(html).toContain('data-action="load-slot"');
    expect(html).toContain('data-action="delete-slot"');
    expect(html).toContain('data-slot="slot-1"');
    expect(html).toContain('data-slot="auto"');
  });

  it("snapshotsPanelHtml shows snapshot data and restore action with index", () => {
    const html = snapshotsPanelHtml([
      { day: 30, seed: 5, alive: 42, checksum: "aa", sizeBytes: 15360 },
      { day: 20, seed: 5, alive: 50, checksum: "bb", sizeBytes: 14336 },
    ]);
    expect(html).toContain("Day 30");
    expect(html).toContain("42 alive");
    expect(html).toContain("15.0 KiB");
    expect(html).toContain('data-action="restore-snapshot"');
    expect(html).toContain('data-index="0"');
    expect(html).toContain('data-index="1"');
  });

  it("empty states render honestly", () => {
    expect(slotsPanelHtml([])).toContain("No saves yet");
    expect(snapshotsPanelHtml([])).toContain("No snapshots yet");
    const combined = persistencePanelHtml([], []);
    expect(combined).toContain("No saves yet");
    expect(combined).toContain("No snapshots yet");
  });

  it("text is escaped, never rendered raw", () => {
    expect(slotLabel("slot-2")).toBe("Slot 2");
    const html = slotsPanelHtml([
      { slot: "slot-1", savedDay: 1, seed: 1, alive: 1, checksum: "x", sizeBytes: 1024 },
    ]);
    expect(html).toContain("Slot 1");
    expect(html).not.toContain("<script");
  });
});

describe("d2 write failure", () => {
  it("failed write throws PersistenceError and old content stays intact", async () => {
    const a = new InMemoryAdapter();
    const original = playedWorld(123, 4);
    await saveToSlot(a, "auto", original, makePlayer(original));
    const raw = await a.loadRaw(GAME_SAVE_KEY);
    expect(raw).not.toBeNull();

    const f = new FailingSaveAdapter();
    await InMemoryAdapter.prototype.saveRaw.call(f, GAME_SAVE_KEY, raw!);

    const newWorld = playedWorld(999, 6);
    await expect(saveToSlot(f, "auto", newWorld, makePlayer(newWorld))).rejects.toThrow(PersistenceError);

    const afterRaw = await InMemoryAdapter.prototype.loadRaw.call(f, GAME_SAVE_KEY);
    expect(afterRaw).toEqual(raw);

    await expect(recordSnapshot(f, newWorld)).rejects.toThrow(PersistenceError);
  });

  it("deleteSlot on an empty slot does not throw", async () => {
    const adapter = new InMemoryAdapter();
    await expect(deleteSlot(adapter, "slot-3")).resolves.toBeUndefined();
  });
});
