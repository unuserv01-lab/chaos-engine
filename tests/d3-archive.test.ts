import { describe, it, expect } from "vitest";
import {
  archiveOverflow,
  archivedEventsInRange,
  allEventsInRange,
  archiveChecksum,
  verifyArchive,
  validateArchive,
  emptyArchive,
  LIVE_EVENT_CAP,
  ARCHIVE_EVENT_CAP,
  type EventArchive,
} from "../src/persistence/archive";
import { formatEventLine } from "../src/interface/format";
import { createWorld } from "../src/world/generator/createWorld";
import type { WorldEvent, WorldState } from "../src/core/types";

function makeEvent(id: string, day: number, type = "TRADE"): WorldEvent {
  return { id, day, type, data: {}, consequences: [] };
}

function makeEvents(count: number, startDay = 1): WorldEvent[] {
  const events: WorldEvent[] = [];
  for (let i = 0; i < count; i++) {
    events.push(makeEvent(`event_${String(i + 1).padStart(6, "0")}`, startDay + i));
  }
  return events;
}

describe("archiveOverflow", () => {
  it("moves exactly the overflow, keeps the last 5000, preserves order", () => {
    expect(LIVE_EVENT_CAP).toBe(5000);
    const events = makeEvents(5003);
    const originalArchive = emptyArchive();
    const { kept, archive } = archiveOverflow(events, originalArchive);
    expect(kept.length).toBe(5000);
    expect(archive.events.length).toBe(3);
    expect(kept[0].id).toBe(events[3].id);
    expect(archive.events[0].id).toBe(events[0].id);
    expect(archive.droppedCount).toBe(0);
    // Inputs are not mutated.
    expect(events.length).toBe(5003);
    expect(originalArchive.events.length).toBe(0);
  });

  it("no-op below cap", () => {
    const events = makeEvents(100);
    const result = archiveOverflow(events, emptyArchive());
    expect(result.kept.length).toBe(100);
    expect(result.archive.events.length).toBe(0);

    // Regression: live between cap/2 and cap — a naive slice(overflowCount)
    // with a negative overflowCount would truncate kept.
    const events4000 = makeEvents(4000);
    const result4000 = archiveOverflow(events4000, emptyArchive());
    expect(result4000.kept.length).toBe(4000);
    expect(result4000.archive.events.length).toBe(0);
  });

  it("custom cap", () => {
    const events = makeEvents(15);
    const result = archiveOverflow(events, emptyArchive(), 10);
    expect(result.kept.length).toBe(10);
    expect(result.archive.events.length).toBe(5);
  });

  it("cap 0 archives everything", () => {
    const events = makeEvents(3);
    const result = archiveOverflow(events, emptyArchive(), 0);
    expect(result.kept.length).toBe(0);
    expect(result.archive.events.length).toBe(3);
  });
});

describe("archive cap 20000", () => {
  it("drops oldest when archive would exceed cap", () => {
    expect(ARCHIVE_EVENT_CAP).toBe(20000);
    const archive: EventArchive = { events: makeEvents(19999), droppedCount: 0 };
    // 5005 live events overflow by 5 into a 19999-event archive:
    // 19999 + 5 = 20004, so the 4 oldest archive events drop.
    const incoming = makeEvents(5005, 20000);
    const result = archiveOverflow(incoming, archive);
    expect(result.archive.events.length).toBe(20000);
    expect(result.archive.droppedCount).toBe(4);
    expect(result.archive.events[0].id).toBe("event_000005");
  });
});

describe("checksum/verify", () => {
  it("checksum of emptyArchive is a stable 8-hex string", () => {
    const checksum = archiveChecksum(emptyArchive());
    expect(checksum).toMatch(/^[0-9a-f]{8}$/);
    expect(archiveChecksum(emptyArchive())).toBe(checksum);
  });

  it("verifyArchive passes for the true checksum", () => {
    const archive: EventArchive = { events: makeEvents(5), droppedCount: 0 };
    expect(verifyArchive(archive, archiveChecksum(archive))).toBe(true);
  });

  it("changing one event's day changes the checksum and verify fails for the old checksum", () => {
    const archive: EventArchive = { events: makeEvents(5), droppedCount: 0 };
    const originalChecksum = archiveChecksum(archive);
    archive.events[2] = { ...archive.events[2], day: 999 };
    expect(archiveChecksum(archive)).not.toBe(originalChecksum);
    expect(verifyArchive(archive, originalChecksum)).toBe(false);
  });

  it("verifyArchive fails for a wrong string", () => {
    const archive: EventArchive = { events: makeEvents(3), droppedCount: 0 };
    expect(verifyArchive(archive, "deadbeef")).toBe(false);
  });
});

describe("range queries", () => {
  it("archivedEventsInRange returns matching days", () => {
    const archive: EventArchive = { events: makeEvents(10, 1), droppedCount: 0 };
    const result = archivedEventsInRange(archive, 3, 5);
    expect(result.map((e) => e.day)).toEqual([3, 4, 5]);
  });

  it("allEventsInRange returns ascending days across archive and live", () => {
    const archive: EventArchive = { events: makeEvents(10, 1), droppedCount: 0 };
    const live = makeEvents(10, 11);
    const result = allEventsInRange(live, archive, 3, 15);
    expect(result.length).toBe(13);
    expect(result.map((e) => e.day)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  });

  it("inverted range returns empty", () => {
    const archive: EventArchive = { events: makeEvents(10, 1), droppedCount: 0 };
    const live = makeEvents(10, 11);
    expect(allEventsInRange(live, archive, 15, 3)).toEqual([]);
    expect(archivedEventsInRange(archive, 15, 3)).toEqual([]);
  });
});

describe("validateArchive", () => {
  it("valid archive passes and returns an object equal to the input", () => {
    const archive: EventArchive = { events: makeEvents(3), droppedCount: 0 };
    const result = validateArchive(archive);
    expect(result).not.toBeNull();
    expect(result).toEqual(archive);
  });

  it("event with day 0 -> null", () => {
    const archive = { events: [makeEvent("event_000001", 0)], droppedCount: 0 };
    expect(validateArchive(archive)).toBeNull();
  });

  it("event with data value NaN -> null", () => {
    const archive = {
      events: [
        {
          id: "event_000001",
          day: 1,
          type: "TRADE",
          data: { value: Number.NaN },
          consequences: [],
        },
      ],
      droppedCount: 0,
    };
    expect(validateArchive(archive)).toBeNull();
  });

  it("event missing consequences -> null", () => {
    const archive = {
      events: [{ id: "event_000001", day: 1, type: "TRADE", data: {} }],
      droppedCount: 0,
    };
    expect(validateArchive(archive)).toBeNull();
  });

  it("droppedCount -1 -> null", () => {
    const archive = { events: makeEvents(1), droppedCount: -1 };
    expect(validateArchive(archive)).toBeNull();
  });

  it("null input -> null", () => {
    expect(validateArchive(null)).toBeNull();
  });

  it("string input -> null", () => {
    expect(validateArchive("nope")).toBeNull();
  });

  it("array input -> null", () => {
    expect(validateArchive([])).toBeNull();
  });
});

describe("JSON round-trip", () => {
  it("survives serialization and preserves checksum", () => {
    const archive: EventArchive = { events: makeEvents(5), droppedCount: 2 };
    const checksum = archiveChecksum(archive);
    const roundTripped: unknown = JSON.parse(JSON.stringify(archive));
    const validated = validateArchive(roundTripped);
    expect(validated).not.toBeNull();
    expect(validated).toEqual(archive);
    if (validated !== null) {
      expect(archiveChecksum(validated)).toBe(checksum);
    }
  });
});

describe("RAID formatEventLine", () => {
  const world: WorldState = createWorld(1234);

  it("formats a RAID event with the faction name, not Unknown", () => {
    const factionId = world.factions[0].id;
    const event: WorldEvent = {
      id: "event_000001",
      day: 10,
      type: "RAID",
      actorId: factionId,
      locationId: "village_01",
      data: {
        attackerFactionId: factionId,
        defenderVillageId: "village_02",
        deaths: 1,
        loot: 5,
      },
      consequences: ["raid"],
    };
    const line = formatEventLine(event, world);
    expect(line).toContain(world.factions[0].name);
    expect(line).not.toContain("Unknown");
  });

  it("formats a normal NPC event unchanged in shape", () => {
    const npc = world.npcs[0];
    const event: WorldEvent = {
      id: "event_000002",
      day: 3,
      type: "NPC_DIED",
      actorId: npc.id,
      locationId: "village_01",
      data: { cause: "starvation" },
      consequences: [],
    };
    const line = formatEventLine(event, world);
    expect(line).toContain(npc.name);
    expect(line).toContain("Ashford");
  });
});
