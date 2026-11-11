// What every tissue drawing shares: the view, the label colours, and a few
// small shapes.

import { radiusAt, type TissueCell } from "../../sim/tissue";

export const TAU = Math.PI * 2;

export interface View {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export const seeded = (seed: number): (() => number) => {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
};

/* ------------------------------------------------------------ background */

/** A point inside the cell at a fraction of the way to the membrane. */
export const inner = (c: TissueCell, a: number, f: number) => {
  const r = radiusAt(c, a) * f;
  return { x: c.c.x + Math.cos(a) * r, y: c.c.y + Math.sin(a) * r };
};

// Act 2 is drawn as a fluorescence image: black where nothing is stained, and
// light added where something is. A colour belongs to a channel (the thing
// that was labelled), never to a cell, so game state shows as which channels
// a cell lights up.
export const channel = {
  /** Every nucleus. */
  dna: "#4f6dff",
  /** Cytoskeleton and membrane: dim, and in every cell. */
  structure: "#b4bcff",
  /** The membrane of a cell you can take. */
  receptor: "#2fd4ff",
  /** Viral protein: it fills a factory as the cell wears out. */
  viral: "#ff3d7f",
  /** Interferon-stimulated genes, switched on. */
  antiviral: "#c8f04a",
} as const;

export const ramp = (t: number, from: number, to: number) => Math.max(0, Math.min(1, (t - from) / (to - from)));

export const mix = (a: number, b: number, k: number) => a + (b - a) * k;

/** One antibody: a Y whose arms point along `dir`. */
export function antibody(path: Path2D, x: number, y: number, dir: number, size: number): void {
  const fx = x + Math.cos(dir) * size * 0.5, fy = y + Math.sin(dir) * size * 0.5;
  path.moveTo(x, y); path.lineTo(fx, fy);
  for (const s of [-0.6, 0.6]) {
    path.moveTo(fx, fy); path.lineTo(fx + Math.cos(dir + s) * size * 0.55, fy + Math.sin(dir + s) * size * 0.55);
  }
}
