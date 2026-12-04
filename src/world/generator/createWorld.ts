import type { Faction, NPC, Profession, Resource, Village, WorldState } from "../../core/types";
import { SeededRandom } from "../../core/seed";

const professions: Profession[] = ["farmer", "merchant", "hunter", "miner", "guard", "craftsman"];

const stock = (): Record<Resource, number> => ({
  food: 160, wood: 100, stone: 70, iron: 35,
  water: 180, gold: 90, tools: 25, medicine: 12
});

const names = [
  "Aldren", "Mira", "Tovin", "Elara", "Bram", "Sella", "Orin", "Veya",
  "Darian", "Nessa", "Kellan", "Iris", "Rovan", "Talia", "Edrik", "Luma",
  "Corin", "Maela", "Theron", "Anya"
];

export function createWorld(seed = 731942): WorldState {
  const rng = new SeededRandom(seed);
  const villages: Village[] = [
    { id: "village_01", name: "Ashford", x: 17, y: 19, population: 50, stock: stock(), foodCapacity: 300 },
    { id: "village_02", name: "Mossreach", x: 47, y: 43, population: 50, stock: stock(), foodCapacity: 300 }
  ];

  const factions: Faction[] = [
    { id: "faction_01", name: "The Ashen Compact", villageId: "village_01", influence: 60, treasury: 250 },
    { id: "faction_02", name: "Mossreach Guild", villageId: "village_02", influence: 55, treasury: 220 },
    { id: "faction_03", name: "The Free Company", villageId: "village_01", influence: 20, treasury: 80 }
  ];

  const npcs: NPC[] = Array.from({ length: 100 }, (_, index) => {
    const village = villages[index < 50 ? 0 : 1];
    const profession = professions[index % professions.length];
    return {
      id: `npc_${String(index + 1).padStart(4, "0")}`,
      name: `${rng.pick(names)} ${String.fromCharCode(65 + (index % 26))}.`,
      age: rng.int(18, 68),
      x: village.x + rng.int(-5, 5),
      y: village.y + rng.int(-5, 5),
      villageId: village.id,
      factionId: index % 10 === 0 && index < 50 ? "faction_03" : (index < 50 ? "faction_01" : "faction_02"),
      profession,
      needs: { hunger: rng.int(10, 35), thirst: rng.int(10, 35), health: 100, safety: 100 },
      inventory: { food: rng.int(0, 4), water: rng.int(0, 4) },
      relationships: {},
      memories: [],
      alive: true
    };
  });

  return {
    version: 1, seed, day: 1, tick: 0, mode: "mortal", paused: false,
    mapWidth: 64, mapHeight: 64, npcs, villages, factions, events: [], nextEventNumber: 1
  };
}
