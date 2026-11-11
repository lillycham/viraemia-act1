// The simulation. One pure function advances the world; input only replaces the
// route, so the interesting part stays testable and headless.
//
// Entry and escape share one tissue: the channels between whole cells. Cells
// are walls; permissive cells carry receptors, and a virion that reaches a
// receptor tip binds and goes in.

import { clamp, dist, vec, type Vec2 } from "./geom";
import { makeRoute, pointAt, project } from "./path";
import { nextFloat } from "./rng";
import type { Effect, EffectKind, Macrophage, Status, Virion, World } from "./types";
import { enterCell, stepColony, escapeGoal } from "./colony";
import { stepSpread, streamRoutes } from "./spread";
import { drift } from "./pull";
import { emptyRoute } from "./path";
import { findPath, gateBlocks, insideBounds, lineOfSight, pushOut, pushOutGates, randomFreePoint } from "./tissue";
import { makeMacrophage } from "./world";

export const STEP_DT = 1 / 60;

function fx(pos: Vec2, text: string, kind: EffectKind, life = 1.3): Effect {
  return { pos: vec(pos.x, pos.y), text, life, maxLife: life, kind };
}

/** Add a label, nudged up when another one is already in the same spot. */
function pushFx(effects: Effect[], pos: Vec2, text: string, kind: EffectKind, life = 1.3): void {
  let dy = 0;
  for (const e of effects) {
    if (Math.abs(e.pos.x - pos.x) < 54 && Math.abs(e.pos.y - (pos.y + dy)) < 16) dy -= 13;
  }
  effects.push(fx({ x: pos.x, y: pos.y + dy }, text, kind, life));
}

function decayEffects(effects: readonly Effect[], dt: number): Effect[] {
  const out: Effect[] = [];
  for (const e of effects) {
    const life = e.life - dt;
    if (life > 0) out.push({ ...e, life, pos: { x: e.pos.x, y: e.pos.y - 16 * dt } });
  }
  return out;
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

/** Change the route in place without moving anyone along it. */
export function extendRoute(world: World, points: readonly Vec2[]): World {
  if (points.length === 0) return world;
  return { ...world, route: makeRoute(snapToReceptor(world, points)), started: true };
}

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

export function stepWorld(dt: number, world: World): World {
  if (world.phase === "cell") return stepColony(dt, world);
  const env = world.env;
  const map = world.map;
  const effects = decayEffects(world.effects, dt);

  if (world.status !== "running") return { ...world, effects };

  const time = world.time + (world.started ? dt : 0);
  const cells = world.cells.map((c) => ({ ...c, pulse: Math.max(0, c.pulse - dt) }));
  const virions = world.virions.map((v) => ({ ...v }));
  const macrophages: Macrophage[] = world.macrophages.map((m) => ({ ...m, path: m.path.slice() }));
  let rng = world.rng;
  let entries = world.entries;
  let lost = world.lost;
  let status: Status = world.status;
  let lostReason = world.lostReason;
  let escalated = world.escalated;
  let escaped = world.escaped;
  let hostCell = world.hostCell;
  const route = world.route;

  let notice = world.notice;
  let seen = false;
  let alertAt = world.alertAt;
  let alertTime = world.alertTime;
  const tissue = world.phase === "tissue";
  const streams = tissue ? streamRoutes(world) : null;
  const cap = world.spread?.capillary;
  const pullMode = tissue && world.spread?.control === "pull";

  // The host escalates once: a neutrophil swarm arrives, out of sight, and
  // heads for wherever a patrol last saw you. It answers noise, not the
  // clock: the innate response in entry, inflammation in act 2. A quiet
  // infection is never swarmed.
  const swarmDue = world.phase === "tissue" ? (world.spread?.inflammation ?? 0) >= 30
    : world.phase === "entry" ? world.notice >= env.swarmNotice : time >= 35;
  if (world.started && !escalated && swarmDue) {
    escalated = true;
    const centre = swarmCentre(world);
    let spawn = centre;
    for (let k = 0; k < 8; k++) {
      let a: number;
      [a, rng] = nextFloat(rng);
      const probe = vec(centre.x + Math.cos(a * 6.283) * 1000, centre.y + Math.sin(a * 6.283) * 1000);
      [spawn, rng] = randomFreePoint(map, rng, insideBounds(map, probe, 60), 200);
      if (dist(spawn, centre) > 800) break;
    }
    for (let k = 0; k < env.swarmSize; k++) {
      const n = makeMacrophage(macrophages.length, vec(spawn.x + (k % 2) * 20, spawn.y + Math.floor(k / 2) * 20), 4.1 + k);
      macrophages.push({ ...n, kind: "neutrophil" });
    }
    pushFx(effects, centre, "a neutrophil swarm is coming", "bad", 2.8);
  }

  // ---- virions
  for (const v of virions) {
    if (!v.alive) continue;

    if (v.entering > 0) {
      // Bound: drawn into the membrane at the receptor's base.
      v.entering -= dt;
      if (v.bindAt) {
        v.pos = vec(v.pos.x + (v.bindAt.x - v.pos.x) * dt * 3, v.pos.y + (v.bindAt.y - v.pos.y) * dt * 3);
      }
      if (v.entering <= 0) {
        v.entering = 0;
        v.alive = false;
        entries += 1;
        pushFx(effects, v.pos, "fused", "good", 1.6);
      }
      continue;
    }

    v.bump = Math.max(0, v.bump - dt);
    let ax = 0;
    let ay = 0;

    const route = streams ? streams.get(v.stream ?? -1) ?? emptyRoute : world.route;
    if (pullMode && route.length === 0) {
      // Pull mode: drift towards pulls in reach, wander otherwise.
      const want = drift(world, v, world.spread!.pulls);
      ax += (want.x - v.vel.x) * 4 + v.vel.x * env.followDamp;
      ay += (want.y - v.vel.y) * 4 + v.vel.y * env.followDamp;
    } else if (route.length > 0) {
      const target0 = pointAt(route, v.s);
      // Crawl: the route point waits for a virion held up against a membrane.
      // Act 2 moves crowds through narrow corridors: a crowd pushes its members
      // wider than one virion strays, so the point waits less, or they all wait
      // for each other.
      if (dist(target0, v.pos) < (tissue ? 48 : 26)) v.s = clamp(v.s + env.virionSpeed * dt, 0, route.length);
      const target = pointAt(route, v.s);
      const ahead = pointAt(route, Math.min(route.length, v.s + 3));
      const behind = pointAt(route, Math.max(0, v.s - 3));
      const tx = ahead.x - behind.x;
      const ty = ahead.y - behind.y;
      const tl = Math.hypot(tx, ty);
      const px = tl < 1e-6 ? 0 : -ty / tl;
      const py = tl < 1e-6 ? 0 : tx / tl;
      ax += (target.x + px * v.lateral - v.pos.x) * env.followK;
      ay += (target.y + py * v.lateral - v.pos.y) * env.followK;
    }

    ax -= v.vel.x * env.followDamp;
    ay -= v.vel.y * env.followDamp;
    v.vel = { x: v.vel.x + ax * dt, y: v.vel.y + ay * dt };
    if (tissue) {
      // A crowd that has been held up must not fling itself forward when it clears.
      const sp = Math.hypot(v.vel.x, v.vel.y), top = env.virionSpeed * 1.6;
      if (sp > top) v.vel = { x: v.vel.x / sp * top, y: v.vel.y / sp * top };
    }
    const moved = insideBounds(map, { x: v.pos.x + v.vel.x * dt, y: v.pos.y + v.vel.y * dt }, env.virionRadius);

    // Membranes are walls: slide along them.
    const hit = pushOut(cells, moved, env.virionRadius);
    v.pos = pushOutGates(map, time, hit.p, env.virionRadius);
    if (hit.normal) {
      const vn = v.vel.x * hit.normal.x + v.vel.y * hit.normal.y;
      if (vn < 0) v.vel = { x: v.vel.x - hit.normal.x * vn, y: v.vel.y - hit.normal.y * vn };
    }

    if ((world.phase === "escape" && dist(v.pos, map.exit) < map.exit.r) || (cap && dist(v.pos, cap) < cap.r)) {
      v.alive = false;
      if (!v.decoy) escaped++;
      pushFx(effects, v.pos, v.decoy ? "decoy shed" : tissue ? "into the blood" : "escaped", "good");
      continue;
    }

    if (world.phase !== "entry" || v.decoy) continue;

    // Binding: a free receptor tip within reach.
    for (const c of cells) {
      if (!c.permissive || c.infected || dist(c.c, v.pos) > c.rmax + 40) continue;
      const r = c.receptors.find((r) => dist(r.tip, v.pos) < env.bindRadius);
      if (r) {
        c.infected = true;
        c.pulse = 1.4;
        hostCell = c.id;
        v.entering = env.entryTime;
        v.enteringCell = c.id;
        v.bindAt = r.base;
        v.vel = vec(0, 0);
        pushFx(effects, r.tip, "bound", "good");
        break;
      }
      if (hit.cell && hit.cell.id === c.id && v.bump <= 0) {
        v.bump = 1.4;
        pushFx(effects, v.pos, "find a receptor", "info", 1.1);
      }
    }
  }

  // A little mutual repulsion so the swarm reads as particles, not a stack.
  // Each nudge is small, and nobody is nudged into a membrane: a squeezed
  // crowd otherwise pushes virions deep into a cell, and the wall then throws
  // them clean across it.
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

  // ---- macrophages
  // Stealth rules: a patrol notices a virion only in range AND in plain sight;
  // cells hide you. Lose it, and the patrol searches where it saw you last,
  // then gives up and walks back to its beat.
  // The swarm moves as one pack: the first neutrophil leads, the rest follow.
  const leader = macrophages.find((m) => m.kind === "neutrophil");
  for (const m of macrophages) {
    m.meal = Math.max(0, m.meal - dt);
    m.replan -= dt;

    const swarm = m.kind === "neutrophil";
    const sense = swarm ? env.swarmSense : env.macroSense;
    const fast = swarm ? env.swarmSpeed : env.macroSpeed;
    let prey: Virion | undefined;
    if (world.started && m.meal <= 0) {
      const near = virions
        .filter((v) => v.alive && v.entering <= 0 && dist(m.pos, v.pos) < sense)
        // Decoys smell stronger: a patrol prefers one at up to twice the distance.
        .sort((a, b) => dist(m.pos, a.pos) * (a.decoy ? 0.5 : 1) - dist(m.pos, b.pos) * (b.decoy ? 0.5 : 1));
      prey = near.find((v) => lineOfSight(cells, m.pos, v.pos, 4) && !gateBlocks(map, time, m.pos, v.pos));
      if (prey && !swarm) { alertAt = prey.pos; alertTime = time; }
      // The swarm is the response, not the watch: only a patrol's sighting is news.
      if (prey && !prey.decoy && !swarm) seen = true;
    }

    let goal: Vec2 | undefined;
    let speed = fast * (swarm ? 0.7 : 0.45);
    if (prey) {
      m.mode = "hunt";
      m.lastSeen = prey.pos;
      m.searching = 0;
      m.path = [];
      goal = prey.pos;
      speed = fast;
    } else if (m.mode === "hunt") {
      m.mode = "search";
      m.searching = 0;
      m.path = m.lastSeen ? findPath(map, cells, m.pos, m.lastSeen, 3000) ?? [] : [];
    }

    if (m.mode === "search") {
      m.searching += dt;
      speed = fast * 0.8;
      if (m.searching > 4.5 || m.path.length === 0) {
        m.mode = "patrol";
        m.path = [];
        m.replan = 0;
      }
    }

    if (m.mode === "patrol") {
      if (m.beat.length > 0) {
        const post = m.beat[m.beatAt];
        if (m.path.length === 0 && dist(post, m.pos) > 60 && m.replan <= 0) {
          // Off the beat (after a search): find the way back.
          m.path = findPath(map, cells, m.pos, post, 5000) ?? [];
          m.replan = 1;
        }
        if (m.path.length === 0) {
          if (dist(post, m.pos) < 18) {
            if (m.beatAt + m.beatDir < 0 || m.beatAt + m.beatDir >= m.beat.length) m.beatDir = m.beatDir === 1 ? -1 : 1;
            m.beatAt = clamp(m.beatAt + m.beatDir, 0, m.beat.length - 1);
          }
          goal = m.beat[m.beatAt];
        }
      } else if (swarm && leader && m !== leader) {
        // Followers keep close behind the leader, so the pack comes from one side.
        const behind = vec(leader.pos.x - leader.vel.x * 0.5 + ((m.id % 2) - 0.5) * 24, leader.pos.y - leader.vel.y * 0.5);
        if (lineOfSight(cells, m.pos, behind, 6)) {
          m.path = [];
          goal = behind;
        } else if (m.replan <= 0 || m.path.length === 0) {
          m.path = findPath(map, cells, m.pos, leader.pos, 4000) ?? [];
          m.replan = 0.6;
        }
        speed = fast * (dist(m.pos, leader.pos) > 60 ? 1 : 0.7);
      } else if (swarm && alertAt && time - alertTime < 20 && m.replan <= 0 && dist(m.pos, alertAt) > 80) {
        // The swarm makes for the last sighting.
        m.path = findPath(map, cells, m.pos, alertAt, 8000) ?? [];
        m.replan = 1.2;
      } else if (m.path.length === 0 && m.replan <= 0) {
        // No beat and no sighting: roam.
        let p: Vec2;
        [p, rng] = randomFreePoint(map, rng, swarm && alertAt ? alertAt : m.home, swarm ? 700 : 520);
        m.path = findPath(map, cells, m.pos, p, 8000) ?? [];
        m.replan = swarm ? 0.8 : 1.5;
      }
    }
    while (m.path.length > 0 && dist(m.path[0], m.pos) < 18) m.path.shift();
    goal = goal ?? m.path[0];

    const desired = goal
      ? (() => {
          const dx = goal.x - m.pos.x;
          const dy = goal.y - m.pos.y;
          const dl = Math.hypot(dx, dy);
          return dl < 1e-6 ? vec(0, 0) : vec((dx / dl) * speed, (dy / dl) * speed);
        })()
      : vec(0, 0);
    const blend = 1 - Math.exp(-3.2 * dt);
    m.vel = { x: m.vel.x + (desired.x - m.vel.x) * blend, y: m.vel.y + (desired.y - m.vel.y) * blend };
    const moved = insideBounds(map, { x: m.pos.x + m.vel.x * dt, y: m.pos.y + m.vel.y * dt }, env.macroBody);
    m.pos = pushOutGates(map, time, pushOut(cells, moved, env.macroBody).p, env.macroBody);

    if (!world.started || m.meal > 0) continue;
    for (const v of virions) {
      if (!v.alive || v.entering > 0) continue;
      if (dist(m.pos, v.pos) < (swarm ? 22 : env.macroEatRadius)) {
        v.alive = false;
        if (!v.decoy) { lost += 1; notice += env.noticeEngulf; }
        m.meal = v.decoy ? env.macroMealPause * 2.5 : env.macroMealPause;
        m.mealAt = { ...v.pos };
        m.mealDuration = m.meal;
        m.mealDecoy = !!v.decoy;
        m.path = [];
        pushFx(effects, v.pos, v.decoy ? "distracted" : "engulfed", v.decoy ? "good" : "bad");
        break;
      }
    }
  }

  // ---- the host takes notice (entry): it creeps up, and jumps when you are seen.
  if (world.phase === "entry" && world.started) {
    notice = Math.min(100, notice + dt * (env.noticeDrift + (seen ? env.noticeSeen : 0)));
  }

  // ---- the act ends
  const living = virions.filter((v) => v.alive && !v.decoy).length;
  if (world.phase === "escape" && escaped >= escapeGoal) {
    status = "won";
  } else if (world.phase === "entry" && notice >= 100 && entries < env.entriesToWin) {
    status = "lost";
    lostReason = "the tissue noticed too much and cleared you before you got in";
  } else if (world.phase === "escape" && time >= env.timeLimit) {
    status = "lost";
    lostReason = "the airway closed before enough offspring got out";
  } else if (world.phase === "escape" && escaped + living < escapeGoal) {
    status = "lost";
    lostReason = "too few offspring survived to establish the next infection";
  } else if (world.phase === "entry" && entries === 0 && virions.every((v) => !v.alive)) {
    status = "lost";
    lostReason = "every virion was engulfed";
  }

  const next: World = {
    ...world,
    rng,
    time,
    cells,
    virions,
    macrophages,
    route,
    entries,
    lost,
    status,
    lostReason,
    effects,
    escalated,
    notice,
    escaped,
    alertAt,
    alertTime,
    hostCell,
  };
  if (tissue) return stepSpread(dt, world, next);
  return world.phase === "entry" && entries >= env.entriesToWin ? enterCell(next) : next;
}
