/**
 * Pure animation logic for the Chaos Engine renderer (Tahap E, Agent E2).
 *
 * Everything in this module is render-only and deterministic in its inputs:
 * it never reads or writes simulation state, never touches the DOM or
 * Phaser, and is fully testable under vitest env node. WorldScene owns the
 * Phaser wiring and calls into these helpers once per frame.
 *
 * What lives here:
 * - Smooth movement interpolation (NPC / player glide tile-to-tile instead
 *   of teleporting), with an ease-out curve and an instant snap when
 *   `reduceMotion` is on or when the sim position jumps more than one tile
 *   (migration / respawn / load — sliding across the map would be wrong).
 * - Walk-cycle frame selection (frame 0 idle, frame 1 step, alternating
 *   while moving).
 * - Water shimmer frame selection (slow ~600 ms toggle, pure function of
 *   the clock so the frame never flips on every update).
 * - Attack flashes (short red flash on the tile of a COMBAT event's
 *   defender, fading out) and the selection-outline pulse.
 *
 * Texture keys come from `sprites.ts` (E1 naming, frozen):
 * `e1-npc-<profession>-f<frame>`, `e1-player-f<frame>`,
 * `e1-tile-water-v<variant>-f<frame>`.
 */

import type { WorldEvent } from "../core/types";
import type { TilePos } from "./movement";
import { WATER_FRAME_COUNT } from "./sprites";

/** How long one tile-to-tile glide takes (ms). */
export const MOVE_DURATION_MS = 150;

/** Walk frame toggles every half-glide (ms). */
export const WALK_STEP_MS = 75;

/** Water shimmer frame interval (ms). */
export const WATER_FRAME_INTERVAL_MS = 600;

/** How long an attack flash stays visible (ms). */
export const ATTACK_FLASH_DURATION_MS = 300;

/** Selection outline pulse period (ms). */
export const SELECTION_PULSE_PERIOD_MS = 1000;

/** Lowest selection-outline alpha at the dim end of the pulse. */
export const SELECTION_PULSE_MIN_ALPHA = 0.55;

/** Highest selection-outline alpha at the bright end of the pulse. */
export const SELECTION_PULSE_MAX_ALPHA = 1;

/** Sprite animation frame: 0 = idle, 1 = step. */
export type SpriteFrame = 0 | 1;

/** Render position of one NPC/player, in fractional tile coordinates. */
export interface AnimatedPosition {
  /** Fractional tile x (tile units, not pixels). */
  x: number;
  /** Fractional tile y (tile units, not pixels). */
  y: number;
  /** True while the sprite is still gliding toward its sim position. */
  moving: boolean;
  /** Walk-cycle frame to display (0 idle, 1 step). */
  frame: SpriteFrame;
}

/**
 * Ease-out quadratic: fast start, gentle landing. Pure, monotonic on
 * [0, 1], with easeOutQuad(0) = 0 and easeOutQuad(1) = 1. Out-of-range
 * inputs are clamped instead of throwing.
 */
export function easeOutQuad(t: number): number {
  // NaN is not a clock value: treat it as the start of the glide (0),
  // matching the docstring promise that out-of-range inputs clamp.
  const clamped = Number.isNaN(t) ? 0 : Math.min(1, Math.max(0, t));
  return 1 - (1 - clamped) * (1 - clamped);
}

/** Linear interpolation between two numbers. */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Interpolated tile position between `from` and `to` after `elapsedMs`
 * of a glide lasting `durationMs` (default MOVE_DURATION_MS).
 * Returns the eased position plus whether the glide is finished.
 * `elapsedMs` is clamped to [0, durationMs], so callers may pass any clock.
 */
export function interpolatedTile(
  from: TilePos,
  to: TilePos,
  elapsedMs: number,
  durationMs: number = MOVE_DURATION_MS,
): { x: number; y: number; done: boolean } {
  const duration = durationMs > 0 ? durationMs : MOVE_DURATION_MS;
  const elapsed = Math.min(Math.max(0, elapsedMs), duration);
  const progress = easeOutQuad(elapsed / duration);
  return {
    x: lerp(from.x, to.x, progress),
    y: lerp(from.y, to.y, progress),
    done: elapsed >= duration,
  };
}

/**
 * Walk-cycle frame for a sprite. Idle (not moving) is always frame 0.
 * While moving, the frame alternates 0/1 every WALK_STEP_MS of glide time,
 * so one tile glide (~150 ms) shows exactly one step.
 */
export function walkFrame(moving: boolean, elapsedMs: number): SpriteFrame {
  if (!moving) return 0;
  const step = Math.floor(Math.max(0, elapsedMs) / WALK_STEP_MS);
  return (step % 2) as SpriteFrame;
}

/**
 * Water shimmer frame at clock time `nowMs`. Pure function of the clock:
 * the frame flips every WATER_FRAME_INTERVAL_MS and never on consecutive
 * updates inside one interval. Negative clocks normalise to frame 0.
 */
export function waterFrameAt(
  nowMs: number,
  intervalMs: number = WATER_FRAME_INTERVAL_MS,
): number {
  // Negative clocks normalise to frame 0 (see docstring).
  if (nowMs < 0) return 0;
  const interval = intervalMs > 0 ? intervalMs : WATER_FRAME_INTERVAL_MS;
  const slot = Math.floor(nowMs / interval);
  return (
    ((slot % WATER_FRAME_COUNT) + WATER_FRAME_COUNT) % WATER_FRAME_COUNT
  );
}

/**
 * Selection-outline alpha at clock time `nowMs`. Pulses smoothly between
 * SELECTION_PULSE_MIN_ALPHA and SELECTION_PULSE_MAX_ALPHA over one
 * SELECTION_PULSE_PERIOD_MS. With `reduceMotion` the outline stays at full
 * alpha (no pulsing).
 */
export function selectionPulseAlpha(
  nowMs: number,
  reduceMotion: boolean,
  periodMs: number = SELECTION_PULSE_PERIOD_MS,
): number {
  if (reduceMotion) return SELECTION_PULSE_MAX_ALPHA;
  const period = periodMs > 0 ? periodMs : SELECTION_PULSE_PERIOD_MS;
  const phase = (nowMs % period) / period;
  const wave = 0.5 + 0.5 * Math.sin(phase * 2 * Math.PI);
  return (
    SELECTION_PULSE_MIN_ALPHA +
    (SELECTION_PULSE_MAX_ALPHA - SELECTION_PULSE_MIN_ALPHA) * wave
  );
}

// ---------------------------------------------------------------------------
// Movement interpolation (one glide per NPC, keyed by id)
// ---------------------------------------------------------------------------

interface TrackedMove {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  startMs: number;
}

/**
 * Smooth per-NPC movement. Each call renders one NPC at clock `nowMs`:
 * when its sim position changes, the rendered position glides from where
 * it currently is to the new tile over MOVE_DURATION_MS with easing.
 *
 * Snap rules (no glide):
 * - First sight of an NPC id (spawn / load / scene start).
 * - `reduceMotion` is on.
 * - The sim position jumped more than one tile (migration, respawn,
 *   teleport): gliding across the map would be wrong.
 *
 * The animator keeps render-only state in a Map; it never touches the
 * world. Call `prune()` with the set of currently living NPC ids so dead
 * or removed NPCs stop consuming entries.
 */
export class MovementAnimator {
  private readonly tracks = new Map<string, TrackedMove>();

  /**
   * Render position for `id` at clock `nowMs`, given its current sim
   * position. `nowMs` must be monotonic (a Phaser clock); a backwards
   * clock is treated as "no time passed".
   */
  update(
    id: string,
    simPos: TilePos,
    nowMs: number,
    reduceMotion: boolean,
  ): AnimatedPosition {
    const existing = this.tracks.get(id);

    // First sight: snap onto the sim position, no glide.
    if (existing === undefined) {
      this.tracks.set(id, {
        fromX: simPos.x,
        fromY: simPos.y,
        toX: simPos.x,
        toY: simPos.y,
        startMs: nowMs,
      });
      return { x: simPos.x, y: simPos.y, moving: false, frame: 0 };
    }

    // Sim position unchanged: continue (or finish) the current glide.
    // A snapped track (from == to) is already at rest.
    if (existing.toX === simPos.x && existing.toY === simPos.y) {
      if (existing.fromX === existing.toX && existing.fromY === existing.toY) {
        return { x: simPos.x, y: simPos.y, moving: false, frame: 0 };
      }
      const elapsed = Math.max(0, nowMs - existing.startMs);
      const pos = interpolatedTile(
        { x: existing.fromX, y: existing.fromY },
        { x: existing.toX, y: existing.toY },
        elapsed,
      );
      const moving = !pos.done;
      return {
        x: pos.x,
        y: pos.y,
        moving,
        frame: walkFrame(moving, elapsed),
      };
    }

    // Sim position changed: start a glide from the CURRENT rendered spot
    // (not from the old target, so rapid successive steps chain smoothly).
    // The snap test compares the SIM step (old target -> new sim pos), not
    // the rendered distance: a chained step (5 -> 6 -> 7) is one tile per
    // sim step even though the rendered spot lags behind mid-glide.
    const elapsed = Math.max(0, nowMs - existing.startMs);
    const current = interpolatedTile(
      { x: existing.fromX, y: existing.fromY },
      { x: existing.toX, y: existing.toY },
      elapsed,
    );
    const simJump =
      Math.abs(simPos.x - existing.toX) + Math.abs(simPos.y - existing.toY);
    if (reduceMotion || simJump > 1) {
      this.tracks.set(id, {
        fromX: simPos.x,
        fromY: simPos.y,
        toX: simPos.x,
        toY: simPos.y,
        startMs: nowMs,
      });
      return { x: simPos.x, y: simPos.y, moving: false, frame: 0 };
    }
    this.tracks.set(id, {
      fromX: current.x,
      fromY: current.y,
      toX: simPos.x,
      toY: simPos.y,
      startMs: nowMs,
    });
    return { x: current.x, y: current.y, moving: true, frame: 0 };
  }

  /** Drop tracking entries for ids no longer alive (dead / removed NPCs). */
  prune(aliveIds: ReadonlySet<string>): void {
    for (const id of this.tracks.keys()) {
      if (!aliveIds.has(id)) this.tracks.delete(id);
    }
  }

  /** Number of NPCs currently tracked (render state only). */
  get trackedCount(): number {
    return this.tracks.size;
  }

  /** Forget all tracked NPCs (scene rebuild / new world). */
  reset(): void {
    this.tracks.clear();
  }
}

// ---------------------------------------------------------------------------
// Attack flashes (from COMBAT events, render-only)
// ---------------------------------------------------------------------------

/** One recorded attack flash, before fading is applied. */
export interface AttackFlash {
  /** Defender NPC id (the COMBAT event's targetId). */
  npcId: string;
  /** Tile x of the defender at flash time. */
  x: number;
  /** Tile y of the defender at flash time. */
  y: number;
  /** Clock ms when the flash started. */
  startedMs: number;
}

/** An attack flash that is still visible, with its current fade alpha. */
export interface ActiveFlash extends AttackFlash {
  /** Opacity 1 (just hit) fading to 0 (expired). */
  alpha: number;
}

/**
 * Watches the append-only world event ledger for new COMBAT events and
 * turns each one into a short red flash on the defender's tile.
 *
 * Render-only: it only reads events and resolves the defender's tile
 * through the caller-supplied `locate` callback (WorldScene looks the NPC
 * up in `world.npcs`). If the defender cannot be located (already dead /
 * removed) the flash is skipped. Expired flashes are dropped when
 * `activeFlashes()` is called.
 */
export class AttackFlashTracker {
  private seenCount = 0;
  private readonly flashes: AttackFlash[] = [];

  /**
   * Scan newly appended events for COMBAT entries. `events` is the live
   * append-only ledger; if it ever shrinks (world reload), the cursor
   * resets and scanning restarts from the beginning.
   */
  scanEvents(
    events: readonly WorldEvent[],
    nowMs: number,
    locate: (npcId: string) => TilePos | undefined,
  ): void {
    if (events.length < this.seenCount) this.seenCount = 0;
    for (let i = this.seenCount; i < events.length; i++) {
      const event = events[i];
      if (event.type !== "COMBAT" || event.targetId === undefined) continue;
      const pos = locate(event.targetId);
      if (pos === undefined) continue;
      this.flashes.push({
        npcId: event.targetId,
        x: pos.x,
        y: pos.y,
        startedMs: nowMs,
      });
    }
    this.seenCount = events.length;
  }

  /**
   * Flashes still visible at `nowMs`, each with a fade alpha from 1 down
   * to 0 over ATTACK_FLASH_DURATION_MS. Expired flashes are removed.
   */
  activeFlashes(
    nowMs: number,
    durationMs: number = ATTACK_FLASH_DURATION_MS,
  ): ActiveFlash[] {
    const duration = durationMs > 0 ? durationMs : ATTACK_FLASH_DURATION_MS;
    const out: ActiveFlash[] = [];
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const flash = this.flashes[i];
      // A clock jump backwards (scene rebuild edge) holds the flash at
      // full alpha instead of deleting it: only forward time expires one.
      const elapsed = Math.max(0, nowMs - flash.startedMs);
      if (elapsed >= duration) {
        this.flashes.splice(i, 1);
        continue;
      }
      out.push({ ...flash, alpha: 1 - elapsed / duration });
    }
    return out.reverse();
  }

  /** Number of flashes currently held (including expired, pre-prune). */
  get pendingCount(): number {
    return this.flashes.length;
  }

  /** Forget all flashes (scene rebuild / new world). */
  reset(): void {
    this.flashes.length = 0;
    this.seenCount = 0;
  }
}
