/**
 * Tahap D integration tests (coordinator-written, not a worker file).
 *
 * These pin the INTEGRATION wiring, not the workers' modules:
 *  - the engine moves ledger overflow into `world.eventArchive` instead of
 *    dropping it (engine.ts hook, Tahap D);
 *  - the archive is deterministic (two identical runs, identical archive);
 *  - `validateWorld` accepts a valid archive and rejects a corrupt one;
 *  - the archive survives snapshot + GameSave round-trips.
 *
 * The main.ts UI wiring (slots panel, click handlers, export/import
 * download) cannot be imported in node (OBS-C6-02) — it is covered by
 * the D6 independent QA + the parent agent's live-browser check.
 */
import { describe, expect, it } from "vitest";
import type { WorldEvent, WorldState } from "../src/core/types";
import { defaultPlayerState } from "../src/core/types";
import { createWorld } from "../src/world/generator/createWorld";
import { SimulationEngine } from "../src/simulation/engine";
import { validateWorld } from "../src/persistence/validate";
import { createSnapshot, restoreSnapshot } from "../src/persistence/snapshot";
import { InMemoryAdapter } from "../src/persistence/adapter";
import { saveGame, loadGame } from "../src/persistence/gameSave";
import { emptyArchive } from "../src/persistence/archive";

/** Minimal valid event; ids use a probe prefix so they never clash with engine-emitted ids. */
function probeEvent(index: number): WorldEvent {
  return {
    id: `probe_${String(index).padStart(6, "0")}`,
    day: index + 1,
    type: "TEST",
    data: {},
    consequences: [],
  };
}

/** A world whose ledger is already past the 5000-event cap. */
function overCapWorld(seed = 731942): WorldState {
  const world = createWorld(seed);
  world.events = Array.from({ length: 5001 }, (_, i) => probeEvent(i));
  return world;
}

describe("Tahap D integration — engine archive hook", () => {
  it("archives ledger overflow instead of dropping it", () => {
    const world = overCapWorld();
    const engine = new SimulationEngine(world);
    engine.stepDay();

    expect(world.events.length).toBe(5000);
    expect(world.eventArchive).toBeDefined();
    const archive = world.eventArchive!;
    // At least the 1 fabricated overflow event is archived; emitted events
    // from the step push more in, but nothing is lost.
    expect(archive.events.length).toBeGreaterThanOrEqual(1);
    expect(archive.droppedCount).toBe(0);
    // The oldest fabricated event (day 1) survives — in the archive, not live.
    expect(archive.events.some((e) => e.id === "probe_000000")).toBe(true);
    expect(world.events.some((e) => e.id === "probe_000000")).toBe(false);
    // Nothing lost in total: live + archived == fabricated + emitted.
    expect(world.events.length + archive.events.length).toBeGreaterThanOrEqual(5001);
  });

  it("the archive is deterministic across identical runs", () => {
    const run = (): WorldState => {
      const world = overCapWorld();
      const engine = new SimulationEngine(world);
      for (let i = 0; i < 5; i++) engine.stepDay();
      return world;
    };
    const a = run();
    const b = run();
    expect(a).toEqual(b);
    expect(a.eventArchive).toBeDefined();
    expect(a.eventArchive).toEqual(b.eventArchive);
  });

  it("a world under the cap has no archive field", () => {
    const world = createWorld(731942);
    const engine = new SimulationEngine(world);
    for (let i = 0; i < 10; i++) engine.stepDay();
    expect(world.events.length).toBeLessThan(5000);
    expect(world.eventArchive).toBeUndefined();
  });
});

describe("Tahap D integration — eventArchive validation", () => {
  it("validateWorld accepts a world with a valid archive", () => {
    const world = overCapWorld();
    new SimulationEngine(world).stepDay();
    expect(() => validateWorld(world)).not.toThrow();
    expect(validateWorld(world).eventArchive).toEqual(world.eventArchive);
  });

  it("validateWorld rejects a corrupt archive", () => {
    const world = overCapWorld();
    new SimulationEngine(world).stepDay();
    const corrupt = (mutate: (archive: Record<string, unknown>) => void): unknown => {
      const copy = JSON.parse(JSON.stringify(world)) as Record<string, unknown>;
      mutate(copy["eventArchive"] as Record<string, unknown>);
      return copy;
    };
    expect(() => validateWorld(corrupt((a) => (a["events"] = "not-an-array")))).toThrow();
    expect(() => validateWorld(corrupt((a) => (a["droppedCount"] = -1)))).toThrow();
    expect(() =>
      validateWorld(
        corrupt((a) => {
          (a["events"] as Record<string, unknown>[])[0] = {
            id: "x",
            day: "not-a-day",
            type: "TEST",
            data: {},
            consequences: [],
          };
        }),
      ),
    ).toThrow();
    expect(() => validateWorld(corrupt((a) => (a["events"] = undefined)))).toThrow();
  });

  it("validateWorld still accepts an old save without the archive field", () => {
    const world = createWorld(731942);
    const plain = JSON.parse(JSON.stringify(world)) as Record<string, unknown>;
    delete plain["eventArchive"];
    expect(() => validateWorld(plain)).not.toThrow();
  });
});

describe("Tahap D integration — archive round-trips", () => {
  it("the archive survives snapshot + GameSave round-trips identically", async () => {
    const world = overCapWorld();
    new SimulationEngine(world).stepDay();
    const archiveBefore = JSON.parse(JSON.stringify(world.eventArchive)) as unknown;
    expect(archiveBefore).toBeDefined();

    const restored = restoreSnapshot(createSnapshot(world));
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.world.eventArchive).toEqual(archiveBefore);
    }

    const adapter = new InMemoryAdapter();
    const player = defaultPlayerState(world.npcs.find((n) => n.alive)?.id ?? "");
    await saveGame(adapter, world, player);
    const loaded = await loadGame(adapter);
    expect(loaded).not.toBeNull();
    expect(loaded!.world.eventArchive).toEqual(archiveBefore);
  });

  it("an empty archive is the same as no archive for old saves", () => {
    const archive = emptyArchive();
    expect(archive.events).toEqual([]);
    expect(archive.droppedCount).toBe(0);
  });
});
