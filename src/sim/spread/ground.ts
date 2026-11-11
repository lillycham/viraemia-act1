// Where things are in act 2: the open side of a cell, the way a stroke means,
// the factory or the target under a point.

import { dist, vec, type Vec2 } from "../geom";
import type { Route } from "../path";
import { cellDistance, centreOf, nearestFree, nodeOf, findPath, membraneNormal, membranePoint, nearestCell } from "../tissue";
import type { World } from "../types";
import { type SpreadCell, type Spread, spreadRules } from "./model";

/**
 * An open spot just outside a cell's membrane, nearest to `toward`. One on
 * the corridors wins over a sealed gap. With `roomy` (where a factory lets
 * virions out), a pinch where two cells meet counts as 200 units further
 * away: worth a short detour to avoid, not a long one.
 */
export function doorOf(w: World, cell: number, toward: Vec2, roomy = true): Vec2 {
  const c = w.cells[cell];
  const g = w.map.grid;
  const others = w.cells.filter((o) => o.id !== cell && dist(o.c, c.c) < c.rmax + o.rmax + 80);
  let best: Vec2 | null = null;
  let bestCost = Infinity;
  for (let k = 0; k < 48; k++) {
    const a = (k / 48) * Math.PI * 2;
    const n = membraneNormal(c, a);
    const b = membranePoint(c, a);
    const p = vec(b.x + n.x * 20, b.y + n.y * 20);
    if (nearestCell(w.cells, p).d < 12) continue;
    const open = !!g.free[nodeOf(g, p)];
    const pinched = roomy && nearestCell(others, p).d <= 30;
    const cost = dist(p, toward) + (open ? 0 : 5000) + (pinched ? 200 : 0);
    if (cost < bestCost) {
      best = p;
      bestCost = cost;
    }
  }
  return best ?? c.c;
}

/**
 * A stroke as a guide, not a track. Points along it, every few cells, keep
 * the way the player chose; the corridors between them are found. The end
 * goes to the open side of the cell it lies in, so a drag onto a cell works.
 * A stroke of one point is a plain "go there".
 */
export function guidedPath(w: World, from: Vec2, stroke: readonly Vec2[]): Vec2[] {
  const g = w.map.grid;
  const ground = (p: Vec2): Vec2 => {
    if (nearestCell(w.cells, p).d > 14) return p;
    const n = nearestFree(g, p);
    return n >= 0 ? centreOf(g, n) : p;
  };
  const stops: Vec2[] = [];
  let run = 0;
  for (let i = 1; i < stroke.length - 1; i++) {
    run += dist(stroke[i - 1], stroke[i]);
    if (run >= 260) { stops.push(ground(stroke[i])); run = 0; }
  }
  const end = stroke[stroke.length - 1];
  const t = streamTarget(w, end);
  stops.push(t >= 0 && cellDistance(w.cells[t], end) < 20 ? doorOf(w, t, stops[stops.length - 1] ?? from, false) : ground(end));
  const out: Vec2[] = [from];
  let at = from;
  stops.forEach((stop, i) => {
    if (dist(at, stop) < 30) {
      // Close enough to step straight there; the last stop always counts.
      if (i === stops.length - 1) out.push(stop);
      return;
    }
    // No way through to this stop: skip it, rather than march into a wall.
    const leg = findPath(w.map, w.cells, at, stop);
    if (!leg) return;
    out.push(...leg);
    at = stop;
  });
  return out;
}

/** Whether any stretch of a cell's membrane opens onto the corridors. */
export function reachable(w: World, cell: number): boolean {
  const c = w.cells[cell];
  const g = w.map.grid;
  for (let k = 0; k < 48; k++) {
    const a = (k / 48) * Math.PI * 2;
    const n = membraneNormal(c, a);
    const b = membranePoint(c, a);
    const p = vec(b.x + n.x * 20, b.y + n.y * 20);
    if (g.free[nodeOf(g, p)] && nearestCell(w.cells, p).d >= 12) return true;
  }
  return false;
}

/** The route each stream id names, for the virion step. */
export function streamRoutes(sp: Spread): Map<number, Route> {
  return new Map(sp.streams.map((s) => [s.id, s.route]));
}

/**
 * The infected cell under a point, or within `margin` of its membrane. The
 * player's pointer uses the cell itself: the ground round a factory is where
 * its virions gather, and a press there is for them.
 */
export function factoryAt(w: World, p: Vec2, margin = 0): number {
  if (!w.spread) return -1;
  for (const c of w.cells) {
    if (w.spread.cells[c.id].state === "infected" && cellDistance(c, p) < margin) return c.id;
  }
  return -1;
}

/** The touching cells a factory could spread into now. */
export function openContacts(sp: Spread, cell: number, cells: readonly SpreadCell[] = sp.cells): number[] {
  return sp.contacts[cell].filter((n) => cells[n].state === "healthy" && cells[n].susceptible);
}

/**
 * The cell a stroke was drawn to: the one its end lies in or against, or -1.
 * A player drags onto the cell, so the end is often inside the membrane.
 */
export function streamTarget(w: World, end: Vec2): number {
  const near = nearestCell(w.cells, end);
  return near.cell && near.d < spreadRules.enterReach ? near.cell.id : -1;
}

/** A susceptible cell the end of a stream sits against, or -1. */
export function targetAt(w: World, p: Vec2): number {
  const sp = w.spread;
  if (!sp) return -1;
  const near = nearestCell(w.cells, p);
  if (!near.cell || near.d > spreadRules.enterReach) return -1;
  const c = sp.cells[near.cell.id];
  return c.susceptible && c.state === "healthy" ? near.cell.id : -1;
}
