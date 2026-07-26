/**
 * Seeded PRNG.
 *
 * The demo has to be identical every run: the cluster sizes, the conversion
 * rates, and the 71% reach failure are all claims made out loud, and a run that
 * drifts by a few tenths of a percent turns a stated number into an
 * approximation. mulberry32 is small, fast, and deterministic.
 */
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

export interface Rng {
  next: () => number;
  int: (min: number, max: number) => number;
  float: (min: number, max: number) => number;
  pick: <T>(items: readonly T[]) => T;
  /** Fisher-Yates, so exact counts can be assigned then shuffled. */
  shuffle: <T>(items: T[]) => T[];
  uuid: () => string;
}

export function createRng(seed: number): Rng {
  const next = mulberry32(seed);

  const int = (min: number, max: number): number => min + Math.floor(next() * (max - min + 1));

  return {
    next,
    int,
    float: (min, max) => min + next() * (max - min),
    pick: <T>(items: readonly T[]): T => {
      const value = items[Math.floor(next() * items.length)];
      if (value === undefined) throw new Error('pick from empty list');
      return value;
    },
    shuffle: <T>(items: T[]): T[] => {
      const out = [...items];
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        const a = out[i]!;
        const b = out[j]!;
        out[i] = b;
        out[j] = a;
      }
      return out;
    },
    // Deterministic v4-shaped ids. Not cryptographic, and they must not be:
    // a reproducible demo needs reproducible session ids.
    uuid: () => {
      const hex = (n: number) =>
        Array.from({ length: n }, () => Math.floor(next() * 16).toString(16)).join('');
      return `${hex(8)}-${hex(4)}-4${hex(3)}-${['8', '9', 'a', 'b'][Math.floor(next() * 4)]}${hex(3)}-${hex(12)}`;
    },
  };
}
