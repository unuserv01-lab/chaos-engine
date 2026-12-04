import { describe, expect, it } from "vitest";
import { createWorld } from "../src/world/generator/createWorld";
import { SimulationEngine } from "../src/simulation/engine";

describe("CHAOS ENGINE P0 world", () => {
  it("generates the locked starting population and geography", () => {
    const world = createWorld(1234);
    expect(world.npcs).toHaveLength(100);
    expect(world.villages).toHaveLength(2);
    expect(world.factions).toHaveLength(3);
    expect(world.mapWidth).toBe(64);
    expect(world.mapHeight).toBe(64);
  });

  it("advances persistent world time and produces resources", () => {
    const world = createWorld(1234);
    const initialFood = world.villages[0].stock.food;
    const engine = new SimulationEngine(world);
    engine.stepDay();
    expect(world.day).toBe(2);
    expect(world.tick).toBe(1);
    expect(world.villages[0].stock.food).not.toBe(initialFood);
  });

  it("is reproducible for identical seeds", () => {
    const a = createWorld(99);
    const b = createWorld(99);
    new SimulationEngine(a).stepDay();
    new SimulationEngine(b).stepDay();
    expect(a).toEqual(b);
  });
});
