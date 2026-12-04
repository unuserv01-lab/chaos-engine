import { describe, expect, it } from "vitest";
import type { WorldEvent, WorldState } from "../src/core/types";
import { createWorld } from "../src/world/generator/createWorld";
import {
  CHRONICLE_MAJOR_EVENT_TYPES,
  CHRONICLE_MAX_ENTRIES,
  buildChronicle,
  chronicleEntries,
  isChronicleEvent,
  recordChronicle,
} from "../src/simulation/history/chronicle";
import {
  CHRONICLE_VISIBLE_DEFAULT,
  chroniclePanelHtml,
  mountChroniclePanel,
} from "../src/interface/chroniclePanel";
import { createSnapshot, restoreSnapshot } from "../src/persistence/snapshot";

/** Minimal event builder; overrides supply type/day/actor/data as needed. */
function makeEvent(overrides: Partial<WorldEvent> & { type: string }): WorldEvent {
  const { type, ...rest } = overrides;
  return {
    id: `event_${String(rest.day ?? 1).padStart(6, "0")}`,
    day: 1,
    type,
    data: {},
    consequences: [],
    ...rest,
  };
}

/** A major BIRTH event on `day`, acted by the world's first NPC. */
function birthOn(world: WorldState, day: number): WorldEvent {
  return makeEvent({ type: "BIRTH", day, actorId: world.npcs[0].id, locationId: "village_01" });
}

describe("CHAOS ENGINE Tahap B — chronicle major-event filter", () => {
  it("records exactly the frozen major list (plus DEATH_OLD_AGE, see deviation note, plus the 4 Dec 2026 amendment)", () => {
    expect([...CHRONICLE_MAJOR_EVENT_TYPES].sort()).toEqual(
      [
        "BIRTH",
        "COMBAT",
        "DEATH_OLD_AGE",
        "DROUGHT",
        "FAMINE",
        "LEGACY",
        "MIGRATION_ARRIVED",
        "NPC_DIED",
        "QUEST_OFFERED",
        "RAID",
        "REBELLION",
        "SEASON_CHANGED",
        "TREATY_SIGNED",
      ].sort(),
    );
    for (const type of CHRONICLE_MAJOR_EVENT_TYPES) {
      expect(isChronicleEvent(type)).toBe(true);
    }
  });

  it("amendment 4 Dec 2026 (owner-approved): COMBAT / RAID / QUEST_OFFERED / LEGACY record with readable text", () => {
    const world = createWorld(1234);
    expect(
      recordChronicle(
        world,
        makeEvent({
          type: "COMBAT",
          day: 10,
          actorId: world.npcs[0].id,
          targetId: world.npcs[1].id,
          locationId: "village_01",
        }),
      ),
    ).toBe(true);
    expect(
      recordChronicle(
        world,
        makeEvent({
          type: "RAID",
          day: 11,
          actorId: world.factions[0].id,
          locationId: "village_02",
        }),
      ),
    ).toBe(true);
    expect(
      recordChronicle(
        world,
        makeEvent({
          type: "QUEST_OFFERED",
          day: 12,
          actorId: world.npcs[0].id,
          locationId: "village_01",
          data: { questId: "quest_1", kind: "deliver" },
        }),
      ),
    ).toBe(true);
    expect(
      recordChronicle(
        world,
        makeEvent({
          type: "LEGACY",
          day: 13,
          actorId: world.npcs[0].id,
          targetId: world.npcs[1].id,
          data: { from: world.npcs[0].id, to: world.npcs[1].id, gold: 42 },
        }),
      ),
    ).toBe(true);
    const entries = chronicleEntries(world);
    expect(entries).toHaveLength(4);
    expect(entries[0].text).toContain("COMBAT");
    expect(entries[0].text).toContain(world.npcs[0].name);
    expect(entries[0].text).toContain(world.npcs[1].name);
    // RAID actor is a faction id: the line shows the faction name, not "Unknown".
    expect(entries[1].text).toContain("RAID");
    expect(entries[1].text).toContain(world.factions[0].name);
    expect(entries[1].text).not.toContain("Unknown");
    expect(entries[2].text).toContain("QUEST OFFERED");
    expect(entries[3].text).toContain("LEGACY");
    expect(entries[3].text).toContain(world.npcs[0].name);
    expect(entries[3].text).toContain(world.npcs[1].name);
  });

  it("rejects routine events: TRADE, MIGRATION_STARTED, RELATION_DECAYED and chatter", () => {
    for (const type of ["TRADE", "MIGRATION_STARTED", "RELATION_DECAYED", "CHAT", "PLAYER_GIVE", "WORK"]) {
      expect(isChronicleEvent(type)).toBe(false);
    }
  });

  it("recordChronicle records major events only and reports true/false", () => {
    const world = createWorld(1234);
    expect(recordChronicle(world, birthOn(world, 5))).toBe(true);
    expect(recordChronicle(world, makeEvent({ type: "TRADE", day: 5 }))).toBe(false);
    expect(recordChronicle(world, makeEvent({ type: "MIGRATION_STARTED", day: 5 }))).toBe(false);
    expect(chronicleEntries(world)).toHaveLength(1);
    expect(chronicleEntries(world)[0].day).toBe(5);
  });

  it("entry carries day, year, season and the formatEventLine text", () => {
    const world = createWorld(1234);
    recordChronicle(world, birthOn(world, 121));
    const [entry] = chronicleEntries(world);
    expect(entry.day).toBe(121);
    expect(entry.year).toBe(2);
    expect(entry.season).toBe("spring");
    expect(entry.text).toContain("Day 121");
    expect(entry.text).toContain(world.npcs[0].name);
    expect(entry.text).toContain("Ashford");
  });

  it("NPC_DIED text keeps the cause from event data", () => {
    const world = createWorld(1234);
    recordChronicle(
      world,
      makeEvent({
        type: "NPC_DIED",
        day: 40,
        actorId: world.npcs[0].id,
        locationId: "village_01",
        data: { cause: "starvation" },
      }),
    );
    expect(chronicleEntries(world)[0].text).toContain("(starvation)");
  });

  it("DEATH_OLD_AGE is recorded as a death with its cause (deviation, §12.3 list omits it)", () => {
    const world = createWorld(1234);
    const recorded = recordChronicle(
      world,
      makeEvent({
        type: "DEATH_OLD_AGE",
        day: 300,
        actorId: world.npcs[0].id,
        locationId: "village_01",
        data: { age: 82, cause: "old_age" },
      }),
    );
    expect(recorded).toBe(true);
    expect(chronicleEntries(world)[0].text).toContain("(old_age)");
  });

  it("season follows the 120-day calendar (day 91 is winter, year 1)", () => {
    const world = createWorld(1234);
    recordChronicle(world, birthOn(world, 91));
    const [entry] = chronicleEntries(world);
    expect(entry.year).toBe(1);
    expect(entry.season).toBe("winter");
  });
});

describe("CHAOS ENGINE Tahap B — chronicle cap", () => {
  it("caps at 200 lines, dropping the oldest", () => {
    const world = createWorld(1234);
    for (let day = 1; day <= 250; day++) {
      recordChronicle(world, birthOn(world, day));
    }
    const entries = chronicleEntries(world);
    expect(entries).toHaveLength(CHRONICLE_MAX_ENTRIES);
    expect(CHRONICLE_MAX_ENTRIES).toBe(200);
    expect(entries[0].day).toBe(51);
    expect(entries[entries.length - 1].day).toBe(250);
  });
});

describe("CHAOS ENGINE Tahap B — chronicle rebuild + determinism", () => {
  it("buildChronicle backfills only major events from the ledger, in order", () => {
    const world = createWorld(1234);
    world.events = [
      makeEvent({ type: "TRADE", day: 1 }),
      birthOn(world, 2),
      makeEvent({ type: "SEASON_CHANGED", day: 31, locationId: "village_01" }),
      makeEvent({ type: "CHAT", day: 32, actorId: world.npcs[0].id }),
      makeEvent({ type: "FAMINE", day: 40, locationId: "village_02" }),
    ];
    const rebuilt = buildChronicle(world);
    expect(rebuilt.map((e) => e.day)).toEqual([2, 31, 40]);
    expect(rebuilt[1].season).toBe("summer");
  });

  it("buildChronicle is idempotent (no duplicates on a second call)", () => {
    const world = createWorld(1234);
    world.events = [birthOn(world, 2), makeEvent({ type: "FAMINE", day: 40 })];
    const first = buildChronicle(world);
    const second = buildChronicle(world);
    expect(second).toEqual(first);
    expect(second).toHaveLength(2);
  });

  it("recording the same events on two identical worlds gives identical chronicles", () => {
    const a = createWorld(1234);
    const b = createWorld(1234);
    for (const day of [1, 31, 90, 121, 250]) {
      recordChronicle(a, birthOn(a, day));
      recordChronicle(b, birthOn(b, day));
    }
    expect(chronicleEntries(a)).toEqual(chronicleEntries(b));
  });

  it("a world without a chronicle field reads as empty and lazily initializes", () => {
    const world = createWorld(1234);
    expect(world.chronicle).toBeUndefined();
    expect(chronicleEntries(world)).toEqual([]);
    recordChronicle(world, birthOn(world, 1));
    expect(world.chronicle).toHaveLength(1);
  });
});

describe("CHAOS ENGINE Tahap B — chronicle save round-trip", () => {
  it("snapshot/restore preserves the chronicle entries", () => {
    const world = createWorld(1234);
    for (const day of [5, 31, 120]) recordChronicle(world, birthOn(world, day));
    const restored = restoreSnapshot(createSnapshot(world));
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.world.chronicle).toEqual(chronicleEntries(world));
    expect(restored.world.chronicle?.[1].text).toContain("Day 31");
  });

  it("an old save without a chronicle field still loads (chronicle undefined)", () => {
    const world = createWorld(1234);
    expect(world.chronicle).toBeUndefined();
    const restored = restoreSnapshot(createSnapshot(world));
    expect(restored.ok).toBe(true);
    if (!restored.ok) return;
    expect(restored.world.chronicle).toBeUndefined();
    // And it can be backfilled after load.
    restored.world.events = [birthOn(restored.world, 7)];
    expect(buildChronicle(restored.world)).toHaveLength(1);
  });
});

describe("CHAOS ENGINE Tahap B — chronicle panel HTML", () => {
  it("renders day + text, newest-first, ~20 visible by default", () => {
    const world = createWorld(1234);
    for (let day = 1; day <= 25; day++) recordChronicle(world, birthOn(world, day));
    const html = chroniclePanelHtml(world);
    expect(CHRONICLE_VISIBLE_DEFAULT).toBe(20);
    expect(html).toContain("Chronicle");
    expect(html).toContain("Showing 20 of 25 recorded events");
    expect((html.match(/<li>/g) ?? []).length).toBe(20);
    expect(html).toContain("Day 25");
    expect(html).not.toContain("Day 5 ·");
    expect(html.indexOf("Day 25")).toBeLessThan(html.indexOf("Day 24"));
    // Newest-first: the Day 25 line carries the newest entry's text.
    expect(html).toContain("Day 25 · Year 1 · Spring");
  });

  it("renders an honest empty state when nothing major has happened", () => {
    const world = createWorld(1234);
    const html = chroniclePanelHtml(world);
    expect(html).toContain("Chronicle");
    expect(html).toContain("No major events recorded yet");
    expect(html).not.toContain("<li>");
  });

  it("respects an explicit visible limit", () => {
    const world = createWorld(1234);
    for (let day = 1; day <= 10; day++) recordChronicle(world, birthOn(world, day));
    expect((chroniclePanelHtml(world, 3).match(/<li>/g) ?? []).length).toBe(3);
    expect(chroniclePanelHtml(world, 3)).toContain("Showing 3 of 10 recorded events");
  });

  it("escapes event text so a hostile cause cannot break out of the markup", () => {
    const world = createWorld(1234);
    recordChronicle(
      world,
      makeEvent({
        type: "NPC_DIED",
        day: 9,
        actorId: world.npcs[0].id,
        locationId: "village_01",
        data: { cause: "<b>evil</b>" },
      }),
    );
    const html = chroniclePanelHtml(world);
    expect(html).toContain("&lt;b&gt;evil&lt;/b&gt;");
    expect(html).not.toContain("<b>evil</b>");
  });

  it("mountChroniclePanel writes the panel into a container and tolerates null", () => {
    const world = createWorld(1234);
    recordChronicle(world, birthOn(world, 4));
    const container = { innerHTML: "" };
    mountChroniclePanel(world, container);
    expect(container.innerHTML).toContain("Chronicle");
    expect(container.innerHTML).toContain("Day 4");
    expect(() => mountChroniclePanel(world, null)).not.toThrow();
  });
});
