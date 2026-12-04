import { describe, expect, it } from "vitest";
import { SeededRandom } from "../src/core/seed";
import { createWorld } from "../src/world/generator/createWorld";
import { defaultPlayerState } from "../src/core/types";
import type { WorldState, WorldEvent, NPC, Profession } from "../src/core/types";
import {
  MAX_SKILL_XP,
  MAX_SKILL_LEVEL,
  skillXp,
  gainSkillXp,
  skillLevel,
  skillMultiplier,
  gainPlayerSkillXp,
  playerSkillLevel,
  playerSkillMultiplier,
  simulateProgression,
} from "../src/simulation/progression/progression";
import { readFileSync } from "node:fs";

function makeWorld(): WorldState {
  const w = createWorld(731942);
  w.day = 1;
  return w;
}

function makeNpc(w: WorldState, i: number): NPC {
  const n = w.npcs[i];
  n.age = 30;
  n.alive = true;
  n.profession = "farmer";
  n.skills = {};
  return n;
}

function runProgression(w: WorldState, seed = 7): WorldEvent[] {
  const events: WorldEvent[] = [];
  simulateProgression(w, new SeededRandom(seed), (e) => events.push(e));
  return events;
}

describe("progression", () => {
  it("gainSkillXp adds XP and clamps to 0..100", () => {
    const w = makeWorld();
    const n = makeNpc(w, 0);
    delete (n as { skills?: unknown }).skills;
    gainSkillXp(n, "farmer", 30);
    expect(n.skills).toBeDefined();
    expect(skillXp(n, "farmer")).toBe(30);
    gainSkillXp(n, "farmer", 80);
    expect(skillXp(n, "farmer")).toBe(MAX_SKILL_XP);
    gainSkillXp(n, "farmer", -200);
    expect(skillXp(n, "farmer")).toBe(0);
    gainSkillXp(n, "farmer", NaN);
    expect(skillXp(n, "farmer")).toBe(0);
    gainSkillXp(n, "farmer", 2.7);
    expect(skillXp(n, "farmer")).toBe(2);
  });

  it("skillLevel bands are 1..5 at 0/25/50/75/100", () => {
    const w = makeWorld();
    const n = makeNpc(w, 0);
    const xs = [0, 1, 24, 25, 49, 50, 74, 75, 99, 100];
    const ex = [1, 1, 1, 2, 2, 3, 3, 4, 4, 5];
    for (let i = 0; i < xs.length; i++) {
      n.skills = { farmer: xs[i] };
      expect(skillLevel(n, "farmer")).toBe(ex[i]);
    }
    n.skills = { farmer: 100 };
    expect(skillLevel(n, "hunter")).toBe(1);
  });

  it("skillMultiplier is 1.0/1.1/1.2/1.3/1.4 by level", () => {
    const w = makeWorld();
    const n = makeNpc(w, 0);
    const xs = [0, 25, 50, 75, 100];
    const ms = [1.0, 1.1, 1.2, 1.3, 1.4];
    for (let i = 0; i < xs.length; i++) {
      n.skills = { farmer: xs[i] };
      expect(skillMultiplier(n)).toBeCloseTo(ms[i]);
    }
  });

  it("gainPlayerSkillXp and playerSkillLevel / playerSkillMultiplier mirror the NPC rules", () => {
    const p = defaultPlayerState("npc_0");
    gainPlayerSkillXp(p, "miner", 50);
    expect(playerSkillLevel(p, "miner")).toBe(3);
    expect(playerSkillMultiplier(p, "miner")).toBeCloseTo(1.2);
    gainPlayerSkillXp(p, "miner", 80);
    expect(playerSkillLevel(p, "miner")).toBe(MAX_SKILL_LEVEL);
    expect(playerSkillMultiplier(p, "miner")).toBeCloseTo(1.4);
    expect(playerSkillLevel(p, "farmer")).toBe(1);
  });

  it("simulateProgression gives +1 XP every other day (even days) to every living adult in its own profession", () => {
    const w = makeWorld();
    const profs: Profession[] = ["farmer", "merchant", "guard"];
    for (let i = 0; i < 3; i++) makeNpc(w, i).profession = profs[i];
    // Tahap C integration tuning: XP is granted on even days only (see
    // simulateProgression) — the 1.0-1.4x reward is unchanged, it just
    // arrives at day ~200 instead of day ~100 so the production tail
    // matches the demographic curve.
    w.day = 2;
    runProgression(w);
    for (let i = 0; i < 3; i++) {
      expect(skillXp(w.npcs[i], profs[i])).toBe(1);
      expect(skillXp(w.npcs[i], "hunter")).toBe(0);
    }
    w.day = 3;
    runProgression(w);
    for (let i = 0; i < 3; i++) expect(skillXp(w.npcs[i], profs[i])).toBe(1);
    w.day = 4;
    runProgression(w);
    for (let i = 0; i < 3; i++) expect(skillXp(w.npcs[i], profs[i])).toBe(2);
  });

  it("simulateProgression gives an equipped craftsman +2 XP on XP days", () => {
    const w = makeWorld();
    const a = makeNpc(w, 0);
    a.profession = "craftsman";
    a.equipment = { weapon: "wooden sword" };
    const b = makeNpc(w, 1);
    b.profession = "craftsman";
    const c = makeNpc(w, 2);
    c.equipment = { weapon: "axe" };
    const d = makeNpc(w, 3);
    d.profession = "craftsman";
    d.equipment = { armor: "leather" };
    w.day = 2;
    runProgression(w);
    expect(skillXp(a, "craftsman")).toBe(2);
    expect(skillXp(b, "craftsman")).toBe(1);
    expect(skillXp(c, "farmer")).toBe(1);
    expect(skillXp(d, "craftsman")).toBe(2);
    w.day = 3;
    runProgression(w);
    expect(skillXp(a, "craftsman")).toBe(2);
    expect(skillXp(b, "craftsman")).toBe(1);
  });

  it("simulateProgression emits SKILL_LEVEL_UP exactly once per threshold crossed", () => {
    const w = makeWorld();
    const n = makeNpc(w, 0);
    n.skills = { farmer: 24 };
    w.day = 2;
    const ev = runProgression(w);
    expect(skillXp(n, "farmer")).toBe(25);
    expect(ev.length).toBe(1);
    expect(ev[0].type).toBe("SKILL_LEVEL_UP");
    expect(ev[0].data).toEqual({ profession: "farmer", level: 2 });
    expect(ev[0].actorId).toBe(n.id);
    expect(ev[0].day).toBe(w.day);
    w.day = 3;
    const ev2 = runProgression(w);
    expect(skillXp(n, "farmer")).toBe(25);
    expect(ev2.length).toBe(0);
    w.day = 4;
    const ev3 = runProgression(w);
    expect(skillXp(n, "farmer")).toBe(26);
    expect(ev3.length).toBe(0);
    const n2 = makeNpc(w, 1);
    n2.skills = { farmer: 49 };
    const ev4 = runProgression(w);
    expect(ev4.length).toBe(1);
    expect(ev4[0].data).toEqual({ profession: "farmer", level: 3 });
  });

  it("simulateProgression skips children and dead NPCs", () => {
    const w = makeWorld();
    const child = makeNpc(w, 0);
    child.age = 10;
    const dead = makeNpc(w, 1);
    dead.alive = false;
    // Run on an XP day (even) so the skip is actually exercised.
    w.day = 2;
    const ev = runProgression(w);
    expect(skillXp(child, "farmer")).toBe(0);
    expect(skillXp(dead, "farmer")).toBe(0);
    expect(ev.length).toBe(0);
  });

  it("simulateProgression is deterministic", () => {
    const build = () => {
      const w = makeWorld();
      const profs: Profession[] = ["farmer", "merchant", "guard", "craftsman", "hunter"];
      for (let i = 0; i < 5; i++) makeNpc(w, i).profession = profs[i];
      w.npcs[3].equipment = { weapon: "sword" };
      return w;
    };
    const w1 = build();
    const w2 = build();
    const e1: WorldEvent[] = [];
    const e2: WorldEvent[] = [];
    for (let d = 1; d <= 30; d++) {
      w1.day = d;
      w2.day = d;
      e1.push(...runProgression(w1));
      e2.push(...runProgression(w2));
    }
    expect(w1.npcs.map((n) => n.skills)).toEqual(w2.npcs.map((n) => n.skills));
    expect(e1).toEqual(e2);
  });

  it("no randomness in the new sim modules (static check)", () => {
    const rnd = "Math." + "random";
    const now = "Date." + "now";
    const a = readFileSync("src/simulation/crafting/crafting.ts", "utf-8");
    const b = readFileSync("src/simulation/progression/progression.ts", "utf-8");
    expect(a.includes(rnd)).toBe(false);
    expect(a.includes(now)).toBe(false);
    expect(b.includes(rnd)).toBe(false);
    expect(b.includes(now)).toBe(false);
  });
});

