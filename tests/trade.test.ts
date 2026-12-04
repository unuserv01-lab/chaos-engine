import { describe, it, expect } from "vitest";
import { createWorld } from "../src/world/generator/createWorld";
import { SeededRandom } from "../src/core/seed";
import {
  simulateTrade,
  assessTrade,
  tradingFaction,
  surplusThreshold,
  MAX_TRADE_PER_RESOURCE_PER_DAY,
} from "../src/simulation/economy/trade";
import { priceOf } from "../src/simulation/economy/pricing";
import type { Village, WorldEvent, WorldState } from "../src/core/types";

const SEED = 731942;

function findVillage(world: WorldState, id: string): Village {
  const v = world.villages.find((village) => village.id === id);
  if (!v) throw new Error(`village ${id} not found`);
  return v;
}

function runTrade(world: WorldState, rngSeed = 42): WorldEvent[] {
  const emitted: WorldEvent[] = [];
  simulateTrade(world, new SeededRandom(rngSeed), (e) => emitted.push(e));
  return emitted;
}

function totalTreasury(world: WorldState): number {
  return world.factions.reduce((sum, f) => sum + f.treasury, 0);
}

function factionTreasury(world: WorldState, id: string): number {
  const f = world.factions.find((faction) => faction.id === id);
  if (!f) throw new Error(`faction ${id} not found`);
  return f.treasury;
}

/** Default world, 50 living NPCs per village: food demand 25/day,
 * reference stock 125, shortage threshold 30; wood demand 7, reference
 * 35, threshold 14; stone demand 2, reference 10, threshold 5. */

describe("trade — surplus vs deficit", () => {
  it("transfers food from a surplus village to a deficit village", () => {
    const world = createWorld(SEED);
    const ashford = findVillage(world, "village_01");
    const mossreach = findVillage(world, "village_02");
    ashford.stock.food = 250; // surplus: 250 - 125 = 125
    mossreach.stock.food = 10; // deficit: 30 - 10 = 20

    const emitted = runTrade(world);

    // Only food trades: every other resource is surplus in both villages.
    expect(emitted).toHaveLength(1);
    const trade = emitted[0];
    expect(trade.type).toBe("TRADE");
    expect(trade.day).toBe(world.day);
    expect(trade.locationId).toBe("village_02");
    expect(trade.data["resource"]).toBe("food");
    // min(surplus 125, deficit 20, cap 10) = 10.
    expect(trade.data["amount"]).toBe(10);
    // Buyer's scarcity price: priceOf(food, 10, 50) = 2 x clamp(125/10, 4) = 8.
    expect(trade.data["price"]).toBe(priceOf("food", 10, 50));
    expect(trade.data["price"]).toBe(8);
    expect(trade.data["cost"]).toBe(80);
    expect(trade.data["from"]).toBe("village_01");
    expect(trade.data["to"]).toBe("village_02");
    expect(trade.data["buyerFaction"]).toBe("faction_02");
    expect(trade.data["sellerFaction"]).toBe("faction_01");
    expect(trade.id).toBe("event_000001");

    expect(ashford.stock.food).toBe(240);
    expect(mossreach.stock.food).toBe(20);
    // Buyer pays 80: Mossreach Guild 220 -> 140; seller gains 80.
    expect(factionTreasury(world, "faction_02")).toBe(140);
    expect(factionTreasury(world, "faction_01")).toBe(330);
    expect(totalTreasury(world)).toBe(550);
  });

  it("transfers at most 10 units of one resource per pair per day", () => {
    const world = createWorld(SEED);
    const ashford = findVillage(world, "village_01");
    const mossreach = findVillage(world, "village_02");
    ashford.stock.food = 300; // surplus 175
    mossreach.stock.food = 0; // deficit 30

    const emitted = runTrade(world);

    expect(emitted).toHaveLength(1);
    expect(emitted[0].data["amount"]).toBe(MAX_TRADE_PER_RESOURCE_PER_DAY);
    expect(emitted[0].data["amount"]).toBe(10);
    expect(emitted[0].data["price"]).toBe(8);
    expect(emitted[0].data["cost"]).toBe(80);
    expect(ashford.stock.food).toBe(290);
    expect(mossreach.stock.food).toBe(10);
  });

  it("trades in the other direction when the surplus is reversed", () => {
    const world = createWorld(SEED);
    const ashford = findVillage(world, "village_01");
    const mossreach = findVillage(world, "village_02");
    ashford.stock.food = 10; // deficit
    mossreach.stock.food = 250; // surplus

    const emitted = runTrade(world);

    expect(emitted).toHaveLength(1);
    expect(emitted[0].data["from"]).toBe("village_02");
    expect(emitted[0].data["to"]).toBe("village_01");
    expect(emitted[0].data["amount"]).toBe(10);
    expect(emitted[0].data["cost"]).toBe(80);
    expect(ashford.stock.food).toBe(20);
    expect(mossreach.stock.food).toBe(240);
    // Now Ashford buys: Ashen Compact 250 -> 170, Mossreach Guild 220 -> 300.
    expect(factionTreasury(world, "faction_01")).toBe(170);
    expect(factionTreasury(world, "faction_02")).toBe(300);
    expect(totalTreasury(world)).toBe(550);
  });

  it("does not trade when both villages are sufficient", () => {
    const world = createWorld(SEED);
    const beforeStocks = JSON.stringify(world.villages.map((v) => v.stock));
    const beforeTreasury = totalTreasury(world);

    const emitted = runTrade(world);

    expect(emitted).toHaveLength(0);
    expect(JSON.stringify(world.villages.map((v) => v.stock))).toBe(beforeStocks);
    expect(totalTreasury(world)).toBe(beforeTreasury);
  });
});

describe("trade — gold conservation and affordability", () => {
  it("conserves total treasury across many trades, limiting a trade to what the buyer can pay", () => {
    const world = createWorld(SEED);
    const ashford = findVillage(world, "village_01");
    const mossreach = findVillage(world, "village_02");
    // Seller: everything at the cap (surplus everywhere).
    for (const r of Object.keys(ashford.stock) as (keyof typeof ashford.stock)[]) {
      ashford.stock[r] = 300;
    }
    // Buyer: deficit in every tradable resource (gold stays sufficient).
    mossreach.stock.food = 5;
    mossreach.stock.wood = 5;
    mossreach.stock.stone = 2;
    mossreach.stock.iron = 5;
    mossreach.stock.water = 20;
    mossreach.stock.tools = 2;
    mossreach.stock.medicine = 2;

    const emitted = runTrade(world);

    // Buyer treasury is 220. Food 10 x 8 = 80 (treasury 140), wood
    // 9 x 12 = 108 (treasury 32), stone wants 3 x 16 = 48 but only 32
    // remain, so floor(32 / 16) = 2 units x 16 = 32 (treasury 0).
    // Iron/water/tools/medicine then cannot afford even 1 unit: skipped.
    const byResource = new Map(emitted.map((e) => [e.data["resource"], e]));
    expect(emitted).toHaveLength(3);
    expect(byResource.get("food")?.data["amount"]).toBe(10);
    expect(byResource.get("food")?.data["cost"]).toBe(80);
    expect(byResource.get("wood")?.data["amount"]).toBe(9);
    expect(byResource.get("wood")?.data["cost"]).toBe(108);
    expect(byResource.get("stone")?.data["amount"]).toBe(2);
    expect(byResource.get("stone")?.data["cost"]).toBe(32);

    expect(factionTreasury(world, "faction_02")).toBe(0);
    expect(factionTreasury(world, "faction_01")).toBe(470);
    expect(totalTreasury(world)).toBeCloseTo(550, 10);
    expect(ashford.stock.food).toBe(290);
    expect(ashford.stock.wood).toBe(291);
    expect(ashford.stock.stone).toBe(298);
    expect(mossreach.stock.food).toBe(15);
    expect(mossreach.stock.wood).toBe(14);
    expect(mossreach.stock.stone).toBe(4);
    // Nothing was bought on credit: the buyer never goes negative.
    for (const f of world.factions) expect(f.treasury).toBeGreaterThanOrEqual(0);
  });

  it("a buyer who cannot afford even one unit gets nothing", () => {
    const world = createWorld(SEED);
    const mossreach = findVillage(world, "village_02");
    mossreach.stock.food = 10; // deficit, price 8/unit
    const buyer = world.factions.find((f) => f.id === "faction_02");
    if (!buyer) throw new Error("faction_02 not found");
    buyer.treasury = 5; // less than one unit at price 8

    const emitted = runTrade(world);

    expect(emitted).toHaveLength(0);
    expect(mossreach.stock.food).toBe(10);
    expect(buyer.treasury).toBe(5);
    expect(totalTreasury(world)).toBe(250 + 5 + 80);
  });

  it("never trades the gold stock itself (gold is the payment medium)", () => {
    const world = createWorld(SEED);
    const ashford = findVillage(world, "village_01");
    const mossreach = findVillage(world, "village_02");
    ashford.stock.gold = 300; // surplus by the stock numbers...
    mossreach.stock.gold = 0; // ...and deficit — but gold does not trade.

    const emitted = runTrade(world);

    expect(emitted).toHaveLength(0);
    expect(ashford.stock.gold).toBe(300);
    expect(mossreach.stock.gold).toBe(0);
    expect(totalTreasury(world)).toBe(550);
  });

  it("does not trade when a village has no trading faction", () => {
    const world = createWorld(SEED);
    world.factions = [];
    findVillage(world, "village_01").stock.food = 250;
    findVillage(world, "village_02").stock.food = 10;

    const emitted = runTrade(world);

    expect(emitted).toHaveLength(0);
    expect(findVillage(world, "village_01").stock.food).toBe(250);
    expect(findVillage(world, "village_02").stock.food).toBe(10);
  });
});

describe("trade — price rises when scarce", () => {
  it("charges more per unit the scarcer the buyer's stock", () => {
    const scarce = createWorld(SEED);
    const scarceSeller = findVillage(scarce, "village_01");
    const scarceBuyer = findVillage(scarce, "village_02");
    scarceSeller.stock.wood = 200;
    scarceBuyer.stock.wood = 5; // deep deficit

    const plentiful = createWorld(SEED);
    const plentifulSeller = findVillage(plentiful, "village_01");
    const plentifulBuyer = findVillage(plentiful, "village_02");
    plentifulSeller.stock.wood = 200;
    plentifulBuyer.stock.wood = 13; // just below the threshold of 14

    const scarceEvents = runTrade(scarce);
    const plentifulEvents = runTrade(plentiful);

    expect(scarceEvents).toHaveLength(1);
    expect(plentifulEvents).toHaveLength(1);
    // priceOf(wood, 5, 50) = 3 x clamp(35/5, 4) = 12;
    // priceOf(wood, 13, 50) = 3 x 35/13 = 8.08.
    expect(scarceEvents[0].data["price"]).toBe(12);
    expect(plentifulEvents[0].data["price"]).toBe(8.08);
    expect(scarceEvents[0].data["price"]).toBeGreaterThan(
      plentifulEvents[0].data["price"] as number,
    );
    // The event price is exactly the buyer's market price in both cases.
    expect(scarceEvents[0].data["price"]).toBe(priceOf("wood", 5, 50));
    expect(plentifulEvents[0].data["price"]).toBe(priceOf("wood", 13, 50));
    // Scarcer buyer also buys more (deficit 9 vs 1).
    expect(scarceEvents[0].data["amount"]).toBe(9);
    expect(plentifulEvents[0].data["amount"]).toBe(1);
  });
});

describe("trade — determinism and helpers", () => {
  function buildWorld(): WorldState {
    const world = createWorld(SEED);
    const ashford = findVillage(world, "village_01");
    const mossreach = findVillage(world, "village_02");
    for (const r of Object.keys(ashford.stock) as (keyof typeof ashford.stock)[]) {
      ashford.stock[r] = 300;
    }
    mossreach.stock.food = 5;
    mossreach.stock.wood = 5;
    mossreach.stock.stone = 2;
    mossreach.stock.iron = 5;
    mossreach.stock.water = 20;
    mossreach.stock.tools = 2;
    mossreach.stock.medicine = 2;
    return world;
  }

  it("is deterministic: identical worlds produce identical trades", () => {
    const worldA = buildWorld();
    const worldB = buildWorld();
    const eventsA = runTrade(worldA);
    const eventsB = runTrade(worldB);

    expect(JSON.stringify(eventsB)).toBe(JSON.stringify(eventsA));
    expect(JSON.stringify(worldB.villages)).toBe(JSON.stringify(worldA.villages));
    expect(JSON.stringify(worldB.factions)).toBe(JSON.stringify(worldA.factions));
    // Same rng seed, different day offset: still identical (no rng used).
    // Only the event `day` field differs (it stamps world.day), so the
    // comparison below is on the trade data, not the raw events.
    const worldC = buildWorld();
    worldC.day = 500;
    const eventsC = runTrade(worldC, 999);
    expect(eventsC.map((e) => e.data)).toEqual(eventsA.map((e) => e.data));
    expect(JSON.stringify(worldC.villages)).toBe(JSON.stringify(worldA.villages));
    expect(JSON.stringify(worldC.factions)).toBe(JSON.stringify(worldA.factions));
  });

  it("tradingFaction is the highest-influence faction of the village", () => {
    const world = createWorld(SEED);
    // Ashford has two factions: Ashen Compact (60) and Free Company (20).
    expect(tradingFaction(world, "village_01")?.id).toBe("faction_01");
    expect(tradingFaction(world, "village_02")?.id).toBe("faction_02");
    expect(tradingFaction(world, "village_99")).toBeUndefined();
    // Influence moves under politics: the dominant faction follows it.
    const freeCompany = world.factions.find((f) => f.id === "faction_03");
    if (!freeCompany) throw new Error("faction_03 not found");
    freeCompany.influence = 99;
    expect(tradingFaction(world, "village_01")?.id).toBe("faction_03");
  });

  it("surplusThreshold is the max of the pricing normal level and the shortage threshold", () => {
    // Food, 50 villagers: reference 5 x 25 = 125, threshold 30 -> 125.
    expect(surplusThreshold("food", 50)).toBe(125);
    // Food, empty village: reference 5 x 1 = 5, threshold 30 -> 30, so a
    // near-empty village can never be both seller and buyer of food.
    expect(surplusThreshold("food", 0)).toBe(30);
    // Wood, 50 villagers: reference 5 x 7 = 35, threshold 14 -> 35.
    expect(surplusThreshold("wood", 50)).toBe(35);
  });

  it("assessTrade is a pure read (no mutation, no event)", () => {
    const world = createWorld(SEED);
    const ashford = findVillage(world, "village_01");
    const mossreach = findVillage(world, "village_02");
    ashford.stock.food = 250;
    mossreach.stock.food = 10;
    const before = JSON.stringify({ villages: world.villages, factions: world.factions });

    const assessment = assessTrade(world, ashford, mossreach, "food");

    expect(assessment).toEqual({
      tradable: true,
      amount: 10,
      price: 8,
      cost: 80,
      sellerFaction: expect.objectContaining({ id: "faction_01" }),
      buyerFaction: expect.objectContaining({ id: "faction_02" }),
    });
    expect(JSON.stringify({ villages: world.villages, factions: world.factions })).toBe(before);
    expect(assessTrade(world, ashford, ashford, "food").tradable).toBe(false);
    expect(assessTrade(world, mossreach, ashford, "food").tradable).toBe(false);
  });
});
