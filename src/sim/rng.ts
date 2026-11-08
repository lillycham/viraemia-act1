// Deterministic randomness. A run is one seed, so a balance sweep repeats
// exactly. mulberry32 is enough here: no statistics need more than 32 bits.

export interface Rng {
  readonly state: number;
}

export const rngFrom = (seed: number): Rng => ({ state: seed >>> 0 });

/** Uniform in [0, 1), plus the next generator. */
export function nextFloat(rng: Rng): [number, Rng] {
  let t = (rng.state + 0x6d2b79f5) >>> 0;
  const state = t;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const u = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return [u, { state }];
}

export function nextRange(rng: Rng, lo: number, hi: number): [number, Rng] {
  const [u, r] = nextFloat(rng);
  return [lo + (hi - lo) * u, r];
}

export function nextInt(rng: Rng, lo: number, hiInclusive: number): [number, Rng] {
  const [u, r] = nextFloat(rng);
  return [lo + Math.floor(u * (hiInclusive - lo + 1)), r];
}

/** Fisher-Yates, returning a fresh array. */
export function shuffle<T>(rng: Rng, items: readonly T[]): [T[], Rng] {
  const out = items.slice();
  let r = rng;
  for (let i = out.length - 1; i > 0; i--) {
    const [j, r2] = nextInt(r, 0, i);
    r = r2;
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return [out, r];
}
