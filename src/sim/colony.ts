// Inside the cell. Two jobs, one after the other.
//
// 1. Slip the genome through the ER to a factory site by the nucleus, past
//    RIG-I-like sensors that raise the alarm when they see it.
// 2. Run the factory. It makes physical pieces: genome copies (offspring) and
//    empty envelopes (decoys). Drag them across the cell to the budding site
//    on the east membrane. What arrives is your brood. Sensors hunt genome
//    copies (they sense RNA); proteasomes chew any piece they bump into.
//
// A DNA virus plays it differently: the genome must get into the nucleus
// through a pore, past cGAS (sharper than the RNA sensors), but once inside
// it is safe. The factory is slower and quieter, and every piece must leave
// the nucleus through a pore.
//
// Microtubule rails speed up anything moving along them. No DOM or wall-clock
// input; all decisions replay.
import { dist, vec, type Vec2 } from "./geom";
import { emptyRoute, makeRoute, pointAt } from "./path";
import type { CellWorld, Colony, Effect, EscapeWorld, Family, Macrophage, Piece, Product, Proteasome, TissueWorld, World, Virion } from "./types";
import type { Rng } from "./rng";
import { beatAround, findPath, membraneNormal, membranePoint, nearestCell, pushOut, randomFreePoint } from "./tissue";
import { type Interior, type StationKind, ellipseDistance, generateInterior, inEr, interiorPath, immunePath, inNucleus, interiorSight, pushOutOf, railAt, vesicleBlocks, vesicleRadius, vesiclesAt, wallDistance } from "./interior";
import { makeMacrophage } from "./world";
import { startSpread } from "./spread";
import { nextFloat } from "./rng";
import { effect, fade, say } from "./effects";
import { ahead, ease, heading, lanePoint, nextPost } from "./motion";
import { warmed, warningOf, workRate } from "./pace";

export const escapeGoal = 3;
const productionSeconds: Record<Product, number> = { virions: 3, decoys: 2, suppressor: 4 };

/** What differs between families in the cell stage. */
export interface FamilyRules {
  readonly name: string;
  readonly blurb: string;
  /** Added to the sensors' sight range. */
  readonly senseBonus: number;
  /** Genome damage per second while a sensor holds it. */
  readonly damage: number;
  /** Factory time factor: above 1 is slower. */
  readonly make: number;
  /**
   * Alarm per second from a factory working flat out. Lying low keeps
   * quietNoise of it, as in act 2: RNA replication is noisy even at a trickle.
   */
  readonly noise: number;
  readonly sensorName: string;
}
export const families: Record<Family, FamilyRules> = {
  rna: { name: "Positive-sense RNA virus", blurb: "Fast and exposed. Build a factory on the ER, out in the cytoplasm.",
    senseBonus: 0, damage: 18, make: 1, noise: 0.9, sensorName: "RIG-I" },
  dna: { name: "DNA virus", blurb: "Steady. Reach the nucleus through a pore, past sharp-eyed cGAS; inside, sensors cannot follow.",
    senseBonus: 40, damage: 18, make: 1.3, noise: 0.6, sensorName: "cGAS" },
};
export const makeSeconds = (w: World, product: Product): number => productionSeconds[product] * families[w.family].make;
export const senseRange = (w: CellWorld): number => w.interior.condition.sensorSense + families[w.family].senseBonus;

/**
 * How the cell's alarm moves once a factory runs. It is noise, as act 2's
 * inflammation is: the factory makes it, sightings add to it, and it settles
 * when you are quiet. It never settles below a floor that rises with time:
 * the cell works you out in the end, however quiet you are.
 */
const alarmRules = {
  /** Alarm lost per second, down to the floor. */
  settle: 0.35,
  /** The floor's rise per second docked: about eleven minutes to 100. */
  floor: 0.15,
  /** Entry's innate response carries in: this share of it is the cell's first alarm. */
  fromEntry: 0.3,
  /** Wear on the host per genome copy and per envelope made. */
  wearCopy: 1,
  wearEnvelope: 0.5,
} as const;

/** The alarm floor now: where the cell's alarm settles to, however quiet you are. */
export const alarmFloor = (c: Colony): number => (c.docked ? Math.min(100, c.elapsed * alarmRules.floor) : 0);

/** Lie low, or wake: the same choice as act 2's, made first here. */
export function setColonyQuiet(w: World, quiet: boolean): World {
  if (w.phase !== "cell" || !w.colony.docked || w.status !== "running" || w.colony.quiet === quiet) return w;
  return { ...w, colony: { ...w.colony, quiet } };
}

/** Cell-stage numbers. Kept here until the cell stage has its own Env. */
export const genome = {
  radius: 10,
  speed: 95,
  dockRadius: 60,
};
export const capsid = {
  /** Speed off the rails, as a share of the genome's: a capsid needs a motor. */
  offRail: 1,
  /** Drawn radius. */
  radius: 16,
};
export const pieces = {
  radius: 8,
  speed: 110,
  /** Inside the factory vesicles, viral RNA is hidden from sensors (as real
   *  double-membrane vesicles hide it from RIG-I). */
  shield: 140,
  /** Most pieces in the cell at once. */
  cap: 30,
  /** How close to the budding site a piece must come. */
  budRadius: 90,
  /** How close to the middle of the Golgi an envelope must pass to mature. */
  golgiReach: 120,
  /** Seconds a mature envelope waits at the budding site for a genome before it buds empty, as a decoy. */
  decoyWait: 6,
};
/** Speed factor on a microtubule. */
const railBoost = 2.6;
export const sensor = {
  sense: 230,
  speed: 62,
  body: 14,
  bindRadius: 26,
  /** Alarm per second while a sensor sees the genome or a genome copy. */
  alarmSeen: 2.5,
  /**
   * Alarm per second while a sensor sees a genome copy on the assembly line.
   * Less than for the genome itself: a line is seen often, and a copy is one of many.
   */
  alarmSeenCopy: 0.8,
  /** Alarm per second while a sensor holds the genome. */
  alarmBound: 6,
  /** Genome damage per second while held. */
  damage: 18,
  /** Seconds a sensor holds the genome once it catches it. You cannot dock meanwhile. */
  hold: 2.5,
  /** Seconds a sensor ignores you after letting go. */
  cooldown: 3,
  /** Alarm when a sensor destroys a genome copy. */
  alarmKill: 2,
  /** Seconds a sensor is busy with a genome copy it has caught: the rest of the convoy gets by. */
  digest: 8,
  searchSeconds: 4,
  /** A sensor never hunts further than this from the middle of its beat. */
  leash: 450,
};
export const proteasome = {
  speed: 30,
  body: 20,
  biteRadius: 30,
  chew: 2.5,
};

export function chooseProduct(w: World, product: Product): World {
  if (w.phase !== "cell" || !w.colony.docked || w.status !== "running") return w;
  // Switching discards partial work, so rapid toggling is not a free defence.
  // A cycle owed for an agent stays owed.
  return { ...w, colony: { ...w.colony, product, progress: w.colony.product === product ? w.colony.progress : Math.min(0, w.colony.progress) } };
}

/** Shed the capsid: the bare genome can thread the ER, and sensors can see it. There is no way back. */
export function uncoat(w: World): World {
  if (w.phase !== "cell" || w.colony.docked || !w.colony.coated || w.status !== "running") return w;
  return { ...w, effects: [...w.effects, effect(w.colony.pos, "uncoated", "info", 1.6)], colony: { ...w.colony, coated: false } };
}

export function enterCell(w: World): CellWorld {
  const interior = generateInterior(w.seed, w.family);
  const sensors = interior.beats.map((b, i) => makeMacrophage(i, b[Math.floor(b.length / 2)], 1.3 + i * 1.9, b));
  const proteasomes: Proteasome[] = interior.proteasomes.map((p, id) => ({
    id, pos: p, vel: vec(0, 0), home: p, path: [], replan: id * 0.3, chewing: 0,
  }));
  // A host that watched you come in is already on edge.
  const alarm = Math.min(60, w.notice * alarmRules.fromEntry);
  return { ...w, phase: "cell", route: emptyRoute, effects: [], interior, spread: null,
    colony: { ...w.colony, coated: true, alarm, pos: interior.entry, sensors, proteasomes, pieces: [], nextPiece: 0, focus: [], standing: { genome: null, envelope: null },
      landing: null, holds: interior.stations.map(() => "host" as const), step: 0, autophagy: 0, dying: null },
    virions: w.virions.map(v => ({ ...v, alive: false })) };
}


export const holdRules = {
  /** How close an agent must come to its station to take it. */
  reach: 110,
  /** Alarm for each agent sent: a takeover is never silent. */
  noise: 4,
  /** Each relay you hold cuts this share of the alarm that sensors raise. */
  relayCut: 0.25,
} as const;

/** Whether you hold a station of this kind. */
export const holds = (c: Colony, io: Interior, kind: StationKind): boolean =>
  io.stations.some((s, i) => s.kind === kind && c.holds[i] === "taken");

/** The share of the sensors' alarm that still gets through the relays you do not hold. */
export const relayGain = (c: Colony, io: Interior): number =>
  1 - holdRules.relayCut * io.stations.filter((s, i) => s.kind === "relay" && c.holds[i] === "taken").length;

/**
 * How the host answers a rising alarm. Each step is a real defence of the
 * cell, and each has an answer: an organelle to take from it.
 */
export const hostRules = {
  /** Alarm at which each step starts. */
  shutdown: 40,
  autophagy: 60,
  death: 80,
  /** Translation shut down: the factory works at this share of its pace, unless you hold the ribosomes. */
  shutdownPace: 0.5,
  /** Autophagy takes one station back every this many seconds, unless you hold the lysosome. */
  autophagyEvery: 14,
  /** Seconds a dying cell lasts. Each relay you cut after it starts buys more. */
  deathSeconds: 45,
  relayBuys: 15,
} as const;

/** What the host is doing to you now that you have no answer to: for the prompt and the marks on the map. */
export function threats(c: Colony, io: Interior): StationKind[] {
  const out: StationKind[] = [];
  if (c.step >= 1 && !holds(c, io, "ribosomes")) out.push("ribosomes");
  if (c.step >= 2 && !holds(c, io, "lysosome")) out.push("lysosome");
  return out;
}

/**
 * Pick the factory site to make for. The capsid finds its own way: it rides
 * in, sheds its coat at the edge of the ER, and threads the nearest way in.
 * What you choose is where, and when.
 */
export function landAt(w: World, site: number): World {
  if (w.phase !== "cell" || w.colony.docked || w.status !== "running") return w;
  const to = w.interior.sites[site];
  if (!to) return w;
  const way = interiorPath(w.interior, w.colony.pos, to);
  if (!way) return w;
  return { ...w, route: makeRoute([w.colony.pos, ...way]), colony: { ...w.colony, landing: site, progress: 0 } };
}

/**
 * Send an agent from the factory to take a station. It travels as any piece
 * does, and a proteasome can chew it on the way; then the station is the
 * host's again, and you must send another.
 */
export function take(w: World, station: number): World {
  if (w.phase !== "cell" || !w.colony.docked || w.status !== "running") return w;
  const c = w.colony;
  const at = w.interior.stations[station]?.at;
  if (!at || c.holds[station] !== "host") return w;
  const way = interiorPath(w.interior, c.pos, at);
  if (!way) return w;
  const agent: Piece = { id: c.nextPiece, kind: "agent", alive: true, s: 0, lateral: 0, target: station,
    route: makeRoute([c.pos, ...way]), pos: c.pos, vel: vec(0, 0) };
  // An agent is made in place of a batch of offspring: the factory loses a cycle.
  // A relay cut while the cell is dying buys time.
  const dying = c.dying !== null && w.interior.stations[station].kind === "relay" ? c.dying + hostRules.relayBuys : c.dying;
  return { ...w, colony: { ...c, pieces: [...c.pieces, agent], nextPiece: c.nextPiece + 1, dying,
    progress: Math.min(c.progress, 0) - makeSeconds(w, c.product),
    alarm: Math.min(99, c.alarm + holdRules.noise), holds: c.holds.map((h, i) => (i === station ? "taking" : h)) } };
}

/**
 * Lay a standing line from the factory: pieces of one kind set off along it
 * as they are made, and the ones waiting go now.
 */
export function orderLine(w: World, points: readonly Vec2[], kind: "genome" | "envelope"): World {
  if (w.phase !== "cell" || !w.colony.docked || w.status !== "running" || points.length === 0) return w;
  const waiting = w.colony.pieces.filter((p) => p.alive && p.kind === kind && p.route.length === 0).map((p) => p.id);
  const sent = routePieces(w, waiting, points);
  return { ...sent, colony: { ...sent.colony, focus: waiting.length ? waiting : sent.colony.focus,
    standing: { ...sent.colony.standing, [kind]: [...points] } } };
}

/**
 * Send some pieces along a drawn route, once. Each keeps its own place on it.
 * The standing lines do not change.
 */
export function routePieces(w: World, ids: readonly number[], points: readonly Vec2[]): World {
  if (w.phase !== "cell" || !w.colony.docked || w.status !== "running" || points.length === 0) return w;
  const chosen = new Set(ids);
  let k = 0;
  const pcs = w.colony.pieces.map((p) => {
    if (!p.alive || !chosen.has(p.id)) return p;
    const lateral = ((k++ % 5) - 2) * 3;
    return { ...p, route: makeRoute([p.pos, ...points]), s: 0, lateral };
  });
  return { ...w, colony: { ...w.colony, pieces: pcs, focus: [...ids] } };
}

/** Cancel both standing lines: new pieces wait at the factory again. */
export function stopStanding(w: World): World {
  if (w.phase !== "cell" || (!w.colony.standing.genome && !w.colony.standing.envelope)) return w;
  return { ...w, colony: { ...w.colony, standing: { genome: null, envelope: null } } };
}

/** Pieces within reach of a point: what a drag that starts there picks up. */
export function piecesNear(w: World, p: Vec2, reach = 70): number[] {
  return w.colony.pieces.filter((q) => q.alive && dist(q.pos, p) < reach).map((q) => q.id);
}

interface Target { readonly pos: Vec2; readonly key: number }

/**
 * One sensor: walk the beat; hunt what it can see; search where it lost it.
 * Returns which target it can see and which it touches (key, or -1).
 */
function stepSensor(w: CellWorld, m: Macrophage, targets: readonly Target[], dt: number, cover: readonly Vec2[]): { m: Macrophage; seen: number; touch: number } {
  const io = w.interior;
  const s: Macrophage = { ...m, path: m.path.slice() };
  s.replan -= dt;
  s.cooldown = Math.max(0, s.cooldown - dt);
  const visible = s.cooldown > 0 ? [] : targets
    .filter((t) => dist(s.pos, t.pos) < senseRange(w) && !inNucleus(io, t.pos))
    .sort((a, b) => dist(s.pos, a.pos) - dist(s.pos, b.pos));
  const anchor = s.beat.length ? s.beat[Math.floor(s.beat.length / 2)] : s.home;
  // Walls hide you, and so does a passing vesicle.
  // A long beat has a long leash: the sensor hunts anywhere it could see from its beat.
  const span = s.beat.length ? dist(s.beat[0], s.beat[s.beat.length - 1]) / 2 : 0;
  const leash = Math.max(sensor.leash, span + sensor.sense);
  const prey = visible.find((t) => dist(t.pos, anchor) < leash && interiorSight(io, s.pos, t.pos, 3) &&
    !vesicleBlocks(cover, s.pos, t.pos));
  let goal: Vec2 | undefined;
  let speed = sensor.speed * 0.45;
  if (prey) {
    s.mode = "hunt";
    s.lastSeen = prey.pos;
    s.searching = 0;
    s.path = [];
    goal = prey.pos;
    speed = sensor.speed;
  } else if (s.mode === "hunt") {
    s.mode = "search";
    s.searching = 0;
    s.path = immunePath(io, s.pos, s.lastSeen ?? s.pos, 3000) ?? [];
  }
  if (s.mode === "search") {
    s.searching += dt;
    speed = sensor.speed * 0.8;
    if (s.searching > sensor.searchSeconds || s.path.length === 0) { s.mode = "patrol"; s.path = []; s.replan = 0; }
  }
  if (s.mode === "patrol" && s.beat.length > 0) {
    const post = s.beat[s.beatAt];
    if (s.path.length === 0 && dist(post, s.pos) > 50 && s.replan <= 0) {
      s.path = immunePath(io, s.pos, post, 4000) ?? [];
      s.replan = 1;
    }
    if (s.path.length === 0) {
      goal = nextPost(s, 16);
      // Something in the way (a mitochondrion between two posts): go round it.
      if (s.replan <= 0 && !interiorSight(io, s.pos, goal, sensor.body - 2)) {
        s.path = immunePath(io, s.pos, goal, 3000) ?? [];
        s.replan = 0.8;
        goal = undefined;
      }
    }
  }
  while (s.path.length > 0 && dist(s.path[0], s.pos) < 16) s.path.shift();
  goal = goal ?? s.path[0];
  s.vel = ease(s.vel, heading(s.pos, goal, speed), 4, dt);
  s.pos = hostMove(io, s.pos, ahead(s.pos, s.vel, dt), sensor.body);
  const touch = prey && dist(s.pos, prey.pos) < sensor.bindRadius ? prey.key : -1;
  return { m: s, seen: prey ? prey.key : -1, touch };
}

/** Host proteins keep to the cytoplasm: a step into an open nucleus is refused. */
function hostMove(io: Interior, from: Vec2, to: Vec2, body: number): Vec2 {
  const p = pushOutOf(io, to, body);
  return io.family === "dna" && ellipseDistance(io.nucleus, p) < 0 ? from : p;
}

/** A proteasome: wanders blind near home, chews any piece it bumps into. */
function stepProteasome(w: CellWorld, p: Proteasome, dt: number, rng: Rng): [Proteasome, Rng] {
  const io = w.interior;
  const q: Proteasome = { ...p, path: p.path.slice() };
  q.chewing = Math.max(0, q.chewing - dt);
  q.replan -= dt;
  let r = rng;
  if (q.path.length === 0 && q.replan <= 0) {
    let to: Vec2;
    [to, r] = randomFreePoint({ ...io, grid: io.cytoGrid }, r, q.home, 600);
    q.path = immunePath(io, q.pos, to, 5000) ?? [];
    let u: number;
    [u, r] = nextFloat(r);
    q.replan = 1 + u * 2;
  }
  while (q.path.length > 0 && dist(q.path[0], q.pos) < 16) q.path.shift();
  const goal = q.chewing > 0 ? undefined : q.path[0];
  q.vel = ease(q.vel, heading(q.pos, goal, proteasome.speed), 3, dt);
  q.pos = hostMove(io, q.pos, ahead(q.pos, q.vel, dt), proteasome.body);
  return [q, r];
}

/** Move one piece along its route: crawl, faster on a rail, stopped by walls. */
function stepPiece(w: CellWorld, p: Piece, dt: number): Piece {
  const io = w.interior;
  const q: Piece = { ...p };
  let ax = 0, ay = 0;
  if (q.route.length > 0) {
    const t0 = pointAt(q.route, q.s);
    const boost = railAt(io, q.pos, w.time) ? railBoost : 1;
    // The spring lags further behind at speed; allow for it, or fast pieces crawl.
    if (dist(t0, q.pos) < 26 + pieces.speed * boost * 0.5) q.s = Math.min(q.route.length, q.s + pieces.speed * boost * dt);
    const lane = lanePoint(q.route, q.s, q.lateral);
    ax += (lane.x - q.pos.x) * 11;
    ay += (lane.y - q.pos.y) * 11;
  }
  ax -= q.vel.x * 5.2;
  ay -= q.vel.y * 5.2;
  q.vel = vec(q.vel.x + ax * dt, q.vel.y + ay * dt);
  q.pos = pushOutOf(io, ahead(q.pos, q.vel, dt), pieces.radius);
  // Vesicles on the rails shove pieces aside as they pass.
  for (const v of vesiclesAt(io, w.time)) {
    const d = dist(v, q.pos);
    if (d > 1e-6 && d < vesicleRadius + pieces.radius) {
      const k = (vesicleRadius + pieces.radius - d) / d;
      q.pos = vec(q.pos.x + (q.pos.x - v.x) * k, q.pos.y + (q.pos.y - v.y) * k);
    }
  }
  return q;
}

function spawnPieces(c: Colony, kind: "genome" | "envelope", n: number): void {
  for (let i = 0; i < n; i++) {
    if (c.pieces.filter((p) => p.alive).length >= pieces.cap) return;
    const a = c.nextPiece * 2.39996;
    // Close round the factory: further out, a piece could appear on the far
    // side of the ER layer beside it, cut off from its line.
    const r = 16 + (c.nextPiece % 6) * 6;
    const pos = vec(c.pos.x + Math.cos(a) * r, c.pos.y + Math.sin(a) * r);
    c.pieces.push({
      id: c.nextPiece, kind, alive: true, s: 0, lateral: ((c.nextPiece % 5) - 2) * 3,
      route: c.standing[kind] ? makeRoute([pos, ...c.standing[kind]]) : emptyRoute,
      pos, vel: vec(0, 0),
    });
    c.nextPiece++;
  }
}

/**
 * The genome on its way in: it follows the route, sensors watch for it, and
 * it docks when it reaches a factory site.
 */
function walkIn(w: CellWorld, c: Colony, dt: number, effects: Effect[], cover: readonly Vec2[]): void {
  const io = w.interior;
  const held = c.sensors.some((m) => m.meal > 0);
  const v = w.route;
  // A capsid rides the rails on the cell's own motors; off them it only drifts.
  const pace = railAt(io, c.pos, w.time) ? railBoost : c.coated ? capsid.offRail : 1;
  const boost = pace * (held ? 0.35 : 1);
  // The genome stalls at a membrane rather than passing through it.
  const s = Math.min(v.length, c.progress + dt * genome.speed * boost);
  const next = v.length > 0 ? pointAt(v, s) : c.pos;
  // A capsid is too big for the ER: at the edge it sheds its coat, and the
  // bare genome goes on, where sensors can see it.
  if (c.coated && inEr(io, next)) {
    c.coated = false;
    say(effects, c.pos, "uncoated", "info", 1.6);
  }
  if (wallDistance(io, next, 40) >= genome.radius) { c.progress = s; c.pos = next; }
  // A proteasome that bumps into a capsid strips it, wherever that happens.
  const stripper = c.coated ? c.proteasomes.find((q) => q.chewing <= 0 && dist(q.pos, c.pos) < proteasome.biteRadius) : undefined;
  if (stripper) {
    c.coated = false;
    stripper.chewing = proteasome.chew;
    say(effects, c.pos, "capsid stripped", "bad", 1.8);
  }
  const sensors: Macrophage[] = [];
  let seen = false;
  for (const m0 of c.sensors) {
    if (m0.meal > 0) {
      // Holding on: it rides along with the genome until it lets go.
      const meal = m0.meal - dt;
      const m = { ...m0, meal: Math.max(0, meal), pos: vec(c.pos.x + 18, c.pos.y - 14) };
      if (meal <= 0) { m.cooldown = sensor.cooldown; m.mode = "search"; m.searching = 0; m.path = []; }
      c.alarm += dt * sensor.alarmBound;
      c.integrity = Math.max(0, c.integrity - dt * families[w.family].damage);
      sensors.push(m);
      continue;
    }
    // Sensors look for the genome. Inside its capsid there is nothing to see.
    const r = stepSensor(w, m0, c.coated ? [] : [{ pos: c.pos, key: 0 }], dt, cover);
    if (r.seen >= 0) seen = true;
    if (r.touch >= 0 && !c.sensors.some((o) => o.meal > 0)) {
      r.m.meal = sensor.hold;
      say(effects, c.pos, "caught", "bad");
    }
    sensors.push(r.m);
  }
  c.sensors = sensors;
  if (seen) c.alarm += dt * sensor.alarmSeen;
  // A DNA genome docks once it is inside the nucleus, at the nearest pore's spot.
  const nearest = io.sites.reduce((a, b) => (dist(a, c.pos) < dist(b, c.pos) ? a : b));
  const site = held || c.coated ? undefined : io.family === "dna"
    ? (inNucleus(io, c.pos, 30) ? nearest : undefined)
    : io.sites.find((p) => dist(p, c.pos) < genome.dockRadius);
  if (site) {
    c.docked = true;
    c.pos = site;
    c.progress = 0;
    // Factory pressure counts from here: a careful walk in is not taxed twice.
    c.elapsed = 0;
    c.heat = 1;
    c.quiet = false;
    c.sensors = c.sensors.map((m) => ({ ...m, meal: 0 }));
    // The genome line runs by itself: from the factory to the membrane.
    c.standing = { genome: interiorPath(io, site, io.budding) ?? [io.budding], envelope: null };
    say(effects, site, io.family === "dna" ? "inside the nucleus" : "factory established", "good", 2);
  }
}

/**
 * The factory at work: it makes pieces at the pace you set, the pieces travel
 * and bud, and the host's proteins hunt them.
 */
function runFactory(w: CellWorld, c: Colony, dt: number, effects: Effect[], cover: readonly Vec2[]): void {
  const io = w.interior;
  // ---- The factory makes pieces, at the pace you set: lying low is a
  // third of the pace. A change of pace takes a few seconds, as in act 2.
  c.heat = warmed(c, dt);
  // Translation shut down: the cell stops its own ribosomes, and yours with them.
  const shut = c.step >= 1 && !holds(c, io, "ribosomes") ? hostRules.shutdownPace : 1;
  c.progress += dt * shut * (c.product === "suppressor" ? 1 : workRate(c));
  const duration = makeSeconds(w, c.product);
  if (c.progress >= duration) {
    c.progress -= duration;
    // An offspring needs both parts: a genome copy, and an envelope to bud in.
    // Envelopes are only worth making once the Golgi is yours to finish them.
    const golgi = holds(c, io, "golgi");
    if (c.product === "virions") {
      spawnPieces(c, "genome", 2);
      if (golgi) spawnPieces(c, "envelope", 2);
      c.wear += 2 * (alarmRules.wearCopy + (golgi ? alarmRules.wearEnvelope : 0));
    }
    if (c.product === "decoys" && golgi) { spawnPieces(c, "envelope", 2); c.wear += 2 * alarmRules.wearEnvelope; }
    if (c.product === "suppressor") {
      c.suppressors++;
      c.alarm = Math.max(0, c.alarm - 14);
    }
  }

  // ---- Pieces travel. An envelope that passes through the Golgi matures.
  c.pieces = c.pieces.map((p) => (p.alive ? stepPiece(w, p, dt) : p));
  for (const p of c.pieces) {
    if (p.alive && p.kind === "envelope" && !p.mature && dist(p.pos, io.golgi) < pieces.golgiReach) {
      p.mature = true;
      say(effects, p.pos, "matured", "good", 1);
    }
  }
  // ---- Agents that arrive take their station. Taking the Golgi starts the
  // envelope line: from the factory, through the Golgi, to the membrane.
  for (const p of c.pieces) {
    const station = p.kind === "agent" && p.target !== undefined ? io.stations[p.target] : undefined;
    if (!p.alive || !station || dist(p.pos, station.at) > holdRules.reach) continue;
    p.alive = false;
    c.holds = c.holds.map((h, i) => (i === p.target ? "taken" : h));
    say(effects, station.body, station.kind === "relay" ? "relay cut" : `${station.kind} taken`, "good", 1.8);
    if (station.kind === "golgi") {
      c.standing = { ...c.standing, envelope: [...(interiorPath(io, c.pos, io.golgi) ?? [io.golgi]), ...(interiorPath(io, io.golgi, io.budding) ?? [io.budding])] };
    }
  }
  // ---- Assembly at the membrane. A genome and a mature envelope bud
  // together as one offspring. A spare mature envelope buds empty, as a
  // decoy. A genome with no envelope can only wait, in the open.
  const arrived = c.pieces.filter((p) => p.alive && dist(p.pos, io.budding) < pieces.budRadius);
  const genomes = arrived.filter((p) => p.kind === "genome");
  const shells = arrived.filter((p) => p.kind === "envelope" && p.mature);
  while (genomes.length && shells.length && c.virions < 24) {
    const g = genomes.pop()!, e = shells.pop()!;
    g.alive = false;
    e.alive = false;
    c.virions += 1;
    say(effects, g.pos, "budded", "good");
  }
  // Only a spare envelope buds empty: one more than the genome copies still
  // alive in the cell. An envelope whose genome is on its way waits for it.
  const coming = c.pieces.filter((p) => p.alive && p.kind === "genome").length;
  for (const e of shells.slice(0, Math.max(0, shells.length - coming))) {
    e.wait = (e.wait ?? 0) + dt;
    if (e.wait > pieces.decoyWait && c.decoys < 12) {
      e.alive = false;
      c.decoys += 1;
      say(effects, e.pos, "decoy budded", "good");
    }
  }
  // A little repulsion, so a convoy reads as separate pieces.
  const live = c.pieces.filter((p) => p.alive);
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i], b = live[j];
      const d = dist(a.pos, b.pos);
      if (d > 1e-6 && d < 16) {
        const k = ((16 - d) / d) * 0.5;
        a.pos = vec(a.pos.x + (a.pos.x - b.pos.x) * k, a.pos.y + (a.pos.y - b.pos.y) * k);
        b.pos = vec(b.pos.x + (b.pos.x - a.pos.x) * k, b.pos.y + (b.pos.y - a.pos.y) * k);
      }
    }
  }

  // ---- Proteasomes chew pieces.
  for (const q of c.proteasomes) {
    if (q.chewing > 0) continue;
    const bite = c.pieces.find((p) => p.alive && dist(p.pos, q.pos) < proteasome.biteRadius);
    if (bite) {
      bite.alive = false;
      q.chewing = proteasome.chew;
      say(effects, bite.pos, "chewed", "bad");
    }
  }

  // ---- Sensors hunt genome copies (they sense RNA, not empty envelopes).
  const rna = c.pieces
    .filter((p) => p.alive && p.kind === "genome" && (io.family === "dna" ? !inNucleus(io, p.pos) : dist(p.pos, c.pos) > pieces.shield))
    .map((p) => ({ pos: p.pos, key: p.id }));
  let seen = false;
  c.sensors = c.sensors.map((m0) => {
    const r = stepSensor(w, { ...m0, meal: 0 }, rna, dt, cover);
    if (r.seen >= 0) seen = true;
    if (r.touch >= 0) {
      const p = c.pieces.find((q) => q.id === r.touch);
      if (p && p.alive) {
        p.alive = false;
        c.alarm += sensor.alarmKill * relayGain(c, io);
        r.m.cooldown = sensor.digest;
        say(effects, p.pos, "degraded", "bad");
      }
    }
    return r.m;
  });
  if (seen) c.alarm += dt * sensor.alarmSeenCopy * relayGain(c, io);
  // Pieces mutated above were fresh copies from stepPiece; drop the dead.
  c.pieces = c.pieces.filter((p) => p.alive);
  // A station whose agent was lost on the way is the host's again.
  c.holds = c.holds.map((h, i) => (h === "taking" && !c.pieces.some((p) => p.kind === "agent" && p.target === i) ? "host" : h));
}

/**
 * The host escalates as the alarm rises, one step at a time.
 * 1. It shuts down translation (handled where the factory works).
 * 2. Autophagy: it takes your stations back, one at a time.
 * 3. It starts to die, to take the infection with it.
 */
function escalate(c: Colony, io: Interior, dt: number, effects: Effect[]): void {
  const reached = c.alarm >= hostRules.death ? 3 : c.alarm >= hostRules.autophagy ? 2 : c.alarm >= hostRules.shutdown ? 1 : 0;
  if (reached > c.step) {
    c.step = reached;
    say(effects, c.pos, ["", "translation shut down", "autophagy", "the cell is dying"][reached], "bad", 3);
    if (reached >= 2) c.autophagy = hostRules.autophagyEvery;
    if (reached >= 3 && c.dying === null) c.dying = hostRules.deathSeconds;
  }
  if (c.dying !== null) c.dying = Math.max(0, c.dying - dt);
  if (c.step < 2 || holds(c, io, "lysosome")) return;
  c.autophagy -= dt;
  if (c.autophagy > 0) return;
  c.autophagy = hostRules.autophagyEvery;
  // The last station taken is the first one lost. The Golgi goes last.
  let victim = -1;
  io.stations.forEach((s, i) => { if (c.holds[i] === "taken" && (victim < 0 || s.kind !== "golgi")) victim = i; });
  if (victim < 0) return;
  c.holds = c.holds.map((h, i) => (i === victim ? "host" : h));
  say(effects, io.stations[victim].body, "taken back", "bad", 2.2);
}

export function stepColony(dt: number, w: CellWorld): CellWorld {
  if (w.status !== "running") return w;
  const io = w.interior;
  const effects = fade(w.effects, dt);
  const c = { ...w.colony, elapsed: w.colony.elapsed + dt, pieces: w.colony.pieces.slice() };
  let rng = w.rng;
  const cover = vesiclesAt(io, w.time);

  // ---- Proteasomes roam the whole time.
  const prots: Proteasome[] = [];
  for (const p of c.proteasomes) {
    let q: Proteasome;
    [q, rng] = stepProteasome(w, p, dt, rng);
    prots.push(q);
  }
  c.proteasomes = prots;

  if (c.docked) runFactory(w, c, dt, effects, cover);
  else walkIn(w, c, dt, effects, cover);

  // The alarm is noise. A working factory makes it (a suppressor factory
  // only until it cools); it settles when you are quiet, down to a floor
  // that rises with time. On the way in, it only creeps up.
  const fam = families[w.family];
  if (c.docked) {
    c.alarm += dt * (fam.noise * warningOf(c, w.family) - alarmRules.settle);
    c.alarm = Math.min(100, Math.max(alarmFloor(c), c.alarm));
  } else {
    c.alarm = Math.min(100, c.alarm + dt * 0.25);
  }
  if (c.docked) escalate(c, io, dt, effects);
  const died = c.dying !== null && c.dying <= 0;
  // Once the factory stands, a full alarm is not the end: the dying cell is.
  // From 80 the clock is the only thing left to beat.
  const lost = c.integrity <= 0 || (!c.docked && c.alarm >= 100) || died;
  return { ...w, rng, effects, colony: c, time: w.time + dt,
    status: lost ? "lost" : "running",
    lostReason: c.integrity <= 0 ? "a sensor held your genome and the cell degraded it"
      : died ? "the cell died, and took you with it" : lost ? "the host shut down your factory" : "" };
}

/** Escape patrol spacing along the way out, in world units. */
const escapeSpacing = { between: 850, apart: 650, ends: 350 };

/** Release the brood: act 2 begins in the tissue around the host cell. */
export function releaseColony(w: World): World | TissueWorld {
  if (w.phase !== "cell" || !w.colony.docked || w.colony.virions < escapeGoal || w.status !== "running") return w;
  return startSpread(w);
}

/**
 * The airway escape: once the end of act 1, now the stage that waits for the
 * end of the run. Reached from the debug panel until act 3 exists.
 */
export function budToAirway(w: World): World | EscapeWorld {
  if (w.phase !== "cell" || !w.colony.docked || w.colony.virions < escapeGoal || w.status !== "running") return w;
  const count = Math.min(24, w.colony.virions);
  const decoys = Math.min(12, w.colony.decoys);
  const host = w.cells[w.hostCell] ?? w.cells[0];
  const exit = w.map.exit;

  // Bud from the open stretch of membrane nearest the airway. The side that
  // faces the airway may be sealed against a neighbour, so try open spots in
  // order of distance until one connects.
  const open: { a: number; d: number }[] = [];
  for (let k = 0; k < 96; k++) {
    const a = (k / 96) * Math.PI * 2;
    const n = membraneNormal(host, a);
    const b = membranePoint(host, a);
    const p = vec(b.x + n.x * 22, b.y + n.y * 22);
    if (nearestCell(w.cells, p).d > 12) open.push({ a, d: dist(p, exit) });
  }
  open.sort((p, q) => p.d - q.d);
  let facing = Math.atan2(exit.y - host.c.y, exit.x - host.c.x);
  for (const o of open.slice(0, 24)) {
    const n = membraneNormal(host, o.a);
    const b = membranePoint(host, o.a);
    if (findPath(w.map, w.cells, vec(b.x + n.x * 22, b.y + n.y * 22), exit)) { facing = o.a; break; }
  }
  const virions: Virion[] = Array.from({ length: count + decoys }, (_, i) => {
    const spread = ((i % 7) - 3) * 0.035;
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
  // Posts along the way out, evenly spaced and far enough apart that two
  // patrols never cover one stretch together (twice the sight range plus the
  // beats). A short way out fits fewer patrols; the alarm decides how many
  // you could face at most.
  const cum = [0];
  for (let i = 1; i < way.length; i++) cum.push(cum[i - 1] + dist(way[i - 1], way[i]));
  const L = cum[cum.length - 1];
  const usable = L - 2 * escapeSpacing.ends;
  const want = w.colony.alarm >= 65 ? 3 : 2;
  const fit = usable <= 0 ? 0 : Math.max(1, Math.floor(usable / escapeSpacing.between));
  const n = Math.min(want, fit);
  const posts: number[] = [];
  for (let k = 0; k < n; k++) {
    const at = escapeSpacing.ends + (usable * (k + 0.5)) / n;
    // A way that folds back can bring two posts close in space: check that too.
    const here = beatAround(way, at / Math.max(L, 1), 0)[0];
    if (posts.some((q) => dist(beatAround(way, q / Math.max(L, 1), 0)[0], here) < escapeSpacing.apart)) continue;
    posts.push(at);
  }
  const beats = posts.map((at) => beatAround(way, at / Math.max(L, 1), 150));

  return { ...w, phase: "escape", interior: null, virions, route: emptyRoute, time: 0, lost: 0,
    env: { ...w.env, macroSpeed: w.env.macroSpeed + w.colony.alarm * 0.12 },
    escaped: 0, effects: [], escalated: false, started: false, alertAt: null, alertTime: -999,
    cells: w.cells.map((c) => ({ ...c })),
    macrophages: beats.map((b, i) => makeMacrophage(i, b[Math.floor(b.length / 2)] ?? exit, 0.4 + i * 2.1, b)) };
}
