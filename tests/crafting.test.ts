import { describe, expect, it } from "vitest";
import {
  RECIPES,
  craftFromInventory,
  craftItem,
  craftPlayerItem,
  simulateCrafting,
} from "../src/simulation/crafting/crafting";
import { SeededRandom } from "../src/core/seed";
import { createWorld } from "../src/world/generator/createWorld";
import type { WorldState, WorldEvent, NPC, Resource } from "../src/core/types";
import { defaultPlayerState } from "../src/core/types";

function makeWorld(): WorldState {
  const world = createWorld(731942);
  world.day = 1;
  return world;
}

function makeCraftsman(world: WorldState, id: string): NPC {
  const npc = world.npcs.find((n) => n.id === id);
  if (!npc) {
    throw new Error(`npc not found: ${id}`);
  }
  npc.profession = "craftsman";
  npc.age = 30;
  npc.alive = true;
  npc.inventory = {};
  return npc;
}

function runCrafting(world: WorldState, seed = 7): WorldEvent[] {
  const events: WorldEvent[] = [];
  simulateCrafting(world, new SeededRandom(seed), (e) => events.push(e));
  return events;
}

const FIXED_ORDER: Resource[] = [
  "food",
  "wood",
  "stone",
  "iron",
  "water",
  "gold",
  "tools",
  "medicine",
];

describe("CHAOS ENGINE Tahap C — crafting", () => {
  it("RECIPES lists all 8 recipes with exact inputs and outputs", () => {
    expect(RECIPES.length).toBe(8);

    const expected: Record<
      string,
      {
        inputs: Partial<Record<Resource, number>>;
        output: string;
        outputKind: "resource" | "weapon" | "armor";
      }
    > = {
      tools: { inputs: { wood: 2, iron: 1 }, output: "tools", outputKind: "resource" },
      medicine: {
        inputs: { food: 2, water: 1 },
        output: "medicine",
        outputKind: "resource",
      },
      "wooden-sword": {
        inputs: { wood: 3, tools: 1 },
        output: "wooden sword",
        outputKind: "weapon",
      },
      "iron-sword": {
        inputs: { iron: 2, tools: 1 },
        output: "iron sword",
        outputKind: "weapon",
      },
      "steel-sword": {
        inputs: { iron: 3, tools: 1, gold: 1 },
        output: "steel sword",
        outputKind: "weapon",
      },
      "leather-armor": {
        inputs: { wood: 3, water: 1 },
        output: "leather armor",
        outputKind: "armor",
      },
      "iron-armor": {
        inputs: { iron: 3, tools: 1 },
        output: "iron armor",
        outputKind: "armor",
      },
      "steel-armor": {
        inputs: { iron: 4, gold: 1, tools: 1 },
        output: "steel armor",
        outputKind: "armor",
      },
    };

    for (const recipe of RECIPES) {
      const exp = expected[recipe.id];
      expect(exp).toBeDefined();
      expect(recipe.inputs).toEqual(exp.inputs);
      expect(recipe.output).toBe(exp.output);
      expect(recipe.outputKind).toBe(exp.outputKind);
    }

    const weaponOutputs = RECIPES.filter((r) => r.outputKind === "weapon").map(
      (r) => r.output,
    );
    expect(weaponOutputs).toEqual(["wooden sword", "iron sword", "steel sword"]);

    const armorOutputs = RECIPES.filter((r) => r.outputKind === "armor").map(
      (r) => r.output,
    );
    expect(armorOutputs).toEqual(["leather armor", "iron armor", "steel armor"]);
  });

  it("craftFromInventory deducts exactly the inputs and adds nothing", () => {
    for (const recipe of RECIPES) {
      const inventory: Partial<Record<Resource, number>> = {};
      for (const key of Object.keys(recipe.inputs) as Resource[]) {
        const amount = recipe.inputs[key] ?? 0;
        inventory[key] = amount;
      }
      inventory.food = (inventory.food ?? 0) + 5;

      const result = craftFromInventory(inventory, recipe.id);
      expect(result).toEqual({ ok: true });

      for (const key of Object.keys(recipe.inputs) as Resource[]) {
        // food carries +5 extra on top of its required amount, so it lands
        // at 5 (not 0) when food is itself an input (medicine recipe).
        expect(inventory[key]).toBe(key === "food" ? 5 : 0);
      }
      expect(inventory.food).toBe(5);

      if (recipe.outputKind === "resource") {
        const outKey = recipe.output as Resource;
        if (!Object.prototype.hasOwnProperty.call(recipe.inputs, outKey)) {
          expect(inventory[outKey] ?? 0).toBe(0);
        }
      }
    }
  });

  it("craftFromInventory rejects an unknown recipe", () => {
    const inventory: Partial<Record<Resource, number>> = { wood: 5, iron: 3 };
    const snapshot = { ...inventory };
    const result = craftFromInventory(inventory, "no-such-recipe");
    expect(result).toEqual({ ok: false, reason: "unknown-recipe" });
    expect(inventory).toEqual(snapshot);
  });

  it("craftFromInventory rejects a missing resource and names it, deducting nothing", () => {
    const invA: Partial<Record<Resource, number>> = { wood: 1, tools: 1 };
    const snapA = { ...invA };
    const resA = craftFromInventory(invA, "wooden-sword");
    expect(resA).toEqual({ ok: false, reason: "missing:wood" });
    expect(invA).toEqual(snapA);

    const invB: Partial<Record<Resource, number>> = { wood: 2, iron: 0 };
    const snapB = { ...invB };
    const resB = craftFromInventory(invB, "tools");
    expect(resB).toEqual({ ok: false, reason: "missing:iron" });
    expect(invB).toEqual(snapB);

    const invC: Partial<Record<Resource, number>> = {};
    const resC = craftFromInventory(invC, "steel-sword");
    expect(resC).toEqual({ ok: false, reason: "missing:iron" });
    expect(invC).toEqual({});

    // sanity: iron precedes gold and tools in the fixed order
    expect(FIXED_ORDER.indexOf("iron")).toBeLessThan(FIXED_ORDER.indexOf("gold"));
    expect(FIXED_ORDER.indexOf("iron")).toBeLessThan(FIXED_ORDER.indexOf("tools"));
  });

  it("craftItem adds resource outputs to the NPC inventory", () => {
    const world = makeWorld();
    const npc = makeCraftsman(world, world.npcs[0].id);

    npc.inventory = { wood: 2, iron: 1 };
    const resTools = craftItem(world, npc.id, "tools");
    expect(resTools).toEqual({ ok: true });
    expect(npc.inventory.tools).toBe(1);
    expect(npc.inventory.wood).toBe(0);
    expect(npc.inventory.iron).toBe(0);

    npc.inventory = { food: 2, water: 1 };
    const resMed = craftItem(world, npc.id, "medicine");
    expect(resMed).toEqual({ ok: true });
    expect(npc.inventory.medicine).toBe(1);
    expect(npc.inventory.food).toBe(0);
    expect(npc.inventory.water).toBe(0);
  });

  it("craftItem equips weapons and armor, replacing (losing) the old item", () => {
    const world = makeWorld();
    const npc = makeCraftsman(world, world.npcs[0].id);

    npc.equipment = { weapon: "wooden sword" };
    npc.inventory = { iron: 2, tools: 1 };
    const resWeapon = craftItem(world, npc.id, "iron-sword");
    expect(resWeapon).toEqual({ ok: true });
    expect(npc.equipment.weapon).toBe("iron sword");
    const invKeys = Object.keys(npc.inventory);
    expect(invKeys.sort()).toEqual(["iron", "tools"]);
    expect(npc.inventory.iron).toBe(0);
    expect(npc.inventory.tools).toBe(0);

    npc.equipment = { weapon: "iron sword", armor: "leather armor" };
    npc.inventory = { iron: 3, tools: 1 };
    const resArmor = craftItem(world, npc.id, "iron-armor");
    expect(resArmor).toEqual({ ok: true });
    expect(npc.equipment.armor).toBe("iron armor");
    expect(npc.equipment.weapon).toBe("iron sword");
  });

  it("craftItem rejects unknown NPC and dead NPC", () => {
    const world = makeWorld();

    const unknown = craftItem(world, "no-such-id", "tools");
    expect(unknown).toEqual({ ok: false, reason: "npc-not-found" });

    const npc = makeCraftsman(world, world.npcs[0].id);
    npc.alive = false;
    npc.inventory = { wood: 2, iron: 1 };
    const snapshot = { ...npc.inventory };
    const dead = craftItem(world, npc.id, "tools");
    expect(dead).toEqual({ ok: false, reason: "npc-not-found" });
    expect(npc.inventory).toEqual(snapshot);
  });

  it("simulateCrafting crafts tools when the village has no tools", () => {
    const world = makeWorld();
    const craftsmanId = world.npcs[0].id;
    for (const npc of world.npcs) {
      npc.profession = "guard";
    }
    const craftsman = makeCraftsman(world, craftsmanId);
    craftsman.villageId = world.villages[0].id;
    craftsman.inventory = { wood: 2, iron: 1 };
    world.villages[0].stock.tools = 0;

    const events = runCrafting(world);
    const crafted = events.filter((e) => e.type === "CRAFTED");
    expect(crafted.length).toBe(1);
    expect(crafted[0].data.recipe).toBe("tools");
    expect(crafted[0].data.output).toBe("tools");
    expect(craftsman.inventory.tools).toBe(1);
  });

  it("simulateCrafting crafts medicine when a villager is hurt and tools are stocked", () => {
    const world = makeWorld();
    const craftsmanId = world.npcs[0].id;
    const hurtId = world.npcs[1].id;
    for (const npc of world.npcs) {
      npc.profession = "guard";
    }
    const craftsman = makeCraftsman(world, craftsmanId);
    craftsman.villageId = world.villages[0].id;
    craftsman.inventory = { food: 2, water: 1 };
    world.villages[0].stock.tools = 5;

    const hurt = world.npcs.find((n) => n.id === hurtId);
    if (!hurt) {
      throw new Error("hurt npc missing");
    }
    hurt.villageId = world.villages[0].id;
    hurt.alive = true;
    hurt.needs.health = 40;

    const events = runCrafting(world);
    const crafted = events.filter((e) => e.type === "CRAFTED");
    expect(crafted.length).toBe(1);
    expect(crafted[0].data.recipe).toBe("medicine");
    expect(craftsman.inventory.medicine).toBe(1);
  });

  it("simulateCrafting crafts a wooden sword when unarmed and no higher need", () => {
    const world = makeWorld();
    const craftsmanId = world.npcs[0].id;
    for (const npc of world.npcs) {
      npc.profession = "guard";
      npc.needs.health = 100;
    }
    const craftsman = makeCraftsman(world, craftsmanId);
    craftsman.villageId = world.villages[0].id;
    craftsman.inventory = { wood: 3, tools: 1 };
    craftsman.equipment = {};
    world.villages[0].stock.tools = 5;

    const events = runCrafting(world);
    const crafted = events.filter((e) => e.type === "CRAFTED");
    expect(crafted.length).toBe(1);
    expect(crafted[0].data.recipe).toBe("wooden-sword");
    expect(crafted[0].data.output).toBe("wooden sword");
    expect(craftsman.equipment.weapon).toBe("wooden sword");
  });

  it("simulateCrafting caps at 1 craft per craftsman per day", () => {
    const world = makeWorld();
    const craftsmanId = world.npcs[0].id;
    for (const npc of world.npcs) {
      npc.profession = "guard";
    }
    const craftsman = makeCraftsman(world, craftsmanId);
    craftsman.villageId = world.villages[0].id;
    craftsman.inventory = {
      wood: 20,
      iron: 20,
      tools: 5,
      food: 20,
      water: 20,
      gold: 5,
    };
    world.villages[0].stock.tools = 0;

    const events = runCrafting(world);
    const crafted = events.filter((e) => e.type === "CRAFTED");
    expect(crafted.length).toBe(1);
    expect(craftsman.inventory.tools).toBe(6);
    expect(craftsman.inventory.wood).toBe(18);
    expect(craftsman.inventory.iron).toBe(19);
  });

  it("simulateCrafting processes craftsmen in deterministic id order", () => {
    const buildWorld = (): { world: WorldState; ids: string[] } => {
      const world = makeWorld();
      const aId = world.npcs[0].id;
      const bId = world.npcs[1].id;
      for (const npc of world.npcs) {
        npc.profession = "guard";
      }
      const a = makeCraftsman(world, aId);
      a.villageId = world.villages[0].id;
      a.inventory = { wood: 2, iron: 1 };
      const b = makeCraftsman(world, bId);
      b.villageId = world.villages[0].id;
      b.inventory = { wood: 2, iron: 1 };
      world.villages[0].stock.tools = 0;
      return { world, ids: [aId, bId] };
    };

    const first = buildWorld();
    const eventsA = runCrafting(first.world);
    const craftedA = eventsA.filter((e) => e.type === "CRAFTED");
    expect(craftedA.length).toBe(2);

    const sortedIds = [...first.ids].sort();
    expect(craftedA[0].actorId).toBe(sortedIds[0]);
    expect(craftedA[1].actorId).toBe(sortedIds[1]);
    expect((craftedA[0]?.actorId ?? "") < (craftedA[1]?.actorId ?? "")).toBe(true);

    const second = buildWorld();
    const eventsB = runCrafting(second.world);
    expect(eventsB).toEqual(eventsA);
  });

  it("simulateCrafting never auto-crafts for non-craftsmen", () => {
    const world = makeWorld();
    for (let i = 0; i < world.npcs.length; i++) {
      const npc = world.npcs[i];
      npc.profession = i % 2 === 0 ? "farmer" : "guard";
      npc.age = 30;
      npc.alive = true;
      npc.inventory = { wood: 5, iron: 5, tools: 2, food: 5, water: 5 };
    }
    world.villages[0].stock.tools = 0;

    const events = runCrafting(world);
    const crafted = events.filter((e) => e.type === "CRAFTED");
    expect(crafted.length).toBe(0);
  });

it("simulateCrafting skips children and dead craftsmen", () => {
  const world = makeWorld();
  for (const npc of world.npcs) npc.profession = "guard";
  const child = makeCraftsman(world, world.npcs[0].id);
  child.age = 10;
  child.villageId = world.villages[0].id;
  child.inventory = { wood: 2, iron: 1 };
  const dead = makeCraftsman(world, world.npcs[1].id);
  dead.age = 30;
  dead.alive = false;
  dead.villageId = world.villages[0].id;
  dead.inventory = { wood: 2, iron: 1 };
  world.villages[0].stock.tools = 0;
  const events = runCrafting(world);
  const crafted = events.filter((e) => e.type === "CRAFTED");
  expect(crafted.length).toBe(0);
});

it("simulateCrafting crafts nothing when the preferred recipe is unaffordable and no fallback applies", () => {
  const world = makeWorld();
  for (const npc of world.npcs) npc.profession = "guard";
  const craftsman = makeCraftsman(world, world.npcs[0].id);
  craftsman.villageId = world.villages[0].id;
  craftsman.inventory = {};
  craftsman.equipment = {};
  for (const npc of world.npcs) npc.needs.health = 100;
  world.villages[0].stock.tools = 5;
  const events = runCrafting(world);
  const crafted = events.filter((e) => e.type === "CRAFTED");
  expect(crafted.length).toBe(0);
  expect(craftsman.inventory).toEqual({});
});

it("craftPlayerItem crafts from the player inventory and equips", () => {
  const player = defaultPlayerState("npc_0");
  player.inventory = { wood: 3, tools: 1 };
  expect(craftPlayerItem(player, "wooden-sword")).toEqual({ ok: true });
  expect(player.equipment?.weapon).toBe("wooden sword");
  expect(player.inventory.wood).toBe(0);
  expect(player.inventory.tools).toBe(0);

  player.inventory = { food: 2, water: 1 };
  expect(craftPlayerItem(player, "medicine")).toEqual({ ok: true });
  expect(player.inventory.medicine).toBe(1);

  expect(craftPlayerItem(player, "no-such-recipe")).toEqual({
    ok: false,
    reason: "unknown-recipe",
  });

  player.inventory = { wood: 1, tools: 1 };
  expect(craftPlayerItem(player, "wooden-sword")).toEqual({
    ok: false,
    reason: "missing:wood",
  });
  expect(player.inventory).toEqual({ wood: 1, tools: 1 });
});

it("CRAFTED event shape is valid", () => {
  const world = makeWorld();
  for (const npc of world.npcs) npc.profession = "guard";
  const craftsman = makeCraftsman(world, world.npcs[0].id);
  craftsman.villageId = world.villages[0].id;
  craftsman.inventory = { wood: 2, iron: 1 };
  world.villages[0].stock.tools = 0;
  const events = runCrafting(world);
  const crafted = events.filter((e) => e.type === "CRAFTED");
  expect(crafted.length).toBe(1);
  const event = crafted[0];
  expect(typeof event.id).toBe("string");
  expect(event.id.startsWith("event_")).toBe(true);
  expect(event.day).toBe(world.day);
  expect(event.type).toBe("CRAFTED");
  expect(event.actorId).toBe(craftsman.id);
  expect(event.locationId).toBe(world.villages[0].id);
  expect(event.data.recipe).toBe("tools");
  expect(event.data.output).toBe("tools");
  for (const value of Object.values(event.data)) {
    expect(typeof value).toBe("string");
  }
});
});
