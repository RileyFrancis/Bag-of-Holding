// ─── random.ts ───
// Test-only: seeded randomness for the fuzz tests, so a failing case replays by seed.

export type Random = () => number;

// mulberry32: a small seeded PRNG returning numbers in [0, 1).
export function createRandom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// One of `values`, uniformly.
export function pick<T>(random: Random, values: readonly T[]): T {
  return values[Math.floor(random() * values.length)];
}

// A whole number from `min` to `max` inclusive.
export function pickInt(random: Random, min: number, max: number): number {
  return min + Math.floor(random() * (max - min + 1));
}
