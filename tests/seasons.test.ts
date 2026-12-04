import { describe, expect, it } from "vitest";
import type { WorldEvent, WorldState } from "../src/core/types";
import { createWorld } from "../src/world/generator/createWorld";
import { simulateEconomy } from "../src/simulation/economy/economySystem";
import {
  DAYS_PER_YEAR,
  SEASONS,
  SEASON_LENGTH_DAYS,
  gatherMultiplier,
  seasonMultipliers,
  seasonOf,
  simulateSeasons,
  weatherMultipliers,
  weatherOf,
  yearOf,
} from "../src/simulation/ecology/seasons";

/** Run one seasons step on `world` and return the events it emitted. */
function runSeasons(world: WorldState): WorldEvent[] {
  const events: WorldEvent[] = [];
  simulateSeasons(world, (e) => events.push(e));
  return events;
}

/** A world whose NPCs do nothing (all guards, needs too low to eat/drink), so
 * the only food change in one economy step is the economy phase itself. */
function makeQuiescentWorld(seed: number, day: number, food: number): WorldState {
  const world = createWorld(seed);
  world.day = day;
  for (const npc of world.npcs) {
    npc.profession = "guard";
    npc.needs = { hunger: 10, thirst: 10, health: 100, safety: 100 };
    npc.inventory = { food: 0, water: 0 };
  }
  for (const village of world.villages) {
    village.stock.food = food;
  }
  return world;
}

describe("CHAOS ENGINE Tahap B — seasons calendar", () => {
  it("year is 120 days: 4 seasons of 30 days, 1-based", () => {
    expect(SEASON_LENGTH_DAYS).toBe(30);
    expect(DAYS_PER_YEAR).toBe(120);
    expect(SEASONS).toEqual(["spring", "summer", "autumn", "winter"]);
  });

  it("seasonOf follows the 30-day boundaries and repeats yearly", () => {
    expect(seasonOf(1)).toBe("spring");
    expect(seasonOf(30)).toBe("spring");
    expect(seasonOf(31)).toBe("summer");
    expect(seasonOf(60)).toBe("summer");
    expect(seasonOf(61)).toBe("autumn");
    expect(seasonOf(90)).toBe("autumn");
    expect(seasonOf(91)).toBe("winter");
    expect(seasonOf(120)).toBe("winter");
    expect(seasonOf(121)).toBe("spring");
    expect(seasonOf(150)).toBe("spring");
    expect(seasonOf(151)).toBe("summer");
    expect(seasonOf(240)).toBe("winter");
    expect(seasonOf(241)).toBe("spring");
  });

  it("seasonOf/yearOf clamp days below 1 to day 1", () => {
    expect(seasonOf(0)).toBe("spring");
    expect(seasonOf(-5)).toBe("spring");
    expect(yearOf(0)).toBe(1);
    expect(yearOf(-100)).toBe(1);
  });

  it("yearOf counts 1-based years", () => {
    expect(yearOf(1)).toBe(1);
    expect(yearOf(120)).toBe(1);
    expect(yearOf(121)).toBe(2);
    expect(yearOf(240)).toBe(2);
    expect(yearOf(241)).toBe(3);
  });
});

describe("CHAOS ENGINE Tahap B — season multipliers", () => {
  it("every seasonal multiplier stays in the frozen [0.5, 1.3] band", () => {
    for (const season of SEASONS) {
      const table = seasonMultipliers(season);
      for (const value of Object.values(table)) {
        expect(value).toBeGreaterThanOrEqual(0.5);
        expect(value).toBeLessThanOrEqual(1.3);
      }
    }
  });

  it("year averages stay within ±5% of 1.0 (oscillation, not drift)", () => {
    const resources = Object.keys(seasonMultipliers("spring")) as Array<
      keyof ReturnType<typeof seasonMultipliers>
    >;
    for (const resource of resources) {
      const avg =
        SEASONS.reduce((sum, s) => sum + seasonMultipliers(s)[resource], 0) /
        SEASONS.length;
      expect(Math.abs(avg - 1)).toBeLessThanOrEqual(0.05);
    }
  });

  it("winter food gathering is below spring and summer (the lean season)", () => {
    const winter = seasonMultipliers("winter").food;
    expect(winter).toBeLessThan(seasonMultipliers("spring").food);
    expect(winter).toBeLessThan(seasonMultipliers("summer").food);
    expect(seasonMultipliers("summer").food).toBeGreaterThan(
      seasonMultipliers("autumn").food,
    );
    expect(winter).toBe(0.6);
  });

  it("water moves little by design (no spring flood -> no surplus-lock)", () => {
    // Water gathering (35/day) already sits just above demand + drinking
    // (~33/day): a strong spring surge would push the stock to the cap and
    // re-create the surplus-lock P2.1 fixed. So spring water is only 1.05
    // and the year average is exactly 1.0.
    expect(seasonMultipliers("spring").water).toBe(1.05);
    expect(seasonMultipliers("summer").water).toBe(0.95);
    expect(seasonMultipliers("autumn").water).toBe(1);
    expect(seasonMultipliers("winter").water).toBe(1);
  });

  it("medicine fades in autumn/winter but never collapses", () => {
    expect(seasonMultipliers("spring").medicine).toBe(1.2);
    expect(seasonMultipliers("autumn").medicine).toBe(1);
    expect(seasonMultipliers("winter").medicine).toBe(0.85);
  });

  it("iron/gold/tools multipliers are inert 1.0 (their gathering is 0)", () => {
    for (const season of SEASONS) {
      const table = seasonMultipliers(season);
      expect(table.iron).toBe(1);
      expect(table.gold).toBe(1);
      expect(table.tools).toBe(1);
    }
  });
});

describe("CHAOS ENGINE Tahap B — weather", () => {
  it("weatherOf is a pure function of (seed, day): same input, same weather", () => {
    for (const day of [1, 2, 17, 31, 61, 91, 120, 200]) {
      expect(weatherOf(731942, day)).toBe(weatherOf(731942, day));
      expect(weatherOf(42, day)).toBe(weatherOf(42, day));
    }
  });

  it("weatherOf only returns clear/rain/storm, and differs across seeds", () => {
    let differs = 0;
    for (let day = 1; day <= 120; day++) {
      const w = weatherOf(731942, day);
      expect(["clear", "rain", "storm"]).toContain(w);
      if (weatherOf(1234, day) !== w) differs++;
    }
    expect(differs).toBeGreaterThan(0);
  });

  it("day 1 of seed 731942 is a spring storm (pins the economy-test values)", () => {
    // Roll 0.9438 >= 0.90 on the spring thresholds, so day 1 is a storm.
    // This is why economy.test.ts expects food 9 (not 10) and
    // economy-qa.test.ts expects 169 (not 170) after one step.
    expect(seasonOf(1)).toBe("spring");
    expect(weatherOf(731942, 1)).toBe("storm");
  });

  it("weather distribution over a year is roughly 60/30/10, storms are rare", () => {
    const counts = { clear: 0, rain: 0, storm: 0 };
    for (let day = 1; day <= 120; day++) {
      counts[weatherOf(731942, day)]++;
    }
    expect(counts.clear).toBeGreaterThan(counts.rain);
    expect(counts.rain).toBeGreaterThan(counts.storm);
    expect(counts.storm).toBeGreaterThanOrEqual(5);
    expect(counts.storm).toBeLessThanOrEqual(30);
  });

  it("weatherMultipliers: clear neutral, rain helps only water, storm cuts all", () => {
    const clear = weatherMultipliers("clear");
    for (const value of Object.values(clear)) expect(value).toBe(1);
    const rain = weatherMultipliers("rain");
    expect(rain.water).toBe(1.1);
    expect(rain.food).toBe(1);
    expect(rain.wood).toBe(1);
    const storm = weatherMultipliers("storm");
    for (const value of Object.values(storm)) expect(value).toBe(0.8);
  });
});

describe("CHAOS ENGINE Tahap B — gatherMultiplier (season x weather)", () => {
  it("stays in the clamped [0.4, 1.5] band for every resource and day", () => {
    for (const seed of [731942, 1234, 99]) {
      for (let day = 1; day <= 120; day++) {
        for (const resource of Object.keys(
          seasonMultipliers("spring"),
        ) as Array<keyof ReturnType<typeof seasonMultipliers>>) {
          const m = gatherMultiplier(seed, day, resource);
          expect(m).toBeGreaterThanOrEqual(0.4);
          expect(m).toBeLessThanOrEqual(1.5);
        }
      }
    }
  });

  it("winter food multiplier is always below summer food (any weather)", () => {
    // Winter food: 0.6 x [0.8, 1.0] = [0.48, 0.6]; summer: 1.3 x [0.8, 1.0]
    // = [1.04, 1.3]. The bands do not overlap, so this holds for every
    // winter day vs every summer day.
    const winterDays = [91, 100, 120, 211, 220, 240];
    const summerDays = [31, 40, 60, 151, 160, 180];
    for (const winterDay of winterDays) {
      for (const summerDay of summerDays) {
        expect(gatherMultiplier(731942, winterDay, "food")).toBeLessThan(
          gatherMultiplier(731942, summerDay, "food"),
        );
      }
    }
  });

  it("iron multiplier is 1.0 on clear/rain days and 0.8 on storm days", () => {
    for (let day = 1; day <= 120; day++) {
      const m = gatherMultiplier(731942, day, "iron");
      if (weatherOf(731942, day) === "storm") expect(m).toBe(0.8);
      else expect(m).toBe(1);
    }
  });
});

describe("CHAOS ENGINE Tahap B — SEASON_CHANGED events", () => {
  it("emits nothing on day 1", () => {
    const world = createWorld(731942);
    world.day = 1;
    expect(runSeasons(world)).toEqual([]);
  });

  it("emits nothing when the season is unchanged", () => {
    for (const day of [2, 15, 30, 45, 60, 75, 90, 100, 120]) {
      const world = createWorld(731942);
      world.day = day;
      expect(runSeasons(world)).toEqual([]);
    }
  });

  it("emits SEASON_CHANGED with season/previous/year at each boundary", () => {
    const cases: Array<{
      day: number;
      season: string;
      previous: string;
      year: number;
    }> = [
      { day: 31, season: "summer", previous: "spring", year: 1 },
      { day: 61, season: "autumn", previous: "summer", year: 1 },
      { day: 91, season: "winter", previous: "autumn", year: 1 },
      { day: 121, season: "spring", previous: "winter", year: 2 },
      { day: 241, season: "spring", previous: "winter", year: 3 },
    ];
    for (const c of cases) {
      const world = createWorld(731942);
      world.day = c.day;
      const events = runSeasons(world);
      expect(events).toHaveLength(1);
      const e = events[0]!;
      expect(e.type).toBe("SEASON_CHANGED");
      expect(e.day).toBe(c.day);
      expect(e.data.season).toBe(c.season);
      expect(e.data.previous).toBe(c.previous);
      expect(e.data.year).toBe(c.year);
      expect(e.consequences).toContain("season_change");
      expect(e.id).toMatch(/^event_\d{6}$/);
    }
  });

  it("event ids consume nextEventNumber in order across boundaries", () => {
    const world = createWorld(731942);
    const first = world.nextEventNumber;
    world.day = 31;
    const a = runSeasons(world);
    world.events.push(...a);
    world.day = 61;
    const b = runSeasons(world);
    expect(a[0]!.id).toBe(`event_${String(first).padStart(6, "0")}`);
    expect(b[0]!.id).toBe(`event_${String(first + 1).padStart(6, "0")}`);
    expect(world.nextEventNumber).toBe(first + 2);
  });

  it("only 3 SEASON_CHANGED events fire across days 2-120 (no weather spam)", () => {
    const world = createWorld(731942);
    const fired: WorldEvent[] = [];
    for (let day = 2; day <= 120; day++) {
      world.day = day;
      const evs = runSeasons(world);
      fired.push(...evs);
      world.events.push(...evs);
    }
    expect(fired.map((e) => e.day)).toEqual([31, 61, 91]);
    expect(fired.every((e) => e.type === "SEASON_CHANGED")).toBe(true);
  });
});

describe("CHAOS ENGINE Tahap B — seasons change real production (economy)", () => {
  it("winter gathers less food than summer through the real economy step", () => {
    // Identical quiescent worlds, same stock 200: the only difference is
    // the day (winter day 100 vs summer day 40). Winter food gathering is
    // floor(5 x 0.6 x [0.8, 1.0]) = 2-3; summer is floor(5 x 1.3 x
    // [0.8, 1.0]) = 5-6, so the winter stock must end strictly lower.
    // Spoilage (10) and demand (25) are identical in both runs.
    const winter = makeQuiescentWorld(731942, 100, 200);
    simulateEconomy(winter, () => {});
    const summer = makeQuiescentWorld(731942, 40, 200);
    simulateEconomy(summer, () => {});
    const winterFood = winter.villages[0].stock.food;
    const summerFood = summer.villages[0].stock.food;
    expect(winterFood).toBeLessThan(summerFood);
    expect(winterFood).toBeGreaterThanOrEqual(167);
    expect(winterFood).toBeLessThanOrEqual(168);
    expect(summerFood).toBeGreaterThanOrEqual(170);
    expect(summerFood).toBeLessThanOrEqual(171);
  });

  it("economy gathering matches gatherMultiplier exactly (wiring check)", () => {
    // Day 1, seed 731942: spring storm -> food multiplier 1.2 x 0.8 = 0.96,
    // gathered = floor(50 x 0.1 x 0.96) = floor(4.8) = 4.
    const world = makeQuiescentWorld(731942, 1, 200);
    simulateEconomy(world, () => {});
    expect(gatherMultiplier(731942, 1, "food")).toBeCloseTo(0.96, 10);
    expect(world.villages[0].stock.food).toBe(200 - 10 + 4 - 25);
  });
});
