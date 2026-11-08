// Inside the host cell, at genome scale. The nucleus fills one corner; sheets
// of ER wrap round it in layers, as the real ER grows out of the nuclear
// envelope. Each layer has a gap or two, never lined up with the next, so the
// way in winds. Mitochondria sit in the corridors as cover. The goal is the
// ribosome-studded rough ER beside the nucleus, where a positive-strand RNA
// virus builds its replication factory.
//
// Walls are signed-distance functions, so movement, sight and the nav grid
// all ask the same question: how far is p from the nearest membrane?

import { clamp, dist, vec, type Vec2 } from "./geom";
import { nextFloat, nextRange, rngFrom, type Rng } from "./rng";
import { beatAround, findPathOn, type NavGrid } from "./tissue";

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

export interface Interior {
  readonly width: number;
  readonly height: number;
  readonly nucleus: Ellipse;
  /** Walls, in short chunks for fast distance queries. */
  readonly ribbons: readonly Ribbon[];
  /** The same ER as whole sheets, for drawing. */
  readonly sheets: readonly { readonly pts: readonly Vec2[]; readonly rough: boolean; readonly half: number }[];
  readonly mitochondria: readonly Ellipse[];
  /** Where the genome is released, just inside the plasma membrane. */
  readonly entry: Vec2;
  /** Places on the rough ER where a factory can be built. */
  readonly sites: readonly Vec2[];
  /** Patrol beats for the sensors, one per corridor. */
  readonly beats: readonly (readonly Vec2[])[];
  readonly grid: NavGrid;
}

/** The plasma membrane: the left wall, gently curved. */
export const membraneX = (y: number): number => 46 + Math.sin(y * 0.0031) * 24;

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
  let d = Math.min(cutoff, p.x - membraneX(p.y), p.y - 6, io.height - 6 - p.y, io.width - 6 - p.x);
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

/* ------------------------------------------------------------ generation */

export function generateInterior(seed: number): Interior {
  let rng: Rng = rngFrom(seed ^ 0xce11);
  const width = 2500;
  const height = 1900;
  const nucleus: Ellipse = { c: vec(width * 0.87, height * 0.9), rx: 600, ry: 470, rot: 0 };
  const ringAt = (theta: number, d: number): Vec2 =>
    vec(nucleus.c.x + (nucleus.rx + d) * Math.cos(theta), nucleus.c.y + (nucleus.ry + d) * Math.sin(theta));
  const inside = (p: Vec2, pad: number) =>
    p.x > membraneX(p.y) + pad && p.x < width - pad && p.y > pad && p.y < height - pad;

  // Layers of ER, inner to outer. Corridors run between them.
  const layers = 5;
  const spacing = 205;
  const firstD = 165;
  const half = 17;
  const wob1 = rngFrom(seed).state % 1000 / 1000 * TAU;
  const ribbons: Ribbon[] = [];
  const sheets: { pts: Vec2[]; rough: boolean; half: number }[] = [];
  const addSheet = (pts: Vec2[], rough: boolean): void => {
    sheets.push({ pts, rough, half });
    // Short chunks, each with its own box, so distance queries skip most of them.
    for (let i = 0; i < pts.length - 1; i += 8) {
      const chunk = pts.slice(i, i + 9);
      const xs = chunk.map((p) => p.x), ys = chunk.map((p) => p.y);
      ribbons.push({
        pts: chunk, half, rough,
        box: { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) },
      });
    }
  };
  const gapsOf: number[][] = [];
  // The visible arc: from pointing down-left to pointing up-right.
  const thetaLo = Math.PI * 0.62;
  const thetaHi = Math.PI * 1.62;
  for (let k = 0; k < layers; k++) {
    const d0 = firstD + k * spacing;
    const dAt = (t: number) => d0 + Math.sin(t * 5 + wob1 + k * 1.7) * 22 + Math.sin(t * 11 + k) * 8;
    // Visible part of this ring.
    const ts: number[] = [];
    for (let t = thetaLo; t <= thetaHi; t += 0.004) if (inside(ringAt(t, dAt(t)), 30)) ts.push(t);
    if (ts.length < 2) { gapsOf.push([]); continue; }
    const lo = ts[0], hi = ts[ts.length - 1];
    const R = nucleus.rx + d0;
    const gapW = 120 / R;
    // Gaps: the inner ring has one, outer rings two, and never close to the
    // gaps of the ring inside, so each layer is a corridor you must walk.
    const want = k === 0 ? 1 : 2;
    const gaps: number[] = [];
    for (let tries = 0; tries < 200 && gaps.length < want; tries++) {
      let u: number;
      [u, rng] = nextFloat(rng);
      const g = lo + 0.12 + u * (hi - lo - 0.24);
      const prev = gapsOf[k - 1] ?? [];
      if (prev.some((q) => Math.abs(q - g) < 0.32)) continue;
      if (gaps.some((q) => Math.abs(q - g) < 0.5)) continue;
      gaps.push(g);
    }
    gaps.sort((a, b) => a - b);
    gapsOf.push(gaps);
    // Cut the ring into ribbons at the gaps. Ends run past the map edge so
    // nothing slips round them.
    const cuts = [lo - 0.08, ...gaps.flatMap((g) => [g - gapW / 2, g + gapW / 2]), hi + 0.08];
    for (let s = 0; s + 1 < cuts.length; s += 2) {
      const a = cuts[s], b = cuts[s + 1];
      const pts: Vec2[] = [];
      for (let t = a; t <= b + 1e-9; t += 0.012) pts.push(ringAt(t, dAt(t)));
      if (pts.length < 2) continue;
      addSheet(pts, k <= 1);
    }
  }

  // Mitochondria: in the corridors, lying along them, never in a gap, and
  // only where the corridor leaves room to pass on either side.
  const mitochondria: Ellipse[] = [];
  const bare: Interior = { width, height, nucleus, ribbons, sheets, mitochondria: [], entry: vec(0, 0),
    sites: [], beats: [], grid: { size: 16, cols: 0, rows: 0, free: [] } };
  for (let k = 0; k < layers; k++) {
    for (let n = 0; n < 2; n++) {
      for (let tries = 0; tries < 30; tries++) {
        let u: number;
        [u, rng] = nextFloat(rng);
        const t = thetaLo + 0.1 + u * (thetaHi - thetaLo - 0.2);
        // Clear of the gaps, and of the beat a sensor walks round the next gap out.
        if ((gapsOf[k] ?? []).some((g) => Math.abs(g - t) < 0.2)) continue;
        if ((gapsOf[k + 1] ?? []).some((g) => Math.abs(g - t) < 0.55)) continue;
        const c = ringAt(t, firstD + (k + 0.5) * spacing);
        if (!inside(c, 140)) continue;
        if (mitochondria.some((m) => dist(m.c, c) < 360)) continue;
        if (wallDistance(bare, c) < 34 + 48) continue;
        let rx: number;
        [rx, rng] = nextRange(rng, 70, 100);
        // Tangent to the ring, so it narrows the corridor without closing it.
        const tx = -(nucleus.rx + firstD) * Math.sin(t), ty = (nucleus.ry + firstD) * Math.cos(t);
        mitochondria.push({ c, rx, ry: 34, rot: Math.atan2(ty, tx) });
        break;
      }
    }
  }
  // The open cytoplasm outside the layers: loose fragments of smooth ER and
  // more mitochondria, as cover on the way to the first gap.
  const entry = vec(130, height * 0.45);
  const outerD = firstD + (layers - 1) * spacing + 50;
  const beyond: Ellipse = { c: nucleus.c, rx: nucleus.rx + outerD, ry: nucleus.ry + outerD, rot: 0 };
  const openAt = (p: Vec2, room: number) =>
    inside(p, 80) && dist(p, entry) > 230 && ellipseDistance(beyond, p) > room &&
    wallDistance({ ...bare, mitochondria }, p, room + 1) > room;
  for (let n = 0; n < 40 && mitochondria.length < 14; n++) {
    let x: number, y: number, rot: number;
    [x, rng] = nextRange(rng, 0, width);
    [y, rng] = nextRange(rng, 0, height);
    [rot, rng] = nextRange(rng, 0, Math.PI);
    const c = vec(x, y);
    if (openAt(c, 150)) mitochondria.push({ c, rx: 85, ry: 36, rot });
  }
  for (let n = 0, made = 0; n < 60 && made < 7; n++) {
    let x: number, y: number, a: number, len: number, bend: number;
    [x, rng] = nextRange(rng, 0, width);
    [y, rng] = nextRange(rng, 0, height);
    [a, rng] = nextRange(rng, 0, Math.PI);
    [len, rng] = nextRange(rng, 170, 320);
    [bend, rng] = nextRange(rng, -0.7, 0.7);
    const pts: Vec2[] = [];
    for (let s = -len / 2; s <= len / 2; s += 16) {
      const t = a + bend * (s / len);
      pts.push(vec(x + Math.cos(t) * s, y + Math.sin(t) * s + Math.sin(s * 0.02) * 10));
    }
    if (!pts.every((p) => openAt(p, 110))) continue;
    addSheet(pts, false);
    made++;
  }

  const shell: Interior = {
    width, height, nucleus, ribbons, sheets, mitochondria, entry,
    sites: [], beats: [], grid: { size: 16, cols: 0, rows: 0, free: [] },
  };
  const grid = buildInteriorGrid(shell, 16, 13);
  const withGrid: Interior = { ...shell, grid };

  // Factory sites: in the innermost corridor, against the rough ER, away from
  // its one gap so the last stretch is a walk past a sensor.
  const sites: Vec2[] = [];
  const g0 = gapsOf[0]?.[0] ?? (thetaLo + thetaHi) / 2;
  for (const off of [-0.55, 0.55]) {
    const p = ringAt(g0 + off, firstD * 0.5);
    if (inside(p, 60) && wallDistance(withGrid, p) > 30) sites.push(p);
  }
  if (sites.length === 0) sites.push(ringAt(g0, firstD * 0.5));

  // One sensor beat per corridor, centred on the corridor's gap to the next
  // layer in: the way through is watched.
  const beats: Vec2[][] = [];
  for (let k = 0; k < layers; k++) {
    const g = (gapsOf[k] ?? [])[0];
    if (g === undefined) continue;
    const mid = firstD + (k + 0.5) * spacing - spacing;
    const line: Vec2[] = [];
    for (let t = g - 0.4; t <= g + 0.4; t += 0.02) {
      const p = ringAt(t, k === 0 ? firstD * 0.5 : mid);
      if (inside(p, 40) && wallDistance(withGrid, p) > 20) line.push(p);
    }
    if (line.length > 3) beats.push(beatAround(line, 0.5, Infinity, 40));
  }
  return { ...withGrid, sites, beats };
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
