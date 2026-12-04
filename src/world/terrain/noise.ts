/**
 * Deterministic 2D integer hash. Mixes seed, x, y with 32-bit integer
 * arithmetic and returns a float in [0, 1). Negative coordinates are
 * handled by coercing to unsigned 32-bit before mixing.
 * @param seed - Integer seed.
 * @param x - Integer x coordinate (may be negative).
 * @param y - Integer y coordinate (may be negative).
 * @returns Deterministic float in [0, 1).
 */
export function hash2(seed: number, x: number, y: number): number {
  let h: number = (seed | 0) ^ Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

/**
 * Hermite smoothstep interpolation. Clamps t to [0, 1] then applies
 * the cubic t * t * (3 - 2t) curve.
 * @param t - Input value (any real).
 * @returns Smoothed value in [0, 1].
 */
export function smoothstep(t: number): number {
  const c: number = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

/**
 * Deterministic value noise at fractional coordinates. Hashes the four
 * integer lattice corners and bilinearly interpolates with smoothstep
 * on the fractional parts.
 * @param seed - Integer seed.
 * @param x - Fractional x coordinate.
 * @param y - Fractional y coordinate.
 * @returns Noise value in [0, 1].
 */
export function valueNoise(seed: number, x: number, y: number): number {
  const x0: number = Math.floor(x);
  const y0: number = Math.floor(y);
  const fx: number = smoothstep(x - x0);
  const fy: number = smoothstep(y - y0);
  const x1: number = x0 + 1;
  const y1: number = y0 + 1;
  const c00: number = hash2(seed, x0, y0);
  const c10: number = hash2(seed, x1, y0);
  const c01: number = hash2(seed, x0, y1);
  const c11: number = hash2(seed, x1, y1);
  const top: number = c00 + (c10 - c00) * fx;
  const bottom: number = c01 + (c11 - c01) * fx;
  return top + (bottom - top) * fy;
}

/**
 * Fractal Brownian motion. Sums value noise across octaves, doubling
 * frequency and halving amplitude each step, using a per-octave seed
 * offset to decorrelate layers. Result is normalized to [0, 1].
 * @param seed - Integer seed.
 * @param x - Fractional x coordinate.
 * @param y - Fractional y coordinate.
 * @param octaves - Number of octaves (values < 1 are treated as 1).
 * @returns FBM value in [0, 1].
 */
export function fbm(seed: number, x: number, y: number, octaves: number): number {
  const n: number = octaves < 1 ? 1 : Math.floor(octaves);
  let amplitude: number = 1;
  let frequency: number = 1;
  let sum: number = 0;
  let norm: number = 0;
  for (let i: number = 0; i < n; i++) {
    sum += valueNoise(seed + i * 101, x * frequency, y * frequency) * amplitude;
    norm += amplitude;
    amplitude *= 0.5;
    frequency *= 2;
  }
  return sum / norm;
}
