// The simulation. One pure function advances the world; input only replaces the
// route, so the interesting part stays testable and headless.
//
// Entry, act 2 and escape share one tissue: the channels between whole cells.
// A step there copies what can change into a frame, lets each part of the
// tissue act on the frame in turn, and builds the next world from it. The
// inside of a cell has its own step (colony.ts).

import { dist, type Vec2 } from "./geom";
import { makeRoute, project } from "./path";
import type { Cell, Effect, Macrophage, OpenWorld, Status, Virion, World } from "./types";
import type { Rng } from "./rng";
import { enterCell, stepColony, escapeGoal } from "./colony";
import { stepSpread } from "./spread";
import { fade } from "./effects";
import { separate, stepVirions } from "./virions";
import { callSwarm, stepPatrols } from "./patrols";

export const STEP_DT = 1 / 60;

/**
 * One step in the tissue, under way. `world` is the world before the step.
 * The rest are fresh copies and running totals, which the parts of the step
 * change in place.
 */
export interface Frame {
  readonly world: OpenWorld;
  readonly dt: number;
  /** Seconds since the first route was drawn, after this step. */
  readonly time: number;
  readonly cells: Cell[];
  readonly virions: Virion[];
  readonly macrophages: Macrophage[];
  readonly effects: Effect[];
  rng: Rng;
  entries: number;
  lost: number;
  escaped: number;
  hostCell: number;
  notice: number;
  /** A patrol saw a real virion this step. */
  seen: boolean;
  alertAt: Vec2 | null;
  alertTime: number;
  escalated: boolean;
}

/**
 * A stroke that ends near a receptor meant to end on it. Snap the last point
 * onto the nearest free receptor tip, so a near miss is not a stall.
 */
function snapToReceptor(world: World, points: readonly Vec2[]): readonly Vec2[] {
  if (world.phase !== "entry" || points.length === 0) return points;
  const last = points[points.length - 1];
  let best: Vec2 | null = null;
  let bestD = 46;
  for (const c of world.cells) {
    if (!c.permissive || c.infected || dist(c.c, last) > c.rmax + 60) continue;
    for (const r of c.receptors) {
      const d = dist(r.tip, last);
      if (d < bestD) {
        bestD = d;
        best = r.tip;
      }
    }
  }
  if (!best) return points;
  const next = points.slice();
  next[next.length - 1] = best;
  return next;
}

/** Replace the route, keeping each virion at the nearest point on it. */
export function setRoute(world: World, points: readonly Vec2[]): World {
  if (points.length === 0 || world.status !== "running") return world;
  if (world.phase === "cell") {
    if (world.colony.docked) return world;
    return { ...world, route: makeRoute([world.colony.pos, ...points]), colony: { ...world.colony, progress: 0 } };
  }
  const route = makeRoute(snapToReceptor(world, points));
  const virions = world.virions.map((v) => {
    if (!v.alive || v.entering > 0) return v;
    return { ...v, s: project(route, v.pos).s };
  });
  return { ...world, route, virions, started: true };
}

/** How the act stands after this step: entry and escape. Act 2 judges itself. */
function verdict(f: Frame): { status: Status; lostReason: string } {
  const { world } = f;
  const env = world.env;
  const living = f.virions.filter((v) => v.alive && !v.decoy).length;
  const lost = (lostReason: string): { status: Status; lostReason: string } => ({ status: "lost", lostReason });
  if (world.phase === "escape") {
    if (f.escaped >= escapeGoal) return { status: "won", lostReason: world.lostReason };
    if (f.time >= env.timeLimit) return lost("the airway closed before enough offspring got out");
    if (f.escaped + living < escapeGoal) return lost("too few offspring survived to establish the next infection");
  }
  if (world.phase === "entry") {
    if (f.notice >= 100 && f.entries < env.entriesToWin) return lost("the tissue noticed too much and cleared you before you got in");
    if (f.entries === 0 && f.virions.every((v) => !v.alive)) return lost("every virion was engulfed");
  }
  return { status: world.status, lostReason: world.lostReason };
}

export function stepWorld(dt: number, world: World): World {
  if (world.phase === "cell") return stepColony(dt, world);
  const effects = fade(world.effects, dt);
  if (world.status !== "running") return { ...world, effects };

  const f: Frame = {
    world,
    dt,
    time: world.time + (world.started ? dt : 0),
    cells: world.cells.map((c) => ({ ...c, pulse: Math.max(0, c.pulse - dt) })),
    virions: world.virions.map((v) => ({ ...v })),
    macrophages: world.macrophages.map((m) => ({ ...m, path: m.path.slice() })),
    effects,
    rng: world.rng,
    entries: world.entries,
    lost: world.lost,
    escaped: world.escaped,
    hostCell: world.hostCell,
    notice: world.notice,
    seen: false,
    alertAt: world.alertAt,
    alertTime: world.alertTime,
    escalated: world.escalated,
  };

  callSwarm(f);
  stepVirions(f);
  separate(f);
  stepPatrols(f);

  // The host takes notice (entry): it creeps up, and jumps when you are seen.
  if (world.phase === "entry" && world.started) {
    const env = world.env;
    f.notice = Math.min(100, f.notice + dt * (env.noticeDrift + (f.seen ? env.noticeSeen : 0)));
  }

  const changed = {
    ...verdict(f),
    rng: f.rng,
    time: f.time,
    cells: f.cells,
    virions: f.virions,
    macrophages: f.macrophages,
    effects: f.effects,
    entries: f.entries,
    lost: f.lost,
    escaped: f.escaped,
    hostCell: f.hostCell,
    notice: f.notice,
    alertAt: f.alertAt,
    alertTime: f.alertTime,
    escalated: f.escalated,
  };
  if (world.phase === "tissue") return stepSpread(dt, world, { ...world, ...changed });
  const next = { ...world, ...changed };
  return world.phase === "entry" && f.entries >= world.env.entriesToWin ? enterCell(next) : next;
}
