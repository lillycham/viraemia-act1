// The host's patrols in the tissue. Macrophages hold posts; neutrophils swarm
// to where you were last seen.
//
// Stealth rules: a patrol notices a virion only in range AND in plain sight;
// cells hide you. Lose it, and the patrol searches where it saw you last,
// then gives up and walks back to its beat.

import { dist, vec, type Vec2 } from "./geom";
import { nextFloat } from "./rng";
import type { Macrophage, Virion } from "./types";
import { sayApart } from "./effects";
import { ahead, ease, heading, nextPost } from "./motion";
import { findPath, gateBlocks, insideBounds, lineOfSight, pushOut, pushOutGates, randomFreePoint } from "./tissue";
import { makeMacrophage } from "./world";
import { swarmCentre } from "./virions";
import type { Frame } from "./step";

/**
 * The host escalates once: a neutrophil swarm arrives, out of sight, and
 * heads for wherever a patrol last saw you. It answers noise, not the clock:
 * the innate response in entry, inflammation in act 2. A quiet infection is
 * never swarmed.
 */
export function callSwarm(f: Frame): void {
  const { world } = f;
  const env = world.env;
  const due = world.phase === "tissue" ? (world.spread?.inflammation ?? 0) >= 30
    : world.phase === "entry" ? world.notice >= env.swarmNotice : f.time >= 35;
  if (!world.started || f.escalated || !due) return;
  f.escalated = true;
  const centre = swarmCentre(world);
  let spawn = centre;
  for (let k = 0; k < 8; k++) {
    let a: number;
    [a, f.rng] = nextFloat(f.rng);
    const probe = vec(centre.x + Math.cos(a * 6.283) * 1000, centre.y + Math.sin(a * 6.283) * 1000);
    [spawn, f.rng] = randomFreePoint(world.map, f.rng, insideBounds(world.map, probe, 60), 200);
    if (dist(spawn, centre) > 800) break;
  }
  for (let k = 0; k < env.swarmSize; k++) {
    const n = makeMacrophage(f.macrophages.length, vec(spawn.x + (k % 2) * 20, spawn.y + Math.floor(k / 2) * 20), 4.1 + k);
    f.macrophages.push({ ...n, kind: "neutrophil" });
  }
  sayApart(f.effects, centre, "a neutrophil swarm is coming", "bad", 2.8);
}

/** The virion a patrol can see now, if any. Decoys smell stronger: a patrol prefers one at up to twice the distance. */
function spot(f: Frame, m: Macrophage, sense: number): Virion | undefined {
  const { world, cells, time } = f;
  if (!world.started || m.meal > 0) return undefined;
  const near = f.virions
    .filter((v) => v.alive && v.entering <= 0 && dist(m.pos, v.pos) < sense)
    .sort((a, b) => dist(m.pos, a.pos) * (a.decoy ? 0.5 : 1) - dist(m.pos, b.pos) * (b.decoy ? 0.5 : 1));
  return near.find((v) => lineOfSight(cells, m.pos, v.pos, 4) && !gateBlocks(world.map, time, m.pos, v.pos));
}

/**
 * On patrol, with nothing in sight: walk the beat, keep with the pack, make
 * for the last sighting, or roam. Returns a goal to head straight for, and
 * the speed, where the patrol's path does not already say.
 */
function patrol(f: Frame, m: Macrophage, leader: Macrophage | undefined, fast: number, cruise: number): { goal?: Vec2; speed: number } {
  const { world, cells, time } = f;
  const map = world.map;
  const swarm = m.kind === "neutrophil";
  if (m.beat.length > 0) {
    const post = m.beat[m.beatAt];
    if (m.path.length === 0 && dist(post, m.pos) > 60 && m.replan <= 0) {
      // Off the beat (after a search): find the way back.
      m.path = findPath(map, cells, m.pos, post, 5000) ?? [];
      m.replan = 1;
    }
    return { goal: m.path.length === 0 ? nextPost(m, 18) : undefined, speed: cruise };
  }
  if (swarm && leader && m !== leader) {
    // Followers keep close behind the leader, so the pack comes from one side.
    const behind = vec(leader.pos.x - leader.vel.x * 0.5 + ((m.id % 2) - 0.5) * 24, leader.pos.y - leader.vel.y * 0.5);
    const speed = fast * (dist(m.pos, leader.pos) > 60 ? 1 : 0.7);
    if (lineOfSight(cells, m.pos, behind, 6)) {
      m.path = [];
      return { goal: behind, speed };
    }
    if (m.replan <= 0 || m.path.length === 0) {
      m.path = findPath(map, cells, m.pos, leader.pos, 4000) ?? [];
      m.replan = 0.6;
    }
    return { speed };
  }
  if (swarm && f.alertAt && time - f.alertTime < 20 && m.replan <= 0 && dist(m.pos, f.alertAt) > 80) {
    // The swarm makes for the last sighting.
    m.path = findPath(map, cells, m.pos, f.alertAt, 8000) ?? [];
    m.replan = 1.2;
  } else if (m.path.length === 0 && m.replan <= 0) {
    // No beat and no sighting: roam.
    let p: Vec2;
    [p, f.rng] = randomFreePoint(map, f.rng, swarm && f.alertAt ? f.alertAt : m.home, swarm ? 700 : 520);
    m.path = findPath(map, cells, m.pos, p, 8000) ?? [];
    m.replan = swarm ? 0.8 : 1.5;
  }
  return { speed: cruise };
}

/** Eat the first virion in reach. A decoy is a longer meal. */
function eat(f: Frame, m: Macrophage): void {
  const env = f.world.env;
  if (!f.world.started || m.meal > 0) return;
  const reach = m.kind === "neutrophil" ? 22 : env.macroEatRadius;
  const v = f.virions.find((v) => v.alive && v.entering <= 0 && dist(m.pos, v.pos) < reach);
  if (!v) return;
  v.alive = false;
  if (!v.decoy) { f.lost += 1; f.notice += env.noticeEngulf; }
  m.meal = v.decoy ? env.macroMealPause * 2.5 : env.macroMealPause;
  m.mealAt = { ...v.pos };
  m.mealDuration = m.meal;
  m.mealDecoy = !!v.decoy;
  m.path = [];
  sayApart(f.effects, v.pos, v.decoy ? "distracted" : "engulfed", v.decoy ? "good" : "bad");
}

export function stepPatrols(f: Frame): void {
  const { world, dt, time, cells } = f;
  const env = world.env;
  const map = world.map;
  // The swarm moves as one pack: the first neutrophil leads, the rest follow.
  const leader = f.macrophages.find((m) => m.kind === "neutrophil");
  for (const m of f.macrophages) {
    m.meal = Math.max(0, m.meal - dt);
    m.replan -= dt;

    const swarm = m.kind === "neutrophil";
    const fast = swarm ? env.swarmSpeed : env.macroSpeed;
    const prey = spot(f, m, swarm ? env.swarmSense : env.macroSense);
    // The swarm is the response, not the watch: only a patrol's sighting is news.
    if (prey && !swarm) {
      f.alertAt = prey.pos;
      f.alertTime = time;
      if (!prey.decoy) f.seen = true;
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

    if (m.mode === "patrol") ({ goal, speed } = patrol(f, m, leader, fast, speed));
    while (m.path.length > 0 && dist(m.path[0], m.pos) < 18) m.path.shift();
    goal = goal ?? m.path[0];

    m.vel = ease(m.vel, heading(m.pos, goal, speed), 3.2, dt);
    const moved = insideBounds(map, ahead(m.pos, m.vel, dt), env.macroBody);
    m.pos = pushOutGates(map, time, pushOut(cells, moved, env.macroBody).p, env.macroBody);

    eat(f, m);
  }
}
