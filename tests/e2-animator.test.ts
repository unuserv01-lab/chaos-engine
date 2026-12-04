/**
 * Tests for the E2 animation logic (src/rendering/animator.ts).
 *
 * Pure logic only — no Phaser, no DOM, no world mutation. Every test runs
 * under vitest env node against a fake clock passed in as `nowMs`.
 */
import { describe, it, expect } from "vitest";
import type { WorldEvent } from "../src/core/types";
import {
  MOVE_DURATION_MS,
  WALK_STEP_MS,
  WATER_FRAME_INTERVAL_MS,
  ATTACK_FLASH_DURATION_MS,
  SELECTION_PULSE_MIN_ALPHA,
  SELECTION_PULSE_MAX_ALPHA,
  easeOutQuad,
  lerp,
  interpolatedTile,
  walkFrame,
  waterFrameAt,
  selectionPulseAlpha,
  MovementAnimator,
  AttackFlashTracker,
} from "../src/rendering/animator";

function combatEvent(targetId: string): WorldEvent {
  return {
    id: "event_000001",
    day: 1,
    type: "COMBAT",
    actorId: "npc_0001",
    targetId,
    locationId: "village_1",
    data: { attackerId: "npc_0001", defenderId: targetId, damage: 5 },
    consequences: [],
  };
}

describe("easeOutQuad", () => {
  it("is 0 at t=0 and 1 at t=1", () => {
    expect(easeOutQuad(0)).toBe(0);
    expect(easeOutQuad(1)).toBe(1);
  });

  it("is monotonic on [0, 1]", () => {
    let prev = easeOutQuad(0);
    for (let i = 1; i <= 20; i++) {
      const v = easeOutQuad(i / 20);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });

  it("eases out: early progress is faster than late progress", () => {
    // easeOutQuad(0.5) = 0.75 — more than halfway by the midpoint.
    expect(easeOutQuad(0.5)).toBeCloseTo(0.75, 10);
    expect(easeOutQuad(0.5) - easeOutQuad(0)).toBeGreaterThan(
      easeOutQuad(1) - easeOutQuad(0.5),
    );
  });

  it("clamps out-of-range inputs instead of throwing", () => {
    expect(easeOutQuad(-2)).toBe(0);
    expect(easeOutQuad(5)).toBe(1);
  });
});

describe("lerp", () => {
  it("returns endpoints at t=0 and t=1, midpoint at t=0.5", () => {
    expect(lerp(3, 7, 0)).toBe(3);
    expect(lerp(3, 7, 1)).toBe(7);
    expect(lerp(3, 7, 0.5)).toBe(5);
  });
});

describe("interpolatedTile", () => {
  const from = { x: 10, y: 20 };
  const to = { x: 11, y: 20 };

  it("is at `from` at t=0 and at `to` at t=duration", () => {
    const start = interpolatedTile(from, to, 0);
    expect(start.x).toBe(10);
    expect(start.y).toBe(20);
    expect(start.done).toBe(false);

    const end = interpolatedTile(from, to, MOVE_DURATION_MS);
    expect(end.x).toBe(11);
    expect(end.y).toBe(20);
    expect(end.done).toBe(true);
  });

  it("is partway (and past the midpoint, eased) at half duration", () => {
    const mid = interpolatedTile(from, to, MOVE_DURATION_MS / 2);
    expect(mid.x).toBeCloseTo(10.75, 10);
    expect(mid.done).toBe(false);
  });

  it("clamps past the end and reports done", () => {
    const late = interpolatedTile(from, to, MOVE_DURATION_MS * 3);
    expect(late.x).toBe(11);
    expect(late.done).toBe(true);
  });

  it("clamps negative elapsed to the start", () => {
    const early = interpolatedTile(from, to, -50);
    expect(early.x).toBe(10);
    expect(early.done).toBe(false);
  });
});

describe("walkFrame", () => {
  it("is frame 0 while idle, whatever the clock says", () => {
    expect(walkFrame(false, 0)).toBe(0);
    expect(walkFrame(false, 1000)).toBe(0);
  });

  it("alternates 0/1 while moving, every WALK_STEP_MS", () => {
    expect(walkFrame(true, 0)).toBe(0);
    expect(walkFrame(true, WALK_STEP_MS - 1)).toBe(0);
    expect(walkFrame(true, WALK_STEP_MS)).toBe(1);
    expect(walkFrame(true, WALK_STEP_MS * 2)).toBe(0);
    expect(walkFrame(true, WALK_STEP_MS * 3)).toBe(1);
  });
});

describe("waterFrameAt", () => {
  it("stays on one frame inside an interval and flips at the boundary", () => {
    expect(waterFrameAt(0)).toBe(0);
    expect(waterFrameAt(WATER_FRAME_INTERVAL_MS - 1)).toBe(0);
    expect(waterFrameAt(WATER_FRAME_INTERVAL_MS)).toBe(1);
    expect(waterFrameAt(WATER_FRAME_INTERVAL_MS * 2 - 1)).toBe(1);
    expect(waterFrameAt(WATER_FRAME_INTERVAL_MS * 2)).toBe(0);
  });

  it("does not flip on every update: many nearby times share a frame", () => {
    const frames = new Set<number>();
    for (let t = 0; t < WATER_FRAME_INTERVAL_MS; t += 16) {
      frames.add(waterFrameAt(t));
    }
    expect(frames.size).toBe(1);
  });

  it("respects a custom interval", () => {
    expect(waterFrameAt(999, 1000)).toBe(0);
    expect(waterFrameAt(1000, 1000)).toBe(1);
    expect(waterFrameAt(2000, 1000)).toBe(0);
  });
});

describe("selectionPulseAlpha", () => {
  it("is constant 1 when reduceMotion is on", () => {
    for (const t of [0, 250, 500, 750, 999]) {
      expect(selectionPulseAlpha(t, true)).toBe(1);
    }
  });

  it("stays inside [min, max] and varies over a period", () => {
    const samples: number[] = [];
    for (let t = 0; t < 1000; t += 50) {
      const a = selectionPulseAlpha(t, false);
      expect(a).toBeGreaterThanOrEqual(SELECTION_PULSE_MIN_ALPHA);
      expect(a).toBeLessThanOrEqual(SELECTION_PULSE_MAX_ALPHA);
      samples.push(a);
    }
    expect(Math.max(...samples)).toBeGreaterThan(Math.min(...samples));
  });

  it("repeats every period", () => {
    expect(selectionPulseAlpha(123, false)).toBeCloseTo(
      selectionPulseAlpha(1123, false),
      10,
    );
  });
});

describe("MovementAnimator", () => {
  it("snaps to the sim position on first sight", () => {
    const anim = new MovementAnimator();
    const pos = anim.update("npc_1", { x: 5, y: 5 }, 1000, false);
    expect(pos.x).toBe(5);
    expect(pos.y).toBe(5);
    expect(pos.moving).toBe(false);
    expect(pos.frame).toBe(0);
  });

  it("glides toward a new tile: from at t=0, eased partway at t=0.5, at target at t=1", () => {
    const anim = new MovementAnimator();
    anim.update("npc_1", { x: 5, y: 5 }, 1000, false);

    const start = anim.update("npc_1", { x: 6, y: 5 }, 1000, false);
    expect(start.x).toBe(5);
    expect(start.moving).toBe(true);

    const mid = anim.update("npc_1", { x: 6, y: 5 }, 1000 + MOVE_DURATION_MS / 2, false);
    expect(mid.x).toBeCloseTo(5.75, 10);
    expect(mid.moving).toBe(true);

    const end = anim.update("npc_1", { x: 6, y: 5 }, 1000 + MOVE_DURATION_MS, false);
    expect(end.x).toBe(6);
    expect(end.moving).toBe(false);
    expect(end.frame).toBe(0);
  });

  it("keeps gliding while the sim position is unchanged", () => {
    const anim = new MovementAnimator();
    anim.update("npc_1", { x: 5, y: 5 }, 0, false);
    anim.update("npc_1", { x: 6, y: 5 }, 0, false);
    const still = anim.update("npc_1", { x: 6, y: 5 }, 10, false);
    expect(still.moving).toBe(true);
    expect(still.x).toBeGreaterThan(5);
    expect(still.x).toBeLessThan(6);
  });

  it("snaps instantly when reduceMotion is on", () => {
    const anim = new MovementAnimator();
    anim.update("npc_1", { x: 5, y: 5 }, 1000, true);
    const pos = anim.update("npc_1", { x: 6, y: 5 }, 1000, true);
    expect(pos.x).toBe(6);
    expect(pos.moving).toBe(false);
    expect(pos.frame).toBe(0);
  });

  it("snaps instantly on a multi-tile jump (migration / teleport)", () => {
    const anim = new MovementAnimator();
    anim.update("npc_1", { x: 5, y: 5 }, 1000, false);
    const pos = anim.update("npc_1", { x: 40, y: 40 }, 1000, false);
    expect(pos.x).toBe(40);
    expect(pos.y).toBe(40);
    expect(pos.moving).toBe(false);
  });

  it("chains rapid steps from the current rendered spot, not the old target", () => {
    const anim = new MovementAnimator();
    anim.update("npc_1", { x: 5, y: 5 }, 0, false);
    anim.update("npc_1", { x: 6, y: 5 }, 0, false);
    // Halfway through the first glide the sim steps again to x=7.
    const chained = anim.update("npc_1", { x: 7, y: 5 }, MOVE_DURATION_MS / 2, false);
    expect(chained.x).toBeCloseTo(5.75, 10);
    expect(chained.moving).toBe(true);
  });

  it("alternates walk frames while moving and returns to frame 0 at rest", () => {
    const anim = new MovementAnimator();
    anim.update("npc_1", { x: 5, y: 5 }, 0, false);
    const f0 = anim.update("npc_1", { x: 6, y: 5 }, 0, false);
    expect(f0.frame).toBe(0);
    const f1 = anim.update("npc_1", { x: 6, y: 5 }, WALK_STEP_MS, false);
    expect(f1.frame).toBe(1);
    expect(f1.moving).toBe(true);
    const rest = anim.update("npc_1", { x: 6, y: 5 }, MOVE_DURATION_MS, false);
    expect(rest.frame).toBe(0);
    expect(rest.moving).toBe(false);
  });

  it("tracks NPCs independently", () => {
    const anim = new MovementAnimator();
    anim.update("npc_1", { x: 5, y: 5 }, 0, false);
    anim.update("npc_2", { x: 9, y: 9 }, 0, false);
    const p1 = anim.update("npc_1", { x: 6, y: 5 }, 0, false);
    const p2 = anim.update("npc_2", { x: 9, y: 9 }, 0, false);
    expect(p1.moving).toBe(true);
    expect(p2.moving).toBe(false);
    expect(p2.x).toBe(9);
  });

  it("prune() drops dead NPCs and keeps the living", () => {
    const anim = new MovementAnimator();
    anim.update("npc_1", { x: 5, y: 5 }, 0, false);
    anim.update("npc_2", { x: 9, y: 9 }, 0, false);
    expect(anim.trackedCount).toBe(2);
    anim.prune(new Set(["npc_1"]));
    expect(anim.trackedCount).toBe(1);
    // A pruned NPC snaps back on first sight after respawn.
    const back = anim.update("npc_2", { x: 20, y: 20 }, 100, false);
    expect(back.x).toBe(20);
    expect(back.moving).toBe(false);
  });

  it("treats a backwards clock as no time passed", () => {
    const anim = new MovementAnimator();
    anim.update("npc_1", { x: 5, y: 5 }, 1000, false);
    const pos = anim.update("npc_1", { x: 6, y: 5 }, 900, false);
    expect(pos.x).toBe(5);
    expect(pos.moving).toBe(true);
  });
});

describe("AttackFlashTracker", () => {
  const locate = (id: string) =>
    id === "npc_0002" ? { x: 17, y: 19 } : undefined;

  it("creates one flash on the defender's tile for a new COMBAT event", () => {
    const tracker = new AttackFlashTracker();
    tracker.scanEvents([combatEvent("npc_0002")], 1000, locate);
    const active = tracker.activeFlashes(1000);
    expect(active).toHaveLength(1);
    expect(active[0].npcId).toBe("npc_0002");
    expect(active[0].x).toBe(17);
    expect(active[0].y).toBe(19);
    expect(active[0].alpha).toBeCloseTo(1, 10);
  });

  it("ignores non-COMBAT events and events it already saw", () => {
    const tracker = new AttackFlashTracker();
    const other: WorldEvent = {
      ...combatEvent("npc_0002"),
      id: "event_000002",
      type: "NPC_DIED",
    };
    const events = [combatEvent("npc_0002"), other];
    tracker.scanEvents(events, 1000, locate);
    expect(tracker.activeFlashes(1000)).toHaveLength(1);
    // Rescanning the same ledger adds nothing.
    tracker.scanEvents(events, 1100, locate);
    expect(tracker.activeFlashes(1100)).toHaveLength(1);
  });

  it("skips a COMBAT event whose defender cannot be located", () => {
    const tracker = new AttackFlashTracker();
    tracker.scanEvents([combatEvent("npc_9999")], 1000, locate);
    expect(tracker.activeFlashes(1000)).toHaveLength(0);
  });

  it("fades the flash out and drops it after the duration", () => {
    const tracker = new AttackFlashTracker();
    tracker.scanEvents([combatEvent("npc_0002")], 1000, locate);
    const half = tracker.activeFlashes(1000 + ATTACK_FLASH_DURATION_MS / 2);
    expect(half).toHaveLength(1);
    expect(half[0].alpha).toBeCloseTo(0.5, 10);
    const gone = tracker.activeFlashes(1000 + ATTACK_FLASH_DURATION_MS);
    expect(gone).toHaveLength(0);
    expect(tracker.pendingCount).toBe(0);
  });

  it("keeps flashes in event order and handles several at once", () => {
    const tracker = new AttackFlashTracker();
    const locateMany = (id: string) =>
      id === "npc_0002"
        ? { x: 17, y: 19 }
        : id === "npc_0003"
          ? { x: 20, y: 20 }
          : undefined;
    tracker.scanEvents(
      [combatEvent("npc_0002"), combatEvent("npc_0003")],
      1000,
      locateMany,
    );
    const active = tracker.activeFlashes(1000);
    expect(active.map((f) => f.npcId)).toEqual(["npc_0002", "npc_0003"]);
  });

  it("resets its cursor when the ledger shrinks (world reload)", () => {
    const tracker = new AttackFlashTracker();
    const locateMany = (id: string) =>
      id === "npc_0002"
        ? { x: 17, y: 19 }
        : id === "npc_0003"
          ? { x: 20, y: 20 }
          : undefined;
    // Two events seen first, then a shorter reloaded ledger: the cursor
    // resets and the single event is scanned again as new.
    tracker.scanEvents(
      [combatEvent("npc_0002"), combatEvent("npc_0003")],
      1000,
      locateMany,
    );
    expect(tracker.activeFlashes(1000)).toHaveLength(2);
    tracker.scanEvents([combatEvent("npc_0002")], 2000, locateMany);
    const active = tracker.activeFlashes(2000);
    expect(active).toHaveLength(1);
    expect(active[0].npcId).toBe("npc_0002");
  });
});
