/**
 * E6 independent QA — adversarial animator tests (Tahap E, E2 surface).
 *
 * Hand-written by the QA agent. Probes the pure animation helpers at
 * inputs the E2 suite does not cover: NaN clocks, diagonal jumps, chained
 * glides with a backwards clock, flash expiry boundaries, ledger shrink /
 * duplicate COMBAT events, and the water-frame docstring claim for
 * negative clocks. Assertions state the documented contract; a failure
 * is a finding.
 */
import { describe, it, expect } from "vitest";
import {
  MOVE_DURATION_MS,
  WALK_STEP_MS,
  WATER_FRAME_INTERVAL_MS,
  ATTACK_FLASH_DURATION_MS,
  SELECTION_PULSE_MIN_ALPHA,
  SELECTION_PULSE_MAX_ALPHA,
  easeOutQuad,
  interpolatedTile,
  walkFrame,
  waterFrameAt,
  selectionPulseAlpha,
  MovementAnimator,
  AttackFlashTracker,
} from "../src/rendering/animator";
import type { TilePos } from "../src/rendering/movement";
import type { WorldEvent } from "../src/core/types";

function combatEvent(id: string, targetId?: string): WorldEvent {
  return {
    id,
    day: 1,
    type: "COMBAT",
    targetId,
    data: {},
  } as WorldEvent;
}

describe("qa-e6 animator — easeOutQuad / interpolatedTile / walkFrame", () => {
  it("easeOutQuad clamps out-of-range inputs to [0, 1]", () => {
    expect(easeOutQuad(-5)).toBe(0);
    expect(easeOutQuad(2)).toBe(1);
    expect(easeOutQuad(0.5)).toBeCloseTo(0.75, 10);
  });

  it("easeOutQuad never returns NaN, even for a NaN clock", () => {
    const v = easeOutQuad(Number.NaN);
    expect(Number.isFinite(v)).toBe(true);
    expect(v).toBeGreaterThanOrEqual(0);
    expect(v).toBeLessThanOrEqual(1);
  });

  it("interpolatedTile with a zero/negative duration falls back to the default", () => {
    const pos = interpolatedTile({ x: 0, y: 0 }, { x: 2, y: 0 }, 75, 0);
    expect(pos.x).toBeCloseTo(1.5, 10);
    const neg = interpolatedTile({ x: 0, y: 0 }, { x: 2, y: 0 }, 75, -50);
    expect(neg.x).toBeCloseTo(1.5, 10);
  });

  it("interpolatedTile never returns NaN positions for a NaN elapsed", () => {
    const pos = interpolatedTile({ x: 0, y: 0 }, { x: 2, y: 0 }, Number.NaN);
    expect(Number.isFinite(pos.x)).toBe(true);
    expect(Number.isFinite(pos.y)).toBe(true);
  });

  it("interpolatedTile at exactly the duration is done and exactly on target", () => {
    const pos = interpolatedTile({ x: 3, y: 4 }, { x: 5, y: 6 }, MOVE_DURATION_MS);
    expect(pos).toEqual({ x: 5, y: 6, done: true });
  });

  it("walkFrame with a negative elapsed while moving is frame 0, not a throw", () => {
    expect(walkFrame(true, -100)).toBe(0);
    expect(walkFrame(true, 0)).toBe(0);
    expect(walkFrame(true, WALK_STEP_MS)).toBe(1);
    expect(walkFrame(true, WALK_STEP_MS * 2)).toBe(0);
  });
});

describe("qa-e6 animator — waterFrameAt / selectionPulseAlpha", () => {
  it("negative clocks normalise to frame 0, as the docstring promises", () => {
    expect(waterFrameAt(-1)).toBe(0);
    expect(waterFrameAt(-600)).toBe(0);
    expect(waterFrameAt(-10_000)).toBe(0);
  });

  it("a zero/negative interval falls back to the default 600 ms", () => {
    expect(waterFrameAt(600, 0)).toBe(waterFrameAt(600));
    expect(waterFrameAt(1200, -10)).toBe(waterFrameAt(1200));
  });

  it("the frame only ever takes the two water variants", () => {
    for (let t = 0; t < 10_000; t += 37) {
      expect(waterFrameAt(t)).toBeGreaterThanOrEqual(0);
      expect(waterFrameAt(t)).toBeLessThanOrEqual(1);
    }
    expect(waterFrameAt(0)).toBe(0);
    expect(waterFrameAt(WATER_FRAME_INTERVAL_MS)).toBe(1);
    expect(waterFrameAt(WATER_FRAME_INTERVAL_MS * 2)).toBe(0);
  });

  it("selectionPulseAlpha stays inside [min, max] for negative clocks too", () => {
    for (const t of [-1, -500, -1000, -123456]) {
      const a = selectionPulseAlpha(t, false);
      expect(a).toBeGreaterThanOrEqual(SELECTION_PULSE_MIN_ALPHA);
      expect(a).toBeLessThanOrEqual(SELECTION_PULSE_MAX_ALPHA);
    }
  });

  it("selectionPulseAlpha with a zero/negative period falls back to the default", () => {
    expect(selectionPulseAlpha(250, false, 0)).toBe(selectionPulseAlpha(250, false));
    expect(selectionPulseAlpha(250, false, -5)).toBe(selectionPulseAlpha(250, false));
  });

  it("reduceMotion pins the pulse at full alpha at any clock", () => {
    for (const t of [0, 250, 999, -50]) {
      expect(selectionPulseAlpha(t, true)).toBe(SELECTION_PULSE_MAX_ALPHA);
    }
  });
});

describe("qa-e6 animator — MovementAnimator adversarial", () => {
  it("a diagonal one-step move (dx=1, dy=1) snaps: Manhattan distance 2 > 1", () => {
    const anim = new MovementAnimator();
    anim.update("n1", { x: 5, y: 5 }, 1000, false);
    const pos = anim.update("n1", { x: 6, y: 6 }, 1100, false);
    expect(pos).toEqual({ x: 6, y: 6, moving: false, frame: 0 });
  });

  it("a backwards clock mid-glide freezes the rendered spot (never rewinds)", () => {
    const anim = new MovementAnimator();
    anim.update("n1", { x: 5, y: 5 }, 1000, false);
    const mid = anim.update("n1", { x: 6, y: 5 }, 1100, false);
    expect(mid.moving).toBe(true);
    const back = anim.update("n1", { x: 6, y: 5 }, 1050, false);
    expect(back.x).toBeCloseTo(mid.x, 10);
    expect(back.x).toBeGreaterThanOrEqual(5);
    expect(back.x).toBeLessThanOrEqual(6);
  });

  it("a new glide started with a backwards clock still lands on target", () => {
    const anim = new MovementAnimator();
    anim.update("n1", { x: 5, y: 5 }, 1000, false);
    anim.update("n1", { x: 6, y: 5 }, 900, false); // clock went backwards
    const landed = anim.update("n1", { x: 6, y: 5 }, 900 + MOVE_DURATION_MS + 50, false);
    expect(landed.x).toBe(6);
    expect(landed.moving).toBe(false);
  });

  it("reduceMotion mid-glide snaps to the new target immediately", () => {
    const anim = new MovementAnimator();
    anim.update("n1", { x: 5, y: 5 }, 1000, false);
    anim.update("n1", { x: 6, y: 5 }, 1050, false);
    const snapped = anim.update("n1", { x: 7, y: 5 }, 1075, true);
    expect(snapped).toEqual({ x: 7, y: 5, moving: false, frame: 0 });
  });

  it("prune with an empty set drops everything; reset clears tracking", () => {
    const anim = new MovementAnimator();
    anim.update("a", { x: 1, y: 1 }, 0, false);
    anim.update("b", { x: 2, y: 2 }, 0, false);
    expect(anim.trackedCount).toBe(2);
    anim.prune(new Set<string>());
    expect(anim.trackedCount).toBe(0);
    anim.update("c", { x: 3, y: 3 }, 0, false);
    expect(anim.trackedCount).toBe(1);
    anim.reset();
    expect(anim.trackedCount).toBe(0);
  });

  it("prune keeps the living and drops the dead in one call", () => {
    const anim = new MovementAnimator();
    for (const id of ["a", "b", "c"]) anim.update(id, { x: 1, y: 1 }, 0, false);
    anim.prune(new Set(["b"]));
    expect(anim.trackedCount).toBe(1);
    // The survivor is still tracked (no re-snap on next update).
    const pos = anim.update("b", { x: 1, y: 1 }, 10, false);
    expect(pos).toEqual({ x: 1, y: 1, moving: false, frame: 0 });
  });

  it("many NPCs tracked independently with mixed glide/snap states", () => {
    const anim = new MovementAnimator();
    anim.update("a", { x: 0, y: 0 }, 0, false);
    anim.update("b", { x: 10, y: 10 }, 0, false);
    anim.update("a", { x: 1, y: 0 }, 50, false);
    const teleported = anim.update("b", { x: 50, y: 50 }, 50, false);
    expect(teleported).toEqual({ x: 50, y: 50, moving: false, frame: 0 });
    const a = anim.update("a", { x: 1, y: 0 }, 100, false);
    expect(a.moving).toBe(true);
    expect(a.x).toBeGreaterThan(0);
    expect(a.x).toBeLessThan(1);
  });

  it("a huge jump (respawn across the map) snaps instead of gliding", () => {
    const anim = new MovementAnimator();
    anim.update("n1", { x: 1, y: 1 }, 0, false);
    const pos = anim.update("n1", { x: 99, y: 99 }, 10, false);
    expect(pos).toEqual({ x: 99, y: 99, moving: false, frame: 0 });
  });
});

describe("qa-e6 animator — AttackFlashTracker adversarial", () => {
  const locate = (id: string): TilePos | undefined =>
    id === "missing" ? undefined : { x: 7, y: 8 };

  it("duplicate COMBAT events for the same defender produce two flashes", () => {
    const t = new AttackFlashTracker();
    t.scanEvents([combatEvent("e1", "n1"), combatEvent("e2", "n1")], 1000, locate);
    expect(t.activeFlashes(1000).length).toBe(2);
  });

  it("scanning the same ledger twice adds no duplicate flashes", () => {
    const t = new AttackFlashTracker();
    const events = [combatEvent("e1", "n1")];
    t.scanEvents(events, 1000, locate);
    t.scanEvents(events, 1100, locate);
    expect(t.activeFlashes(1100).length).toBe(1);
  });

  it("a flash at exactly the duration is expired; just before it is visible", () => {
    const t = new AttackFlashTracker();
    t.scanEvents([combatEvent("e1", "n1")], 1000, locate);
    expect(t.activeFlashes(1000 + ATTACK_FLASH_DURATION_MS - 1).length).toBe(1);
    expect(t.activeFlashes(1000 + ATTACK_FLASH_DURATION_MS).length).toBe(0);
    expect(t.pendingCount).toBe(0);
  });

  it("alpha fades linearly from 1 toward 0", () => {
    const t = new AttackFlashTracker();
    t.scanEvents([combatEvent("e1", "n1")], 1000, locate);
    const half = t.activeFlashes(1000 + ATTACK_FLASH_DURATION_MS / 2);
    expect(half.length).toBe(1);
    expect(half[0].alpha).toBeCloseTo(0.5, 10);
  });

  it("a backwards clock does not silently delete a live flash", () => {
    const t = new AttackFlashTracker();
    t.scanEvents([combatEvent("e1", "n1")], 1000, locate);
    const flashes = t.activeFlashes(900);
    expect(flashes.length).toBe(1);
  });

  it("ledger shrink (world reload) rescans from the start without duplicating", () => {
    const t = new AttackFlashTracker();
    const big = [combatEvent("e1", "n1"), combatEvent("e2", "n1")];
    t.scanEvents(big, 1000, locate);
    expect(t.activeFlashes(1000).length).toBe(2);
    // Reload: ledger is shorter, same first event.
    t.scanEvents([combatEvent("e1", "n1")], 2000, locate);
    expect(t.activeFlashes(2000).length).toBe(1);
  });

  it("a COMBAT event whose defender is already dead is skipped, not crashed on", () => {
    const t = new AttackFlashTracker();
    t.scanEvents([combatEvent("e1", "missing")], 1000, locate);
    expect(t.activeFlashes(1000).length).toBe(0);
    expect(t.pendingCount).toBe(0);
  });

  it("reset clears flashes and the scan cursor", () => {
    const t = new AttackFlashTracker();
    t.scanEvents([combatEvent("e1", "n1")], 1000, locate);
    t.reset();
    expect(t.pendingCount).toBe(0);
    t.scanEvents([combatEvent("e1", "n1")], 2000, locate);
    expect(t.activeFlashes(2000).length).toBe(1);
  });

  it("a zero/negative duration falls back to the default flash duration", () => {
    const t = new AttackFlashTracker();
    t.scanEvents([combatEvent("e1", "n1")], 1000, locate);
    expect(t.activeFlashes(1000 + 150, 0).length).toBe(1);
    expect(t.activeFlashes(1000 + 150, -10).length).toBe(1);
  });
});
