/**
 * Deterministic sound variations. Each synth sound reads its parameters
 * through a `Vary`: variation 0 returns the designed defaults, any other
 * number returns a repeatable random value seeded by (sound, variation).
 * So "variation 7 of Laser Zap" sounds the same every time, and a saved
 * song only needs to store the number.
 */

export interface Vary {
  readonly variation: number;
  /** `def` for the original; otherwise `def` scaled by up to ±`spread` (log scale, good for Hz and seconds). */
  around(def: number, spread: number): number;
  /** `def` for the original; otherwise uniform in [lo, hi]. */
  num(def: number, lo: number, hi: number): number;
  /** `def` for the original; otherwise an integer in [lo, hi]. */
  int(def: number, lo: number, hi: number): number;
  /** `def` for the original; otherwise one of `options`. */
  pick<T>(def: T, options: readonly T[]): T;
  /** Seeded random in [0, 1), also for the original (for things like bleep sequences). */
  rand(): number;
}

/** Small, fast seeded PRNG (mulberry32). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a string hash. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function createVary(soundId: string, variation: number): Vary {
  const rand = mulberry32(hash(`${soundId}:${variation}`));
  const original = variation === 0;
  return {
    variation,
    rand,
    around(def, spread) {
      if (original) return def;
      const k = Math.log(1 + spread);
      return def * Math.exp((rand() * 2 - 1) * k);
    },
    num(def, lo, hi) {
      return original ? def : lo + rand() * (hi - lo);
    },
    int(def, lo, hi) {
      return original ? def : lo + Math.floor(rand() * (hi - lo + 1));
    },
    pick(def, options) {
      return original ? def : options[Math.floor(rand() * options.length)];
    },
  };
}
