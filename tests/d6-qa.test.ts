/**
 * D6 — Tahap D independent QA (adversarial, handwritten, 0 Lebrel calls).
 *
 * This file does NOT re-run D1–D5's cases: every corruption below is a
 * variant their suites did not try (missing — not just mistyped — fields,
 * new enum values, boundary values, new code paths such as the code-22
 * quota branch and non-Error throws, a FULL 20000-event archive, repeated
 * overflow to the cap, and a real engine death-step for the sync guard).
 * Where a D-suite case looks similar, the comment says exactly how this
 * one differs.
 *
 * Numbering: D6-01..D6-21. No `any`, no Math.random / Date.now in tests
 * that touch the simulation (all RNG is the seeded engine).
 */
import { describe, expect, it } from "vitest";
import { createWorld } from "../src/world/generator/createWorld";
import { SimulationEngine } from "../src/simulation/engine";
import type { PlayerState, WorldEvent, WorldState } from "../src/core/types";
import { defaultPlayerState } from "../src/core/types";
import { validateWorld } from "../src/persistence/validate";
import { PersistenceError } from "../src/persistence/errors";
import {
  ARCHIVE_EVENT_CAP,
  archiveChecksum,
  archiveOverflow,
  archivedEventsInRange,
  allEventsInRange,
  emptyArchive,
  type EventArchive,
} from "../src/persistence/archive";
import { createSnapshot, restoreSnapshot } from "../src/persistence/snapshot";
import { loadGame, saveGame, GAME_SAVE_KEY } from "../src/persistence/gameSave";
import { InMemoryAdapter } from "../src/persistence/adapter";
import {
  deleteSlot,
  listSlots,
  loadFromSlot,
  saveToSlot,
  slotKey,
} from "../src/persistence/slots";
import {
  listSnapshots,
  recordSnapshot,
  restoreSnapshotFromRing,
  SNAPSHOT_RING_KEY,
} from "../src/persistence/snapshotStore";
import {
  exportSave,
  importSave,
  saveWithQuotaCheck,
} from "../src/persistence/export";
import { syncNpcToPlayer, syncPlayerToNpc } from "../src/rendering/playerApi";
import { resolveLegacy } from "../src/simulation/legacy/legacy";
import { runStabilityScenario } from "../benchmark/stability";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function pad(n: number): string {
  return String(n).padStart(6, "0");
}

function makeEvent(idNum: number, day: number): WorldEvent {
  return {
    id: `event_${pad(idNum)}`,
    day,
    type: "TEST",
    data: {},
    consequences: [],
  };
}

function makeEvents(count: number, startId = 1, startDay = 1): WorldEvent[] {
  const events: WorldEvent[] = [];
  for (let i = 0; i < count; i++) {
    events.push(makeEvent(startId + i, startDay + (i % 365)));
  }
  return events;
}

function playedWorld(seed = 1234, days = 3): WorldState {
  const world = createWorld(seed);
  const engine = new SimulationEngine(world);
  for (let i = 0; i < days; i++) engine.stepDay();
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

/** A world carrying every Tahap B/C optional field, validly. */
function richWorld(): WorldState {
  const w = createWorld(1234);
  w.chronicle = [
    { day: 1, year: 1, season: "spring", text: "A child was born in Ashford." },
    { day: 31, year: 1, season: "summer", text: "A famine struck Mossreach." },
  ];
  w.quests = [
    {
      id: "q1",
      giverId: w.npcs[0].id,
      title: "Bring food",
      objective: { kind: "deliver", resource: "food", amount: 5 },
      reward: { gold: 10 },
      deadlineDay: 30,
      status: "offered",
      createdDay: 1,
    },
  ];
  const npc = w.npcs[0];
  npc.lastInteractionDay = { [w.npcs[1].id]: 3 };
  npc.stamina = 80;
  npc.wounds = 1;
  npc.equipment = { weapon: "iron sword", armor: "leather armor" };
  npc.skills = { farmer: 40, guard: 10 };
  return w;
}

/**
 * Corrupt a rich world through a JSON round-trip (so the bad value is
 * untyped, exactly as hostile save data would arrive) and return it as a
 * WorldState for validateWorld to judge.
 */
function corruptWorld(mutator: (w: Record<string, unknown>) => void): WorldState {
  const raw = JSON.parse(JSON.stringify(richWorld())) as Record<string, unknown>;
  mutator(raw);
  return raw as unknown as WorldState;
}

function npcAt(raw: Record<string, unknown>, index: number): Record<string, unknown> {
  return (raw["npcs"] as Record<string, unknown>[])[index];
}

function expectWorldRejected(mutator: (w: Record<string, unknown>) => void): void {
  expect(() => validateWorld(corruptWorld(mutator))).toThrow(PersistenceError);
}

// ---------------------------------------------------------------------------
// D6-01..D6-05 — archive: repeated overflow, checksum tampering, full
// archive round-trips, trajectory neutrality, merge order.
// ---------------------------------------------------------------------------

describe("D6-01 archive overflow, repeated to the cap", () => {
  it("droppedCount never decreases and accounts exactly for every event lost", () => {
    expect(ARCHIVE_EVENT_CAP).toBe(20000);
    let archive = emptyArchive();
    const movedIds: string[] = [];
    const seenDropped: number[] = [];
    // Each call feeds 6000 live events past the 5000 live cap, so exactly
    // 1000 move into the archive per call. 25 calls move 25000 events into
    // a 20000-cap archive: the last 5000 moved must be dropped.
    // (D3 only ever overflowed ONCE, with 5 events.)
    for (let call = 0; call < 25; call++) {
      const live = makeEvents(6000, call * 6000 + 1, 1);
      const result = archiveOverflow(live, archive);
      // The overflow is live.slice(0, 1000): 6000 live - 5000 cap.
      for (const e of live.slice(0, 1000)) movedIds.push(e.id);
      archive = result.archive;
      seenDropped.push(archive.droppedCount);
      expect(result.kept).toHaveLength(5000);
    }
    for (let i = 1; i < seenDropped.length; i++) {
      expect(seenDropped[i]).toBeGreaterThanOrEqual(seenDropped[i - 1]);
    }
    expect(archive.events).toHaveLength(20000);
    expect(archive.droppedCount).toBe(5000);
    // Exact accounting: 25000 moved - 20000 kept = 5000 dropped, and the
    // oldest surviving event is moved event #5001 (1-based).
    expect(movedIds).toHaveLength(25000);
    expect(archive.events[0].id).toBe(movedIds[5000]);
    expect(archive.events[archive.events.length - 1].id).toBe(movedIds[24999]);
  });

  it("inputs are not mutated by repeated overflow", () => {
    const archive = { events: makeEvents(10, 1, 1), droppedCount: 2 };
    const live = makeEvents(5010, 100, 1);
    const beforeArchive = JSON.stringify(archive);
    const beforeLive = JSON.stringify(live);
    archiveOverflow(live, archive);
    expect(JSON.stringify(archive)).toBe(beforeArchive);
    expect(JSON.stringify(live)).toBe(beforeLive);
  });
});

describe("D6-02 archive checksum tampering", () => {
  it("any change — droppedCount, removal, reorder, data edit — changes the checksum", () => {
    const base: EventArchive = { events: makeEvents(5, 1, 1), droppedCount: 0 };
    const good = archiveChecksum(base);
    expect(good).toMatch(/^[0-9a-f]{8}$/);
    expect(archiveChecksum(base)).toBe(good);

    const bumped = { ...base, droppedCount: 1 };
    expect(archiveChecksum(bumped)).not.toBe(good);
    expect(archiveChecksum(bumped)).not.toBe(archiveChecksum(base));

    const removed = { events: base.events.slice(0, 4), droppedCount: 0 };
    expect(archiveChecksum(removed)).not.toBe(good);

    // D3 only changed one event's DAY; order alone must also matter.
    const reordered = {
      events: [base.events[1], base.events[0], ...base.events.slice(2)],
      droppedCount: 0,
    };
    expect(archiveChecksum(reordered)).not.toBe(good);

    const edited = {
      events: base.events.map((e, i) =>
        i === 2 ? { ...e, data: { note: "tampered" } } : e,
      ),
      droppedCount: 0,
    };
    expect(archiveChecksum(edited)).not.toBe(good);
  });
});

describe("D6-03 a FULL archive world round-trips identically", () => {
  it("GameSave + snapshot preserve all 20000 events and droppedCount", async () => {
    const world = playedWorld(1234, 2);
    const player = makePlayer(world);
    world.eventArchive = { events: makeEvents(20000, 1, 1), droppedCount: 123 };
    const checksumBefore = archiveChecksum(world.eventArchive);

    const adapter = new InMemoryAdapter();
    await saveGame(adapter, world, player);
    const loaded = await loadGame(adapter);
    expect(loaded).not.toBeNull();
    expect(loaded!.world.eventArchive).toEqual(world.eventArchive);
    expect(loaded!.world).toEqual(world);
    expect(archiveChecksum(loaded!.world.eventArchive as EventArchive)).toBe(checksumBefore);

    const restored = restoreSnapshot(createSnapshot(world));
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.world).toEqual(world);
      expect(restored.world.eventArchive?.droppedCount).toBe(123);
      expect(archiveChecksum(restored.world.eventArchive as EventArchive)).toBe(checksumBefore);
    }
  });
});

describe("D6-04 the archive does not change the trajectory", () => {
  it("twin over-cap worlds, one keeping the archive and one stripped each step, stay identical", () => {
    const build = (): WorldState => {
      const w = createWorld(731942);
      // Pre-fill exactly AT the live cap: the very first step's emitted
      // events push the ledger over 5000 and the hook must archive.
      w.events = makeEvents(5000, 1, 1);
      w.nextEventNumber = 10000;
      return w;
    };
    const worldA = build();
    const worldB = build();
    const engineA = new SimulationEngine(worldA);
    const engineB = new SimulationEngine(worldB);
    for (let step = 0; step < 5; step++) {
      engineA.stepDay();
      engineB.stepDay();
      // Run B pretends archiving does not exist: drop the archive after
      // every step. If the archive fed back into the sim in ANY way, the
      // two worlds would diverge here.
      worldB.eventArchive = undefined;
    }
    expect(worldA.eventArchive).toBeDefined();
    expect((worldA.eventArchive as EventArchive).events.length).toBeGreaterThan(0);
    // The oldest event survives in the archive, not in the live ledger.
    expect((worldA.eventArchive as EventArchive).events[0].id).toBe("event_000001");
    expect(worldA.events).toHaveLength(5000);
    expect(worldB.eventArchive).toBeUndefined();

    const { eventArchive: _a, ...restA } = worldA as WorldState & {
      eventArchive?: EventArchive;
    };
    void _a;
    const { eventArchive: _b, ...restB } = worldB as WorldState & {
      eventArchive?: EventArchive;
    };
    void _b;
    expect(restB).toEqual(restA);
  });
});

describe("D6-05 archive range queries: merge order and guards", () => {
  it("on equal days, archive events come before live events (stable merge)", () => {
    const archive: EventArchive = {
      events: [makeEvent(1, 5), makeEvent(2, 5), makeEvent(3, 9)],
      droppedCount: 0,
    };
    const live = [makeEvent(101, 5), makeEvent(102, 6)];
    const merged = allEventsInRange(live, archive, 5, 9);
    expect(merged.map((e) => e.id)).toEqual([
      "event_000001",
      "event_000002",
      "event_000101",
      "event_000102",
      "event_000003",
    ]);
  });

  it("non-integer bounds return empty instead of throwing or filtering wrongly", () => {
    const archive: EventArchive = { events: makeEvents(3, 1, 1), droppedCount: 0 };
    expect(archivedEventsInRange(archive, 2.5, 9)).toEqual([]);
    expect(archivedEventsInRange(archive, 1, Number.NaN)).toEqual([]);
    expect(allEventsInRange(archive.events, archive, 1.5, 3)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// D6-06..D6-09 — validation: corruptions D1 / d-integration did NOT try.
// D1 tried: chronicle day 0 / year 0 / empty season / empty text /
// non-string text / 201 entries / not-an-array; quest kind "fetch" /
// missing title / empty title / reward-as-string / deadlineDay 0 / status
// "done" / createdDay 0 / empty id / numeric giverId; NPC lastInteraction
// -1 / 1.5 / not-object, stamina 101 / -1 / NaN, wounds -1 / 1.5,
// equipment weapon "bronze sword" / armor "plate armor" / not-object,
// skills key "blacksmith" / 101 / -5. d-integration tried archive
// events="not-an-array", droppedCount=-1, one event with day as a string,
// events=undefined. Everything below is a different mutation.
// ---------------------------------------------------------------------------

describe("D6-06 chronicle validation: MISSING fields and wrong types", () => {
  it("rejects an entry with no text at all (D1 only tried empty/non-string text)", () => {
    expectWorldRejected((w) => {
      const entry = (w["chronicle"] as Record<string, unknown>[])[0];
      delete entry["text"];
    });
  });

  it("rejects an entry with no year, a string year, a numeric season, a string day", () => {
    expectWorldRejected((w) => {
      delete (w["chronicle"] as Record<string, unknown>[])[0]["year"];
    });
    expectWorldRejected((w) => {
      (w["chronicle"] as Record<string, unknown>[])[0]["year"] = "1";
    });
    expectWorldRejected((w) => {
      (w["chronicle"] as Record<string, unknown>[])[0]["season"] = 5;
    });
    expectWorldRejected((w) => {
      (w["chronicle"] as Record<string, unknown>[])[0]["day"] = "3";
    });
    expectWorldRejected((w) => {
      (w["chronicle"] as unknown[])[0] = "not-an-object";
    });
  });

  it("accepts exactly 200 entries (the cap boundary; D1 only proved 201 fails)", () => {
    const world = richWorld();
    world.chronicle = [];
    for (let i = 0; i < 200; i++) {
      world.chronicle.push({ day: i + 1, year: 1, season: "spring", text: `Entry ${i + 1}.` });
    }
    expect(() => validateWorld(world)).not.toThrow();
  });
});

describe("D6-07 quest validation: status/objective/reward shape", () => {
  it("rejects a status outside the enum other than D1's 'done'", () => {
    expectWorldRejected((w) => {
      (w["quests"] as Record<string, unknown>[])[0]["status"] = "in-progress";
    });
    expectWorldRejected((w) => {
      (w["quests"] as Record<string, unknown>[])[0]["status"] = "ACTIVE";
    });
  });

  it("rejects a missing status, a missing objective, a missing objective.kind, a missing reward", () => {
    expectWorldRejected((w) => {
      delete (w["quests"] as Record<string, unknown>[])[0]["status"];
    });
    expectWorldRejected((w) => {
      delete (w["quests"] as Record<string, unknown>[])[0]["objective"];
    });
    expectWorldRejected((w) => {
      const objective = (w["quests"] as Record<string, unknown>[])[0][
        "objective"
      ] as Record<string, unknown>;
      delete objective["kind"];
    });
    expectWorldRejected((w) => {
      delete (w["quests"] as Record<string, unknown>[])[0]["reward"];
    });
  });

  it("rejects a non-object quest entry, an empty giverId, a string deadlineDay", () => {
    expectWorldRejected((w) => {
      (w["quests"] as unknown[])[0] = "not-an-object";
    });
    expectWorldRejected((w) => {
      (w["quests"] as Record<string, unknown>[])[0]["giverId"] = "";
    });
    expectWorldRejected((w) => {
      (w["quests"] as Record<string, unknown>[])[0]["deadlineDay"] = "30";
    });
  });
});

describe("D6-08 NPC and player optional fields: new corruptions", () => {
  it("rejects skills as an array, with an empty-string key, with a null value", () => {
    expectWorldRejected((w) => {
      npcAt(w, 0)["skills"] = ["farmer"];
    });
    expectWorldRejected((w) => {
      npcAt(w, 0)["skills"] = { "": 10 };
    });
    expectWorldRejected((w) => {
      npcAt(w, 0)["skills"] = { farmer: null };
    });
  });

  it("rejects a null weapon, a numeric armor, a string stamina, a string wounds, a string lastInteractionDay value", () => {
    expectWorldRejected((w) => {
      (npcAt(w, 0)["equipment"] as Record<string, unknown>)["weapon"] = null;
    });
    expectWorldRejected((w) => {
      (npcAt(w, 0)["equipment"] as Record<string, unknown>)["armor"] = 42;
    });
    expectWorldRejected((w) => {
      npcAt(w, 0)["stamina"] = "80";
    });
    expectWorldRejected((w) => {
      npcAt(w, 0)["wounds"] = "1";
    });
    expectWorldRejected((w) => {
      npcAt(w, 0)["lastInteractionDay"] = { someNpc: "3" };
    });
  });

  it("accepts lastInteractionDay day 0 (the documented >= 0 boundary)", () => {
    const world = richWorld();
    world.npcs[0].lastInteractionDay = { [world.npcs[1].id]: 0 };
    expect(() => validateWorld(world)).not.toThrow();
  });

  it("loadGame returns null for player skills/equipment corruptions written raw", async () => {
    const world = playedWorld(1234, 1);
    const player = makePlayer(world);
    const adapter = new InMemoryAdapter();
    await saveGame(adapter, world, player);
    const raw = await adapter.loadRaw(GAME_SAVE_KEY);
    expect(raw).not.toBeNull();
    const base = JSON.parse(raw as string) as Record<string, unknown>;

    // Unknown profession on the PLAYER (D1 only did this on the NPC side
    // via saveGame-throws; the raw-load path is the hostile-input path).
    const badSkills = JSON.parse(JSON.stringify(base)) as Record<string, unknown>;
    (badSkills["player"] as Record<string, unknown>)["skills"] = { blacksmith: 10 };
    await adapter.saveRaw(GAME_SAVE_KEY, JSON.stringify(badSkills));
    expect(await loadGame(adapter)).toBeNull();

    // Case-sensitive weapon name: "Bronze Sword" is not "bronze sword"
    // (D1's NPC case used the lowercase misspelling).
    const badWeapon = JSON.parse(JSON.stringify(base)) as Record<string, unknown>;
    (badWeapon["player"] as Record<string, unknown>)["equipment"] = { weapon: "Bronze Sword" };
    await adapter.saveRaw(GAME_SAVE_KEY, JSON.stringify(badWeapon));
    expect(await loadGame(adapter)).toBeNull();

    // Null skill value (what JSON does to a NaN): not a finite number.
    const nullSkill = JSON.parse(JSON.stringify(base)) as Record<string, unknown>;
    (nullSkill["player"] as Record<string, unknown>)["skills"] = { farmer: null };
    await adapter.saveRaw(GAME_SAVE_KEY, JSON.stringify(nullSkill));
    expect(await loadGame(adapter)).toBeNull();
  });
});

describe("D6-09 eventArchive validation via validateWorld: new corruptions", () => {
  function withArchive(mutator: (a: Record<string, unknown>) => void): WorldState {
    const world = richWorld();
    const raw = JSON.parse(JSON.stringify(world)) as Record<string, unknown>;
    raw["eventArchive"] = { events: [makeEvent(1, 1)], droppedCount: 0 };
    mutator(raw["eventArchive"] as Record<string, unknown>);
    return raw as unknown as WorldState;
  }

  it("rejects a non-integer or string droppedCount", () => {
    expect(() => validateWorld(withArchive((a) => (a["droppedCount"] = 1.5)))).toThrow(
      PersistenceError,
    );
    expect(() => validateWorld(withArchive((a) => (a["droppedCount"] = "0")))).toThrow(
      PersistenceError,
    );
  });

  it("rejects an archive that is an array, and an event with a nested-object data value", () => {
    const world = richWorld();
    const raw = JSON.parse(JSON.stringify(world)) as Record<string, unknown>;
    raw["eventArchive"] = [];
    expect(() => validateWorld(raw as unknown as WorldState)).toThrow(PersistenceError);
    const rawNull = JSON.parse(JSON.stringify(world)) as Record<string, unknown>;
    rawNull["eventArchive"] = null;
    expect(() => validateWorld(rawNull as unknown as WorldState)).toThrow(PersistenceError);
    expect(() =>
      validateWorld(
        withArchive((a) => {
          (a["events"] as Record<string, unknown>[])[0]["data"] = { nested: { x: 1 } };
        }),
      ),
    ).toThrow(PersistenceError);
  });

  it("rejects an event with a non-string consequence, a missing data field, day 0, an empty actorId", () => {
    expect(() =>
      validateWorld(
        withArchive((a) => {
          (a["events"] as Record<string, unknown>[])[0]["consequences"] = ["ok", 1];
        }),
      ),
    ).toThrow(PersistenceError);
    expect(() =>
      validateWorld(
        withArchive((a) => {
          delete (a["events"] as Record<string, unknown>[])[0]["data"];
        }),
      ),
    ).toThrow(PersistenceError);
    expect(() =>
      validateWorld(
        withArchive((a) => {
          (a["events"] as Record<string, unknown>[])[0]["day"] = 0;
        }),
      ),
    ).toThrow(PersistenceError);
    expect(() =>
      validateWorld(
        withArchive((a) => {
          (a["events"] as Record<string, unknown>[])[0]["actorId"] = "";
        }),
      ),
    ).toThrow(PersistenceError);
  });

  it("accepts a valid archive with a large droppedCount", () => {
    expect(() =>
      validateWorld(withArchive((a) => (a["droppedCount"] = 999999))),
    ).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// D6-10..D6-15 — slots and snapshots. D2 proved: one corrupt manual slot
// (unparseable JSON + invalid payload) is skipped while another manual
// slot loads; 4 snapshots keep the newest 3; one corrupt ring ENTRY is
// skipped. Everything below attacks what D2 did not: the AUTO slot, the
// overwrite path, delete isolation, validation-time write atomicity, and
// corruption of the ring ENVELOPE itself (not just one entry).
// ---------------------------------------------------------------------------

describe("D6-10 a corrupt AUTO slot never breaks the manual slots", () => {
  it("auto garbage + valid slot-1/slot-2: list shows only the manuals, manuals load", async () => {
    const adapter = new InMemoryAdapter();
    const world = playedWorld(444, 2);
    const player = makePlayer(world);
    await saveGame(adapter, world, player);
    await saveToSlot(adapter, "slot-1", world, player);
    await saveToSlot(adapter, "slot-2", world, player);

    await adapter.saveRaw(GAME_SAVE_KEY, "not-json{{{");

    expect(await loadFromSlot(adapter, "auto")).toBeNull();
    expect(await loadGame(adapter)).toBeNull();
    const listed = await listSlots(adapter);
    expect(listed.map((m) => m.slot)).toEqual(["slot-1", "slot-2"]);
    expect((await loadFromSlot(adapter, "slot-1"))?.world).toEqual(world);
    expect((await loadFromSlot(adapter, "slot-2"))?.world).toEqual(world);
  });
});

describe("D6-11 overwriting the same slot twice", () => {
  it("the newest content wins and the other slot is untouched", async () => {
    const adapter = new InMemoryAdapter();
    const worldDay10 = playedWorld(111, 9);
    const player = makePlayer(worldDay10);
    await saveToSlot(adapter, "slot-1", worldDay10, player);
    await saveToSlot(adapter, "slot-2", worldDay10, player);

    const worldDay20 = playedWorld(111, 19);
    expect(worldDay20.day).toBe(20);
    await saveToSlot(adapter, "slot-1", worldDay20, player);

    const reloaded1 = await loadFromSlot(adapter, "slot-1");
    expect(reloaded1?.world.day).toBe(20);
    expect(reloaded1?.world).toEqual(worldDay20);
    const reloaded2 = await loadFromSlot(adapter, "slot-2");
    expect(reloaded2?.world.day).toBe(10);
    expect(reloaded2?.world).toEqual(worldDay10);
    const listed = await listSlots(adapter);
    expect(listed.find((m) => m.slot === "slot-1")?.savedDay).toBe(20);
    expect(listed.find((m) => m.slot === "slot-2")?.savedDay).toBe(10);
  });
});

describe("D6-12 delete isolates: the deleted slot is gone, the other survives", () => {
  it("delete slot-1 then load: null; slot-2 still lists and loads", async () => {
    const adapter = new InMemoryAdapter();
    const world = playedWorld(222, 2);
    const player = makePlayer(world);
    await saveToSlot(adapter, "slot-1", world, player);
    await saveToSlot(adapter, "slot-2", world, player);

    await deleteSlot(adapter, "slot-1");
    expect(await loadFromSlot(adapter, "slot-1")).toBeNull();
    expect((await listSlots(adapter)).map((m) => m.slot)).toEqual(["slot-2"]);
    expect((await loadFromSlot(adapter, "slot-2"))?.world).toEqual(world);
  });
});

describe("D6-13 a rejected saveToSlot never overwrites the good save", () => {
  it("invalid world throws and the previous raw bytes in that slot are unchanged", async () => {
    const adapter = new InMemoryAdapter();
    const good = playedWorld(333, 2);
    const player = makePlayer(good);
    await saveToSlot(adapter, "slot-1", good, player);
    const rawBefore = await adapter.loadRaw(slotKey("slot-1"));

    const bad = { ...good, day: 0 } as unknown as WorldState;
    await expect(saveToSlot(adapter, "slot-1", bad, player)).rejects.toThrow(PersistenceError);
    expect(await adapter.loadRaw(slotKey("slot-1"))).toBe(rawBefore);
    expect((await loadFromSlot(adapter, "slot-1"))?.world).toEqual(good);
  });
});

describe("D6-14 the snapshot ring envelope itself, corrupted", () => {
  it("garbage / wrong version / non-array snapshots: list empty, restore fails, never throws", async () => {
    const adapter = new InMemoryAdapter();
    await recordSnapshot(adapter, playedWorld(888, 2));

    await adapter.saveRaw(SNAPSHOT_RING_KEY, "garbage-not-json");
    expect(await listSnapshots(adapter)).toEqual([]);
    expect((await restoreSnapshotFromRing(adapter, 0)).ok).toBe(false);

    await adapter.saveRaw(
      SNAPSHOT_RING_KEY,
      JSON.stringify({ version: 2, snapshots: [] }),
    );
    expect(await listSnapshots(adapter)).toEqual([]);
    expect((await restoreSnapshotFromRing(adapter, 0)).ok).toBe(false);

    await adapter.saveRaw(
      SNAPSHOT_RING_KEY,
      JSON.stringify({ version: 1, snapshots: "not-an-array" }),
    );
    expect(await listSnapshots(adapter)).toEqual([]);
    expect((await restoreSnapshotFromRing(adapter, 0)).ok).toBe(false);
  });

  it("non-string ring entries are dropped but a valid entry beside them still restores", async () => {
    const adapter = new InMemoryAdapter();
    const world = playedWorld(889, 2);
    await recordSnapshot(adapter, world);
    const raw = await adapter.loadRaw(SNAPSHOT_RING_KEY);
    const envelope = JSON.parse(raw as string) as { snapshots: unknown[] };
    // D2 corrupted the single entry itself; here the ENVELOPE carries junk
    // entries next to a good one — the good one must survive listing.
    envelope.snapshots = [envelope.snapshots[0], 42, null, "garbage-not-a-snapshot"];
    await adapter.saveRaw(SNAPSHOT_RING_KEY, JSON.stringify(envelope));

    const listed = await listSnapshots(adapter);
    expect(listed).toHaveLength(1);
    expect(listed[0].day).toBe(world.day);
    const restored = await restoreSnapshotFromRing(adapter, 0);
    expect(restored.ok).toBe(true);
    if (restored.ok) expect(restored.world).toEqual(world);
    // Index 1 is the "garbage-not-a-snapshot" string entry: a clean failure.
    expect((await restoreSnapshotFromRing(adapter, 1)).ok).toBe(false);
  });
});

describe("D6-15 snapshot ring restores a FULL-archive world", () => {
  it("record + restore keeps all 20000 archived events (D-integration used a small archive)", async () => {
    const adapter = new InMemoryAdapter();
    const world = playedWorld(1234, 2);
    world.eventArchive = { events: makeEvents(20000, 1, 1), droppedCount: 55 };
    const checksumBefore = archiveChecksum(world.eventArchive);
    await recordSnapshot(adapter, world);
    const restored = await restoreSnapshotFromRing(adapter, 0);
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.world).toEqual(world);
      expect(archiveChecksum(restored.world.eventArchive as EventArchive)).toBe(checksumBefore);
    }
  });
});

// ---------------------------------------------------------------------------
// D6-16..D6-19 — export/import. D4 proved: truncated JSON, version 1/3
// envelopes, savedDay missing/0/1.5/mismatched, bad world/player, quota
// via QuotaExceededError name, generic Error -> "unknown", archive of
// TWO events verbatim. Below: a bare v1 world (no envelope at all),
// savedDay as a string / negative, trailing garbage, a FULL archive
// round-trip, and the quota branches D4 did not hit (code 22 without the
// name, a non-Error throw).
// ---------------------------------------------------------------------------

describe("D6-16 importSave rejects a bare v1 world (no envelope)", () => {
  it("a world-only JSON string is not an importable save", () => {
    const world = playedWorld(1234, 1);
    const bare = JSON.stringify(world);
    expect(() => importSave(bare)).not.toThrow();
    expect(importSave(bare).ok).toBe(false);
    // The v1 migration path (migrateSave/restoreSnapshot) still accepts
    // it as a WORLD — the rejection is specific to the v2 importer.
    expect(restoreSnapshot(bare).ok).toBe(true);
  });
});

describe("D6-17 importSave: savedDay shape and trailing garbage", () => {
  it("rejects savedDay as a string, savedDay negative, and valid JSON with trailing garbage", () => {
    const world = playedWorld(1234, 2);
    const player = makePlayer(world);
    const base = JSON.parse(exportSave(world, player)) as Record<string, unknown>;

    const asString = { ...base, savedDay: "5" };
    expect(importSave(JSON.stringify(asString)).ok).toBe(false);
    const negative = { ...base, savedDay: -3 };
    expect(importSave(JSON.stringify(negative)).ok).toBe(false);
    expect(importSave(`${exportSave(world, player)} trailing-garbage`).ok).toBe(false);
    expect(importSave(exportSave(world, player)).ok).toBe(true);
  });
});

describe("D6-18 importSave round-trips a FULL archive", () => {
  it("20000 archived events + droppedCount survive export/import verbatim", () => {
    const world = playedWorld(1234, 3);
    const player = makePlayer(world);
    world.eventArchive = { events: makeEvents(20000, 1, 1), droppedCount: 777 };
    const checksumBefore = archiveChecksum(world.eventArchive);
    const result = importSave(exportSave(world, player));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.world).toEqual(world);
    expect(result.world.eventArchive?.droppedCount).toBe(777);
    expect(archiveChecksum(result.world.eventArchive as EventArchive)).toBe(checksumBefore);
  });

  it("importSave REJECTS a corrupt archive inside the world (OBS-D6-02: the export.ts docstring still claims otherwise)", () => {
    // export.ts's importSave docstring says the archive "was validated as
    // an unknown extra field, i.e. passed through verbatim". That was
    // true before the 56cbead integration wired validateArchive into
    // validateWorld; it is false now. The importer deep-validates via
    // validateGameSave — pin the real behaviour, not the stale comment.
    const world = playedWorld(1234, 2);
    const player = makePlayer(world);
    const envelope = JSON.parse(exportSave(world, player)) as Record<string, unknown>;
    const worldPart = envelope["world"] as Record<string, unknown>;
    worldPart["eventArchive"] = { events: [makeEvent(1, 1)], droppedCount: -1 };
    const result = importSave(JSON.stringify(envelope));
    expect(result.ok).toBe(false);
  });
});

describe("D6-19 saveWithQuotaCheck: the quota branches D4 did not hit", () => {
  class FlakyAdapter extends InMemoryAdapter {
    public failMode: "string-throw" | "code-22" | null = null;
    override async saveRaw(key: string, json: string): Promise<void> {
      if (this.failMode === "string-throw") {
        // A non-Error throw: the "unknown" branch must still catch it.
        throw "disk exploded";
      }
      if (this.failMode === "code-22") {
        // DOMException code 22 == QUOTA_EXCEEDED_ERR, but WITHOUT the
        // "QuotaExceeded" name D4's test relied on.
        const err = new Error("quota (code 22, no name match)") as Error & { code: number };
        err.code = 22;
        throw err;
      }
      return super.saveRaw(key, json);
    }
  }

  it("a non-Error throw is 'unknown' and the old save stays intact", async () => {
    const adapter = new FlakyAdapter();
    const world = playedWorld(1234, 1);
    const player = makePlayer(world);
    const seeded = await saveWithQuotaCheck(adapter, world, player);
    expect(seeded.ok).toBe(true);
    const rawBefore = await adapter.loadRaw(GAME_SAVE_KEY);

    adapter.failMode = "string-throw";
    const result = await saveWithQuotaCheck(adapter, world, player);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("unknown");
      expect(result.message.length).toBeGreaterThan(0);
    }
    expect(await adapter.loadRaw(GAME_SAVE_KEY)).toBe(rawBefore);
  });

  it("code 22 without the QuotaExceeded name is still 'quota', old save intact", async () => {
    const adapter = new FlakyAdapter();
    const world = playedWorld(1234, 1);
    const player = makePlayer(world);
    await saveWithQuotaCheck(adapter, world, player);
    const rawBefore = await adapter.loadRaw(GAME_SAVE_KEY);

    adapter.failMode = "code-22";
    const result = await saveWithQuotaCheck(adapter, world, player);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("quota");
    expect(await adapter.loadRaw(GAME_SAVE_KEY)).toBe(rawBefore);
  });
});

// ---------------------------------------------------------------------------
// D6-20 — sync regression guard for the coordinator's Tahap D decision.
// syncNpcToPlayer deliberately copies from a DEAD NPC too (playerApi.ts):
// the heir must inherit the corpse's POST-step pockets. If anyone
// restores a `if (!npc.alive) return;` guard, this test MUST FAIL: the
// player would keep the PRE-step food (5) while the corpse holds 4, and
// the heir would inherit food the corpse already ate — a duplication.
//
// Mechanism (verified against agentSystem.ts / utility.ts): with hunger
// 93 -> 100 and thirst 91 -> 100 after the +7/+9 increments, EAT scores
// 100 and DRINK scores 0 (village water is 0, so DRINK is unavailable);
// the NPC eats exactly 1 food from its OWN inventory (village food is 0,
// so it cannot eat from the village), hunger falls to 52, but thirst is
// still 100 >= 98, so health 5 - 12 -> 0: it dies of dehydration in the
// SAME step it ate. Relationships toward the player NPC are zeroed on
// every NPC first, so no FRIEND_HELP can add food to the corpse before
// the agents phase (HELP needs a bond >= 50).
// ---------------------------------------------------------------------------

describe("D6-20 sync guard: the heir inherits the corpse's POST-step pockets", () => {
  it("food eaten on the death step does not come back in the heir's pockets", () => {
    const world = createWorld(731942);
    world.mode = "mortal";
    const player: PlayerState = {
      npcId: world.npcs[0].id,
      inventory: { food: 5, wood: 2 },
      gold: 7,
      reputation: {},
    };
    const corpse = world.npcs[0];
    // No friend can feed the corpse mid-step: zero every bond toward it.
    for (const npc of world.npcs) {
      delete npc.relationships[corpse.id];
    }
    corpse.relationships = {};
    // The player NPC must eat from ITS OWN pockets, not the village.
    for (const village of world.villages) {
      village.stock.food = 0;
      village.stock.water = 0;
    }
    syncPlayerToNpc(world, player);
    expect(corpse.inventory).toEqual({ food: 5, wood: 2 });

    corpse.needs.health = 5;
    corpse.needs.hunger = 93;
    corpse.needs.thirst = 91;

    const engine = new SimulationEngine(world);
    engine.excludeNpcId = corpse.id;
    engine.stepDay();

    expect(corpse.alive).toBe(false);
    // It ate exactly one unit of its own food on its death step, and the
    // engine did NOT settle the player corpse into village stock: a
    // settled corpse would have its inventory cleared to {}.
    expect(corpse.inventory).toEqual({ food: 4, wood: 2 });
    // NOTE: village food is NOT asserted to stay 0 here — the economy
    // phase of the same step legitimately produces food from other NPCs'
    // work, so the village total after the step is production, not proof
    // of anything about the corpse. The no-settlement proof is the
    // corpse's inventory above: still holding its post-step pockets.

    // Before the sync, the player still holds the PRE-step pockets (5):
    // this is the value a restored `!npc.alive` guard would leave behind.
    expect(player.inventory).toEqual({ food: 5, wood: 2 });

    // THE guard assertion: with a restored `!npc.alive` early return,
    // syncNpcToPlayer would be a no-op and player.inventory.food would
    // still be 5 here — the PRE-step value.
    syncNpcToPlayer(world, player);
    expect(player.inventory).toEqual({ food: 4, wood: 2 });

    const legacy = resolveLegacy(world, corpse.id, player);
    expect(legacy.inheritedGold).toBe(7);
    expect(legacy.inheritedItems).toEqual({ food: 4, wood: 2 });
    // The eaten unit is gone, not duplicated: had the sync skipped the
    // corpse, the heir would inherit the PRE-step 5 while the corpse
    // still held 4 — 9 units of food conjured from 5.
    expect(legacy.inheritedItems.food).not.toBe(5);
    const heir = world.npcs.find((n) => n.id === legacy.newPlayerNpcId);
    expect(heir).toBeDefined();
    expect(heir?.alive).toBe(true);
    expect(heir?.id).not.toBe(corpse.id);
  });
});

// ---------------------------------------------------------------------------
// D6-21 — determinism spot-check on a pair NEITHER the harness nor C6
// checked: harness uses peaceful/731942, C6-11 used food-disruption/42.
// low-productivity/7 is the cheap extinct-path pair (B8 extinct day 83).
// ---------------------------------------------------------------------------

describe("D6-21 determinism spot-check: low-productivity/7", () => {
  it("two runs are deep-equal except timing, extinct day 83 like B8", () => {
    const a = runStabilityScenario("low-productivity", 7, 10000);
    const b = runStabilityScenario("low-productivity", 7, 10000);
    expect(a.extinctDay).toBe(83);
    expect(b.extinctDay).toBe(83);
    expect({ ...b, totalMs: a.totalMs, msPerDay: a.msPerDay }).toEqual(a);
  }, 120000);
});
