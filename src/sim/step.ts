// The simulation. One pure function advances the world; input only replaces the
// route, so the interesting part stays testable and headless.

import { apicalSurface, clamp, dist, vec, type Vec2 } from "./geom";
import { makeRoute, pointAt, project } from "./path";
import type { Cell, Effect, EffectKind, Status, Virion, World } from "./types";
import { enterCell, stepColony, exit, escapeGoal } from "./colony";

export const STEP_DT = 1 / 60;

function fx(pos: Vec2, text: string, kind: EffectKind, life = 1.3): Effect {
  return { pos: vec(pos.x, pos.y), text, life, maxLife: life, kind };
}

/** Add a label, nudged up when another one is already in the same spot. */
function pushFx(
  effects: Effect[],
  pos: Vec2,
  text: string,
  kind: EffectKind,
  life = 1.3,
): void {
  let dy = 0;
  for (const e of effects) {
    if (Math.abs(e.pos.x - pos.x) < 54 && Math.abs(e.pos.y - (pos.y + dy)) < 16) dy -= 13;
  }
  effects.push(fx({ x: pos.x, y: pos.y + dy }, text, kind, life));
}

function decayEffects(effects: readonly Effect[], dt: number): Effect[] {  const out: Effect[] = [];
  for (const e of effects) {
    const life = e.life - dt;
    if (life > 0) out.push({ ...e, life, pos: { x: e.pos.x, y: e.pos.y - 16 * dt } });
  }
  return out;
}

/**
 * A stroke that ends just above a membrane is a stroke that meant to end on it.
 * Snap the last point through, so a near miss is not a stall in mid-air.
 */
function snapToMembrane(world: World, points: readonly Vec2[]): readonly Vec2[] {
  if (points.length === 0) return points;
  const last = points[points.length - 1];
  const surf = apicalSurface(
    world.env.lumenBottom,
    world.env.width,
    world.seed,
    last.x,
  );
  const overCell =
    last.x >= world.cells[0].x &&
    last.x <= world.cells[world.cells.length - 1].x + world.cells[world.cells.length - 1].w;
  if (overCell && last.y < surf + 6 && last.y > surf - 100) {
    const next = points.slice();
    next[next.length - 1] = vec(last.x, surf + 8);
    return next;
  }
  return points;
}

/** Replace the route, keeping each virion at the nearest point on it. */
export function setRoute(world: World, points: readonly Vec2[]): World {
  if (points.length === 0 || world.status !== "running") return world;
  if (world.phase === "cell") {
    if (world.colony.docked) return world;
    return { ...world, route: makeRoute([world.colony.pos, ...points]), colony: { ...world.colony, progress: 0 } };
  }
  const route = makeRoute(world.phase === "entry" ? snapToMembrane(world, points) : points);
  const virions = world.virions.map((v) => {
    if (!v.alive || v.entering > 0) return v;
    return { ...v, s: project(route, v.pos).s };
  });
  return { ...world, route, virions, started: true };
}

/** Change the route in place without moving anyone along it. */
export function extendRoute(world: World, points: readonly Vec2[]): World {
  if (points.length === 0) return world;
  return {
    ...world,
    route: makeRoute(snapToMembrane(world, points)),
    started: true,
  };
}

/** The cell whose body holds p, if any. */
function cellAt(cells: readonly Cell[], p: Vec2, surf: number): Cell | undefined {
  for (const c of cells) {
    if (p.x >= c.x && p.x <= c.x + c.w && p.y > surf + 4 && p.y < c.y + c.h) {
      return c;
    }
  }
  return undefined;
}

export function stepWorld(dt: number, world: World): World {
  if (world.phase === "cell") return stepColony(dt, world);
  const env = world.env;
  const effects = decayEffects(world.effects, dt);

  if (world.status !== "running") {
    return { ...world, effects };
  }

  const time = world.time + (world.started ? dt : 0);
  const cells = world.cells.map((c) => ({ ...c, pulse: Math.max(0, c.pulse - dt) }));
  const virions = world.virions.map((v) => ({ ...v }));
  const macrophages = world.macrophages.map((m) => ({ ...m }));
  let entries = world.entries;
  let lost = world.lost;
  let status: Status = world.status;
  let lostReason = world.lostReason;
  let escalated = world.escalated;
  let escaped = world.escaped;
  const route = world.route;

  // The host escalates once: another macrophage and a harder current.
  if (world.started && !escalated && time >= env.escalationAt) {
    escalated = true;
    macrophages.push({
      id: macrophages.length,
      pos: vec(env.width - 70, 120),
      vel: vec(0, 0),
      home: vec(env.width - 110, 150),
      phase: 4.1,
      meal: 0,
    });
    effects.push(fx(vec(env.width - 120, 150), "innate response", "bad", 2.2));
  }

  const driftBase = world.started
    ? env.lumenDrift *
      (0.8 + 0.3 * Math.sin(time * env.driftPulse * 2 * Math.PI)) *
      (escalated ? env.driftEscalation : 1)
    : 0;

  // ---- virions
  for (const v of virions) {
    if (!v.alive) continue;

    if (v.entering > 0) {
      v.entering -= dt;
      if (v.entering <= 0) {
        v.entering = 0;
        v.alive = false;
        entries += 1;
        pushFx(effects, v.pos, "in", "good", 1.6);
      }
      continue;
    }

    v.bump = Math.max(0, v.bump - dt);

    let ax = 0;
    let ay = 0;

    if (route.length > 0) {
      if (v.bump <= 0) v.s += env.virionSpeed * dt;
      v.s = clamp(v.s, 0, route.length);
      const target = pointAt(route, v.s);
      // A small fixed sideways offset per virion keeps the swarm legible.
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

    if (v.pos.y < apicalSurface(env.lumenBottom, env.width, world.seed, v.pos.x) - 4 && v.pos.y > 40) {
      ax -= driftBase;
    }

    v.vel = { x: v.vel.x + ax * dt, y: v.vel.y + ay * dt };
    v.pos = { x: v.pos.x + v.vel.x * dt, y: v.pos.y + v.vel.y * dt };

    if (world.phase === "escape" && dist(v.pos, exit) < 58) {
      v.alive = false;
      if (!v.decoy) escaped++;
      pushFx(effects, v.pos, v.decoy ? "decoy shed" : "escaped", "good");
      continue;
    }

    // Flushed out of the airway by the mucociliary escalator.
    if (v.pos.x < 10) {
      v.alive = false;
      if (!v.decoy) lost += 1;
      pushFx(effects, vec(16, v.pos.y), "flushed", "bad");
      continue;
    }

    const surf = apicalSurface(env.lumenBottom, env.width, world.seed, v.pos.x);
    const c = cellAt(cells, v.pos, surf);
    if (!c) continue;

    if (world.phase === "entry" && !c.infected && c.receptor === env.playerReceptor) {
      c.infected = true;
      c.pulse = 1;
      v.entering = env.entryTime;
      v.enteringCell = c.id;
      v.vel = vec(0, 0);
      v.pos = {
        x: clamp(v.pos.x, c.x + 6, c.x + c.w - 6),
        y: surf + 7,
      };
      continue;
    }

    // Wrong receptor, or a cell already taken: bounce off the membrane.
    const fresh = v.bump <= 0;
    v.pos = { x: v.pos.x, y: surf - 7 };
    v.vel = { x: v.vel.x * 0.2, y: -70 };
    v.s = Math.max(0, v.s - 30);
    v.bump = 1.1;
    if (fresh) pushFx(effects, v.pos, c.infected ? "taken" : "no fit", "bad");
  }

  // A little mutual repulsion so the swarm reads as particles, not a stack.
  for (let i = 0; i < virions.length; i++) {
    const a = virions[i];
    if (!a.alive || a.entering > 0) continue;
    for (let j = i + 1; j < virions.length; j++) {
      const b = virions[j];
      if (!b.alive || b.entering > 0) continue;
      const d = dist(a.pos, b.pos);
      if (d > 1e-6 && d < 11) {
        const push = ((11 - d) / d) * 0.5;
        a.pos = { x: a.pos.x + (a.pos.x - b.pos.x) * push, y: a.pos.y + (a.pos.y - b.pos.y) * push };
        b.pos = { x: b.pos.x + (b.pos.x - a.pos.x) * push, y: b.pos.y + (b.pos.y - a.pos.y) * push };
      }
    }
  }

  // ---- macrophages
  for (const m of macrophages) {
    m.meal = Math.max(0, m.meal - dt);

    let goal: Vec2;
    let speed = env.macroSpeed;

    if (world.started && m.meal <= 0) {
      let prey: Virion | undefined;
      let best = env.macroSense;
      for (const v of [...virions].sort((a, b) => Number(!!b.decoy) - Number(!!a.decoy))) {
        if (!v.alive || v.entering > 0) continue;
        const d = dist(m.pos, v.pos);
        const weighted = v.decoy ? d * 0.45 : d;
        if (weighted < best) {
          best = weighted;
          prey = v;
        }
      }
      if (prey) {
        goal = prey.pos;
      } else {
        goal = {
          x: m.home.x + Math.cos(time * 0.31 + m.phase) * 110,
          y: m.home.y + Math.sin(time * 0.23 + m.phase) * 46,
        };
        speed = env.macroSpeed * 0.45;
      }
    } else {
      goal = {
        x: m.home.x + Math.cos(time * 0.21 + m.phase) * 80,
        y: m.home.y + Math.sin(time * 0.17 + m.phase) * 34,
      };
      speed = env.macroSpeed * 0.35;
    }

    const dx = goal.x - m.pos.x;
    const dy = goal.y - m.pos.y;
    const dl = Math.hypot(dx, dy);
    const desired = dl < 1e-6 ? vec(0, 0) : vec((dx / dl) * speed, (dy / dl) * speed);
    const blend = 1 - Math.exp(-3.2 * dt);
    m.vel = {
      x: m.vel.x + (desired.x - m.vel.x) * blend,
      y: m.vel.y + (desired.y - m.vel.y) * blend,
    };
    m.pos = {
      x: clamp(m.pos.x + m.vel.x * dt, 24, env.width - 24),
      y: clamp(m.pos.y + m.vel.y * dt, 56, env.lumenBottom - 8),
    };

    if (!world.started || m.meal > 0) continue;
    for (const v of virions) {
      if (!v.alive || v.entering > 0) continue;
      if (dist(m.pos, v.pos) < env.macroEatRadius) {
        v.alive = false;
        if (!v.decoy) lost += 1;
        m.meal = v.decoy ? env.macroMealPause * 2.5 : env.macroMealPause;
        pushFx(effects, v.pos, v.decoy ? "distracted" : "eaten", v.decoy ? "good" : "bad");
        break;
      }
    }
  }

  // ---- the act ends
  if (world.phase === "escape" && escaped >= escapeGoal) {
    status = "won";
  } else if (time >= env.timeLimit) {
    status = "lost";
    lostReason = "the epithelium shut you out";
  } else if (world.phase === "escape" && escaped + virions.filter(v => v.alive && !v.decoy).length < escapeGoal) {
    status = "lost";
    lostReason = "too few offspring survived to establish the next infection";
  } else if (world.phase === "entry" && entries === 0 && virions.every((v) => !v.alive)) {
    status = "lost";
    lostReason =
      lost > 0 ? "every virion was eaten or flushed" : "no virions left to enter";
  }

  const next: World = {
    ...world,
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
    escaped,
  };
  return world.phase === "entry" && entries >= env.entriesToWin ? enterCell(next) : next;
}
