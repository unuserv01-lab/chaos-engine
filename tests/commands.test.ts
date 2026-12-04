import { describe, expect, it } from "vitest";
import { createWorld } from "../src/world/generator/createWorld";
import { BLESS_CURSE_COOLDOWN_DAYS, executeCommand, validateCommand } from "../src/simulation/commands/commands";
import type { WorldCommand } from "../src/simulation/contracts";
import type { WorldState } from "../src/core/types";

function snapshot(world: WorldState): string {
  return JSON.stringify({
    seed: world.seed,
    day: world.day,
    villages: world.villages.map((v) => ({ id: v.id, stock: v.stock })),
    events: world.events,
    nextEventNumber: world.nextEventNumber,
    npcCount: world.npcs.length,
  });
}

function cmd(type: string, payload: Record<string, string | number | boolean>, actorId?: string): WorldCommand {
  return actorId === undefined ? { type, payload } : { type, payload, actorId };
}

function villageById(world: WorldState, id: string) {
  const village = world.villages.find((v) => v.id === id);
  if (!village) {
    throw new Error(`village ${id} not found`);
  }
  return village;
}

describe("valid commands", () => {
  it("GRANT_FOOD applies and records an event", () => {
    const world = createWorld(731942);
    const result = executeCommand(world, cmd("GRANT_FOOD", { targetId: "village_01", amount: 40 }));

    expect(result.accepted).toBe(true);
    expect(villageById(world, "village_01").stock.food).toBe(200);
    expect(result.events).toHaveLength(1);
    expect(world.events).toHaveLength(1);

    const event = result.events[0];
    expect(event.type).toBe("OBSERVER_INTERVENTION");
    expect(event.id).toBe("event_000001");
    expect(event.day).toBe(1);
    expect(event.data).toEqual({
      commandType: "GRANT_FOOD",
      targetId: "village_01",
      amount: 40,
      foodBefore: 160,
      foodAfter: 200,
    });
    expect(event.consequences).toEqual(["food_granted", "neighbours_notice_the_favour"]);
  });

  it("GRANT_FOOD clamps at the food cap", () => {
    const world = createWorld(731942);
    villageById(world, "village_01").stock.food = 290;

    const result = executeCommand(world, cmd("GRANT_FOOD", { targetId: "village_01", amount: 100 }));

    expect(result.accepted).toBe(true);
    expect(villageById(world, "village_01").stock.food).toBe(300);
    expect(result.events[0].data.foodAfter).toBe(300);
  });

  it("GRANT_GOLD applies and records an event", () => {
    const world = createWorld(731942);
    const result = executeCommand(world, cmd("GRANT_GOLD", { targetId: "village_01", amount: 30 }));

    expect(result.accepted).toBe(true);
    expect(villageById(world, "village_01").stock.gold).toBe(120);
    expect(result.events).toHaveLength(1);
    expect(result.events[0].consequences).toEqual(["gold_granted", "neighbours_notice_the_favour"]);
    expect(result.events[0].data.goldBefore).toBe(90);
    expect(result.events[0].data.goldAfter).toBe(120);
  });

  it("GRANT_GOLD clamps at the gold cap", () => {
    const world = createWorld(731942);
    villageById(world, "village_01").stock.gold = 290;

    const result = executeCommand(world, cmd("GRANT_GOLD", { targetId: "village_01", amount: 50 }));

    expect(result.accepted).toBe(true);
    expect(villageById(world, "village_01").stock.gold).toBe(300);
  });

  it("BLESS_VILLAGE raises food and water and records an event", () => {
    const world = createWorld(731942);
    const result = executeCommand(world, cmd("BLESS_VILLAGE", { targetId: "village_01" }));

    expect(result.accepted).toBe(true);
    const village = villageById(world, "village_01");
    expect(village.stock.food).toBe(180);
    expect(village.stock.water).toBe(200);
    expect(result.events).toHaveLength(1);
    expect(result.events[0].consequences).toEqual(["village_blessed", "harvest_improves"]);
    expect(result.events[0].data.foodBefore).toBe(160);
    expect(result.events[0].data.foodAfter).toBe(180);
    expect(result.events[0].data.waterBefore).toBe(180);
    expect(result.events[0].data.waterAfter).toBe(200);
  });

  it("BLESS_VILLAGE clamps food and water at the cap", () => {
    const world = createWorld(731942);
    const village = villageById(world, "village_01");
    village.stock.food = 295;
    village.stock.water = 295;

    const result = executeCommand(world, cmd("BLESS_VILLAGE", { targetId: "village_01" }));

    expect(result.accepted).toBe(true);
    expect(village.stock.food).toBe(300);
    expect(village.stock.water).toBe(300);
  });

  it("CURSE_VILLAGE lowers food and emits intervention plus rebellion risk", () => {
    const world = createWorld(731942);
    const result = executeCommand(world, cmd("CURSE_VILLAGE", { targetId: "village_01" }));

    expect(result.accepted).toBe(true);
    expect(villageById(world, "village_01").stock.food).toBe(140);
    expect(result.events).toHaveLength(2);

    const [intervention, rebellion] = result.events;
    expect(intervention.type).toBe("OBSERVER_INTERVENTION");
    expect(intervention.consequences).toEqual(["village_cursed", "fear_spreads"]);
    expect(intervention.data.foodBefore).toBe(160);
    expect(intervention.data.foodAfter).toBe(140);

    expect(rebellion.type).toBe("REBELLION_RISK");
    expect(rebellion.locationId).toBe("village_01");
    expect(rebellion.data).toEqual({
      commandType: "CURSE_VILLAGE",
      targetId: "village_01",
      foodLost: 20,
    });
    expect(rebellion.consequences).toEqual(["fear_spreads"]);

    expect(world.events).toHaveLength(2);
    expect(intervention.id).toBe("event_000001");
    expect(rebellion.id).toBe("event_000002");
    expect(world.nextEventNumber).toBe(3);
  });

  it("CURSE_VILLAGE floors food at zero", () => {
    const world = createWorld(731942);
    villageById(world, "village_01").stock.food = 10;

    const result = executeCommand(world, cmd("CURSE_VILLAGE", { targetId: "village_01" }));

    expect(result.accepted).toBe(true);
    expect(villageById(world, "village_01").stock.food).toBe(0);
  });

  it("SPAWN_RESOURCE adds stock and records an event", () => {
    const world = createWorld(731942);
    const result = executeCommand(world, cmd("SPAWN_RESOURCE", { targetId: "village_01", resource: "wood", amount: 15 }));

    expect(result.accepted).toBe(true);
    expect(villageById(world, "village_01").stock.wood).toBe(115);
    expect(result.events).toHaveLength(1);
    expect(result.events[0].data).toEqual({
      commandType: "SPAWN_RESOURCE",
      targetId: "village_01",
      resource: "wood",
      amount: 15,
      stockBefore: 100,
      stockAfter: 115,
    });
    expect(result.events[0].consequences).toEqual(["resource_appeared"]);

    const second = executeCommand(world, cmd("SPAWN_RESOURCE", { targetId: "village_01", resource: "medicine", amount: 5 }));
    expect(second.accepted).toBe(true);
    expect(villageById(world, "village_01").stock.medicine).toBe(17);
  });

  it("SPAWN_RESOURCE clamps at the cap", () => {
    const world = createWorld(731942);
    villageById(world, "village_01").stock.iron = 295;

    const result = executeCommand(world, cmd("SPAWN_RESOURCE", { targetId: "village_01", resource: "iron", amount: 30 }));

    expect(result.accepted).toBe(true);
    expect(villageById(world, "village_01").stock.iron).toBe(300);
  });

  it("records the actorId on the event", () => {
    const world = createWorld(731942);
    const result = executeCommand(world, cmd("GRANT_FOOD", { targetId: "village_01", amount: 10 }, "observer_01"));

    expect(result.accepted).toBe(true);
    expect(result.events[0].actorId).toBe("observer_01");
  });

  it("never touches the seed or the NPCs", () => {
    const world = createWorld(731942);
    const npcsBefore = JSON.stringify(world.npcs);

    executeCommand(world, cmd("GRANT_FOOD", { targetId: "village_01", amount: 10 }));
    executeCommand(world, cmd("GRANT_GOLD", { targetId: "village_01", amount: 10 }));
    executeCommand(world, cmd("BLESS_VILLAGE", { targetId: "village_02" }));
    executeCommand(world, cmd("CURSE_VILLAGE", { targetId: "village_02" }));
    executeCommand(world, cmd("SPAWN_RESOURCE", { targetId: "village_01", resource: "stone", amount: 10 }));

    expect(world.seed).toBe(731942);
    expect(JSON.stringify(world.npcs)).toBe(npcsBefore);
    expect(world.npcs).toHaveLength(100);
  });

  it("validateCommand does not mutate the world", () => {
    const world = createWorld(731942);
    const before = snapshot(world);

    validateCommand(world, cmd("GRANT_FOOD", { targetId: "village_01", amount: 10 }));
    validateCommand(world, cmd("GRANT_FOOD", { targetId: "village_01", amount: 10 }));

    expect(snapshot(world)).toBe(before);
  });
});

describe("invalid commands are rejected with zero state change", () => {
  function expectRejected(world: WorldState, command: WorldCommand, reasonSubstring?: string) {
    const before = snapshot(world);
    const result = executeCommand(world, command);

    expect(result.accepted).toBe(false);
    expect(typeof result.reason).toBe("string");
    expect((result.reason ?? "").length).toBeGreaterThan(0);
    if (reasonSubstring !== undefined) {
      expect(result.reason).toContain(reasonSubstring);
    }
    expect(result.events).toEqual([]);
    expect(snapshot(world)).toBe(before);
  }

  it("rejects an unknown command type", () => {
    const world = createWorld(731942);
    expectRejected(world, cmd("FLY_VILLAGE", { targetId: "village_01" }), "unknown command");
  });

  it("rejects an unknown village", () => {
    const world = createWorld(731942);
    expectRejected(world, cmd("GRANT_FOOD", { targetId: "village_99", amount: 10 }), "unknown village");
  });

  it("rejects a missing targetId", () => {
    const world = createWorld(731942);
    expectRejected(world, cmd("GRANT_FOOD", { amount: 10 }), "unknown village");
  });

  it("rejects invalid GRANT_FOOD amounts", () => {
    const world = createWorld(731942);
    expectRejected(world, cmd("GRANT_FOOD", { targetId: "village_01", amount: 0 }));
    expectRejected(world, cmd("GRANT_FOOD", { targetId: "village_01", amount: 101 }));
    expectRejected(world, cmd("GRANT_FOOD", { targetId: "village_01", amount: -5 }));
    expectRejected(world, cmd("GRANT_FOOD", { targetId: "village_01", amount: 2.5 }));
    expectRejected(world, cmd("GRANT_FOOD", { targetId: "village_01", amount: "40" }));
  });

  it("rejects invalid GRANT_GOLD amounts", () => {
    const world = createWorld(731942);
    expectRejected(world, cmd("GRANT_GOLD", { targetId: "village_01", amount: 0 }));
    expectRejected(world, cmd("GRANT_GOLD", { targetId: "village_01", amount: 51 }));
  });

  it("rejects invalid SPAWN_RESOURCE arguments", () => {
    const world = createWorld(731942);
    expectRejected(world, cmd("SPAWN_RESOURCE", { targetId: "village_01", resource: "diamond", amount: 10 }), "unknown resource");
    expectRejected(world, cmd("SPAWN_RESOURCE", { targetId: "village_01", resource: "wood", amount: 31 }));
    expectRejected(world, cmd("SPAWN_RESOURCE", { targetId: "village_01", resource: "wood", amount: 0 }));
  });

  it("enforces the BLESS_VILLAGE cooldown", () => {
    const world = createWorld(731942);
    const first = executeCommand(world, cmd("BLESS_VILLAGE", { targetId: "village_01" }));
    expect(first.accepted).toBe(true);

    const sameDay = executeCommand(world, cmd("BLESS_VILLAGE", { targetId: "village_01" }));
    expect(sameDay.accepted).toBe(false);

    world.day = BLESS_CURSE_COOLDOWN_DAYS;
    const atTen = executeCommand(world, cmd("BLESS_VILLAGE", { targetId: "village_01" }));
    expect(atTen.accepted).toBe(false);

    world.day = BLESS_CURSE_COOLDOWN_DAYS + 1;
    const atEleven = executeCommand(world, cmd("BLESS_VILLAGE", { targetId: "village_01" }));
    expect(atEleven.accepted).toBe(true);
  });

  it("enforces the CURSE_VILLAGE cooldown", () => {
    const world = createWorld(731942);
    const first = executeCommand(world, cmd("CURSE_VILLAGE", { targetId: "village_01" }));
    expect(first.accepted).toBe(true);

    world.day = 5;
    const atFive = executeCommand(world, cmd("CURSE_VILLAGE", { targetId: "village_01" }));
    expect(atFive.accepted).toBe(false);

    world.day = BLESS_CURSE_COOLDOWN_DAYS + 1;
    const atEleven = executeCommand(world, cmd("CURSE_VILLAGE", { targetId: "village_01" }));
    expect(atEleven.accepted).toBe(true);
  });

  it("tracks cooldown per command type so bless and curse do not block each other", () => {
    const world = createWorld(731942);

    const bless = executeCommand(world, cmd("BLESS_VILLAGE", { targetId: "village_01" }));
    expect(bless.accepted).toBe(true);

    const curse = executeCommand(world, cmd("CURSE_VILLAGE", { targetId: "village_01" }));
    expect(curse.accepted).toBe(true);
  });

  it("does not consume an event id when a command is rejected", () => {
    const world = createWorld(731942);

    const rejected = executeCommand(world, cmd("GRANT_FOOD", { targetId: "village_01", amount: 0 }));
    expect(rejected.accepted).toBe(false);
    expect(world.nextEventNumber).toBe(1);

    const accepted = executeCommand(world, cmd("GRANT_FOOD", { targetId: "village_01", amount: 10 }));
    expect(accepted.accepted).toBe(true);
    expect(accepted.events[0].id).toBe("event_000001");
  });
});

describe("determinism", () => {
  it("produces identical results for the same seed and command sequence", () => {
    const worldA = createWorld(731942);
    const worldB = createWorld(731942);

    const sequence: WorldCommand[] = [
      cmd("GRANT_FOOD", { targetId: "village_01", amount: 40 }),
      cmd("BLESS_VILLAGE", { targetId: "village_02" }),
      cmd("CURSE_VILLAGE", { targetId: "village_01" }),
      cmd("SPAWN_RESOURCE", { targetId: "village_02", resource: "iron", amount: 10 }),
    ];

    const resultsA = sequence.map((command) => executeCommand(worldA, command));
    const resultsB = sequence.map((command) => executeCommand(worldB, command));

    expect(JSON.stringify(worldA.events)).toBe(JSON.stringify(worldB.events));
    expect(JSON.stringify(worldA.villages.map((v) => v.stock))).toBe(
      JSON.stringify(worldB.villages.map((v) => v.stock)),
    );
    expect(worldA.nextEventNumber).toBe(worldB.nextEventNumber);

    for (const result of [...resultsA, ...resultsB]) {
      expect(result.accepted).toBe(true);
    }
  });
});
