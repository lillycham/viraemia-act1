// Finding the way: a grid over the corridors, line of sight, paths, and the
// beats that patrols walk.

import { clamp, dist, vec, type Vec2 } from "../geom";
import { nextFloat, type Rng } from "../rng";
import { type TissueCell, type NavGrid, type TissueMap, nearestCell } from "./shape";

/** Can a virion get to p from the pocket? */
export function reachableAt(map: TissueMap, cells: readonly TissueCell[], p: Vec2): boolean {
  const g = map.grid;
  const n0 = nodeOf(g, p);
  const ci = n0 % g.cols, cj = Math.floor(n0 / g.cols);
  for (let dj = -2; dj <= 2; dj++) {
    for (let di = -2; di <= 2; di++) {
      const i = ci + di, j = cj + dj;
      if (i < 0 || j < 0 || i >= g.cols || j >= g.rows) continue;
      const n = j * g.cols + i;
      if (g.free[n] && lineOfSight(cells, p, centreOf(g, n), 6)) return true;
    }
  }
  return false;
}

/* ------------------------------------------------------------ navigation */

/** Free nodes with clearance, keeping only those connected to the pocket. */
export function buildGrid(
  cells: readonly TissueCell[],
  width: number,
  height: number,
  size: number,
  clearance: number,
  from: Vec2,
): NavGrid {
  const cols = Math.ceil(width / size);
  const rows = Math.ceil(height / size);
  const open: number[] = new Array(cols * rows).fill(0);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const p = vec((i + 0.5) * size, (j + 0.5) * size);
      if (p.x < 12 || p.y < 12 || p.x > width - 12 || p.y > height - 12) continue;
      open[j * cols + i] = nearestCell(cells, p).d > clearance ? 1 : 0;
    }
  }
  // Flood from the pocket: sealed-off voids at junctions are not part of the level.
  const free: number[] = new Array(cols * rows).fill(0);
  const s = clamp(Math.floor(from.y / size), 0, rows - 1) * cols + clamp(Math.floor(from.x / size), 0, cols - 1);
  if (!open[s]) return { size, cols, rows, free: open };
  const stack = [s];
  free[s] = 1;
  while (stack.length) {
    const n = stack.pop()!;
    const i = n % cols, j = (n - i) / cols;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= cols || jj >= rows) continue;
      const m = jj * cols + ii;
      if (open[m] && !free[m]) {
        free[m] = 1;
        stack.push(m);
      }
    }
  }
  return { size, cols, rows, free };
}

export const nodeOf = (g: NavGrid, p: Vec2): number => {
  const i = clamp(Math.floor(p.x / g.size), 0, g.cols - 1);
  const j = clamp(Math.floor(p.y / g.size), 0, g.rows - 1);
  return j * g.cols + i;
};

export const centreOf = (g: NavGrid, n: number): Vec2 =>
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
  return findPathOn(map.grid, (a, b) => lineOfSight(cells, a, b, 9), from, to, maxNodes);
}

/** Grid search for any level: `clear` says whether a straight move is safe. */
export function findPathOn(
  g: NavGrid,
  clear: (a: Vec2, b: Vec2) => boolean,
  from: Vec2,
  to: Vec2,
  maxNodes = Infinity,
): Vec2[] | null {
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
      if (clear(anchor, nodes[m])) {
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
  map: { readonly width: number; readonly height: number; readonly grid: NavGrid },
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

/* ------------------------------------------------------------ gates */
