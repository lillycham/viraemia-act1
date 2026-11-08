// Inside the host cell, at genome scale, in three regions. You come in at the
// west membrane. The nucleus sits mid-south, wrapped in layers of rough ER,
// where a positive-strand RNA virus builds its factory. Past the centrosome
// and the Golgi, the budding site waits on the east membrane. Microtubule
// rails radiate from the centrosome as fast lanes; loose ER and mitochondria
// clutter the space between.
//
// Walls are signed-distance functions, so movement, sight and the nav grid
// all ask the same question: how far is p from the nearest membrane?

import { clamp, dist, vec, type Vec2 } from "./geom";
import { nextFloat, nextRange, rngFrom, type Rng } from "./rng";
import { beatAround, findPathOn, randomFreePoint, type NavGrid } from "./tissue";

const TAU = Math.PI * 2;

export interface Ribbon {
  readonly pts: readonly Vec2[];
  readonly half: number;
  /** Rough ER: studded with ribosomes. */
  readonly rough: boolean;
  readonly box: { x0: number; y0: number; x1: number; y1: number };
}

export interface Ellipse {
  readonly c: Vec2;
  readonly rx: number;
  readonly ry: number;
  readonly rot: number;
}

export type SheetKind = "rough" | "smooth" | "golgi";
export interface Sheet {
  readonly pts: readonly Vec2[];
  readonly kind: SheetKind;
  readonly half: number;
}
export interface Rail {
  readonly a: Vec2;
  readonly b: Vec2;
}

export interface Interior {
  readonly width: number;
  readonly height: number;
  readonly nucleus: Ellipse;
  /** Walls, in short chunks for fast distance queries. */
  readonly ribbons: readonly Ribbon[];
  /** The same membranes as whole sheets, for drawing. */
  readonly sheets: readonly Sheet[];
  readonly mitochondria: readonly Ellipse[];
  /** Where the genome is released, just inside the plasma membrane. */
  readonly entry: Vec2;
  /** Places on the rough ER where a factory can be built. */
  readonly sites: readonly Vec2[];
  /** Patrol beats for the sensors. */
  readonly beats: readonly (readonly Vec2[])[];
  /** Microtubules: fast lanes out from the centrosome. */
  readonly rails: readonly Rail[];
  readonly centrosome: Vec2;
  /** Where pieces bud off through the east membrane. */
  readonly budding: Vec2;
  /** Where proteasomes start. */
  readonly proteasomes: readonly Vec2[];
  readonly grid: NavGrid;
}

/** The plasma membrane: the west wall, where you came in, gently curved. */
export const membraneX = (y: number): number => 46 + Math.sin(y * 0.0031) * 24;
/** The east wall, where offspring bud. */
export const membraneRightX = (y: number): number => 4200 - 46 - Math.sin(y * 0.0029 + 1) * 24;

/* ------------------------------------------------------------ distances */

function segDist(p: Vec2, a: Vec2, b: Vec2): number {
  const abx = b.x - a.x, aby = b.y - a.y;
  const l2 = abx * abx + aby * aby;
  const u = l2 < 1e-9 ? 0 : clamp(((p.x - a.x) * abx + (p.y - a.y) * aby) / l2, 0, 1);
  return Math.hypot(p.x - a.x - abx * u, p.y - a.y - aby * u);
}

function ribbonDistance(r: Ribbon, p: Vec2, cutoff: number): number {
  if (p.x < r.box.x0 - cutoff || p.x > r.box.x1 + cutoff || p.y < r.box.y0 - cutoff || p.y > r.box.y1 + cutoff) {
    return cutoff;
  }
  let best = Infinity;
  for (let i = 1; i < r.pts.length; i++) best = Math.min(best, segDist(p, r.pts[i - 1], r.pts[i]));
  return best - r.half;
}

/** Approximate signed distance to an ellipse (exact on the axes). */
export function ellipseDistance(e: Ellipse, p: Vec2): number {
  const dx = p.x - e.c.x, dy = p.y - e.c.y;
  const c = Math.cos(-e.rot), s = Math.sin(-e.rot);
  const lx = dx * c - dy * s, ly = dx * s + dy * c;
  const k = Math.hypot(lx / e.rx, ly / e.ry);
  return (k - 1) * Math.min(e.rx, e.ry) * (k < 1 ? 1 : Math.min(1.6, 1 + (k - 1) * 0.3));
}

/** Distance from p to the nearest wall: negative inside one. */
export function wallDistance(io: Interior, p: Vec2, cutoff = 400): number {
  let d = Math.min(cutoff, p.x - membraneX(p.y), p.y - 6, io.height - 6 - p.y, membraneRightX(p.y) - p.x);
  d = Math.min(d, ellipseDistance(io.nucleus, p));
  for (const m of io.mitochondria) {
    if (Math.abs(p.x - m.c.x) > m.rx + d || Math.abs(p.y - m.c.y) > m.rx + d) continue;
    d = Math.min(d, ellipseDistance(m, p));
  }
  for (const r of io.ribbons) d = Math.min(d, ribbonDistance(r, p, d + r.half));
  return d;
}

/** Push a disc of radius rad out of any wall it overlaps. */
export function pushOutOf(io: Interior, p: Vec2, rad: number): Vec2 {
  let q = p;
  for (let k = 0; k < 3; k++) {
    const d = wallDistance(io, q, rad + 40);
    if (d >= rad) break;
    const e = 1.5;
    const gx = wallDistance(io, vec(q.x + e, q.y), rad + 40) - wallDistance(io, vec(q.x - e, q.y), rad + 40);
    const gy = wallDistance(io, vec(q.x, q.y + e), rad + 40) - wallDistance(io, vec(q.x, q.y - e), rad + 40);
    const gl = Math.hypot(gx, gy) || 1;
    q = vec(q.x + (gx / gl) * (rad - d + 0.5), q.y + (gy / gl) * (rad - d + 0.5));
  }
  return q;
}

export function interiorSight(io: Interior, a: Vec2, b: Vec2, clearance: number): boolean {
  const steps = Math.max(1, Math.ceil(dist(a, b) / 12));
  for (let k = 1; k < steps; k++) {
    const t = k / steps;
    if (wallDistance(io, vec(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t), clearance + 1) < clearance) return false;
  }
  return true;
}

export function interiorPath(io: Interior, from: Vec2, to: Vec2, maxNodes = Infinity): Vec2[] | null {
  // Clearance above the genome radius, so a planned route never grazes a membrane.
  return findPathOn(io.grid, (a, b) => interiorSight(io, a, b, 14), from, to, maxNodes);
}

/* ------------------------------------------------------------ rails */

/** Direction of a microtubule rail under p, or null when p is off every rail. */
export function railAt(io: Interior, p: Vec2): Vec2 | null {
  for (const r of io.rails) {
    if (segDist(p, r.a, r.b) < 18) {
      const l = dist(r.a, r.b) || 1;
      return vec((r.b.x - r.a.x) / l, (r.b.y - r.a.y) / l);
    }
  }
  return null;
}

/* ------------------------------------------------------------ generation */

export function generateInterior(seed: number): Interior {
  let rng: Rng = rngFrom(seed ^ 0xce11);
  const width = 4200;
  const height = 2400;
  const nucleus: Ellipse = { c: vec(2000, 2330), rx: 680, ry: 560, rot: 0 };
  const entry = vec(140, 1150);
  const budding = vec(membraneRightX(1150) - 80, 1150);
  const centrosome = vec(3020, 720);
  const ringAt = (theta: number, d: number): Vec2 =>
    vec(nucleus.c.x + (nucleus.rx + d) * Math.cos(theta), nucleus.c.y + (nucleus.ry + d) * Math.sin(theta));
  const inside = (p: Vec2, pad: number) =>
    p.x > membraneX(p.y) + pad && p.x < membraneRightX(p.y) - pad && p.y > pad && p.y < height - pad;

  const ribbons: Ribbon[] = [];
  const sheets: Sheet[] = [];
  const addSheet = (pts: Vec2[], kind: SheetKind, half: number): void => {
    sheets.push({ pts, kind, half });
    // Short chunks, each with its own box, so distance queries skip most of them.
    for (let i = 0; i < pts.length - 1; i += 8) {
      const chunk = pts.slice(i, i + 9);
      const xs = chunk.map((p) => p.x), ys = chunk.map((p) => p.y);
      ribbons.push({
        pts: chunk, half, rough: kind === "rough",
        box: { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) },
      });
    }
  };

  // ---- Rough ER in layers round the nucleus, gaps offset layer to layer.
  const layers = 3;
  const spacing = 210;
  const firstD = 160;
  const wob = (seed % 997) / 997 * TAU;
  const gapsOf: number[][] = [];
  for (let k = 0; k < layers; k++) {
    const d0 = firstD + k * spacing;
    const dAt = (t: number) => d0 + Math.sin(t * 5 + wob + k * 1.7) * 20 + Math.sin(t * 11 + k) * 7;
    const ts: number[] = [];
    for (let t = Math.PI * 0.9; t <= Math.PI * 2.1; t += 0.004) if (inside(ringAt(t, dAt(t)), 30)) ts.push(t);
    if (ts.length < 2) { gapsOf.push([]); continue; }
    const lo = ts[0], hi = ts[ts.length - 1];
    const gapW = 120 / (nucleus.rx + d0);
    const want = k === 0 ? 1 : 2;
    const gaps: number[] = [];
    for (let tries = 0; tries < 200 && gaps.length < want; tries++) {
      let u: number;
      [u, rng] = nextFloat(rng);
      const g = lo + 0.15 + u * (hi - lo - 0.3);
      if ((gapsOf[k - 1] ?? []).some((q) => Math.abs(q - g) < 0.3)) continue;
      if (gaps.some((q) => Math.abs(q - g) < 0.5)) continue;
      gaps.push(g);
    }
    gaps.sort((a, b) => a - b);
    gapsOf.push(gaps);
    const cuts = [lo - 0.08, ...gaps.flatMap((g) => [g - gapW / 2, g + gapW / 2]), hi + 0.08];
    for (let s = 0; s + 1 < cuts.length; s += 2) {
      const pts: Vec2[] = [];
      for (let t = cuts[s]; t <= cuts[s + 1] + 1e-9; t += 0.012) pts.push(ringAt(t, dAt(t)));
      if (pts.length >= 2) addSheet(pts, "rough", 17);
    }
  }

  // ---- The Golgi: a fan of stacked cisternae beside the centrosome.
  const fanAt = -0.55;
  for (let k = 0; k < 5; k++) {
    const r = 150 + k * 30;
    const span = 0.5 - k * 0.03;
    const pts: Vec2[] = [];
    for (let t = fanAt - span; t <= fanAt + span + 1e-9; t += 0.04) {
      pts.push(vec(centrosome.x + Math.cos(t) * r, centrosome.y + Math.sin(t) * r));
    }
    addSheet(pts, "golgi", 11);
  }

  const shellOf = (mitochondria: Ellipse[], rails: Rail[]): Interior => ({
    width, height, nucleus, ribbons, sheets, mitochondria, rails, centrosome, entry, budding,
    sites: [], beats: [], proteasomes: [], grid: { size: 16, cols: 0, rows: 0, free: [] },
  });

  // ---- Microtubules: rails out from the centrosome, each as long as it runs clear.
  const rails: Rail[] = [];
  const candidates: { a: Vec2; b: Vec2; len: number; ang: number }[] = [];
  const bare = shellOf([], []);
  for (let k = 0; k < 36; k++) {
    const ang = (k / 36) * TAU + wob * 0.05;
    const dir = vec(Math.cos(ang), Math.sin(ang));
    const a = vec(centrosome.x + dir.x * 40, centrosome.y + dir.y * 40);
    if (wallDistance(bare, a) < 20) continue;
    let len = 40;
    while (len < 2600) {
      const p = vec(centrosome.x + dir.x * (len + 20), centrosome.y + dir.y * (len + 20));
      if (!inside(p, 60) || wallDistance(bare, p, 30) < 24) break;
      len += 20;
    }
    if (len > 520) candidates.push({ a, b: vec(centrosome.x + dir.x * len, centrosome.y + dir.y * len), len, ang });
  }
  candidates.sort((p, q) => q.len - p.len);
  for (const c of candidates) {
    if (rails.length >= 7) break;
    const near = rails.some((r) => {
      const ra = Math.atan2(r.b.y - r.a.y, r.b.x - r.a.x);
      return Math.abs(Math.atan2(Math.sin(ra - c.ang), Math.cos(ra - c.ang))) < 0.55;
    });
    if (!near) rails.push({ a: c.a, b: c.b });
  }
  const railGap = (p: Vec2) => Math.min(...rails.map((r) => segDist(p, r.a, r.b)), Infinity);

  // ---- Loose smooth ER and mitochondria: the clutter between regions,
  // kept off the rails so the fast lanes stay clear.
  const mitochondria: Ellipse[] = [];
  const keepClear = [entry, budding, centrosome];
  const openAt = (p: Vec2, room: number, railRoom: number) =>
    inside(p, 70) && keepClear.every((q) => dist(p, q) > 240) && railGap(p) > railRoom &&
    wallDistance(shellOf(mitochondria, rails), p, room + 1) > room;
  const loose: number[] = [];
  for (let n = 0, made = 0; n < 160 && made < 22; n++) {
    let x: number, y: number, a: number, len: number, bend: number;
    [x, rng] = nextRange(rng, 0, width);
    [y, rng] = nextRange(rng, 0, height);
    [a, rng] = nextRange(rng, 0, Math.PI);
    [len, rng] = nextRange(rng, 200, 460);
    [bend, rng] = nextRange(rng, -0.9, 0.9);
    const pts: Vec2[] = [];
    for (let s = -len / 2; s <= len / 2; s += 16) {
      const t = a + bend * (s / len);
      pts.push(vec(x + Math.cos(t) * s, y + Math.sin(t) * s));
    }
    if (!pts.every((p) => openAt(p, 95, 17 + 40))) continue;
    loose.push(sheets.length);
    addSheet(pts, "smooth", 17);
    made++;
  }
  for (let n = 0; n < 120 && mitochondria.length < 16; n++) {
    let x: number, y: number, rot: number, rx: number;
    [x, rng] = nextRange(rng, 0, width);
    [y, rng] = nextRange(rng, 0, height);
    [rot, rng] = nextRange(rng, 0, Math.PI);
    [rx, rng] = nextRange(rng, 70, 100);
    const c = vec(x, y);
    if (openAt(c, 140, rx + 45)) mitochondria.push({ c, rx, ry: 36, rot });
  }

  let io = shellOf(mitochondria, rails);
  let grid = buildInteriorGrid(io, 16, 13);
  io = { ...io, grid };
  // A layout must connect entry, factory and budding site. If clutter cut it,
  // drop the newest clutter until it connects.
  const reachableAll = (cand: Interior, sites: Vec2[]) =>
    [budding, ...sites].every((p) => interiorPath(cand, entry, p) !== null);

  // Factory sites: inside the innermost layer, either side of its one gap.
  const g0 = gapsOf[0]?.[0] ?? Math.PI * 1.5;
  const sites = [-0.5, 0.5].map((off) => ringAt(g0 + off, firstD * 0.5)).filter((p) => inside(p, 60) && wallDistance(io, p) > 30);
  if (sites.length === 0) sites.push(ringAt(g0, firstD * 0.5));
  for (let tries = 0; tries < 12 && !reachableAll(io, sites); tries++) {
    if (mitochondria.length) mitochondria.pop();
    else if (loose.length) {
      const k = loose.pop()!;
      const removed = sheets.splice(k, 1)[0];
      for (let i = ribbons.length - 1; i >= 0; i--) if (removed.pts.includes(ribbons[i].pts[0])) ribbons.splice(i, 1);
    }
    io = shellOf(mitochondria, rails);
    grid = buildInteriorGrid(io, 16, 13);
    io = { ...io, grid };
  }

  // Sensor beats: one inside each ER layer's gap, and three roaming the open
  // middle of the cell on routes between random points.
  const beats: Vec2[][] = [];
  for (let k = 0; k < layers; k++) {
    const g = (gapsOf[k] ?? [])[0];
    if (g === undefined) continue;
    const d = k === 0 ? firstD * 0.5 : firstD + (k - 0.5) * spacing;
    const line: Vec2[] = [];
    for (let t = g - 0.4; t <= g + 0.4; t += 0.02) {
      const p = ringAt(t, d);
      if (inside(p, 40) && wallDistance(io, p) > 20) line.push(p);
    }
    if (line.length > 3) beats.push(beatAround(line, 0.5, Infinity, 40));
  }
  for (let n = 0, made = 0; n < 30 && made < 3; n++) {
    let a: Vec2, b: Vec2;
    [a, rng] = randomFreePoint(io, rng, vec(900 + made * 1000, 900), 450);
    [b, rng] = randomFreePoint(io, rng, a, 420);
    if (dist(a, b) < 250 || dist(a, entry) < 500) continue;
    const path = interiorPath(io, a, b, 6000);
    if (!path) continue;
    beats.push(beatAround([a, ...path], 0.5, Infinity, 40));
    made++;
  }

  // Proteasomes start scattered through the cytoplasm.
  const proteasomes: Vec2[] = [];
  for (let n = 0; n < 7; n++) {
    let p: Vec2;
    [p, rng] = randomFreePoint(io, rng, vec(600 + n * 480, 400 + (n % 3) * 500), 300);
    if (dist(p, entry) > 400) proteasomes.push(p);
  }

  return { ...io, sites, beats, proteasomes };
}

function buildInteriorGrid(io: Interior, size: number, clearance: number): NavGrid {
  const cols = Math.ceil(io.width / size);
  const rows = Math.ceil(io.height / size);
  const open: number[] = new Array(cols * rows).fill(0);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      open[j * cols + i] = wallDistance(io, vec((i + 0.5) * size, (j + 0.5) * size), clearance + 1) > clearance ? 1 : 0;
    }
  }
  // Keep only what connects to the entry.
  const free: number[] = new Array(cols * rows).fill(0);
  const s = Math.floor(io.entry.y / size) * cols + Math.floor(io.entry.x / size);
  const stack = open[s] ? [s] : [];
  if (open[s]) free[s] = 1;
  while (stack.length) {
    const n = stack.pop()!;
    const i = n % cols, j = (n - i) / cols;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= cols || jj >= rows) continue;
      const m = jj * cols + ii;
      if (open[m] && !free[m]) { free[m] = 1; stack.push(m); }
    }
  }
  return { size, cols, rows, free };
}
