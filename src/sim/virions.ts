// Virions in the tissue: they follow a route (or drift, in pull mode), slide
// along membranes, bind to receptors, and leave by the airway or the blood.

import { clamp, dist, vec, type Vec2 } from "./geom";
import { emptyRoute, pointAt, type Route } from "./path";
import type { Cell, Virion, World } from "./types";
import { streamRoutes } from "./spread";
import { drift } from "./pull";
import { sayApart } from "./effects";
import { ahead, lanePoint } from "./motion";
import { insideBounds, pushOut, pushOutGates } from "./tissue";
import type { Frame } from "./step";

/** The middle of the living swarm, or the start when none is left. */
export function swarmCentre(w: World): Vec2 {
  let n = 0;
  let x = 0;
  let y = 0;
  for (const v of w.virions) {
    if (!v.alive || v.entering > 0 || v.decoy) continue;
    n += 1;
    x += v.pos.x;
    y += v.pos.y;
  }
  return n === 0 ? w.map.start : vec(x / n, y / n);
}

/** Bound: drawn into the membrane at the receptor's base, then inside. */
function drawIn(f: Frame, v: Virion): void {
  const { dt } = f;
  v.entering -= dt;
  if (v.bindAt) {
    v.pos = vec(v.pos.x + (v.bindAt.x - v.pos.x) * dt * 3, v.pos.y + (v.bindAt.y - v.pos.y) * dt * 3);
  }
  if (v.entering <= 0) {
    v.entering = 0;
    v.alive = false;
    f.entries += 1;
    sayApart(f.effects, v.pos, "fused", "good", 1.6);
  }
}

/** The pull on a virion this step, before damping: towards its place on the route, or its drift. */
function urge(f: Frame, v: Virion, route: Route): Vec2 {
  const { world, dt } = f;
  const env = world.env;
  if (world.phase === "tissue" && world.spread.control === "pull" && route.length === 0) {
    // Pull mode: drift towards pulls in reach, wander otherwise.
    const want = drift(world, v, world.spread.pulls);
    return vec((want.x - v.vel.x) * 4 + v.vel.x * env.followDamp, (want.y - v.vel.y) * 4 + v.vel.y * env.followDamp);
  }
  if (route.length === 0) return vec(0, 0);
  // Crawl: the route point waits for a virion held up against a membrane.
  // Act 2 moves crowds through narrow corridors: a crowd pushes its members
  // wider than one virion strays, so the point waits less, or they all wait
  // for each other.
  const wait = world.phase === "tissue" ? 48 : 26;
  if (dist(pointAt(route, v.s), v.pos) < wait) v.s = clamp(v.s + env.virionSpeed * dt, 0, route.length);
  const lane = lanePoint(route, v.s, v.lateral);
  return vec((lane.x - v.pos.x) * env.followK, (lane.y - v.pos.y) * env.followK);
}

/** Binding: a free receptor tip within reach takes the virion in. */
function bind(f: Frame, v: Virion, hitCell: Cell | null | undefined): void {
  const env = f.world.env;
  for (const c of f.cells) {
    if (!c.permissive || c.infected || dist(c.c, v.pos) > c.rmax + 40) continue;
    const r = c.receptors.find((r) => dist(r.tip, v.pos) < env.bindRadius);
    if (r) {
      c.infected = true;
      c.pulse = 1.4;
      f.hostCell = c.id;
      v.entering = env.entryTime;
      v.enteringCell = c.id;
      v.bindAt = r.base;
      v.vel = vec(0, 0);
      sayApart(f.effects, r.tip, "bound", "good");
      return;
    }
    if (hitCell && hitCell.id === c.id && v.bump <= 0) {
      v.bump = 1.4;
      sayApart(f.effects, v.pos, "find a receptor", "info", 1.1);
    }
  }
}

export function stepVirions(f: Frame): void {
  const { world, dt, time, cells } = f;
  const env = world.env;
  const map = world.map;
  const tissue = world.phase === "tissue";
  const streams = world.phase === "tissue" ? streamRoutes(world.spread) : null;
  const cap = world.phase === "tissue" ? world.spread.capillary : null;

  for (const v of f.virions) {
    if (!v.alive) continue;
    if (v.entering > 0) { drawIn(f, v); continue; }

    v.bump = Math.max(0, v.bump - dt);
    const route = streams ? streams.get(v.stream ?? -1) ?? emptyRoute : world.route;
    const pull = urge(f, v, route);
    const ax = pull.x - v.vel.x * env.followDamp;
    const ay = pull.y - v.vel.y * env.followDamp;
    v.vel = { x: v.vel.x + ax * dt, y: v.vel.y + ay * dt };
    if (tissue) {
      // A crowd that has been held up must not fling itself forward when it clears.
      const sp = Math.hypot(v.vel.x, v.vel.y), top = env.virionSpeed * 1.6;
      if (sp > top) v.vel = { x: v.vel.x / sp * top, y: v.vel.y / sp * top };
    }
    const moved = insideBounds(map, ahead(v.pos, v.vel, dt), env.virionRadius);

    // Membranes are walls: slide along them.
    const hit = pushOut(cells, moved, env.virionRadius);
    v.pos = pushOutGates(map, time, hit.p, env.virionRadius);
    if (hit.normal) {
      const vn = v.vel.x * hit.normal.x + v.vel.y * hit.normal.y;
      if (vn < 0) v.vel = { x: v.vel.x - hit.normal.x * vn, y: v.vel.y - hit.normal.y * vn };
    }

    if ((world.phase === "escape" && dist(v.pos, map.exit) < map.exit.r) || (cap && dist(v.pos, cap) < cap.r)) {
      v.alive = false;
      if (!v.decoy) f.escaped++;
      sayApart(f.effects, v.pos, v.decoy ? "decoy shed" : tissue ? "into the blood" : "escaped", "good");
      continue;
    }

    if (world.phase === "entry" && !v.decoy) bind(f, v, hit.cell);
  }
}

/**
 * A little mutual repulsion so the swarm reads as particles, not a stack.
 * Each nudge is small, and nobody is nudged into a membrane: a squeezed crowd
 * otherwise pushes virions deep into a cell, and the wall then throws them
 * clean across it.
 */
export function separate(f: Frame): void {
  const { virions, cells, time } = f;
  const { map, env } = f.world;
  const nudged = new Set<Virion>();
  for (let i = 0; i < virions.length; i++) {
    const a = virions[i];
    if (!a.alive || a.entering > 0) continue;
    for (let j = i + 1; j < virions.length; j++) {
      const b = virions[j];
      if (!b.alive || b.entering > 0) continue;
      const d = dist(a.pos, b.pos);
      if (d > 1e-6 && d < 19) {
        const push = Math.min((19 - d) * 0.5, 2.5) / d;
        const dx = (a.pos.x - b.pos.x) * push, dy = (a.pos.y - b.pos.y) * push;
        a.pos = { x: a.pos.x + dx, y: a.pos.y + dy };
        b.pos = { x: b.pos.x - dx, y: b.pos.y - dy };
        nudged.add(a).add(b);
      }
    }
  }
  for (const v of nudged) v.pos = pushOutGates(map, time, pushOut(cells, v.pos, env.virionRadius).p, env.virionRadius);
}
