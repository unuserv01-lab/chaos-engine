import { getBiomeAt } from "../world/terrain/biomes";

/**
 * Represents an integer tile coordinate in the world grid.
 */
export interface TilePos {
  x: number;
  y: number;
}

/**
 * Maps a keyboard key to a unit delta on the grid.
 *
 * Supported keys:
 * - "w" / "W" / "ArrowUp"    -> { dx: 0, dy: -1 }
 * - "s" / "S" / "ArrowDown"  -> { dx: 0, dy: 1 }
 * - "a" / "A" / "ArrowLeft"  -> { dx: -1, dy: 0 }
 * - "d" / "D" / "ArrowRight" -> { dx: 1, dy: 0 }
 *
 * @param key The pressed key.
 * @returns The corresponding delta, or `null` if the key is not a movement key.
 */
export function keyToDelta(key: string): { dx: number; dy: number } | null {
  switch (key) {
    case "w":
    case "W":
    case "ArrowUp":
      return { dx: 0, dy: -1 };
    case "s":
    case "S":
    case "ArrowDown":
      return { dx: 0, dy: 1 };
    case "a":
    case "A":
    case "ArrowLeft":
      return { dx: -1, dy: 0 };
    case "d":
    case "D":
    case "ArrowRight":
      return { dx: 1, dy: 0 };
    default:
      return null;
  }
}

/**
 * Computes the Manhattan distance between two tiles.
 *
 * @param a First tile position.
 * @param b Second tile position.
 * @returns The Manhattan distance between `a` and `b`.
 */
export function manhattan(a: TilePos, b: TilePos): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/**
 * Determines whether the tile at the given coordinates is a water tile.
 * Never throws; returns `false` if the biome lookup fails.
 *
 * @param seed World seed.
 * @param x Tile x coordinate.
 * @param y Tile y coordinate.
 * @returns `true` if the tile is water, otherwise `false`.
 */
export function isWaterTile(seed: number, x: number, y: number): boolean {
  try {
    return getBiomeAt(seed, x, y) === "water";
  } catch {
    return false;
  }
}

/**
 * Checks whether the given integer coordinates are inside the world bounds.
 *
 * @param width World width in tiles.
 * @param height World height in tiles.
 * @param x Tile x coordinate.
 * @param y Tile y coordinate.
 * @returns `true` if `(x, y)` is inside `[0, width) x [0, height)`.
 */
export function inBounds(
  width: number,
  height: number,
  x: number,
  y: number,
): boolean {
  if (!Number.isInteger(x) || !Number.isInteger(y)) {
    return false;
  }
  return x >= 0 && x < width && y >= 0 && y < height;
}

/**
 * Computes a single greedy step from `current` toward `target`.
 *
 * The axis with the larger absolute delta is attempted first. If that step is
 * blocked, the other axis is attempted. If no valid step exists (including
 * when `current` already equals `target`), `null` is returned.
 *
 * Inputs are never mutated.
 *
 * @param current The current tile position.
 * @param target The target tile position.
 * @param isBlocked Predicate reporting whether a tile is impassable.
 * @returns The next tile position, or `null` if no step can be taken.
 */
export function stepToward(
  current: TilePos,
  target: TilePos,
  isBlocked: (x: number, y: number) => boolean,
): TilePos | null {
  const dx = target.x - current.x;
  const dy = target.y - current.y;

  if (dx === 0 && dy === 0) {
    return null;
  }

  const stepX = dx === 0 ? 0 : dx > 0 ? 1 : -1;
  const stepY = dy === 0 ? 0 : dy > 0 ? 1 : -1;

  const tryX = (): TilePos | null => {
    if (stepX === 0) {
      return null;
    }
    const nx = current.x + stepX;
    const ny = current.y;
    if (isBlocked(nx, ny)) {
      return null;
    }
    return { x: nx, y: ny };
  };

  const tryY = (): TilePos | null => {
    if (stepY === 0) {
      return null;
    }
    const nx = current.x;
    const ny = current.y + stepY;
    if (isBlocked(nx, ny)) {
      return null;
    }
    return { x: nx, y: ny };
  };

  const preferX = Math.abs(dx) >= Math.abs(dy);

  if (preferX) {
    const first = tryX();
    if (first !== null) {
      return first;
    }
    return tryY();
  }

  const first = tryY();
  if (first !== null) {
    return first;
  }
  return tryX();
}

/**
 * Clamps a tile position to the world bounds.
 *
 * @param width World width in tiles.
 * @param height World height in tiles.
 * @param pos The position to clamp.
 * @returns A new tile position with `x` in `[0, width-1]` and `y` in `[0, height-1]`.
 */
export function clampToBounds(
  width: number,
  height: number,
  pos: TilePos,
): TilePos {
  const maxX = Math.max(0, width - 1);
  const maxY = Math.max(0, height - 1);
  const x = Math.min(Math.max(pos.x, 0), maxX);
  const y = Math.min(Math.max(pos.y, 0), maxY);
  return { x, y };
}