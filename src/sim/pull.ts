// Act 2's less direct control: pulls. A pull is a signal you place in the
// tissue; virions within reach drift along the corridors towards it, harder
// the closer they are. Everyone else wanders. You choose where to concentrate,
// not who goes where.
//
// Each pull makes a distance field over the corridors (a breadth-first search
// on the nav grid), so a drift always follows a real way round, never a
// straight line through a cell. Fields depend only on the map and the pull's
// spot, so they are cached outside the world: derived data, not state.

import { dist, vec, type Vec2 } from "./geom";
import { centreOf, nearestFree, nodeOf, type NavGrid } from "./tissue";
import type { Virion, World } from "./types";

export interface Pull {
  readonly id: number;
  readonly pos: Vec2;
  /** Seconds left before it fades. */
  life: number;
}

export const pullRules = {
  /** Pulls active at once; a new one past this replaces the oldest. */
  max: 3,
  /** Seconds a pull lasts. */
  life: 30,
  /** How far along the corridors a pull reaches, in world units. */
  reach: 1400,
  /** Wandering speed, as a share of a virion's speed. */
  wander: 0.45,
  /** A pull gathers the virions within this distance of it. */
  gather: 220,
  /** Inflammation per second from each 10 virions a pull has gathered. */
  inflame: 0.3,
  /** Seconds a free virion lasts in the open before it decays. */
  decay: 45,
  /** A surge: seconds it lasts, seconds before the next, inflammation per second while it runs. */
  surge: 20,
  surgeCooldown: 60,
  surgeInflame: 3,
  /** Surging virions ride the flow towards the blood, this much faster than they crawl. */
  surgeSpeed: 1.4,
} as const;

const fields = new Map<string, Float32Array>();

/** Distance along the corridors from every grid node to `p`, up to `reach`. */
export function fieldFor(w: World, p: Vec2, reach: number = pullRules.reach): Float32Array {
  const key = `${w.seed}|${w.map.width}|${Math.round(p.x)},${Math.round(p.y)}|${reach}`;
  const hit = fields.get(key);
  if (hit) return hit;
  const g = w.map.grid;
  const out = new Float32Array(g.cols * g.rows).fill(Infinity);
  const start = nearestFree(g, p);
  if (start >= 0) {
    out[start] = 0;
    const queue = new Int32Array(g.cols * g.rows);
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    while (head < tail) {
      const n = queue[head++];
      const d = out[n];
      if (d >= reach) continue;
      const i = n % g.cols;
      const j = (n - i) / g.cols;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= g.cols || jj >= g.rows) continue;
        const m = jj * g.cols + ii;
        if (!g.free[m] || out[m] !== Infinity) continue;
        out[m] = d + g.size;
        queue[tail++] = m;
      }
    }
  }
  if (fields.size > 48) fields.clear();
  fields.set(key, out);
  return out;
}

/** The way down a field from a point: towards the neighbouring node nearest the pull. */
function downhill(g: NavGrid, f: Float32Array, p: Vec2): { dir: Vec2; d: number } | null {
  let n = nodeOf(g, p);
  if (!g.free[n]) n = nearestFree(g, p);
  if (n < 0 || f[n] === Infinity) return null;
  const i = n % g.cols;
  const j = (n - i) / g.cols;
  let best = n;
  for (let dj = -1; dj <= 1; dj++) {
    for (let di = -1; di <= 1; di++) {
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= g.cols || jj >= g.rows) continue;
      const m = jj * g.cols + ii;
      if (g.free[m] && f[m] < f[best]) best = m;
    }
  }
  // Aim a node ahead, so the drift runs along the corridor, not node to node.
  const to = best === n ? centreOf(g, n) : centreOf(g, best);
  const dx = to.x - p.x, dy = to.y - p.y;
  const l = Math.hypot(dx, dy);
  return { dir: l < 1e-6 ? vec(0, 0) : vec(dx / l, dy / l), d: f[n] };
}

/** A slow, smooth, made-up heading for a virion: the same every run, no dice. */
function wanderDir(id: number, t: number): Vec2 {
  const a = Math.sin(t * 0.9 + id * 1.7) * 2.1 + Math.sin(t * 0.37 + id * 0.61) * 3.3 + id;
  return vec(Math.cos(a), Math.sin(a));
}

/**
 * Where a free virion wants to go: along the blend of the pulls in reach,
 * each weighted by how near it is, wandering otherwise. Between two pulls the
 * balance point is unstable, so a crowd there tips towards the nearer one and
 * splits rather than stalls.
 */
export function drift(w: World, v: Virion, pulls: readonly Pull[]): Vec2 {
  const speed = w.env.virionSpeed;
  const sp = w.spread;
  if (sp && sp.surge > 0) {
    // A surge: the blood draws everyone, from anywhere, along the corridors.
    const way = downhill(w.map.grid, fieldFor(w, sp.capillary, Infinity), v.pos);
    if (way) {
      const wd = wanderDir(v.id, w.time);
      const fast = speed * pullRules.surgeSpeed;
      return vec(way.dir.x * fast + wd.x * speed * 0.1, way.dir.y * fast + wd.y * speed * 0.1);
    }
  }
  let px = 0, py = 0, pullW = 0;
  for (const p of pulls) {
    const way = downhill(w.map.grid, fieldFor(w, p.pos), v.pos);
    if (!way || way.d > pullRules.reach) continue;
    // Arrived: mill round the pull rather than pile onto one point.
    if (way.d < 40) continue;
    const k = 1 - way.d / pullRules.reach;
    px += way.dir.x * k;
    py += way.dir.y * k;
    pullW += k;
  }
  const wd = wanderDir(v.id, w.time);
  const wander = speed * pullRules.wander * (1 - Math.min(0.7, pullW));
  const pl = Math.hypot(px, py);
  const pullSpeed = pl < 1e-6 ? 0 : speed * (0.55 + 0.6 * Math.min(1, pullW));
  return vec(wd.x * wander + (pl < 1e-6 ? 0 : px / pl * pullSpeed), wd.y * wander + (pl < 1e-6 ? 0 : py / pl * pullSpeed));
}

/** How many free virions each pull has gathered round it. */
export function gathered(w: World, pulls: readonly Pull[]): number {
  let n = 0;
  for (const p of pulls) {
    for (const v of w.virions) if (v.alive && !v.decoy && dist(v.pos, p.pos) < pullRules.gather) n++;
  }
  return n;
}
