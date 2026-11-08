// A deliberately abstract RNA factory: movement, production and host pressure.
// No DOM or random wall-clock input; all decisions remain replayable.
import { dist, vec } from "./geom";
import { emptyRoute, pointAt } from "./path";
import type { Product, World, Virion } from "./types";
import { findPath, membraneNormal, membranePoint, pushOut } from "./tissue";
import { makeMacrophage } from "./world";

export const factory = vec(2170, 710);
export const nucleus = { x: 1310, y: 1030, rx: 350, ry: 330 };
export function insideNucleus(p: { x: number; y: number }): boolean {
  return ((p.x - nucleus.x) / (nucleus.rx + 9)) ** 2 + ((p.y - nucleus.y) / (nucleus.ry + 9)) ** 2 < 1;
}
export const escapeGoal = 3;
export const productionSeconds: Record<Product, number> = { virions: 3, decoys: 2, suppressor: 4 };

export function hazards(w: World): { x: number; y: number; r: number }[] {
  return [0, 1, 2].map(i => ({
    x: 580 + i * 530,
    y: 660 + Math.sin(w.colony.elapsed * (0.35 + i * 0.06) + i * 2 + w.seed) * 190,
    r: 48,
  }));
}

export function chooseProduct(w: World, product: Product): World {
  if (w.phase !== "cell" || !w.colony.docked || w.status !== "running") return w;
  // Switching discards partial work, so rapid toggling is not a free defence.
  return { ...w, colony: { ...w.colony, product, progress: w.colony.product === product ? w.colony.progress : 0 } };
}

export function enterCell(w: World): World {
  return { ...w, phase: "cell", route: emptyRoute, effects: [],
    colony: { ...w.colony, pos: vec(150, 710) },
    virions: w.virions.map(v => ({ ...v, alive: false })) };
}

export function stepColony(dt: number, w: World): World {
  if (w.status !== "running") return w;
  const c = { ...w.colony, elapsed: w.colony.elapsed + dt };
  if (!c.docked) {
    const v = w.route;
    // Route arc length is measured from the current genome position on commit.
    const s = Math.min(v.length, c.progress + dt * 95);
    const next = v.length > 0 ? pointAt(v, s) : c.pos;
    if (!insideNucleus(next)) { c.progress = s; c.pos = next; }
    if (hazards({ ...w, colony: c }).some(h => dist(h, c.pos) < h.r + 10)) {
      c.integrity = Math.max(0, c.integrity - dt * 24);
    }
    if (dist(c.pos, factory) < 52) {
      c.docked = true;
      c.progress = 0;
    }
  } else {
    c.progress += dt;
    const duration = productionSeconds[c.product];
    if (c.progress >= duration) {
      c.progress -= duration;
      if (c.product === "virions") c.virions = Math.min(24, c.virions + 2);
      if (c.product === "decoys") c.decoys = Math.min(12, c.decoys + 2);
      if (c.product === "suppressor") {
        c.suppressors++;
        c.alarm = Math.max(0, c.alarm - 14);
      }
    }
  }
  // Suppression buys time but cannot sustain a factory forever.
  c.alarm = Math.min(100, c.alarm + dt * (c.docked ? 1.8 + c.elapsed * 0.025 : 0.4));
  const lost = c.integrity <= 0 || c.alarm >= 100;
  return { ...w, colony: c, time: w.time + dt,
    status: lost ? "lost" : "running",
    lostReason: c.integrity <= 0 ? "the genome was degraded in the cytoplasm" : lost ? "the host shut down your factory" : "" };
}

/** Where along the way out a patrol waits: fractions of the path from host to airway. */
const patrolStations = [0.3, 0.55, 0.8];

export function releaseColony(w: World): World {
  if (w.phase !== "cell" || !w.colony.docked || w.colony.virions < escapeGoal || w.status !== "running") return w;
  const count = Math.min(24, w.colony.virions);
  const decoys = Math.min(12, w.colony.decoys);
  const host = w.cells[w.hostCell] ?? w.cells[0];
  const exit = w.map.exit;

  // Bud from the side of the host cell that faces the airway.
  const facing = Math.atan2(exit.y - host.c.y, exit.x - host.c.x);
  const virions: Virion[] = Array.from({ length: count + decoys }, (_, i) => {
    const spread = ((i % 7) - 3) * 0.07;
    const row = Math.floor(i / 7);
    const a = facing + spread;
    const n = membraneNormal(host, a);
    const base = membranePoint(host, a);
    const p = vec(base.x + n.x * (14 + row * 16), base.y + n.y * (14 + row * 16));
    return {
      id: i, pos: pushOut(w.cells, p, w.env.virionRadius).p,
      vel: vec(0, 0), s: 0, lateral: ((i % 5) - 2) * 4,
      alive: true, entering: 0, enteringCell: -1, bump: 0, decoy: i >= count,
    };
  });

  const way = findPath(w.map, w.cells, virions[0].pos, exit) ?? [exit];
  const stations = patrolStations.slice(0, w.colony.alarm >= 65 ? 3 : 2).map((f) => {
    const k = Math.min(way.length - 1, Math.floor(way.length * f));
    return way[k];
  });

  return { ...w, phase: "escape", virions, route: emptyRoute, time: 0, lost: 0,
    env: { ...w.env, macroSpeed: w.env.macroSpeed + w.colony.alarm * 0.12 },
    escaped: 0, effects: [], escalated: false, started: false,
    cells: w.cells.map((c) => ({ ...c })),
    macrophages: stations.map((p, i) => makeMacrophage(i, p, 0.4 + i * 2.1)) };
}
