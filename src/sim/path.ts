// The drawn route. A polyline with arc lengths, so a virion can be given a
// position along it rather than being steered by hand.

import { clamp, dist, vec, type Vec2 } from "./geom";

export interface Route {
  readonly points: readonly Vec2[];
  /** cum[i] is the arc length at points[i]. */
  readonly cum: readonly number[];
  readonly length: number;
}

export const emptyRoute: Route = { points: [], cum: [], length: 0 };

export function makeRoute(raw: readonly Vec2[]): Route {
  const points: Vec2[] = [];
  for (const p of raw) {
    const last = points[points.length - 1];
    if (!last || dist(last, p) > 2) points.push(p);
  }
  if (points.length === 1) {
    return { points, cum: [0], length: 0 };
  }
  const cum: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1] + dist(points[i - 1], points[i]));
  }
  const length = cum[cum.length - 1] ?? 0;
  return { points, cum, length };
}

/** The point at arc length s, clamped to the ends. */
export function pointAt(route: Route, s: number): Vec2 {
  const pts = route.points;
  if (pts.length === 0) return vec(0, 0);
  if (pts.length === 1 || route.length === 0) return pts[0];
  const t = clamp(s, 0, route.length);

  // Binary search for the segment holding t.
  let lo = 0;
  let hi = pts.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (route.cum[mid] <= t) lo = mid;
    else hi = mid;
  }
  const segLen = route.cum[hi] - route.cum[lo];
  const u = segLen < 1e-9 ? 0 : (t - route.cum[lo]) / segLen;
  const a = pts[lo];
  const b = pts[hi];
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
}

export interface Projection {
  /** Arc length of the closest point on the route. */
  readonly s: number;
  readonly point: Vec2;
  readonly distance: number;
}

/** The closest point on the route to p. */
export function project(route: Route, p: Vec2): Projection {
  const pts = route.points;
  if (pts.length === 0) return { s: 0, point: vec(0, 0), distance: Infinity };
  if (pts.length === 1) {
    return { s: 0, point: pts[0], distance: dist(pts[0], p) };
  }

  let best: Projection = {
    s: 0,
    point: pts[0],
    distance: dist(pts[0], p),
  };
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const len2 = abx * abx + aby * aby;
    const u = len2 < 1e-9 ? 0 : clamp(((p.x - a.x) * abx + (p.y - a.y) * aby) / len2, 0, 1);
    const q = { x: a.x + abx * u, y: a.y + aby * u };
    const d = dist(q, p);
    if (d < best.distance) {
      best = {
        s: route.cum[i - 1] + Math.sqrt(len2) * u,
        point: q,
        distance: d,
      };
    }
  }
  return best;
}
