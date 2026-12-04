import { describe, it, expect } from "vitest";
import {
  DIALOGUE_TOPICS,
  generateDialogueLines,
  applyTalkEffects,
} from "../src/simulation/dialogue/dialogue";
import type {
  NPC,
  Village,
  Faction,
  WorldState,
  Memory,
  Profession,
} from "../src/core/types";

function makeNPC(overrides: Partial<NPC> = {}): NPC {
  return {
    id: "npc_a",
    name: "Bram A.",
    age: 30,
    x: 10,
    y: 10,
    villageId: "village_a",
    factionId: "faction_a",
    profession: "farmer" as Profession,
    needs: { hunger: 10, thirst: 10, health: 100, safety: 100 },
    inventory: {},
    relationships: {},
    memories: [],
    alive: true,
    ...overrides,
  };
}

function makeVillage(overrides: Partial<Village> = {}): Village {
  return {
    id: "village_a",
    name: "Ashford",
    x: 10,
    y: 10,
    population: 20,
    stock: { food: 300, water: 200, gold: 150, wood: 50, stone: 50, iron: 0, tools: 0, medicine: 0 },
    foodCapacity: 300,
    ...overrides,
  };
}

function makeFaction(overrides: Partial<Faction> = {}): Faction {
  return {
    id: "faction_a",
    name: "Iron Circle",
    villageId: "village_a",
    influence: 80,
    treasury: 250,
    ...overrides,
  };
}

function makeWorld(overrides: Partial<WorldState> = {}): WorldState {
  return {
    version: 1,
    seed: 12345,
    day: 3,
    tick: 0,
    mode: "mortal",
    paused: false,
    mapWidth: 64,
    mapHeight: 64,
    npcs: [],
    villages: [],
    factions: [],
    events: [],
    nextEventNumber: 1,
    ...overrides,
  };
}

function makePair(
  npcOverrides: Partial<NPC> = {},
  playerOverrides: Partial<NPC> = {},
): { world: WorldState; npc: NPC; player: NPC } {
  const npc = makeNPC({ id: "npc_a", name: "Bram A.", ...npcOverrides });
  const player = makeNPC({
    id: "player",
    name: "Ada P.",
    ...playerOverrides,
  });
  const world = makeWorld({
    npcs: [npc, player],
    villages: [makeVillage()],
    factions: [makeFaction()],
  });
  return { world, npc, player };
}

describe("dialogue — line generation", () => {
  it("returns exactly 8 lines in topic order with speakerId set", () => {
    const { world, npc, player } = makePair();
    const lines = generateDialogueLines(world, npc, player);
    expect(lines).toHaveLength(8);
    const expectedTopics = [
      "greet",
      "greet",
      "how-are-you",
      "how-are-you",
      "village",
      "village",
      "faction",
      "faction",
    ];
    expect(lines.map((l) => l.topic)).toEqual(expectedTopics);
    for (const line of lines) {
      expect(line.speakerId).toBe(npc.id);
    }
    expect(DIALOGUE_TOPICS).toEqual([
      "greet",
      "how-are-you",
      "village",
      "faction",
    ]);
  });

  it("greet varies by relationship status", () => {
    const friend = makePair({ relationships: { player: 60 } });
    const friendLines = generateDialogueLines(
      friend.world,
      friend.npc,
      friend.player,
    );
    expect(friendLines[0].text.toLowerCase()).toContain(
      "good to see you again",
    );
    expect(friendLines[0].text).toContain("Ada");

    const enemy = makePair({ relationships: { player: -60 } });
    const enemyLines = generateDialogueLines(
      enemy.world,
      enemy.npc,
      enemy.player,
    );
    expect(enemyLines[0].text).toContain("Watch yourself");

    const neutral = makePair({ relationships: { player: 0 } });
    const neutralLines = generateDialogueLines(
      neutral.world,
      neutral.npc,
      neutral.player,
    );
    expect(neutralLines[0].text).toContain("Greetings, stranger");
    expect(neutralLines[0].text).toContain("Bram");

    const cold = makePair({ relationships: { player: -20 } });
    const coldLines = generateDialogueLines(cold.world, cold.npc, cold.player);
    expect(coldLines[0].text).toContain("What is it?");

    const warm = makePair({ relationships: { player: 20 } });
    const warmLines = generateDialogueLines(warm.world, warm.npc, warm.player);
    expect(warmLines[0].text).toContain("Hello there");
  });

  it("greet line 2 reflects hunger, thirst, or day and profession", () => {
    const starving = makePair({ needs: { hunger: 90, thirst: 10, health: 100, safety: 100 } });
    expect(
      generateDialogueLines(starving.world, starving.npc, starving.player)[1]
        .text,
    ).toContain("stomach");

    const thirsty = makePair({ needs: { hunger: 10, thirst: 90, health: 100, safety: 100 } });
    expect(
      generateDialogueLines(thirsty.world, thirsty.npc, thirsty.player)[1].text,
    ).toContain("throat");

    const fresh = makePair();
    const freshLine = generateDialogueLines(
      fresh.world,
      fresh.npc,
      fresh.player,
    )[1].text;
    expect(freshLine).toContain(`Day ${fresh.world.day}`);
    expect(freshLine).toContain("farmer");
  });

  it("how-are-you reflects hunger and thirst", () => {
    const both = makePair({
      needs: { hunger: 90, thirst: 90, health: 100, safety: 100 },
    });
    const bothLines = generateDialogueLines(both.world, both.npc, both.player);
    expect(bothLines[2].text).toContain("starving");
    expect(bothLines[2].text).toContain("parched");

    const fed = makePair({
      needs: { hunger: 10, thirst: 10, health: 100, safety: 100 },
    });
    const fedLines = generateDialogueLines(fed.world, fed.npc, fed.player);
    expect(fedLines[2].text).toContain("well fed");
    expect(fedLines[2].text).toContain("well watered");
  });

  it("how-are-you line 2 reflects health and safety and relation closers", () => {
    const hurt = makePair({
      needs: { hunger: 10, thirst: 10, health: 30, safety: 100 },
    });
    expect(
      generateDialogueLines(hurt.world, hurt.npc, hurt.player)[3].text,
    ).toContain("hurt");

    const unsafe = makePair({
      needs: { hunger: 10, thirst: 10, health: 100, safety: 30 },
    });
    expect(
      generateDialogueLines(unsafe.world, unsafe.npc, unsafe.player)[3].text,
    ).toContain("do not feel safe");

    const fine = makePair();
    expect(
      generateDialogueLines(fine.world, fine.npc, fine.player)[3].text,
    ).toContain("holding up");

    const friend = makePair({ relationships: { player: 60 } });
    const friendLine = generateDialogueLines(
      friend.world,
      friend.npc,
      friend.player,
    )[3].text;
    expect(friendLine).toContain("Good to see you, friend.");

    const enemy = makePair({ relationships: { player: -60 } });
    const enemyLine = generateDialogueLines(
      enemy.world,
      enemy.npc,
      enemy.player,
    )[3].text;
    expect(enemyLine).toContain("Not that it is your business");
  });

  it("village lines reflect food, water, and gold", () => {
    const full = makePair();
    const fullLines = generateDialogueLines(full.world, full.npc, full.player);
    expect(fullLines[4].text).toContain("granary is full");
    expect(fullLines[4].text).toContain("Ashford");

    const empty = makePair();
    empty.world.villages = [makeVillage({ stock: { food: 0, water: 0, gold: 0, wood: 0, stone: 0, iron: 0, tools: 0, medicine: 0 } })];
    expect(
      generateDialogueLines(empty.world, empty.npc, empty.player)[4].text,
    ).toContain("granary is empty");

    const low = makePair();
    low.world.villages = [
      makeVillage({ stock: { food: 30, water: 200, gold: 150, wood: 0, stone: 0, iron: 0, tools: 0, medicine: 0 } }),
    ];
    expect(
      generateDialogueLines(low.world, low.npc, low.player)[4].text,
    ).toContain("running low");

    const rich = makePair();
    rich.world.villages = [
      makeVillage({ stock: { food: 300, water: 200, gold: 150, wood: 0, stone: 0, iron: 0, tools: 0, medicine: 0 } }),
    ];
    const richLine = generateDialogueLines(rich.world, rich.npc, rich.player)[5]
      .text;
    expect(richLine).toContain("plentiful");
    expect(richLine).toContain("rich");

    const poor = makePair();
    poor.world.villages = [
      makeVillage({ stock: { food: 300, water: 10, gold: 5, wood: 0, stone: 0, iron: 0, tools: 0, medicine: 0 } }),
    ];
    const poorLine = generateDialogueLines(poor.world, poor.npc, poor.player)[5]
      .text;
    expect(poorLine).toContain("scarce");
    expect(poorLine).toContain("poor");
  });

  it("village fallbacks when village is unknown", () => {
    const { world, npc, player } = makePair({ villageId: "nowhere" });
    const lines = generateDialogueLines(world, npc, player);
    expect(lines[4].text).toContain("no village");
    expect(lines[5].text).toContain("Ask someone else about home");
  });

  it("faction lines reflect influence and treasury", () => {
    const strong = makePair();
    const strongLines = generateDialogueLines(
      strong.world,
      strong.npc,
      strong.player,
    );
    expect(strongLines[6].text).toContain("stands strong");
    expect(strongLines[6].text).toContain("Iron Circle");

    const fading = makePair();
    fading.world.factions = [makeFaction({ influence: 10 })];
    expect(
      generateDialogueLines(fading.world, fading.npc, fading.player)[6].text,
    ).toContain("is fading");

    const rich = makePair();
    rich.world.factions = [makeFaction({ treasury: 250 })];
    expect(
      generateDialogueLines(rich.world, rich.npc, rich.player)[7].text,
    ).toContain("treasury is deep");

    const broke = makePair();
    broke.world.factions = [makeFaction({ treasury: 10 })];
    expect(
      generateDialogueLines(broke.world, broke.npc, broke.player)[7].text,
    ).toContain("nearly empty");
  });

  it("faction line 2 distinguishes home vs elsewhere", () => {
    const home = makePair();
    home.world.factions = [makeFaction({ villageId: "village_a" })];
    expect(
      generateDialogueLines(home.world, home.npc, home.player)[7].text,
    ).toContain("banners fly over my home");

    const elsewhere = makePair();
    elsewhere.world.factions = [makeFaction({ villageId: "village_b" })];
    expect(
      generateDialogueLines(elsewhere.world, elsewhere.npc, elsewhere.player)[7]
        .text,
    ).toContain("seat lies elsewhere");
  });

  it("faction fallbacks when faction is unknown", () => {
    const { world, npc, player } = makePair({ factionId: "nobody" });
    const lines = generateDialogueLines(world, npc, player);
    expect(lines[6].text).toContain("no one");
    expect(lines[7].text).toContain("Factions are for other people");
  });

  it("is deterministic and reacts to hunger changes", () => {
    const { world, npc, player } = makePair();
    const first = generateDialogueLines(world, npc, player);
    const second = generateDialogueLines(world, npc, player);
    expect(first).toEqual(second);

    const hungry = makePair({ needs: { hunger: 90, thirst: 10, health: 100, safety: 100 } });
    const hungryLines = generateDialogueLines(
      hungry.world,
      hungry.npc,
      hungry.player,
    );
    const changed = hungryLines.some((l, i) => l.text !== first[i].text);
    expect(changed).toBe(true);
  });
});

describe("dialogue — talk effects", () => {
  it("first talk applies and records memories on both sides", () => {
    const { world, npc, player } = makePair();
    const result = applyTalkEffects(world, npc.id, player.id);
    expect(result).toEqual({ applied: true });

    // FIX3 (3 Des 2026): one CHAT is now +4 (was +2) — see INTERACTION_DELTAS.
    expect(npc.relationships[player.id]).toBe(4);
    expect(player.relationships[npc.id]).toBe(4);

    expect(npc.memories).toHaveLength(1);
    expect(player.memories).toHaveLength(1);

    const npcMem: Memory = npc.memories[0];
    const playerMem: Memory = player.memories[0];

    expect(npcMem.type).toBe("CHAT");
    expect(playerMem.type).toBe("CHAT");
    expect(npcMem.day).toBe(world.day);
    expect(playerMem.day).toBe(world.day);
    expect(npcMem.summary).toContain(player.name);
    expect(playerMem.summary).toContain(npc.name);
    expect(npcMem.eventId).toBe(`chat_${npc.id}_${player.id}_${world.day}`);
    expect(playerMem.eventId).toBe(`chat_${player.id}_${npc.id}_${world.day}`);
  });

  it("second talk same day is blocked and changes nothing", () => {
    const { world, npc, player } = makePair();
    applyTalkEffects(world, npc.id, player.id);
    const relNpc = npc.relationships[player.id];
    const relPlayer = player.relationships[npc.id];

    const result = applyTalkEffects(world, npc.id, player.id);
    expect(result).toEqual({ applied: false, reason: "already talked today" });
    expect(npc.relationships[player.id]).toBe(relNpc);
    expect(player.relationships[npc.id]).toBe(relPlayer);
    expect(npc.memories).toHaveLength(1);
    expect(player.memories).toHaveLength(1);
  });

  it("talk works again next day", () => {
    const { world, npc, player } = makePair();
    applyTalkEffects(world, npc.id, player.id);
    world.day += 1;
    const result = applyTalkEffects(world, npc.id, player.id);
    expect(result).toEqual({ applied: true });
    // FIX3: two talks x +4 CHAT (was 2 x +2).
    expect(npc.relationships[player.id]).toBe(8);
    expect(player.relationships[npc.id]).toBe(8);
  });

  it("cannot talk to yourself", () => {
    const { world } = makePair();
    const result = applyTalkEffects(world, "npc_a", "npc_a");
    expect(result).toEqual({
      applied: false,
      reason: "cannot talk to yourself",
    });
  });

  it("missing npc is reported", () => {
    const { world, player } = makePair();
    const result = applyTalkEffects(world, "ghost", player.id);
    expect(result).toEqual({ applied: false, reason: "npc not found" });
  });

  it("dead npc is reported", () => {
    const { world, npc, player } = makePair();
    npc.alive = false;
    const result = applyTalkEffects(world, npc.id, player.id);
    expect(result).toEqual({ applied: false, reason: "npc is dead" });
  });

  it("relationship clamps at 100 on both sides", () => {
    const { world, npc, player } = makePair();
    npc.relationships[player.id] = 99;
    player.relationships[npc.id] = 99;
    const result = applyTalkEffects(world, npc.id, player.id);
    expect(result).toEqual({ applied: true });
    expect(npc.relationships[player.id]).toBe(100);
    expect(player.relationships[npc.id]).toBe(100);
  });

  it("dialogue lines still generate after a blocked talk", () => {
    const { world, npc, player } = makePair();
    applyTalkEffects(world, npc.id, player.id);
    const second = applyTalkEffects(world, npc.id, player.id);
    expect(second.applied).toBe(false);
    // FIX3: blocked talk leaves the first talk's +4 (was +2) untouched.
    expect(npc.relationships[player.id]).toBe(4);
    expect(player.relationships[npc.id]).toBe(4);
    expect(npc.memories.filter((m) => m.type === "CHAT")).toHaveLength(1);
    expect(player.memories.filter((m) => m.type === "CHAT")).toHaveLength(1);
    expect(generateDialogueLines(world, npc, player)).toHaveLength(8);
  });
});