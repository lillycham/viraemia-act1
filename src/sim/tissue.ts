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
  /** The way in to each permissive cell, with its chokepoints. */
  readonly ways: readonly Way[];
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
  /** Gap between cells pressed together: too narrow for anything to pass. */
  readonly sealGap: number;
  /** Width of a chokepoint: a virion fits, with little room to spare. */
  readonly chokeWidth: number;
  /** Side branches off the routes: dead ends and false shortcuts. */
  readonly branches: number;
  /** Extra links between routes: a longer way round a guard. */
  readonly links: number;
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

interface Shape {
  readonly c: Vec2;
  readonly radii: number[];
  /** Neighbour index -> how many angles that neighbour's bisector bounds. */
  readonly near: Map<number, number>;
}

const pairKey = (a: number, b: number): number => Math.min(a, b) * 100000 + Math.max(a, b);

/**
 * Cut each cell from the Voronoi diagram of the sites, with a gap of
 * gapOf(i, j) between neighbours i and j, then round the corners.
 */
function carve(
  live: readonly Vec2[],
  gapOf: (i: number, j: number) => number,
  S: number,
  seed: number,
  start: Vec2,
  pocketClear: number,
): Shape[] {
  const rmaxCap = S * 0.95;
  return live.map((site, idx) => {
    const raw: number[] = [];
    const near = new Map<number, number>();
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
      let by = -1;
      for (let n = 0; n < live.length; n++) {
        if (n === idx) continue;
        const mx = live[n].x - site.x;
        const my = live[n].y - site.y;
        const D = Math.hypot(mx, my);
        if (D > S * 2.4) continue;
        const along = (dx * mx + dy * my) / D;
        if (along <= 0.01) continue;
        const t = (D / 2 - gapOf(idx, n) / 2) / along;
        if (t < r) {
          r = t;
          by = n;
        }
      }
      if (by >= 0) near.set(by, (near.get(by) ?? 0) + 1);
      // Dents only where the cell does not press on a neighbour: a sealed
      // junction stays sealed.
      if (dent > 0 && (by < 0 || gapOf(idx, by) > 20)) {
        const off = Math.atan2(Math.sin(a - dentAt), Math.cos(a - dentAt));
        r *= 1 - dent * Math.exp(-(off * off) / 0.35);
      }
      // Keep the landing pocket open: no membrane within `pocketClear` of it.
      while (r > 30 && Math.hypot(site.x + dx * r - start.x, site.y + dy * r - start.y) < pocketClear) r -= 4;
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
    return { c: site, radii: sm, near };
  });
}

/** One way in: the path from the pocket to a permissive cell, and where it narrows. */
export interface Way {
  readonly target: number;
  readonly tip: Vec2;
  readonly chokes: readonly Vec2[];
}

export function generateTissue(
  seed: number,
  params: TissueParams,
): { map: TissueMap; cells: TissueCell[]; rng: Rng } {
  const { width, height, spacing: S } = params;
  let rng = rngFrom(seed ^ 0x5eed);
  const start = vec(Math.round(S * 0.7), Math.round(height / 2));
  const pocketClear = 150;

  // Jittered hexagonal sites, with one ring beyond each edge.
  const rowH = S * 0.88;
  const live: Vec2[] = [];
  for (let j = -1; j * rowH < height + rowH; j++) {
    for (let i = -1; i * S < width + S; i++) {
      let jx: number, jy: number;
      [jx, rng] = nextRange(rng, -0.3, 0.3);
      [jy, rng] = nextRange(rng, -0.3, 0.3);
      const p = vec((i + (j & 1 ? 0.5 : 0)) * S + jx * S, j * rowH + jy * rowH);
      if (dist(p, start) > params.pocketRadius) live.push(p);
    }
  }
  const outside = (p: Vec2) => p.x < 0 || p.y < 0 || p.x > width || p.y > height;

  // ---- The maze, carved out of solid tissue. Every cell-cell contact starts
  // sealed, as by a tight junction. A corridor is the gap along one contact,
  // and corridors meet where three cells meet. Carve a winding route from the
  // pocket to each permissive cell, then side branches (dead ends and false
  // shortcuts) and links between routes (a second way round a guard).
  const probe = carve(live, () => (params.gapMin + params.gapMax) / 2, S, seed, start, pocketClear);
  // The neighbours of each cell, in order round it. Two corridors along one
  // cell meet at a junction when their other cells are next in that order.
  const nbr: Set<number>[] = live.map(() => new Set());
  probe.forEach((s, i) => s.near.forEach((count, n) => {
    if (count < 2) return;
    nbr[i].add(n);
    nbr[n].add(i);
  }));
  const ring = nbr.map((set, i) => [...set].sort((p, q) =>
    Math.atan2(live[p].y - live[i].y, live[p].x - live[i].x) -
    Math.atan2(live[q].y - live[i].y, live[q].x - live[i].x)));
  const corridorSet = new Set<number>();
  nbr.forEach((set, i) => set.forEach((n) => {
    if (!outside(live[i]) && !outside(live[n])) corridorSet.add(pairKey(i, n));
  }));
  const corridors = [...corridorSet].sort((p, q) => p - q);
  const ends = (e: number): [number, number] => [Math.floor(e / 100000), e % 100000];
  const meets = (e: number): number[] => {
    const out: number[] = [];
    const [x, y] = ends(e);
    for (const [a, b] of [[x, y], [y, x]]) {
      const r = ring[a];
      const k = r.indexOf(b);
      if (k < 0 || r.length < 2) continue;
      for (const c of [r[(k + 1) % r.length], r[(k - 1 + r.length) % r.length]]) {
        const key = pairKey(a, c);
        if (corridorSet.has(key)) out.push(key);
      }
    }
    return out;
  };
  const midOf = (e: number): Vec2 => {
    const [a, b] = ends(e);
    return vec((live[a].x + live[b].x) / 2, (live[a].y + live[b].y) / 2);
  };

  // Permissive cells sit deep in the map, apart from each other.
  const candidates = probe
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => {
      const rm = Math.max(...s.radii) + 60;
      return s.c.x > width * 0.5 && s.c.x + rm < width && s.c.y - rm > 0 && s.c.y + rm < height;
    });
  let order: typeof candidates;
  [order, rng] = shuffle(rng, candidates);
  const permissive: number[] = [];
  for (const { s, i } of order) {
    if (permissive.length >= params.permissiveCount) break;
    if (permissive.every((k) => dist(probe[k].c, s.c) > S * 1.3)) permissive.push(i);
  }

  const opened = new Set<number>();
  // Random costs make the routes wind instead of running straight.
  const cost = (e: number, reuse: number): number =>
    opened.has(e) ? reuse : 1 + 2.4 * hash2(e % 99991, Math.floor(e / 100000), seed + 17);
  const route = (from: readonly number[], goal: (e: number) => boolean, reuse: number): number[] | null => {
    const d = new Map<number, number>();
    const prev = new Map<number, number>();
    const done = new Set<number>();
    for (const e of from) d.set(e, cost(e, reuse));
    for (;;) {
      let u = -1;
      let best = Infinity;
      for (const [e, v] of d) if (!done.has(e) && v < best) { best = v; u = e; }
      if (u < 0) return null;
      if (goal(u)) {
        const out = [u];
        while (prev.has(out[0])) out.unshift(prev.get(out[0])!);
        return out;
      }
      done.add(u);
      for (const v of meets(u)) {
        const alt = best + cost(v, reuse);
        if (alt < (d.get(v) ?? Infinity)) { d.set(v, alt); prev.set(v, u); }
      }
    }
  };
  const pocketDoors = corridors.filter((e) => {
    const [a, b] = ends(e);
    const near = params.pocketRadius + S * 0.75;
    return dist(live[a], start) < near && dist(live[b], start) < near && dist(midOf(e), start) < params.pocketRadius + S * 0.45;
  });
  const routes: number[][] = [];
  for (const t of permissive) {
    // Later routes may branch off earlier ones: a trunk with forks.
    const from = [...pocketDoors, ...opened];
    const r = route(from, (e) => ends(e).includes(t), 0.4);
    if (!r) continue;
    r.forEach((e) => opened.add(e));
    routes.push(r);
  }
  // Side branches: short walks off the routes. Most end blind.
  for (let k = 0; k < params.branches && opened.size > 0; k++) {
    const pool = [...opened];
    let u: number;
    [u, rng] = nextFloat(rng);
    let at = pool[Math.floor(u * pool.length)];
    let len: number;
    [len, rng] = nextRange(rng, 2, 5);
    for (let step = 0; step < Math.floor(len); step++) {
      const next = meets(at).filter((e) => !opened.has(e) && !ends(e).some((c) => permissive.includes(c)));
      if (!next.length) break;
      [u, rng] = nextFloat(rng);
      at = next[Math.floor(u * next.length)];
      opened.add(at);
    }
  }
  // Links between two routes: a longer way round, avoiding what is open.
  for (let k = 0; k < params.links && routes.length > 1; k++) {
    const a = routes[k % routes.length], b = routes[(k + 1) % routes.length];
    const from = a[Math.floor(a.length * 0.5)];
    const to = b[Math.floor(b.length * 0.6)];
    const r = route([from], (e) => e === to, 6);
    r?.forEach((e) => opened.add(e));
  }

  const narrow = new Map<number, number>();
  const gapOf = (i: number, j: number): number => {
    const k = pairKey(i, j);
    if (!opened.has(k)) return params.sealGap;
    return narrow.get(k) ?? params.gapMin + (params.gapMax - params.gapMin) * hash2(Math.min(i, j), Math.max(i, j), seed);
  };

  const build = () => {
    const shapes = carve(live, gapOf, S, seed, start, pocketClear);
    const bare: TissueCell[] = shapes.map((s, id) => ({
      id, c: s.c, radii: s.radii, rmax: Math.max(...s.radii),
      permissive: permissive.includes(id), receptors: [], infected: false, pulse: 0,
    }));
    const grid = buildGrid(bare, width, height, 12, 6, start);
    const map: TissueMap = { width, height, start, exit: { x: start.x, y: start.y, r: 90 }, grid, ways: [] };
    // Receptors only where a virion can actually reach them.
    const cells = bare.map((c) => {
      if (!c.permissive) return c;
      const receptors: Receptor[] = [];
      for (let k = 0; k < 24; k++) {
        const a = ((k + 0.5 * hash2(c.id, k, seed)) / 24) * TAU;
        const b = membranePoint(c, a);
        const n = membraneNormal(c, a);
        const tip = vec(b.x + n.x * 12, b.y + n.y * 12);
        if (nearestCell(bare, tip).d < 9) continue;
        if (!reachableAt(map, bare, tip)) continue;
        receptors.push({ base: b, tip, angle: Math.atan2(n.y, n.x) });
      }
      return { ...c, receptors };
    });
    return { cells, map };
  };

  // Open up any target the maze walled in: reopen the sealed contact on the
  // edge of the reachable space that lies nearest the target, until it connects.
  let built = build();
  for (let tries = 0; tries < 40; tries++) {
    const shut = built.cells.find((c) => c.permissive && c.receptors.length < 3);
    if (!shut) break;
    const g = built.map.grid;
    let bestKey = -1;
    let bestD = Infinity;
    for (const e of corridors) {
      if (opened.has(e)) continue;
      const [ea, eb] = ends(e);
      const A = built.cells[ea], B = built.cells[eb];
      const mid = membranePoint(A, Math.atan2(B.c.y - A.c.y, B.c.x - A.c.x));
      // Does reachable space touch this contact?
      const n0 = nodeOf(g, mid);
      const ci = n0 % g.cols, cj = Math.floor(n0 / g.cols);
      let touches = false;
      for (let dj = -14; dj <= 14 && !touches; dj++) {
        for (let di = -14; di <= 14 && !touches; di++) {
          const i = ci + di, j = cj + dj;
          if (i >= 0 && j >= 0 && i < g.cols && j < g.rows && g.free[j * g.cols + i]) touches = true;
        }
      }
      if (!touches) continue;
      const d = dist(mid, shut.c);
      if (d < bestD) { bestD = d; bestKey = e; }
    }
    if (bestKey < 0) break;
    opened.add(bestKey);
    built = build();
  }

  // ---- Chokepoints: on each way in, narrow the channel twice, at about 45%
  // and 80% of the way. These are where the patrols stand.
  const chokeAt = [0.45, 0.8];
  const plan: { target: number; tip: Vec2; picks: { key: number; at: Vec2 }[] }[] = [];
  const reachable = built.cells.filter((c) => c.permissive && c.receptors.length > 0);
  for (const c of reachable) {
    const tip = c.receptors.reduce((a, r) => dist(r.tip, start) < dist(a.tip, start) ? r : a).tip;
    const path = findPath(built.map, built.cells, start, tip);
    if (!path) continue;
    const line = [start, ...path];
    const samples = beatAround(line, 0.5, Infinity, 15);
    const picks: { key: number; at: Vec2 }[] = [];
    for (const f of chokeAt) {
      const k0 = Math.floor(f * (samples.length - 1));
      for (let d = 0; d < samples.length; d++) {
        const k = k0 + (d % 2 ? -(d + 1) / 2 : d / 2);
        const p = samples[k];
        if (!p) continue;
        const two = built.cells
          .map((cell) => ({ cell, d: cellDistance(cell, p) }))
          .sort((x, y) => x.d - y.d)
          .slice(0, 2);
        if (two.length < 2 || two[1].d > params.gapMax) continue;
        if (two.some((t) => t.cell.permissive)) continue;
        const key = pairKey(two[0].cell.id, two[1].cell.id);
        if (!opened.has(key) || picks.some((q) => q.key === key)) continue;
        picks.push({ key, at: p });
        break;
      }
    }
    plan.push({ target: c.id, tip, picks });
  }
  for (const p of plan) for (const q of p.picks) narrow.set(q.key, params.chokeWidth);
  built = build();
  // A choke must narrow a way, never close it: undo any that walled a target in.
  for (let tries = 0; tries < 3; tries++) {
    const shut = plan.filter((p) => built.cells[p.target].receptors.length < 3 && p.picks.length > 0);
    if (!shut.length) break;
    for (const p of shut) {
      for (const q of p.picks) narrow.delete(q.key);
      p.picks = [];
    }
    built = build();
  }

  const ways: Way[] = plan
    .filter((p) => built.cells[p.target].receptors.length > 0)
    .map((p) => {
      const cell = built.cells[p.target];
      const tip = cell.receptors.reduce((a, r) => dist(r.tip, start) < dist(a.tip, start) ? r : a).tip;
      return { target: p.target, tip, chokes: p.picks.map((q) => q.at) };
    });
  return { map: { ...built.map, ways }, cells: built.cells, rng };
}

/** Can a virion get to p from the pocket? */
function reachableAt(map: TissueMap, cells: readonly TissueCell[], p: Vec2): boolean {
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
function buildGrid(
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
