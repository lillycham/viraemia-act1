// The player's orders in act 2. Each is a pure function from a world to a
// world. An order that makes no sense now returns the world it was given.

import { dist, vec, type Vec2 } from "../geom";
import { makeRoute, project } from "../path";
import { cellDistance, nearestCell } from "../tissue";
import type { Product, Virion, World } from "../types";
import { pullRules, type Pull } from "../pull";
import type { Control, SpreadCell, Stream } from "./model";
import { doorOf, guidedPath, streamTarget } from "./ground";

export function selectFactory(w: World, cell: number): World {
  if (!w.spread || w.spread.cells[cell]?.state !== "infected") return w;
  return { ...w, spread: { ...w.spread, selected: cell } };
}

/** Prune streams nobody follows any more and no factory feeds. */
export function pruneStreams(streams: readonly Stream[], cells: readonly SpreadCell[], virions: readonly Virion[]): Stream[] {
  const used = new Set(virions.filter((v) => v.alive).map((v) => v.stream));
  return streams.filter((s) => used.has(s.id) || (s.cell >= 0 && cells[s.cell].stream === s.id));
}

/**
 * Give a factory a standing stream: what it makes follows the route. Its
 * loose virions join at once.
 */
export function setFactoryStream(w: World, cell: number, points: readonly Vec2[]): World {
  const sp = w.spread;
  if (!sp || sp.cells[cell]?.state !== "infected" || w.status !== "running") return w;
  const outside = points.filter((p) => cellDistance(w.cells[cell], p) > 0);
  if (outside.length === 0) return w;
  const door = doorOf(w, cell, outside[Math.min(outside.length - 1, 3)]);
  const route = makeRoute(guidedPath(w, door, outside));
  const target = streamTarget(w, outside[outside.length - 1]);
  // A stream into a neighbour pressed against the factory can be very short.
  if (route.length < 8 && (target < 0 || target === cell)) return w;
  const id = sp.nextStream;
  const cells = sp.cells.map((c, i) => (i === cell ? { ...c, stream: id } : c));
  const host = w.cells[cell];
  const virions = w.virions.map((v) => {
    if (!v.alive || v.entering > 0 || (v.stream ?? -1) >= 0 || cellDistance(host, v.pos) > 160) return v;
    return { ...v, stream: id, s: project(route, v.pos).s };
  });
  const streams = pruneStreams([...sp.streams, { id, route, cell, target: target === cell ? -1 : target }], cells, virions);
  return { ...w, virions, spread: { ...sp, cells, streams, nextStream: id + 1, selected: cell } };
}

/**
 * Send the given virions somewhere, once: `points` is a destination, or a
 * stroke to guide them. They set off together from where the group stands.
 */
export function sendVirions(w: World, ids: readonly number[], points: readonly Vec2[]): World {
  const sp = w.spread;
  if (!sp || ids.length === 0 || points.length === 0 || w.status !== "running") return w;
  const pick = new Set(ids);
  const group = w.virions.filter((v) => pick.has(v.id) && v.alive && v.entering <= 0);
  if (group.length === 0) return w;
  const mid = vec(group.reduce((a, v) => a + v.pos.x, 0) / group.length, group.reduce((a, v) => a + v.pos.y, 0) / group.length);
  // The middle of a spread-out group can be inside a cell: start from the nearest virion to it.
  const from = group.reduce((a, v) => (dist(v.pos, mid) < dist(a.pos, mid) ? v : a)).pos;
  const route = makeRoute(guidedPath(w, from, points));
  const id = sp.nextStream;
  const virions = w.virions.map((v) => (pick.has(v.id) && v.alive && v.entering <= 0
    ? { ...v, stream: id, s: project(route, v.pos).s } : v));
  const streams = pruneStreams([...sp.streams, { id, route, cell: -1, target: streamTarget(w, points[points.length - 1]) }], sp.cells, virions);
  return { ...w, virions, spread: { ...sp, streams, nextStream: id + 1 } };
}

/** Stop the selected factory's stream: new virions wait at the cell again. */
export function stopStream(w: World, cell = w.spread?.selected ?? -1): World {
  const sp = w.spread;
  if (!sp || cell < 0 || sp.cells[cell].stream < 0) return w;
  const cells = sp.cells.map((c, i) => (i === cell ? { ...c, stream: -1 } : c));
  return { ...w, spread: { ...sp, cells, streams: pruneStreams(sp.streams, cells, w.virions) } };
}

/**
 * Switch how act 2 is steered. Into pull mode, every stream and order is
 * dropped: virions are on their own until a pull reaches them.
 */
export function setControl(w: World, control: Control): World {
  const sp = w.spread;
  if (!sp || sp.control === control) return w;
  if (control === "rts") return { ...w, spread: { ...sp, control, pulls: [] } };
  const cells = sp.cells.map((c) => (c.stream >= 0 ? { ...c, stream: -1 } : c));
  const virions = w.virions.map((v) => ((v.stream ?? -1) >= 0 ? { ...v, stream: -1 } : v));
  return { ...w, virions, spread: { ...sp, control, cells, streams: [], pulls: [] } };
}

/**
 * Where a pull clicked at `at` really sits. On or against a cell, it moves to
 * the cell's open side facing your factories, so it draws virions onto that
 * cell (the middle of a cell is far from any corridor, and a pull there would
 * reach nothing). Elsewhere it stays where it was clicked.
 */
function anchorPull(w: World, at: Vec2): Vec2 {
  const near = nearestCell(w.cells, at);
  if (near.cell && near.d < 14) {
    const live = w.cells.filter((c) => w.spread?.cells[c.id].state === "infected");
    const front = live.length
      ? vec(live.reduce((a, c) => a + c.c.x, 0) / live.length, live.reduce((a, c) => a + c.c.y, 0) / live.length)
      : at;
    return doorOf(w, near.cell.id, front, false);
  }
  return vec(at.x, at.y);
}

/** Place a pull. Past the limit, the oldest one goes. */
export function placePull(w: World, at: Vec2): World {
  const sp = w.spread;
  if (!sp || sp.control !== "pull" || w.status !== "running") return w;
  const pull: Pull = { id: sp.nextPull, pos: anchorPull(w, at), life: pullRules.life };
  const pulls = [...sp.pulls, pull].slice(-pullRules.max);
  return { ...w, spread: { ...sp, pulls, nextPull: sp.nextPull + 1 } };
}

/**
 * Surge to the blood: for a while the capillary draws every free virion, at
 * any distance. Loud, and then a long wait before the next.
 */
export function startSurge(w: World): World {
  const sp = w.spread;
  if (!sp || sp.control !== "pull" || sp.surge > 0 || sp.surgeCooldown > 0 || w.status !== "running") return w;
  return { ...w, spread: { ...sp, surge: pullRules.surge, surgeCooldown: pullRules.surge + pullRules.surgeCooldown } };
}

/** The pull at a point, if any: its id, or -1. */
export function pullAt(w: World, at: Vec2, reach = 60): number {
  const p = w.spread?.pulls.find((q) => dist(q.pos, at) < reach);
  return p ? p.id : -1;
}

export function removePull(w: World, id: number): World {
  const sp = w.spread;
  if (!sp || !sp.pulls.some((p) => p.id === id)) return w;
  return { ...w, spread: { ...sp, pulls: sp.pulls.filter((p) => p.id !== id) } };
}

export type FactoryMode = "release" | "suppress" | "contact";

/**
 * What a factory does with its work: release virions into the open, make
 * suppressor, or spread into a touching cell.
 */
export function setFactoryMode(w: World, mode: FactoryMode, cell: number): World {
  const sp = w.spread;
  const c = sp?.cells[cell];
  if (!sp || !c || c.state !== "infected") return w;
  const product: Product = mode === "suppress" ? "suppressor" : "virions";
  const contact = mode === "contact";
  if (c.product === product && c.contact === contact) return w;
  const cells = sp.cells.map((x, i) => (i === cell ? { ...x, product, contact, progress: 0, bridge: 0, bridgeTo: -1 } : x));
  return { ...w, spread: { ...sp, cells } };
}

/** Lie low, or work flat out: the selected factory's pace. */
export function setQuiet(w: World, quiet: boolean, cell = w.spread?.selected ?? -1): World {
  const sp = w.spread;
  if (!sp || sp.cells[cell]?.state !== "infected" || sp.cells[cell].quiet === quiet) return w;
  const cells = sp.cells.map((c, i) => (i === cell ? { ...c, quiet } : c));
  return { ...w, spread: { ...sp, cells } };
}

export function chooseCellProduct(w: World, product: Product, cell = w.spread?.selected ?? -1): World {
  const sp = w.spread;
  // Act 2 factories do not make decoys.
  if (!sp || product === "decoys" || sp.cells[cell]?.state !== "infected" || sp.cells[cell].product === product) return w;
  const cells = sp.cells.map((c, i) => (i === cell ? { ...c, product, progress: 0 } : c));
  return { ...w, spread: { ...sp, cells } };
}
