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
import { beatAround, centreOf, findPathOn, nearestFree, randomFreePoint, type NavGrid } from "./tissue";
import type { Family } from "./types";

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

export type SheetKind = "rough" | "smooth" | "golgi" | "envelope";
export interface Sheet {
  readonly pts: readonly Vec2[];
  readonly kind: SheetKind;
  readonly half: number;
}
export interface Rail {
  /** From the centrosome (a) out to full length (b). */
  readonly a: Vec2;
  readonly b: Vec2;
  /** Dynamic instability: each rail grows, holds, collapses and regrows on its own cycle. */
  readonly period: number;
  readonly phase: number;
}

/** A cell condition: rolled per host, it sets how busy and how watchful the cell is. */
export interface CellCondition {
  readonly name: string;
  readonly rails: number;
  /** Vesicles riding each rail at once. */
  readonly traffic: number;
  /** Rail cycle length range, in seconds. */
  readonly cycle: readonly [number, number];
  readonly sensorSense: number;
  readonly roamingSensors: number;
  readonly proteasomes: number;
}

const cellConditions: readonly CellCondition[] = [
  { name: "Ordinary cell", rails: 7, traffic: 2, cycle: [11, 17], sensorSense: 230, roamingSensors: 3, proteasomes: 7 },
  { name: "Busy cytoskeleton: many rails, heavy traffic", rails: 10, traffic: 4, cycle: [7, 11], sensorSense: 230, roamingSensors: 3, proteasomes: 7 },
  { name: "Stressed: sensors on edge, few rails", rails: 5, traffic: 2, cycle: [9, 14], sensorSense: 280, roamingSensors: 5, proteasomes: 6 },
  { name: "Quiet: few proteasomes, steady rails", rails: 7, traffic: 1, cycle: [18, 26], sensorSense: 230, roamingSensors: 2, proteasomes: 3 },
];

/**
 * What a station does for whoever holds it.
 * - golgi: finishes envelopes.
 * - relay: a mitochondrion that passes the sensors' alarm on.
 * - ribosomes: the cell's translation, which it shuts down when alarmed.
 * - lysosome: feeds autophagy, which takes your stations back.
 */
export type StationKind = "golgi" | "relay" | "ribosomes" | "lysosome";
export interface Station {
  readonly kind: StationKind;
  /** The organelle itself: where it is drawn, and clicked. */
  readonly body: Vec2;
  /** Open ground beside it: where an agent reaches it. */
  readonly at: Vec2;
}

export interface Interior {
  /** Which virus family this layout is for. A DNA virus gets a hollow
   *  nucleus behind an envelope with pores; an RNA virus a solid one. */
  readonly family: Family;
  readonly width: number;
  readonly height: number;
  readonly nucleus: Ellipse;
  /** Walls, in short chunks for fast distance queries. */
  readonly ribbons: readonly Ribbon[];
  /** The same membranes as whole sheets, for drawing. */
  readonly sheets: readonly Sheet[];
  readonly mitochondria: readonly Ellipse[];
  /** Clumps of chromatin inside an open nucleus: walls. Empty for a solid one. */
  readonly chromatin: readonly Ellipse[];
  /** Nuclear pores: the gaps in the envelope (DNA family only). */
  readonly pores: readonly Vec2[];
  /** Where the genome is released, just inside the plasma membrane. */
  readonly entry: Vec2;
  /** The middle of each gap in the rough ER: the ways in. */
  readonly gaps: readonly Vec2[];
  /**
   * How far the rough ER reaches out from the nucleus. A capsid is too big
   * for the ER: only a bare genome goes closer than this.
   */
  readonly erReach: number;
  /** Places on the rough ER where a factory can be built. */
  readonly sites: readonly Vec2[];
  /** Patrol beats for the sensors. */
  readonly beats: readonly (readonly Vec2[])[];
  /** Microtubules: fast lanes out from the centrosome. */
  readonly rails: readonly Rail[];
  readonly condition: CellCondition;
  readonly centrosome: Vec2;
  /** The middle of the Golgi stack. */
  readonly golgi: Vec2;
  /** The organelles you can take. The Golgi is first. */
  readonly stations: readonly Station[];
  /** Where pieces bud off through the east membrane. */
  readonly budding: Vec2;
  /** Where proteasomes start. */
  readonly proteasomes: readonly Vec2[];
  readonly grid: NavGrid;
  /** The nav grid for sensors and proteasomes: the cytoplasm only. */
  readonly cytoGrid: NavGrid;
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

/** Whether p lies among the layers of the rough ER, where a capsid cannot go. */
export function inEr(io: Interior, p: Vec2): boolean {
  const n = io.nucleus;
  return Math.hypot((p.x - n.c.x) / (n.rx + io.erReach), (p.y - n.c.y) / (n.ry + io.erReach)) < 1;
}

/** Distance from p to the nearest wall: negative inside one. */
export function wallDistance(io: Interior, p: Vec2, cutoff = 400): number {
  let d = Math.min(cutoff, p.x - membraneX(p.y), p.y - 6, io.height - 6 - p.y, membraneRightX(p.y) - p.x);
  if (io.family === "rna") d = Math.min(d, ellipseDistance(io.nucleus, p));
  for (const m of io.chromatin) {
    if (Math.abs(p.x - m.c.x) > m.rx + d || Math.abs(p.y - m.c.y) > m.rx + d) continue;
    d = Math.min(d, ellipseDistance(m, p));
  }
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

/** Is p inside the nucleus? Only an open nucleus has an inside you can reach. */
export function inNucleus(io: Interior, p: Vec2, margin = 0): boolean {
  return io.family === "dna" && ellipseDistance(io.nucleus, p) < -margin;
}

/** A path for the host's own proteins: they keep to the cytoplasm. */
export function immunePath(io: Interior, from: Vec2, to: Vec2, maxNodes = Infinity): Vec2[] | null {
  if (io.family === "rna") return interiorPath(io, from, to, maxNodes);
  return findPathOn(io.cytoGrid, (a, b) => interiorSight(io, a, b, 14) && !crossesNucleus(io, a, b), from, to, maxNodes);
}

function crossesNucleus(io: Interior, a: Vec2, b: Vec2): boolean {
  const steps = Math.max(1, Math.ceil(dist(a, b) / 16));
  for (let k = 0; k <= steps; k++) {
    const t = k / steps;
    if (inNucleus(io, vec(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t))) return true;
  }
  return false;
}

/* ------------------------------------------------------------ rails */

/**
 * How far out a rail reaches at time t, as a fraction of its full length.
 * It grows steadily, holds, collapses fast (a catastrophe), then regrows.
 */
export function railExtent(r: Rail, t: number): number {
  const u = (((t + r.phase) / r.period) % 1 + 1) % 1;
  const low = 0.12;
  if (u < 0.5) return low + (1 - low) * (u / 0.5);
  if (u < 0.8) return 1;
  if (u < 0.9) return 1 - (1 - low) * ((u - 0.8) / 0.1);
  return low;
}

/** The part of a rail that exists at time t. */
export function railNow(r: Rail, t: number): { a: Vec2; b: Vec2 } {
  const k = railExtent(r, t);
  return { a: r.a, b: vec(r.a.x + (r.b.x - r.a.x) * k, r.a.y + (r.b.y - r.a.y) * k) };
}

/** Direction of a microtubule rail under p at time t, or null when p is off every rail. */
export function railAt(io: Interior, p: Vec2, t: number): Vec2 | null {
  for (const r of io.rails) {
    const now = railNow(r, t);
    if (segDist(p, now.a, now.b) < 18) {
      const l = dist(r.a, r.b) || 1;
      return vec((r.b.x - r.a.x) / l, (r.b.y - r.a.y) / l);
    }
  }
  return null;
}

export const vesicleRadius = 17;

/** Vesicles riding the rails at time t: moving cover. Only on what exists of each rail. */
export function vesiclesAt(io: Interior, t: number): Vec2[] {
  const out: Vec2[] = [];
  io.rails.forEach((r, i) => {
    const len = dist(r.a, r.b);
    const k = railExtent(r, t);
    for (let n = 0; n < io.condition.traffic; n++) {
      // Even vesicles travel outward, odd ones inward, at about 60 units a second.
      const raw = ((t * 60) / len + n / io.condition.traffic + i * 0.37) % 1;
      const u = n % 2 ? 1 - raw : raw;
      if (u > k) continue;
      out.push(vec(r.a.x + (r.b.x - r.a.x) * u, r.a.y + (r.b.y - r.a.y) * u));
    }
  });
  return out;
}

/** Does a vesicle block the straight line from a to b? */
export function vesicleBlocks(vs: readonly Vec2[], a: Vec2, b: Vec2): boolean {
  return vs.some((v) => segDist(v, a, b) < vesicleRadius);
}

/* ------------------------------------------------------------ generation */

/** Nuclear pore opening, along the envelope, in world units. */
export const poreWidth = 78;

export function generateInterior(seed: number, family: Family = "rna"): Interior {
  let rng: Rng = rngFrom(seed ^ 0xce11);
  let pick: number;
  [pick, rng] = nextFloat(rng);
  const condition = cellConditions[Math.floor(pick * cellConditions.length)];
  const width = 4200;
  const height = 2400;
  // The nucleus sits in the middle of the cell, wrapped in the rough ER.
  // Everything else is arranged round it.
  const nucleus: Ellipse = { c: vec(2100, 1200), rx: 400, ry: 300, rot: 0 };
  const entry = vec(140, 1150);
  const budding = vec(membraneRightX(1150) - 80, 1150);
  // The centrosome lies by the nucleus, under the ER: the rails come out from
  // beneath the ER on every side, and lead back in to it.
  const centrosome = vec(nucleus.c.x, nucleus.c.y);
  const golgi = vec(3270, 760);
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

  // ---- Rough ER in closed layers round the nucleus. The gaps of the layers
  // line up into a few ways in, like spokes: each is a short, nearly straight
  // passage from the cytoplasm to the nucleus. There is no long way round.
  const layers = 3;
  const spokes = 4;
  const spacing = 190;
  const firstD = 160;
  const wob = (seed % 997) / 997 * TAU;
  let turn: number;
  [turn, rng] = nextFloat(rng);
  /** gapsOf[k][i]: the angle of layer k's gap on spoke i. */
  const gapsOf: number[][] = [];
  const gapPoints: Vec2[] = [];
  const erReach = firstD + (layers - 1) * spacing + 50;
  for (let k = 0; k < layers; k++) {
    const d0 = firstD + k * spacing;
    const dAt = (t: number) => d0 + Math.sin(t * 5 + wob + k * 1.7) * 20 + Math.sin(t * 11 + k) * 7;
    const gapW = 140 / (nucleus.rx + d0);
    const gaps: number[] = [];
    for (let i = 0; i < spokes; i++) {
      // A little off the spoke, so a way in bends but never doubles back.
      let j: number;
      [j, rng] = nextFloat(rng);
      gaps.push(turn * TAU + (i / spokes) * TAU + (j - 0.5) * 0.22);
    }
    gapsOf.push(gaps);
    for (const g of gaps) gapPoints.push(ringAt(g, dAt(g)));
    for (let n = 0; n < gaps.length; n++) {
      const from = gaps[n] + gapW / 2;
      const to = gaps[(n + 1) % gaps.length] + (n + 1 < gaps.length ? 0 : TAU) - gapW / 2;
      const pts: Vec2[] = [];
      for (let t = from; t <= to + 1e-9; t += 0.012) pts.push(ringAt(t, dAt(t)));
      if (pts.length >= 2) addSheet(pts, "rough", 17);
    }
  }
  /** The angle half way from spoke i to the next, in layer k. */
  const between = (k: number, i: number): number =>
    (gapsOf[k][i % spokes] + gapsOf[k][(i + 1) % spokes] + ((i + 1) % spokes === 0 ? TAU : 0)) / 2;

  // ---- An open nucleus: a double membrane round it, broken by pores.
  const pores: Vec2[] = [];
  if (family === "dna") {
    const speedAt = (t: number) => Math.hypot(nucleus.rx * Math.sin(t), nucleus.ry * Math.cos(t));
    const poreTs = [0, 1, 2, 3].map((i) => TAU * (i / 4 + 0.125) + Math.sin(wob * 3 + i * 2.1) * 0.12);
    for (let n = 0; n < poreTs.length; n++) {
      const from = poreTs[n] + poreWidth / 2 / speedAt(poreTs[n]);
      const next = n + 1 < poreTs.length ? poreTs[n + 1] : poreTs[0] + TAU;
      const to = next - poreWidth / 2 / speedAt(next);
      const pts: Vec2[] = [];
      for (let t = from; t <= to + 1e-9; t += 0.006) pts.push(ringAt(t, 0));
      pts.push(ringAt(to, 0));
      addSheet(pts, "envelope", 9);
    }
    for (const t of poreTs) pores.push(ringAt(t, 0));
  }

  // ---- The Golgi: a fan of stacked cisternae between the ER and the budding site.
  const fanAt = -0.55;
  for (let k = 0; k < 5; k++) {
    const r = 150 + k * 30;
    const span = 0.5 - k * 0.03;
    const pts: Vec2[] = [];
    for (let t = fanAt - span; t <= fanAt + span + 1e-9; t += 0.04) {
      pts.push(vec(golgi.x + Math.cos(t) * r, golgi.y + Math.sin(t) * r));
    }
    addSheet(pts, "golgi", 11);
  }

  const chromatin: Ellipse[] = [];
  const emptyGrid: NavGrid = { size: 16, cols: 0, rows: 0, free: [] };
  const shellOf = (mitochondria: Ellipse[], rails: Rail[]): Interior => ({
    family, width, height, nucleus, ribbons, sheets, mitochondria, chromatin, pores, rails, condition, centrosome, entry, budding,
    gaps: gapPoints, erReach, golgi, stations: [],
    sites: [], beats: [], proteasomes: [], grid: emptyGrid, cytoGrid: emptyGrid,
  });
  const solidNucleus = (p: Vec2, room: number) => ellipseDistance(nucleus, p) > room;

  // ---- Microtubules: rails from the edge of the ER out towards the membrane,
  // each as long as it runs clear. A rail grows from its inner end, so the
  // part by the ER is always there and the far end comes and goes.
  const rails: Rail[] = [];
  const candidates: { a: Vec2; b: Vec2; len: number; ang: number }[] = [];
  const bare = shellOf([], []);
  for (let k = 0; k < 48; k++) {
    const a = ringAt((k / 48) * TAU + wob * 0.05, erReach + 20);
    const out = Math.hypot(a.x - nucleus.c.x, a.y - nucleus.c.y);
    const dir = vec((a.x - nucleus.c.x) / out, (a.y - nucleus.c.y) / out);
    if (wallDistance(bare, a) < 20) continue;
    let len = 0;
    while (len < 2600) {
      const p = vec(a.x + dir.x * (len + 20), a.y + dir.y * (len + 20));
      if (!inside(p, 60) || wallDistance(bare, p, 30) < 24) break;
      len += 20;
    }
    if (len > 380) candidates.push({ a, b: vec(a.x + dir.x * len, a.y + dir.y * len), len, ang: Math.atan2(dir.y, dir.x) });
  }
  // A rail leads to the mouth of every way in that has room for one.
  for (let i = 0; i < spokes; i++) {
    const a = ringAt(gapsOf[layers - 1][i], erReach + 20);
    const out = Math.hypot(a.x - nucleus.c.x, a.y - nucleus.c.y);
    const dir = vec((a.x - nucleus.c.x) / out, (a.y - nucleus.c.y) / out);
    let len = 0;
    while (len < 2600) {
      const p = vec(a.x + dir.x * (len + 20), a.y + dir.y * (len + 20));
      if (!inside(p, 60) || wallDistance(bare, p, 30) < 24) break;
      len += 20;
    }
    if (len < 160) continue;
    const [lo, hi] = condition.cycle;
    rails.push({ a, b: vec(a.x + dir.x * len, a.y + dir.y * len), period: lo + (hi - lo) * ((i * 0.618 + wob) % 1), phase: i * 3.7 + wob * 5 });
  }
  candidates.sort((p, q) => q.len - p.len);
  for (const c of candidates) {
    if (rails.length >= condition.rails + 2) break;
    const near = rails.some((r) => {
      const ra = Math.atan2(r.b.y - r.a.y, r.b.x - r.a.x);
      return Math.abs(Math.atan2(Math.sin(ra - c.ang), Math.cos(ra - c.ang))) < 0.38;
    });
    if (!near) {
      const k = rails.length;
      const [lo, hi] = condition.cycle;
      rails.push({ a: c.a, b: c.b, period: lo + (hi - lo) * ((k * 0.618 + wob) % 1), phase: k * 3.7 + wob * 5 });
    }
  }
  const railGap = (p: Vec2) => Math.min(...rails.map((r) => segDist(p, r.a, r.b)), Infinity);

  // ---- Loose smooth ER and mitochondria: the clutter between regions,
  // kept off the rails so the fast lanes stay clear.
  const mitochondria: Ellipse[] = [];
  const keepClear = [entry, budding, golgi];
  const openAt = (p: Vec2, room: number, railRoom: number) =>
    inside(p, 70) && keepClear.every((q) => dist(p, q) > 240) && railGap(p) > railRoom && solidNucleus(p, room) &&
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

  // Inside an open nucleus: one dense nucleolus and a few chromatin clumps,
  // clear of the pores so every pore leads somewhere.
  const poreInside = pores.map((p) => vec(p.x + (nucleus.c.x - p.x) * 0.2, p.y + (nucleus.c.y - p.y) * 0.2));
  if (family === "dna") {
    let rng2: Rng = rngFrom(seed ^ 0xd7a);
    let ox: number;
    [ox, rng2] = nextRange(rng2, -200, 200);
    chromatin.push({ c: vec(nucleus.c.x + ox * 0.5, nucleus.c.y), rx: 120, ry: 70, rot: 0 });
    for (let n = 0; n < 80 && chromatin.length < 7; n++) {
      let x: number, y: number, rx: number, rot: number;
      [x, rng2] = nextRange(rng2, nucleus.c.x - nucleus.rx, nucleus.c.x + nucleus.rx);
      [y, rng2] = nextRange(rng2, nucleus.c.y - nucleus.ry, nucleus.c.y + nucleus.ry);
      [rx, rng2] = nextRange(rng2, 45, 80);
      [rot, rng2] = nextRange(rng2, 0, Math.PI);
      const c = vec(x, y);
      if (ellipseDistance(nucleus, c) > -(rx + 50)) continue;
      if (poreInside.some((q) => dist(q, c) < rx + 130)) continue;
      if (chromatin.some((m) => dist(m.c, c) < m.rx + rx + 60)) continue;
      chromatin.push({ c, rx, ry: rx * 0.6, rot });
    }
  }

  let io = shellOf(mitochondria, rails);
  let grid = buildInteriorGrid(io, 16, 13);
  io = { ...io, grid };
  // A layout must connect entry, factory and budding site. If clutter cut it,
  // drop the newest clutter until it connects.
  const reachableAll = (cand: Interior, sites: Vec2[]) =>
    [budding, golgi, ...sites].every((p) => interiorPath(cand, entry, p) !== null);

  // Factory sites: an RNA virus builds inside the innermost layer, beyond
  // each of its gaps and out of the gap sensor's beat; a DNA virus just
  // inside each nuclear pore.
  // The inner sensor walks between spokes 0 and 1. The sites lie in the two
  // quarters it does not walk, half way between the ways in.
  const sites = family === "dna" ? poreInside
    : [between(0, 1), between(0, 3)].map((t) => ringAt(t, firstD * 0.5)).filter((p) => inside(p, 60) && wallDistance(io, p) > 30);
  if (sites.length === 0) sites.push(ringAt(between(0, 2), firstD * 0.5));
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

  io = { ...io, cytoGrid: family === "dna" ? cytoplasmOnly(io) : io.grid };
  const immuneMap = { width, height, grid: io.cytoGrid };

  // Sensor beats: one in each ER layer, and three roaming the open middle of
  // the cell on routes between random points. The sensor of layer k walks its
  // channel from spoke k to the next one. So each way in is watched some of
  // the time by one or two sensors, and none of them all of the time.
  const inErZone = (p: Vec2) => Math.hypot((p.x - nucleus.c.x) / (nucleus.rx + erReach), (p.y - nucleus.c.y) / (nucleus.ry + erReach)) < 1;
  const beats: Vec2[][] = [];
  for (let k = 0; k < layers; k++) {
    const d = k === 0 ? firstD * 0.5 : firstD + (k - 0.5) * spacing;
    const from = gapsOf[k][k % spokes];
    const to = gapsOf[k][(k + 1) % spokes] + ((k + 1) % spokes === 0 ? TAU : 0);
    const line: Vec2[] = [];
    for (let t = from; t <= to; t += 0.02) {
      const p = ringAt(t, d);
      if (inside(p, 40) && wallDistance(io, p) > 20) line.push(p);
    }
    if (line.length > 3) beats.push(beatAround(line, 0.5, Infinity, 40));
  }
  for (let n = 0, made = 0; n < 40 && made < condition.roamingSensors; n++) {
    let a: Vec2, b: Vec2;
    // Out in the open cytoplasm, spread round the ER.
    [a, rng] = randomFreePoint(immuneMap, rng, ringAt(wob + made * 2.3 + n * 0.4, erReach + 320), 380);
    [b, rng] = randomFreePoint(immuneMap, rng, a, 420);
    if (dist(a, b) < 250 || dist(a, entry) < 500 || inErZone(a) || inErZone(b)) continue;
    const path = immunePath(io, a, b, 6000);
    if (!path) continue;
    beats.push(beatAround([a, ...path], 0.5, Infinity, 40));
    made++;
  }

  // Proteasomes start scattered through the cytoplasm.
  const proteasomes: Vec2[] = [];
  for (let n = 0; n < condition.proteasomes; n++) {
    let p: Vec2;
    [p, rng] = randomFreePoint(immuneMap, rng, ringAt(wob * 2 + n * 0.95, erReach + 180 + (n % 3) * 220), 300);
    if (dist(p, entry) > 400) proteasomes.push(p);
  }

  // The stations. Each is reached from open ground on the side that faces the nucleus.
  const beside = (body: Vec2, by: number): Vec2 => {
    const to = dist(body, nucleus.c) || 1;
    const p = vec(body.x + (nucleus.c.x - body.x) / to * by, body.y + (nucleus.c.y - body.y) / to * by);
    const node = nearestFree(io.grid, p);
    return node >= 0 ? centreOf(io.grid, node) : p;
  };
  const open = (p: Vec2): Vec2 => {
    const node = nearestFree(io.grid, p);
    return node >= 0 ? centreOf(io.grid, node) : p;
  };
  // The alarm relays: the three mitochondria nearest the nucleus.
  // Those under the factory panel, in the south-west of the whole-cell view,
  // come last: a station you cannot see is a station you cannot choose.
  const hidden = (p: Vec2): number => (p.x < 2500 && p.y > 1700 ? 1 : 0);
  const relays: Station[] = mitochondria
    .slice()
    .sort((a, b) => hidden(a.c) - hidden(b.c) || dist(a.c, nucleus.c) - dist(b.c, nucleus.c))
    .slice(0, 3)
    .map((m) => ({ kind: "relay" as const, body: m.c, at: beside(m.c, 70) }));
  // Free ribosomes gather just outside the ER, and a lysosome lies further
  // out. Both are on the west side, clear of the panels at the top and bottom
  // of the screen.
  const ribosomes = open(ringAt(3.5, erReach + 150));
  const lysosome = open(ringAt(2.75, erReach + 330));
  const stations: Station[] = [
    { kind: "golgi" as const, body: golgi, at: golgi },
    ...relays,
    { kind: "ribosomes" as const, body: ribosomes, at: ribosomes },
    { kind: "lysosome" as const, body: lysosome, at: lysosome },
  ].filter((s, k) => k === 0 || interiorPath(io, entry, s.at) !== null);

  return { ...io, sites, beats, proteasomes, stations };
}

/** The nav grid with the nucleus closed: where the host's proteins can go. */
function cytoplasmOnly(io: Interior): NavGrid {
  const g = io.grid;
  const free = g.free.map((f, n) => {
    const i = n % g.cols, j = (n - i) / g.cols;
    return f && ellipseDistance(io.nucleus, vec((i + 0.5) * g.size, (j + 0.5) * g.size)) > 16 ? 1 : 0;
  });
  return { ...g, free };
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
