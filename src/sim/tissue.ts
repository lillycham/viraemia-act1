// The tissue at virion scale: whole cells packed together, with the
// extracellular space between them as a maze of channels. A cell is a
// star-shaped blob (a radius for each of N angles around its centre), cut from
// a jittered Voronoi diagram and rounded, so the gaps always connect.
//
// Everything here is pure and seeded. The renderer reads the same shapes.

import { clamp, dist, vec, type Vec2 } from "./geom";
import { nextFloat, nextRange, rngFrom, shuffle, type Rng } from "./rng";

export const ANGLES = 96;
const TAU = Math.PI * 2;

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
}

export interface TissueParams {
  readonly width: number;
  readonly height: number;
  /** Mean distance between cell centres. Sets the scale of the level. */
  readonly spacing: number;
  readonly gapMin: number;
  readonly gapMax: number;
  readonly permissiveCount: number;
  readonly pocketRadius: number;
}

/* ------------------------------------------------------------ geometry */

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

const hash2 = (a: number, b: number, seed: number): number => {
  let h = Math.imul(a * 73856093 ^ b * 19349663 ^ seed * 83492791, 0x9e3779b1);
  h ^= h >>> 15;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
};

interface Site {
  readonly p: Vec2;
  readonly keep: boolean;
}

export function generateTissue(
  seed: number,
  params: TissueParams,
): { map: TissueMap; cells: TissueCell[]; rng: Rng } {
  const { width, height, spacing: S } = params;
  let rng = rngFrom(seed ^ 0x5eed);
  const start = vec(Math.round(S * 0.75), Math.round(height / 2));

  // Jittered hexagonal sites, with one ring beyond each edge.
  const rowH = S * 0.88;
  const sites: Site[] = [];
  for (let j = -1; j * rowH < height + rowH; j++) {
    for (let i = -1; i * S < width + S; i++) {
      let jx: number, jy: number;
      [jx, rng] = nextRange(rng, -0.3, 0.3);
      [jy, rng] = nextRange(rng, -0.3, 0.3);
      const p = vec((i + (j & 1 ? 0.5 : 0)) * S + jx * S, j * rowH + jy * rowH);
      sites.push({ p, keep: dist(p, start) > params.pocketRadius });
    }
  }

  // Open a few clearings in the middle of the map: places to manoeuvre, and
  // places a patrol can see you from far away.
  const inner = sites
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.keep && s.p.x > width * 0.3 && s.p.x < width * 0.8 &&
      s.p.y > S * 0.6 && s.p.y < height - S * 0.6);
  let picks: typeof inner;
  [picks, rng] = shuffle(rng, inner);
  const clearings: number[] = [];
  for (const { s, i } of picks) {
    if (clearings.length >= 2) break;
    if (clearings.every((k) => dist(sites[k].p, s.p) > S * 2.2)) clearings.push(i);
  }
  const kept = sites.map((s, i) => ({ ...s, keep: s.keep && !clearings.includes(i) }));
  const live = kept.filter((s) => s.keep);

  const rmaxCap = S * 0.66;
  const shapes: { c: Vec2; radii: number[] }[] = [];
  live.forEach((site, idx) => {
    const raw: number[] = [];
    // A slow wobble and, for some cells, a dent: bean and kidney shapes.
    const w1 = hash2(idx, 1, seed) * TAU;
    const w2 = hash2(idx, 2, seed) * TAU;
    const dent = hash2(idx, 3, seed) < 0.35 ? 0.18 + hash2(idx, 4, seed) * 0.2 : 0;
    const dentAt = hash2(idx, 5, seed) * TAU;
    for (let k = 0; k < ANGLES; k++) {
      const a = (k / ANGLES) * TAU;
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      let r = rmaxCap * (0.92 + 0.08 * Math.sin(2 * a + w1) + 0.05 * Math.sin(3 * a + w2));
      for (let n = 0; n < live.length; n++) {
        if (n === idx) continue;
        const mx = live[n].p.x - site.p.x;
        const my = live[n].p.y - site.p.y;
        const D = Math.hypot(mx, my);
        if (D > S * 2.4) continue;
        const along = (dx * mx + dy * my) / D;
        if (along <= 0.01) continue;
        const lo = Math.min(idx, n);
        const hi = Math.max(idx, n);
        const gap = params.gapMin + (params.gapMax - params.gapMin) * hash2(lo, hi, seed);
        const t = (D / 2 - gap / 2) / along;
        if (t < r) r = t;
      }
      if (dent > 0) {
        const off = Math.atan2(Math.sin(a - dentAt), Math.cos(a - dentAt));
        r *= 1 - dent * Math.exp(-(off * off) / 0.35);
      }
      // Keep the landing pocket open: no membrane within `pocketClear` of it.
      const pocketClear = params.pocketRadius * 0.45;
      while (r > 30 && Math.hypot(site.p.x + dx * r - start.x, site.p.y + dy * r - start.y) < pocketClear) r -= 4;
      raw.push(Math.max(30, r));
    }
    // Round the Voronoi corners: smooth, then never exceed the raw bound.
    let sm = raw.slice();
    for (let pass = 0; pass < 4; pass++) {
      const next: number[] = [];
      for (let k = 0; k < ANGLES; k++) {
        let s = 0;
        for (let o = -4; o <= 4; o++) s += sm[(k + o + ANGLES) % ANGLES];
        next.push(Math.min(raw[k], s / 9));
      }
      sm = next;
    }
    shapes.push({ c: site.p, radii: sm });
  });

  // Permissive cells sit deep in the map, apart from each other.
  const candidates = shapes
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => {
      // Wholly inside the map, so every receptor can be reached.
      const rm = Math.max(...s.radii) + 40;
      return s.c.x > width * 0.5 && s.c.x + rm < width && s.c.y - rm > 0 && s.c.y + rm < height;
    });
  let order: typeof candidates;
  [order, rng] = shuffle(rng, candidates);
  const permissive: number[] = [];
  for (const { s, i } of order) {
    if (permissive.length >= params.permissiveCount) break;
    if (permissive.every((k) => dist(shapes[k].c, s.c) > S * 1.3)) permissive.push(i);
  }

  const cells: TissueCell[] = shapes.map((s, id) => {
    const base: TissueCell = {
      id,
      c: s.c,
      radii: s.radii,
      rmax: Math.max(...s.radii),
      permissive: permissive.includes(id),
      receptors: [],
      infected: false,
      pulse: 0,
    };
    if (!base.permissive) return base;
    const receptors: Receptor[] = [];
    const count = 18;
    for (let k = 0; k < count; k++) {
      const a = ((k + 0.5 * hash2(id, k, seed)) / count) * TAU;
      const b = membranePoint(base, a);
      const n = membraneNormal(base, a);
      receptors.push({ base: b, tip: vec(b.x + n.x * 12, b.y + n.y * 12), angle: Math.atan2(n.y, n.x) });
    }
    return { ...base, receptors };
  });

  const grid = buildGrid(cells, width, height, 20, 11);
  const map: TissueMap = { width, height, start, exit: { x: start.x, y: start.y, r: 120 }, grid };
  return { map, cells, rng };
}

/* ------------------------------------------------------------ navigation */

function buildGrid(
  cells: readonly TissueCell[],
  width: number,
  height: number,
  size: number,
  clearance: number,
): NavGrid {
  const cols = Math.ceil(width / size);
  const rows = Math.ceil(height / size);
  const free: number[] = new Array(cols * rows).fill(0);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const p = vec((i + 0.5) * size, (j + 0.5) * size);
      if (p.x < 12 || p.y < 12 || p.x > width - 12 || p.y > height - 12) continue;
      free[j * cols + i] = nearestCell(cells, p).d > clearance ? 1 : 0;
    }
  }
  return { size, cols, rows, free };
}

const nodeOf = (g: NavGrid, p: Vec2): number => {
  const i = clamp(Math.floor(p.x / g.size), 0, g.cols - 1);
  const j = clamp(Math.floor(p.y / g.size), 0, g.rows - 1);
  return j * g.cols + i;
};
const centreOf = (g: NavGrid, n: number): Vec2 =>
  vec(((n % g.cols) + 0.5) * g.size, (Math.floor(n / g.cols) + 0.5) * g.size);

/** The free node nearest to p, searching outward in rings. */
export function nearestFree(g: NavGrid, p: Vec2): number {
  const n0 = nodeOf(g, p);
  if (g.free[n0]) return n0;
  const ci = n0 % g.cols;
  const cj = Math.floor(n0 / g.cols);
  for (let ring = 1; ring < 8; ring++) {
    let best = -1;
    let bestD = Infinity;
    for (let dj = -ring; dj <= ring; dj++) {
      for (let di = -ring; di <= ring; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== ring) continue;
        const i = ci + di;
        const j = cj + dj;
        if (i < 0 || j < 0 || i >= g.cols || j >= g.rows) continue;
        const n = j * g.cols + i;
        if (!g.free[n]) continue;
        const d = dist(centreOf(g, n), p);
        if (d < bestD) {
          bestD = d;
          best = n;
        }
      }
    }
    if (best >= 0) return best;
  }
  return -1;
}

/** Is the straight segment clear of membranes by `clearance`? */
export function lineOfSight(
  cells: readonly TissueCell[],
  a: Vec2,
  b: Vec2,
  clearance: number,
): boolean {
  const d = dist(a, b);
  const steps = Math.max(1, Math.ceil(d / 12));
  for (let k = 1; k < steps; k++) {
    const t = k / steps;
    const p = vec(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
    if (nearestCell(cells, p).d < clearance) return false;
  }
  return true;
}

/**
 * Breadth-first search on the grid, then string-pulled so the path hugs the
 * channels. Returns waypoints after `from`, ending exactly at `to`, or null.
 */
export function findPath(
  map: TissueMap,
  cells: readonly TissueCell[],
  from: Vec2,
  to: Vec2,
  maxNodes = Infinity,
): Vec2[] | null {
  const g = map.grid;
  const s = nearestFree(g, from);
  const t = nearestFree(g, to);
  if (s < 0 || t < 0) return null;
  const prev = new Int32Array(g.cols * g.rows).fill(-1);
  prev[s] = s;
  const queue = new Int32Array(g.cols * g.rows);
  let head = 0;
  let tail = 0;
  queue[tail++] = s;
  let seen = 0;
  while (head < tail) {
    const n = queue[head++];
    if (n === t) break;
    if (++seen > maxNodes) return null;
    const i = n % g.cols;
    const j = (n - i) / g.cols;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const ii = i + di;
        const jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= g.cols || jj >= g.rows) continue;
        const m = jj * g.cols + ii;
        if (!g.free[m] || prev[m] >= 0) continue;
        // No corner cutting through a wall.
        if (di && dj && (!g.free[j * g.cols + ii] || !g.free[jj * g.cols + i])) continue;
        prev[m] = n;
        queue[tail++] = m;
      }
    }
  }
  if (prev[t] < 0) return null;
  const nodes: Vec2[] = [];
  for (let n = t; n !== s; n = prev[n]) nodes.push(centreOf(g, n));
  nodes.reverse();
  nodes.push(to);

  // String pulling: skip ahead while the way is clear.
  const out: Vec2[] = [];
  let anchor = from;
  let k = 0;
  while (k < nodes.length) {
    let far = k;
    for (let m = nodes.length - 1; m > k; m--) {
      if (lineOfSight(cells, anchor, nodes[m], 9)) {
        far = m;
        break;
      }
    }
    out.push(nodes[far]);
    anchor = nodes[far];
    k = far + 1;
  }
  return out;
}

/** A random free point within `reach` of `near`. */
export function randomFreePoint(
  map: TissueMap,
  rng: Rng,
  near: Vec2,
  reach: number,
): [Vec2, Rng] {
  const g = map.grid;
  let r = rng;
  for (let tries = 0; tries < 40; tries++) {
    let u: number, v: number;
    [u, r] = nextFloat(r);
    [v, r] = nextFloat(r);
    const p = vec(near.x + (u * 2 - 1) * reach, near.y + (v * 2 - 1) * reach);
    if (p.x < 0 || p.y < 0 || p.x > map.width || p.y > map.height) continue;
    const n = nodeOf(g, p);
    if (g.free[n]) return [centreOf(g, n), r];
  }
  return [near, r];
}

/**
 * Points every `step` units along a polyline, within `half` of the point at
 * fraction `at` of its length: a patrol beat across one stretch of a route.
 */
export function beatAround(line: readonly Vec2[], at: number, half: number, step = 40): Vec2[] {
  if (line.length < 2) return line.slice();
  const cum = [0];
  for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + dist(line[i - 1], line[i]));
  const L = cum[cum.length - 1];
  const centre = at * L;
  const lo = Math.max(0, centre - half);
  const hi = Math.min(L, centre + half);
  const out: Vec2[] = [];
  let seg = 1;
  for (let s = lo; s <= hi + 1e-6; s += step) {
    while (seg < line.length - 1 && cum[seg] < s) seg++;
    const a = line[seg - 1], b = line[seg];
    const u = cum[seg] - cum[seg - 1] < 1e-9 ? 0 : (s - cum[seg - 1]) / (cum[seg] - cum[seg - 1]);
    out.push(vec(a.x + (b.x - a.x) * clamp(u, 0, 1), a.y + (b.y - a.y) * clamp(u, 0, 1)));
  }
  return out;
}
