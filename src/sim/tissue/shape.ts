// The tissue as geometry: whole cells with wavy membranes, and what it means
// to touch one. Cells are walls.

import { clamp, vec, type Vec2 } from "../geom";

export const ANGLES = 96;

export const TAU = Math.PI * 2;

export interface Receptor {
  readonly base: Vec2;
  readonly tip: Vec2;
  /** Outward direction, for drawing the Y. */
  readonly angle: number;
}

export interface TissueCell {
  readonly id: number;
  readonly c: Vec2;
  /** Radius at angle i * TAU / ANGLES. Shared between world copies; never mutated. */
  readonly radii: readonly number[];
  readonly rmax: number;
  /** Permissive cells carry your receptor. The rest are walls. */
  readonly permissive: boolean;
  readonly receptors: readonly Receptor[];
  infected: boolean;
  /** Counts down after an entry, for the flash. */
  pulse: number;
}

/** A coarse grid over the free space, for pathfinding. 1 = free. */
export interface NavGrid {
  readonly size: number;
  readonly cols: number;
  readonly rows: number;
  readonly free: readonly number[];
}

export interface TissueMap {
  readonly width: number;
  readonly height: number;
  /** Where the swarm lands, in an open pocket; also the airway you leave by. */
  readonly start: Vec2;
  readonly exit: { readonly x: number; readonly y: number; readonly r: number };
  readonly grid: NavGrid;
  /** The way in to each permissive cell, with its chokepoints. */
  readonly ways: readonly Way[];
  /** Breathing junctions: shortcuts a membrane plug opens and closes. */
  readonly gates: readonly Gate[];
  /** Centres of the open clearings on the ways in. */
  readonly clearings: readonly Vec2[];
}

export function radiusAt(cell: TissueCell, angle: number): number {
  const t = ((angle % TAU) + TAU) % TAU / TAU * ANGLES;
  const i = Math.floor(t);
  const u = t - i;
  const a = cell.radii[i % ANGLES];
  const b = cell.radii[(i + 1) % ANGLES];
  return a + (b - a) * u;
}

/** Distance from p to the membrane: negative inside the cell. */
export function cellDistance(cell: TissueCell, p: Vec2): number {
  const dx = p.x - cell.c.x;
  const dy = p.y - cell.c.y;
  const d = Math.hypot(dx, dy);
  if (d > cell.rmax + 400) return d - cell.rmax;
  return d - radiusAt(cell, Math.atan2(dy, dx));
}

/** The membrane point at an angle. */
export function membranePoint(cell: TissueCell, angle: number, out = 0): Vec2 {
  const r = radiusAt(cell, angle) + out;
  return vec(cell.c.x + Math.cos(angle) * r, cell.c.y + Math.sin(angle) * r);
}

/** Outward normal of the membrane at an angle. */
export function membraneNormal(cell: TissueCell, angle: number): Vec2 {
  const e = 0.02;
  const a = membranePoint(cell, angle - e);
  const b = membranePoint(cell, angle + e);
  const tx = b.x - a.x;
  const ty = b.y - a.y;
  const l = Math.hypot(tx, ty) || 1;
  // Angles run clockwise on screen (y down), so (ty, -tx) points outward.
  return vec(ty / l, -tx / l);
}

/** Smallest membrane distance from p to any cell, and which cell. */
export function nearestCell(
  cells: readonly TissueCell[],
  p: Vec2,
): { d: number; cell: TissueCell | undefined } {
  let best = Infinity;
  let cell: TissueCell | undefined;
  for (const c of cells) {
    if (Math.abs(p.x - c.c.x) > c.rmax + best || Math.abs(p.y - c.c.y) > c.rmax + best) continue;
    const d = cellDistance(c, p);
    if (d < best) {
      best = d;
      cell = c;
    }
  }
  return { d: best, cell };
}

/**
 * Push a disc of radius rad out of every membrane it overlaps. Returns the new
 * centre and the outward normal of the last contact (or null).
 */
export function pushOut(
  cells: readonly TissueCell[],
  p: Vec2,
  rad: number,
): { p: Vec2; normal: Vec2 | null; cell: TissueCell | undefined } {
  let q = p;
  let normal: Vec2 | null = null;
  let touched: TissueCell | undefined;
  for (const c of cells) {
    const dx = q.x - c.c.x;
    const dy = q.y - c.c.y;
    if (Math.abs(dx) > c.rmax + rad || Math.abs(dy) > c.rmax + rad) continue;
    const d = Math.hypot(dx, dy);
    const a = Math.atan2(dy, dx);
    const r = radiusAt(c, a);
    if (d < r + rad) {
      const n = membraneNormal(c, a);
      // Step out along the true normal, then make sure we cleared radially.
      const depth = r + rad - d;
      q = vec(q.x + n.x * depth, q.y + n.y * depth);
      const d2 = cellDistance(c, q);
      if (d2 < rad) {
        const k = (radiusAt(c, a) + rad) / Math.max(d, 1e-6);
        q = vec(c.c.x + dx * k, c.c.y + dy * k);
      }
      normal = n;
      touched = c;
    }
  }
  return { p: q, normal, cell: touched };
}

export function insideBounds(map: TissueMap, p: Vec2, pad: number): Vec2 {
  return vec(clamp(p.x, pad, map.width - pad), clamp(p.y, pad, map.height - pad));
}

/* ------------------------------------------------------------ generation */

/** One way in: the path from the pocket to a permissive cell, and where it narrows. */
export interface Way {
  readonly target: number;
  readonly tip: Vec2;
  readonly chokes: readonly Vec2[];
}

export interface Gate {
  /** The plug runs from a to b, across the corridor. */
  readonly a: Vec2;
  readonly b: Vec2;
  readonly period: number;
  readonly phase: number;
}
