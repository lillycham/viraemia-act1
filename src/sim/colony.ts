// Inside the cell: the genome slips through the ER to a factory site, past
// RIG-I-like sensors that raise the alarm when they see it. Then production
// and host pressure. No DOM or wall-clock input; all decisions replay.
import { dist, vec, type Vec2 } from "./geom";
import { emptyRoute, pointAt } from "./path";
import type { Macrophage, Product, World, Virion } from "./types";
import { beatAround, findPath, membraneNormal, membranePoint, pushOut } from "./tissue";
import { generateInterior, interiorPath, interiorSight, pushOutOf, wallDistance } from "./interior";
import { makeMacrophage } from "./world";

export const escapeGoal = 3;
export const productionSeconds: Record<Product, number> = { virions: 3, decoys: 2, suppressor: 4 };

/** Genome and sensor numbers. Kept here until the cell stage has its own Env. */
export const genome = {
  radius: 10,
  speed: 95,
  dockRadius: 60,
};
export const sensor = {
  sense: 230,
  speed: 62,
  body: 14,
  bindRadius: 26,
  /** Alarm per second while a sensor sees the genome, and while it is bound. */
  alarmSeen: 2.5,
  alarmBound: 6,
  /** Genome damage per second while bound. */
  damage: 26,
  searchSeconds: 4,
};

export function chooseProduct(w: World, product: Product): World {
  if (w.phase !== "cell" || !w.colony.docked || w.status !== "running") return w;
  // Switching discards partial work, so rapid toggling is not a free defence.
  return { ...w, colony: { ...w.colony, product, progress: w.colony.product === product ? w.colony.progress : 0 } };
}

export function enterCell(w: World): World {
  const interior = generateInterior(w.seed);
  const sensors = interior.beats.map((b, i) => makeMacrophage(i, b[Math.floor(b.length / 2)], 1.3 + i * 1.9, b));
  return { ...w, phase: "cell", route: emptyRoute, effects: [], interior,
    colony: { ...w.colony, pos: interior.entry, sensors },
    virions: w.virions.map(v => ({ ...v, alive: false })) };
}

/** One sensor: walk the beat; hunt what it can see; search where it lost it. */
function stepSensor(w: World, m: Macrophage, target: Vec2, dt: number): { m: Macrophage; seen: boolean; bound: boolean } {
  const io = w.interior!;
  const s: Macrophage = { ...m, path: m.path.slice() };
  s.replan -= dt;
  const seen = dist(s.pos, target) < sensor.sense && interiorSight(io, s.pos, target, 3);
  let goal: Vec2 | undefined;
  let speed = sensor.speed * 0.45;
  if (seen) {
    s.mode = "hunt";
    s.lastSeen = target;
    s.searching = 0;
    s.path = [];
    goal = target;
    speed = sensor.speed;
  } else if (s.mode === "hunt") {
    s.mode = "search";
    s.searching = 0;
    s.path = interiorPath(io, s.pos, s.lastSeen ?? s.pos, 3000) ?? [];
  }
  if (s.mode === "search") {
    s.searching += dt;
    speed = sensor.speed * 0.8;
    if (s.searching > sensor.searchSeconds || s.path.length === 0) { s.mode = "patrol"; s.path = []; s.replan = 0; }
  }
  if (s.mode === "patrol" && s.beat.length > 0) {
    const post = s.beat[s.beatAt];
    if (s.path.length === 0 && dist(post, s.pos) > 50 && s.replan <= 0) {
      s.path = interiorPath(io, s.pos, post, 4000) ?? [];
      s.replan = 1;
    }
    if (s.path.length === 0) {
      if (dist(post, s.pos) < 16) {
        if (s.beatAt + s.beatDir < 0 || s.beatAt + s.beatDir >= s.beat.length) s.beatDir = s.beatDir === 1 ? -1 : 1;
        s.beatAt = Math.max(0, Math.min(s.beat.length - 1, s.beatAt + s.beatDir));
      }
      goal = s.beat[s.beatAt];
      // Something in the way (a mitochondrion between two posts): go round it.
      if (s.replan <= 0 && !interiorSight(io, s.pos, goal, sensor.body - 2)) {
        s.path = interiorPath(io, s.pos, goal, 3000) ?? [];
        s.replan = 0.8;
        goal = undefined;
      }
    }
  }
  while (s.path.length > 0 && dist(s.path[0], s.pos) < 16) s.path.shift();
  goal = goal ?? s.path[0];
  let vx = 0, vy = 0;
  if (goal) {
    const dx = goal.x - s.pos.x, dy = goal.y - s.pos.y, l = Math.hypot(dx, dy);
    if (l > 1e-6) { vx = dx / l * speed; vy = dy / l * speed; }
  }
  const blend = 1 - Math.exp(-4 * dt);
  s.vel = vec(s.vel.x + (vx - s.vel.x) * blend, s.vel.y + (vy - s.vel.y) * blend);
  s.pos = pushOutOf(io, vec(s.pos.x + s.vel.x * dt, s.pos.y + s.vel.y * dt), sensor.body);
  return { m: s, seen, bound: dist(s.pos, target) < sensor.bindRadius };
}

export function stepColony(dt: number, w: World): World {
  if (w.status !== "running") return w;
  const io = w.interior!;
  const c = { ...w.colony, elapsed: w.colony.elapsed + dt };
  if (!c.docked) {
    const v = w.route;
    // Route arc length is measured from the current genome position on commit.
    // The genome stalls at a membrane rather than passing through it.
    const s = Math.min(v.length, c.progress + dt * genome.speed);
    const next = v.length > 0 ? pointAt(v, s) : c.pos;
    if (wallDistance(io, next, 40) >= genome.radius) { c.progress = s; c.pos = next; }
    const stepped = c.sensors.map((m) => stepSensor(w, m, c.pos, dt));
    c.sensors = stepped.map((r) => r.m);
    if (stepped.some((r) => r.seen)) c.alarm += dt * sensor.alarmSeen;
    if (stepped.some((r) => r.bound)) {
      c.alarm += dt * sensor.alarmBound;
      c.integrity = Math.max(0, c.integrity - dt * sensor.damage);
    }
    const site = io.sites.find((p) => dist(p, c.pos) < genome.dockRadius);
    if (site) {
      c.docked = true;
      c.pos = site;
      c.progress = 0;
      // Factory pressure counts from here: a careful walk in is not taxed twice.
      c.elapsed = 0;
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
  c.alarm = Math.min(100, c.alarm + dt * (c.docked ? 1.8 + c.elapsed * 0.025 : 0.25));
  const lost = c.integrity <= 0 || c.alarm >= 100;
  return { ...w, colony: c, time: w.time + dt,
    status: lost ? "lost" : "running",
    lostReason: c.integrity <= 0 ? "a sensor bound your genome and the cell degraded it" : lost ? "the host shut down your factory" : "" };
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

  const way = [virions[0].pos, ...(findPath(w.map, w.cells, virions[0].pos, exit) ?? [exit])];
  const beats = patrolStations.slice(0, w.colony.alarm >= 65 ? 3 : 2).map((f) => beatAround(way, f, 200));

  return { ...w, phase: "escape", virions, route: emptyRoute, time: 0, lost: 0,
    env: { ...w.env, macroSpeed: w.env.macroSpeed + w.colony.alarm * 0.12 },
    escaped: 0, effects: [], escalated: false, started: false,
    cells: w.cells.map((c) => ({ ...c })),
    macrophages: beats.map((b, i) => makeMacrophage(i, b[Math.floor(b.length / 2)] ?? exit, 0.4 + i * 2.1, b)) };
}
