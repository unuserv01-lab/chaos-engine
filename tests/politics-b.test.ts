import { describe, expect, it } from "vitest";
import { createWorld } from "../src/world/generator/createWorld";
import { SeededRandom } from "../src/core/seed";
import {
  REBELLION_COOLDOWN_DAYS,
  REBELLION_INFLUENCE_LOSS,
  REBELLION_LEGITIMACY_THRESHOLD,
  REBELLION_RISK_WINDOW_DAYS,
  REBELLION_VICTOR_INFLUENCE_GAIN,
  TREATY_AID_DONOR_FLOOR,
  TREATY_AID_MAX,
  TREATY_AID_RECIPIENT_TARGET,
  deliverTreatyAid,
  deriveLegitimacy,
  resolveRebellions,
  simulatePolitics,
} from "../src/simulation/politics/politics";
import type { WorldEvent, WorldState } from "../src/core/types";

/**
 * Kill `deaths` NPCs of a village by starvation and empty its food stock.
 * Members are taken in world order (village_01 = indices 0..49).
 */
function collapseVillage(world: WorldState, villageIndex: 0 | 1, deaths: number): void {
  const villageId = world.villages[villageIndex].id;
  const members = world.npcs.filter((n) => n.villageId === villageId);
  for (let i = 0; i < deaths; i++) {
    members[i].alive = false;
    members[i].needs.hunger = 99;
  }
  world.villages[villageIndex].stock.food = 10;
}

/** Run one politics day: collect emitted, append them to the ledger, advance. */
function runDay(world: WorldState, seed: number): WorldEvent[] {
  const emitted: WorldEvent[] = [];
  simulatePolitics(world, new SeededRandom(seed), (e) => emitted.push(e));
  for (const e of emitted) world.events.push(e);
  world.day += 1;
  return emitted;
}

/** Make every faction_01 member love every faction_02 member (treaty fuel). */
function befriendFactions(world: WorldState, a: string, b: string): void {
  const aMembers = world.npcs.filter((n) => n.factionId === a && n.alive);
  const bMembers = world.npcs.filter((n) => n.factionId === b && n.alive);
  for (const x of aMembers) {
    for (const y of bMembers) {
      x.relationships[y.id] = 100;
    }
  }
}

describe("politics-b: rebellion", () => {
  it("no rebellion on the day the risk first fires (warning lags one day)", () => {
    const world = createWorld(1234);
    collapseVillage(world, 0, 21);
    world.factions[0].treasury = 200;
    expect(deriveLegitimacy(world, world.factions[0])).toBe(27);

    world.day = 1;
    const emitted = runDay(world, 7);
    expect(
      emitted.filter((e) => e.type === "REBELLION_RISK" && e.actorId === "faction_01"),
    ).toHaveLength(1);
    expect(emitted.filter((e) => e.type === "REBELLION")).toHaveLength(0);
  });

  it("rebellion fires the day after a recent risk: village defects, seats swap", () => {
    const world = createWorld(1234);
    collapseVillage(world, 0, 21);
    world.factions[0].treasury = 200;

    world.day = 1;
    runDay(world, 7);
    // Day 2: faction_01 legitimacy 27, risk from day 1 in the ledger.
    const emitted = runDay(world, 8);

    const rebellions = emitted.filter((e) => e.type === "REBELLION");
    expect(rebellions).toHaveLength(1);
    const rebellion = rebellions[0];
    expect(rebellion.actorId).toBe("faction_01");
    expect(rebellion.targetId).toBe("faction_02");
    expect(rebellion.locationId).toBe("village_01");
    // Day-2 loop moved influence 60 -> 57 -> 54. Treasury: 200 + 33 tax
    // (29 citizens x 1.125 sharing) - 29 relief, twice = 208 before the
    // rebellion halves it.
    expect(rebellion.data).toEqual({
      village: "village_01",
      fromFaction: "faction_01",
      toFaction: "faction_02",
      legitimacy: 27,
      defectors: 27,
      influenceBefore: 54,
      influenceAfter: 34,
      treasuryBefore: 208,
      treasuryAfter: 104,
    });
    expect(rebellion.consequences).toEqual([
      "village_seceded",
      "faction_weakened",
    ]);

    // Seats swapped: the rival now rules the conquered village.
    expect(world.factions[0].villageId).toBe("village_02");
    expect(world.factions[1].villageId).toBe("village_01");
    expect(world.factions[0].influence).toBe(34);
    expect(world.factions[0].treasury).toBe(104);
    // Day-2 loop: faction_02's treasury crossed 300 via tax (269 + 49),
    // so its influence target rose to 55 and it went 52 -> 55 in the loop,
    // then 55 -> 60 as the rebellion's victor.
    expect(world.factions[1].influence).toBe(60);

    // All 27 living faction_01 members defected; none remain.
    expect(
      world.npcs.filter((n) => n.alive && n.factionId === "faction_01"),
    ).toHaveLength(0);
    expect(
      world.npcs.filter(
        (n) => n.alive && n.factionId === "faction_02" && n.villageId === "village_01",
      ),
    ).toHaveLength(27);
    // The minority faction in the village is untouched.
    expect(
      world.npcs.filter((n) => n.alive && n.factionId === "faction_03"),
    ).toHaveLength(2);

    // Influence-change events for both sides, rebellion-driven.
    const influenceEvents = emitted.filter(
      (e) => e.type === "FACTION_INFLUENCE_CHANGED",
    );
    expect(
      influenceEvents.filter((e) => e.actorId === "faction_01"),
    ).toHaveLength(1);
    expect(influenceEvents[0].data).toEqual({
      before: 54,
      after: 34,
      cause: "rebellion",
    });
    expect(
      influenceEvents.filter((e) => e.actorId === "faction_02"),
    ).toHaveLength(1);
    expect(influenceEvents[1].data).toEqual({
      before: 55,
      after: 60,
      cause: "rebellion_victory",
    });
  });

  it("no rebellion when legitimacy is at/above the threshold despite a recent risk", () => {
    const world = createWorld(1234);
    collapseVillage(world, 0, 19);
    world.factions[0].treasury = 20;
    expect(deriveLegitimacy(world, world.factions[0])).toBe(33);
    expect(deriveLegitimacy(world, world.factions[0])).toBeGreaterThanOrEqual(
      REBELLION_LEGITIMACY_THRESHOLD,
    );

    world.day = 1;
    const day1 = runDay(world, 7);
    expect(
      day1.filter((e) => e.type === "REBELLION_RISK" && e.actorId === "faction_01"),
    ).toHaveLength(1);

    const allEmitted: WorldEvent[] = [...day1];
    for (let day = 2; day <= 12; day++) {
      allEmitted.push(...runDay(world, 7 + day));
    }
    expect(allEmitted.filter((e) => e.type === "REBELLION")).toHaveLength(0);
  });

  it("one rebellion per day and a 30-day cooldown per faction", () => {
    const world = createWorld(1234);
    collapseVillage(world, 0, 21);
    collapseVillage(world, 1, 21);
    world.factions[0].treasury = 200;
    world.factions[1].treasury = 200;
    // Both villages stay collapsed, so legitimacy stays 27 for whoever
    // rules either village; only the cooldown can stop a repeat rebellion.
    world.day = 1;
    const allEmitted: WorldEvent[] = [];
    allEmitted.push(...runDay(world, 7));
    expect(allEmitted.filter((e) => e.type === "REBELLION")).toHaveLength(0);

    // Days 2..32: exactly one rebellion for faction_01 (on day 2).
    for (let day = 2; day <= 32; day++) {
      allEmitted.push(...runDay(world, 7 + day));
    }
    const faction01Rebellions = allEmitted.filter(
      (e) => e.type === "REBELLION" && e.actorId === "faction_01",
    );
    expect(faction01Rebellions).toHaveLength(1);
    expect(faction01Rebellions[0].day).toBe(2);

    // Day 33 = 31 days after the day-2 rebellion: the cooldown has expired.
    const day33 = runDay(world, 7 + 33);
    const second = day33.filter(
      (e) => e.type === "REBELLION" && e.actorId === "faction_01",
    );
    expect(second).toHaveLength(1);
    expect(second[0].day).toBe(33);
    expect(REBELLION_COOLDOWN_DAYS).toBe(30);
    expect(REBELLION_RISK_WINDOW_DAYS).toBe(30);
  });

  it("resolveRebellions is a no-op without a prior-day risk in the ledger", () => {
    const world = createWorld(1234);
    collapseVillage(world, 0, 21);
    world.factions[0].treasury = 200;
    world.day = 2;
    const emitted: WorldEvent[] = [];
    resolveRebellions(world, (e) => emitted.push(e));
    expect(emitted).toHaveLength(0);
    expect(world.factions[0].villageId).toBe("village_01");
  });

  it("resolveRebellions fires directly when a risk is already recorded", () => {
    const world = createWorld(1234);
    collapseVillage(world, 0, 21);
    world.factions[0].treasury = 200;
    world.day = 2;
    world.events.push({
      id: "event_000001",
      day: 1,
      type: "REBELLION_RISK",
      actorId: "faction_01",
      locationId: "village_01",
      data: { risk: 73, legitimacy: 27 },
      consequences: [],
    });
    const emitted: WorldEvent[] = [];
    resolveRebellions(world, (e) => emitted.push(e));
    const rebellion = emitted.find((e) => e.type === "REBELLION");
    expect(rebellion).toBeDefined();
    // No politics loop ran, so influence/treasury are still at creation values.
    expect(rebellion?.data).toEqual({
      village: "village_01",
      fromFaction: "faction_01",
      toFaction: "faction_02",
      legitimacy: 27,
      defectors: 27,
      influenceBefore: 60,
      influenceAfter: 60 - REBELLION_INFLUENCE_LOSS,
      treasuryBefore: 200,
      treasuryAfter: 100,
    });
    expect(world.factions[1].influence).toBe(55 + REBELLION_VICTOR_INFLUENCE_GAIN);
  });
});

describe("politics-b: treaty aid", () => {
  it("allied surplus village feeds a starving ally, up to the caps", () => {
    const world = createWorld(1234);
    befriendFactions(world, "faction_01", "faction_02");
    world.villages[0].stock.food = 200;
    world.villages[1].stock.food = 10;

    world.day = 1;
    const day1 = runDay(world, 7);
    expect(
      day1.filter((e) => e.type === "TREATY_SIGNED"),
    ).toHaveLength(1);
    // The treaty is only in the ledger from day 2, so no aid on day 1.
    expect(day1.filter((e) => e.type === "HELP")).toHaveLength(0);

    const day2 = runDay(world, 8);
    const aids = day2.filter(
      (e) => e.type === "HELP" && e.data["treatyAid"] === true,
    );
    expect(aids).toHaveLength(1);
    expect(aids[0].actorId).toBe("faction_01");
    expect(aids[0].targetId).toBe("faction_02");
    expect(aids[0].locationId).toBe("village_02");
    expect(aids[0].data).toEqual({
      resource: "food",
      amount: 20,
      treatyAid: true,
    });
    expect(aids[0].consequences).toEqual(["treaty_aid", "famine_eased"]);
    // Donor kept its floor (200 - 20 = 180); recipient lifted to 30.
    expect(world.villages[0].stock.food).toBe(180);
    expect(world.villages[1].stock.food).toBe(30);

    // Day 3: the recipient is at 30, no longer starving — aid stops.
    const day3 = runDay(world, 9);
    expect(
      day3.filter((e) => e.type === "HELP" && e.data["treatyAid"] === true),
    ).toHaveLength(0);
    expect(world.villages[0].stock.food).toBe(180);
    expect(world.villages[1].stock.food).toBe(30);
  });

  it("no aid without a treaty, when both starve, or when the donor is at its floor", () => {
    // (a) No treaty: famine alone moves nothing.
    const noTreaty = createWorld(1234);
    noTreaty.villages[0].stock.food = 200;
    noTreaty.villages[1].stock.food = 10;
    noTreaty.day = 1;
    runDay(noTreaty, 7);
    expect(noTreaty.villages[0].stock.food).toBe(200);
    expect(noTreaty.villages[1].stock.food).toBe(10);

    // (b) Treaty, but both villages starve: no donor exists.
    const bothStarving = createWorld(1234);
    befriendFactions(bothStarving, "faction_01", "faction_02");
    bothStarving.villages[0].stock.food = 10;
    bothStarving.villages[1].stock.food = 10;
    bothStarving.day = 1;
    runDay(bothStarving, 7);
    const day2b = runDay(bothStarving, 8);
    expect(
      day2b.filter((e) => e.type === "HELP" && e.data["treatyAid"] === true),
    ).toHaveLength(0);
    expect(bothStarving.villages[0].stock.food).toBe(10);
    expect(bothStarving.villages[1].stock.food).toBe(10);

    // (c) Donor exactly at its floor: amount is 0, no event, no movement.
    const atFloor = createWorld(1234);
    befriendFactions(atFloor, "faction_01", "faction_02");
    atFloor.villages[0].stock.food = TREATY_AID_DONOR_FLOOR;
    atFloor.villages[1].stock.food = 10;
    atFloor.day = 1;
    runDay(atFloor, 7);
    const day2c = runDay(atFloor, 8);
    expect(
      day2c.filter((e) => e.type === "HELP" && e.data["treatyAid"] === true),
    ).toHaveLength(0);
    expect(atFloor.villages[0].stock.food).toBe(TREATY_AID_DONOR_FLOOR);
    expect(atFloor.villages[1].stock.food).toBe(10);

    // (d) Donor just above the floor: only the surplus above the floor moves.
    const justAbove = createWorld(1234);
    befriendFactions(justAbove, "faction_01", "faction_02");
    justAbove.villages[0].stock.food = TREATY_AID_DONOR_FLOOR + 5;
    justAbove.villages[1].stock.food = 10;
    justAbove.day = 1;
    runDay(justAbove, 7);
    const day2d = runDay(justAbove, 8);
    const aids = day2d.filter(
      (e) => e.type === "HELP" && e.data["treatyAid"] === true,
    );
    expect(aids).toHaveLength(1);
    expect(aids[0].data["amount"]).toBe(5);
    expect(justAbove.villages[0].stock.food).toBe(TREATY_AID_DONOR_FLOOR);
    expect(justAbove.villages[1].stock.food).toBe(15);
    expect(TREATY_AID_MAX).toBe(20);
    expect(TREATY_AID_RECIPIENT_TARGET).toBe(30);
  });

  it("allied factions sharing one village do not aid each other", () => {
    const world = createWorld(1234);
    // faction_01 and faction_03 both rule village_01. Force their treaty:
    // max attitude (+50) - small influence gap - same-village penalty (-15)
    // + both treasuries over 150 (+10) clears the 40-point allied bar.
    world.factions[2].influence = 55;
    world.factions[2].treasury = 200;
    befriendFactions(world, "faction_01", "faction_03");
    world.villages[0].stock.food = 200;
    world.day = 1;
    const day1 = runDay(world, 7);
    expect(
      day1.filter(
        (e) =>
          e.type === "TREATY_SIGNED" &&
          e.actorId === "faction_01" &&
          e.targetId === "faction_03",
      ),
    ).toHaveLength(1);

    // Now the shared village starves while the other village is rich:
    // the (01,03) pair must be skipped, and no other pair is allied.
    world.villages[0].stock.food = 10;
    world.villages[1].stock.food = 500;
    const day2 = runDay(world, 8);
    expect(
      day2.filter((e) => e.type === "HELP" && e.data["treatyAid"] === true),
    ).toHaveLength(0);
    expect(world.villages[0].stock.food).toBe(10);
  });

  it("deliverTreatyAid works directly from a recorded treaty", () => {
    const world = createWorld(1234);
    world.events.push({
      id: "event_000001",
      day: 1,
      type: "TREATY_SIGNED",
      actorId: "faction_01",
      targetId: "faction_02",
      data: { kind: "allied", score: 55 },
      consequences: [],
    });
    world.villages[0].stock.food = 200;
    world.villages[1].stock.food = 10;
    world.day = 2;
    const emitted: WorldEvent[] = [];
    deliverTreatyAid(world, (e) => emitted.push(e));
    expect(emitted).toHaveLength(1);
    expect(emitted[0].type).toBe("HELP");
    expect(world.villages[0].stock.food).toBe(180);
    expect(world.villages[1].stock.food).toBe(30);
  });
});

describe("politics-b: determinism", () => {
  it("collapsed world evolves identically across two runs", () => {
    // Collapse only — no treaty here: a treaty would let the ally's aid
    // lift the village out of famine and save the regime (see the aid
    // tests), which would mask the rebellion path this test pins.
    const build = (): { world: WorldState; emitted: WorldEvent[] } => {
      const world = createWorld(99);
      collapseVillage(world, 0, 21);
      world.factions[0].treasury = 200;
      world.day = 1;
      const emitted: WorldEvent[] = [];
      for (let day = 0; day < 5; day++) {
        emitted.push(...runDay(world, 7 + day));
      }
      return { world, emitted };
    };
    const a = build();
    const b = build();
    expect(a.world).toEqual(b.world);
    expect(a.emitted).toEqual(b.emitted);
    // Sanity: the run actually exercised the rebellion path — and the
    // cascade it causes in a collapsed world: faction_01 rebels day 2,
    // faction_03 (same ruined village) day 3, faction_02 (which inherited
    // the ruined village in the day-2 seat swap) day 4; one per day.
    const rebellions = a.emitted.filter((e) => e.type === "REBELLION");
    expect(rebellions).toHaveLength(3);
    expect(rebellions.map((e) => e.day)).toEqual([2, 3, 4]);
    expect(rebellions.map((e) => e.actorId)).toEqual([
      "faction_01",
      "faction_03",
      "faction_02",
    ]);
    expect(
      a.emitted.filter((e) => e.type === "HELP" && e.data["treatyAid"] === true),
    ).toHaveLength(0);
  });

  it("treaty aid is deterministic across two runs", () => {
    const build = (): { world: WorldState; emitted: WorldEvent[] } => {
      const world = createWorld(99);
      befriendFactions(world, "faction_01", "faction_02");
      world.villages[0].stock.food = 200;
      world.villages[1].stock.food = 10;
      world.day = 1;
      const emitted: WorldEvent[] = [];
      for (let day = 0; day < 3; day++) {
        emitted.push(...runDay(world, 7 + day));
      }
      return { world, emitted };
    };
    const a = build();
    const b = build();
    expect(a.world).toEqual(b.world);
    expect(a.emitted).toEqual(b.emitted);
    expect(
      a.emitted.filter((e) => e.type === "HELP" && e.data["treatyAid"] === true),
    ).toHaveLength(1);
  });
});
