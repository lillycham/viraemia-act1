// Act 2: establishment. The same tissue, seen as a front. Every infected cell
// is a factory with a stream: a drawn route its virions follow, out of the
// cell and on to the next. Interferon spreads from cell to cell and turns
// healthy cells antiviral. Reach the blood before the front closes.
//
// How the wave behaves is a property of the run, not a fixed rule: an RNA
// virus races a fast wave that never fades; a DNA virus holds out against a
// slow one that fades, and can take back what it lost.

import { dist, vec, type Vec2 } from "./geom";
import { makeRoute, project, type Route } from "./path";
import { nextFloat, rngFrom } from "./rng";
import { beatAround, cellDistance, centreOf, nearestFree, nodeOf, findPath, membraneNormal, membranePoint, nearestCell, pushOut, randomFreePoint } from "./tissue";
import type { Family, Product, Status, Virion, World } from "./types";
import { families } from "./colony";
import { makeMacrophage } from "./world";
import { gathered, pullRules, type Pull } from "./pull";

/**
 * How the player steers act 2. rts: pick virions and send them, draw factory
 * streams. pull: virions wander and infect what they touch; the player only
 * places pulls that draw them.
 */
export type Control = "rts" | "pull";

export type CellState = "healthy" | "infected" | "antiviral" | "dead";

export interface SpreadCell {
  state: CellState;
  /**
   * Carries the receptor and opens onto a corridor: only these can be
   * infected. A cell sealed in by its neighbours cannot be reached.
   */
  readonly susceptible: boolean;
  /** Interferon received. At 1 a healthy cell turns antiviral. */
  ifn: number;
  /**
   * What the cell has left to give. It drains slowly on its own, and every
   * virion made spends a chunk: a factory worked hard burns out sooner.
   */
  life: number;
  progress: number;
  product: Product;
  /** Lying low: a slow trickle that barely warns the neighbours and lasts. */
  quiet: boolean;
  /**
   * How far the factory has spun up, 0 to 1. It follows the pace you ask for
   * over a few seconds, so a change of pace is a commitment: output wakes
   * slowly, and noise dies away slowly.
   */
  heat: number;
  /**
   * Spreads through its contacts, not through the open: what it makes goes
   * straight into a touching cell, where no antibody can reach it.
   */
  contact: boolean;
  /** Contact spread: the touching cell being entered, or -1, and the virions sent into it so far. */
  bridgeTo: number;
  bridge: number;
  /** Virions that have entered and not yet taken the cell. */
  dose: number;
  /** The cell's stream, or -1. */
  stream: number;
}

export interface Stream {
  readonly id: number;
  readonly route: Route;
  /** The factory that feeds it, or -1 for a one-off order. */
  readonly cell: number;
  /** The cell the stream was drawn to, or -1: its virions go in on touching it. */
  readonly target: number;
}

/** How the interferon wave behaves this run. */
export interface Wave {
  readonly kind: "race" | "siege";
  readonly name: string;
  readonly blurb: string;
  /** Interferon per second each infected cell gives each neighbour. */
  readonly emit: number;
  /**
   * Interferon per second an antiviral cell passes on: what makes it a wave.
   * A cell hears at most two antiviral neighbours, so the wave keeps a steady pace.
   */
  readonly relay: number;
  /**
   * Interferon every cell clears per second. 0: it lasts. Above twice the
   * relay, the wave cannot travel on its own: it stays where you feed it.
   */
  readonly fade: number;
}

export interface Spread {
  readonly cells: SpreadCell[];
  /** For each cell, the cells near enough to signal it. */
  readonly neighbours: readonly (readonly number[])[];
  /** For each cell, the cells whose membranes touch it: no corridor lies between them. */
  readonly contacts: readonly (readonly number[])[];
  readonly streams: Stream[];
  nextStream: number;
  nextVirion: number;
  readonly capillary: { readonly x: number; readonly y: number; readonly r: number };
  readonly wave: Wave;
  /** The infected cell whose factory panel is open, or -1. */
  selected: number;
  elapsed: number;
  /**
   * How much the host has noticed, 0 to 100. Every factory and every crowd of
   * free virions feeds it; it settles back when the infection is small. It
   * recruits hunters and turns up interferon.
   */
  inflammation: number;
  /** Hunters recruited so far, one per step of inflammation. */
  recruited: number;
  /**
   * The adaptive response, 0 to 100: antibodies arrive at 100. It builds
   * with exposure, so a loud infection brings it on and a quiet one buys time.
   */
  antibodies: number;
  control: Control;
  /** Pull mode: the pulls in the tissue, newest last. */
  pulls: Pull[];
  nextPull: number;
  /** Pull mode: seconds left of a surge to the blood, and before the next can start. */
  surge: number;
  surgeCooldown: number;
}

export const spreadRules = {
  /** Virions that must reach the blood to win the act. */
  bloodGoal: 40,
  /** Virions that must enter a cell to take it. */
  dose: 1,
  /** Seconds per virion, before the family's factory speed. */
  makeSeconds: 2.4,
  /** A factory's life: drained by time, and by what it makes. */
  life: 100,
  drain: 0.3,
  costVirion: 4,
  /** Lying low: this many times slower. */
  quietSlow: 3,
  /** Seconds a factory takes to spin up to full work, or to go quiet. */
  switchSeconds: 6,
  /** Once antibodies are here: seconds a virion lasts in the open before it is neutralised. */
  neutralise: 6,
  /** Contact spread: virions a factory must send into a touching cell to take it. */
  contactDose: 3,
  /** Membranes closer than this touch: a corridor is always wider. */
  contactGap: 24,
  /**
   * Seconds until antibodies arrive, for a host that has noticed nothing and
   * for one at full inflammation. The act is lost when they arrive.
   */
  antibodyQuiet: 720,
  antibodyLoud: 150,
  /** A cell's own loose virions, before its factory waits. */
  looseCap: 10,
  /** All virions on the map at once. */
  virionCap: 240,
  /** Cells closer than this, centre to centre, signal each other (times spacing). */
  reach: 1.6,
  /** Share of cells that carry the receptor. */
  susceptible: 0.6,
  /** How close the end of a stream must come to a membrane to enter it. */
  enterReach: 44,
  /** Interferon removed per second around a cell that makes suppressor. */
  suppress: 0.06,
  speed: 85,
  /** Seconds a virion can stand still in the open before it decays. */
  decay: 30,
  /** Inflammation per second from each factory, and from each 10 free virions. */
  inflameFactory: 0.35,
  inflameCrowd: 0.25,
  /** Inflammation lost per second. A small infection stays below the first step. */
  inflameSettle: 0.6,
  /** A hunter is recruited every this much inflammation, up to the cap. */
  recruitStep: 20,
  recruitCap: 8,
} as const;

export const waves: Record<"race" | "siege", Wave> = {
  race: { kind: "race", name: "Racing wave", emit: 0.03, relay: 0.018, fade: 0,
    blurb: "Interferon spreads fast and the antiviral state lasts. Outrun it to the blood." },
  siege: { kind: "siege", name: "Siege", emit: 0.05, relay: 0.01, fade: 0.025,
    blurb: "Interferon spreads slowly and fades. Hold ground with suppressors and take back lost cells." },
};

/** The run picks the wave: the family sets its kind, an inflamed host speeds it up. */
export function waveFor(family: Family, condition: string): Wave {
  const base = family === "rna" ? waves.race : waves.siege;
  if (!condition.startsWith("Inflamed")) return base;
  return { ...base, emit: base.emit * 1.3, relay: base.relay * 1.3, name: `${base.name}, inflamed` };
}

/**
 * The share of a factory's noise left when it lies low. RNA replication makes
 * double-stranded RNA that sensors catch even at a trickle, so an RNA virus
 * cannot hide as well as a DNA one.
 */
export const quietNoise = (family: Family): number => (family === "rna" ? 0.5 : 0.2);

/** The pace a factory is asked for: 1 for full work, 0 when it lies low or makes suppressor. */
const paceAsked = (c: SpreadCell): number => (c.quiet || c.product === "suppressor" ? 0 : 1);
/** How hard a factory works, 0 to 1: it wakes slowly and stops at once. */
export const outputOf = (c: SpreadCell): number => Math.min(c.heat, paceAsked(c));
/** How loud a factory is, 0 to 1: loud at once when it wakes, and slow to go quiet. */
export const loudnessOf = (c: SpreadCell): number => Math.max(c.heat, paceAsked(c));
/** The share of full noise a factory makes now. */
export const noiseOf = (c: SpreadCell, family: Family): number =>
  quietNoise(family) + (1 - quietNoise(family)) * loudnessOf(c);

export const lifeFor = (family: Family): number => spreadRules.life * (family === "dna" ? 1.4 : 1);
/** What act 1's factory leaves of its host for act 2: never less than a quarter. */
export const hostLifeAfter = (w: World): number => Math.max(lifeFor(w.family) * 0.25, lifeFor(w.family) - w.colony.wear);
export const spreadMakeSeconds = (w: World): number => spreadRules.makeSeconds * families[w.family].make;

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

/**
 * The blood: a capillary in open tissue, as far from the host cell as the
 * maze allows, and clear of the airway you came in by.
 */
function placeCapillary(w: World, from: Vec2): { x: number; y: number; r: number } {
  const g = w.map.grid;
  const open: Vec2[] = [];
  for (let n = 0; n < g.free.length; n += 3) {
    if (!g.free[n]) continue;
    const p = centreOf(g, n);
    if (dist(p, w.map.start) < 900 || nearestCell(w.cells, p).d < 34) continue;
    open.push(p);
  }
  open.sort((a, b) => dist(b, from) - dist(a, from));
  const p = open.slice(0, 8).find((q) => findPath(w.map, w.cells, from, q)) ?? open[0] ?? vec(w.map.width - 220, w.map.height / 2);
  return { x: p.x, y: p.y, r: 80 };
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

/** Release the brood into the tissue: act 2 begins at the host cell. */
export function startSpread(w: World): World {
  const host = w.cells[w.hostCell] ?? w.cells.find((c) => c.permissive)!;
  const S = w.env.cellSpacing;
  let rng = rngFrom(w.seed ^ 0x5eed2);
  const cells: SpreadCell[] = w.cells.map((c) => {
    let u: number;
    [u, rng] = nextFloat(rng);
    return { state: "healthy", susceptible: (c.permissive || u < spreadRules.susceptible) && reachable(w, c.id), ifn: 0,
      life: 0, progress: 0, product: "virions", quiet: false, heat: 0, contact: false, bridgeTo: -1, bridge: 0, dose: 0, stream: -1 };
  });
  const neighbours = w.cells.map((a) => w.cells
    .filter((b) => b.id !== a.id && dist(a.c, b.c) < S * spreadRules.reach).map((b) => b.id));
  const contacts = w.cells.map((a) => neighbours[a.id].filter((n) => {
    for (let k = 0; k < 48; k++) {
      if (cellDistance(w.cells[n], membranePoint(a, (k / 48) * Math.PI * 2)) < spreadRules.contactGap) return true;
    }
    return false;
  }));
  // The host keeps the pace you set in act 1, and starts with what act 1's
  // factory left of it: a greedy first act hands on a worn-out first factory.
  cells[host.id] = { ...cells[host.id], state: "infected", life: hostLifeAfter(w), heat: w.colony.heat, quiet: w.colony.quiet,
    // Act 2 has no use for decoys: nothing can steer them apart from the swarm.
    product: w.colony.product === "decoys" ? "virions" : w.colony.product };
  // A loud first act primes the neighbours: the host already knows.
  for (const n of neighbours[host.id]) cells[n].ifn = Math.min(0.8, w.colony.alarm / 100 * 0.6);

  const capillary = placeCapillary(w, host.c);
  const door = doorOf(w, host.id, capillary);
  const count = Math.min(24, w.colony.virions);
  const decoys = Math.min(12, w.colony.decoys);
  // The brood buds onto open ground round the door, nearest first, a virion apart.
  const g = w.map.grid;
  const spots: Vec2[] = [];
  const reach = Math.ceil(220 / g.size);
  const cx = Math.floor(door.x / g.size), cy = Math.floor(door.y / g.size);
  for (let j = cy - reach; j <= cy + reach; j++) {
    for (let i = cx - reach; i <= cx + reach; i++) {
      if (i < 0 || j < 0 || i >= g.cols || j >= g.rows || !g.free[j * g.cols + i]) continue;
      const p = centreOf(g, j * g.cols + i);
      if (nearestCell(w.cells, p).d >= w.env.virionRadius + 2) spots.push(p);
    }
  }
  spots.sort((p, q) => dist(p, door) - dist(q, door));
  const placed: Vec2[] = [];
  for (const p of spots) {
    if (placed.length >= count + decoys) break;
    if (placed.every((q) => dist(p, q) >= 14)) placed.push(p);
  }
  const virions: Virion[] = Array.from({ length: count + decoys }, (_, i) => {
    const p = placed[i] ?? door;
    return { id: i, pos: pushOut(w.cells, p, w.env.virionRadius).p, vel: vec(0, 0), s: 0,
      lateral: ((i % 5) - 2) * 4, alive: true, entering: 0, enteringCell: -1, bump: 0,
      decoy: i >= count, stream: -1 };
  });

  // Patrols hold the way to the blood, as in escape: more after a loud first act.
  const way = [door, ...(findPath(w.map, w.cells, door, capillary) ?? [capillary])];
  let L = 0;
  for (let i = 1; i < way.length; i++) L += dist(way[i - 1], way[i]);
  const want = w.colony.alarm >= 65 ? 3 : 2;
  const fit = Math.max(0, Math.floor((L - 700) / 850));
  const posts = Array.from({ length: Math.min(want, fit) }, (_, k) => (350 + (L - 700) * (k + 0.5) / Math.min(want, fit)) / L);
  const macrophages = posts.map((at, i) => {
    const beat = beatAround(way, at, 160);
    return makeMacrophage(i, beat[Math.floor(beat.length / 2)] ?? capillary, 0.4 + i * 2.1, beat);
  });

  const spread: Spread = { cells, neighbours, contacts, streams: [], nextStream: 0, nextVirion: virions.length,
    capillary, wave: waveFor(w.family, w.env.condition), selected: host.id, elapsed: 0,
    inflammation: 0, recruited: 0, antibodies: 0, control: "rts", pulls: [], nextPull: 0, surge: 0, surgeCooldown: 0 };
  return { ...w, phase: "tissue", spread, virions, macrophages, route: makeRoute([]), time: 0, lost: 0,
    escaped: 0, effects: [], escalated: false, started: true, alertAt: null, alertTime: -999,
    env: { ...w.env, virionSpeed: spreadRules.speed },
    cells: w.cells.map((c) => ({ ...c, infected: c.id === host.id })) };
}

/** The route each stream id names, for the virion step. */
export function streamRoutes(w: World): Map<number, Route> {
  return new Map((w.spread?.streams ?? []).map((s) => [s.id, s.route]));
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

/** Loose or moving virions near a point. */
export function virionsNear(w: World, p: Vec2, reach = 80): number[] {
  return w.virions.filter((v) => v.alive && v.entering <= 0 && dist(v.pos, p) < reach).map((v) => v.id);
}

export function selectFactory(w: World, cell: number): World {
  if (!w.spread || w.spread.cells[cell]?.state !== "infected") return w;
  return { ...w, spread: { ...w.spread, selected: cell } };
}

/** Prune streams nobody follows any more and no factory feeds. */
function pruneStreams(streams: readonly Stream[], cells: readonly SpreadCell[], virions: readonly Virion[]): Stream[] {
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
export function anchorPull(w: World, at: Vec2): Vec2 {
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

/**
 * Interferon each cell gains per second, as things stand. Infected cells
 * signal their neighbours; antiviral cells pass it on. Cells making
 * suppressor stay quiet and soak it up around them.
 */
export function interferonRates(
  cells: readonly SpreadCell[], neighbours: Spread["neighbours"], wave: Wave, fam: Family,
): number[] {
  const incoming = cells.map(() => 0);
  const relays = cells.map(() => 0);
  const soak = cells.map(() => 0);
  cells.forEach((c, i) => {
    // A factory warns its neighbours as hard as it works.
    // A suppressor factory gives no warning once it has cooled.
    const out = c.state !== "infected" ? 0 : wave.emit * (c.product === "suppressor" ? c.heat : noiseOf(c, fam));
    for (const n of neighbours[i]) {
      incoming[n] += out;
      if (c.state === "antiviral") relays[n] += 1;
      if (c.state === "infected" && c.product === "suppressor") soak[n] += spreadRules.suppress;
    }
    if (c.state === "infected" && c.product === "suppressor") soak[i] += spreadRules.suppress;
  });
  return cells.map((_, i) => incoming[i] + wave.relay * Math.min(2, relays[i]) - soak[i] - wave.fade);
}

/**
 * Seconds until each cell turns antiviral if nothing changes: Infinity for a
 * cell that is not healthy, or is not gaining. A straight-line forecast, so
 * it is right for the next few seconds and a guide beyond that.
 */
export function interferonForecast(w: World): number[] {
  const sp = w.spread;
  if (!sp) return [];
  const boost = 1 + sp.inflammation / 100;
  const wave = { ...sp.wave, emit: sp.wave.emit * boost, relay: sp.wave.relay * boost };
  const rates = interferonRates(sp.cells, sp.neighbours, wave, w.family);
  return sp.cells.map((c, i) => c.state === "healthy" && rates[i] > 0 ? Math.max(0, 1 - c.ifn) / rates[i] : Infinity);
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

/** The touching cells a factory could spread into now. */
export function openContacts(sp: Spread, cell: number, cells: readonly SpreadCell[] = sp.cells): number[] {
  return sp.contacts[cell].filter((n) => cells[n].state === "healthy" && cells[n].susceptible);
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

/**
 * The act-2 half of a step: called after stepWorld has moved everyone. `prev`
 * is the world before the step, so a virion that finished entering a cell
 * this step can be counted towards that cell's dose.
 */
export function stepSpread(dt: number, prev: World, w: World): World {
  const sp0 = w.spread!;
  if (w.status !== "running") return w;
  const fam = w.family;
  const cells = sp0.cells.map((c) => ({ ...c }));
  const effects = w.effects;
  const tissue = w.cells.map((c) => ({ ...c }));
  let virions = w.virions;
  let nextVirion = sp0.nextVirion;
  let rng = w.rng;
  // Interferon rides on inflammation: a big infection is a loud one.
  const boost = 1 + sp0.inflammation / 100;
  const wave = { ...sp0.wave, emit: sp0.wave.emit * boost, relay: sp0.wave.relay * boost };

  // Doses: virions that finished entering a cell this step.
  const before = new Map(prev.virions.map((v) => [v.id, v]));
  const taken: number[] = [];
  const take = (id: number): void => {
    const c = cells[id];
    c.state = "infected"; c.life = lifeFor(fam); c.progress = 0; c.dose = 0; c.stream = -1; c.quiet = false; c.heat = 1;
    c.product = "virions"; c.contact = false; c.bridgeTo = -1; c.bridge = 0;
    tissue[id].infected = true;
    taken.push(id);
    tissue[id].pulse = 1.4;
    effects.push({ pos: tissue[id].c, text: "cell taken", life: 1.8, maxLife: 1.8, kind: "good" });
  };
  for (const v of virions) {
    const was = before.get(v.id);
    if (!was || !was.alive || was.entering <= 0 || v.alive || v.enteringCell < 0) continue;
    const c = cells[v.enteringCell];
    if (c.state !== "healthy" || !c.susceptible) continue;
    c.dose += 1;
    if (c.dose >= spreadRules.dose) take(v.enteringCell);
  }

  // A stream whose cell has fallen has done its job: the factory holds its
  // virions again until you draw the next one.
  if (taken.length) {
    for (const st of sp0.streams) {
      if (st.cell < 0 || cells[st.cell].stream !== st.id) continue;
      if (taken.includes(st.target)) cells[st.cell].stream = -1;
    }
  }

  // Interferon. Infected cells signal their neighbours; antiviral cells pass
  // it on. Cells making suppressor stay quiet and soak it up around them.
  const rates = interferonRates(cells, sp0.neighbours, wave, fam);
  cells.forEach((c, i) => {
    if (c.state === "dead") return;
    c.ifn = Math.max(0, Math.min(1.5, c.ifn + rates[i] * dt));
    if (c.state === "healthy" && c.ifn >= 1) {
      c.state = "antiviral"; c.dose = 0;
    } else if (c.state === "antiviral" && c.ifn < 0.35) {
      c.state = "healthy";
    }
  });

  // Factories. Interferon inside a cell slows its ribosomes; every factory
  // wears its cell out.
  const counts = new Map<number, number>();
  for (const v of virions) {
    if (!v.alive || (v.stream ?? -1) >= 0) continue;
    const owner = nearestCell(w.cells, v.pos).cell?.id ?? -1;
    counts.set(owner, (counts.get(owner) ?? 0) + 1);
  }
  let alive = virions.filter((v) => v.alive).length;
  const born: Virion[] = [];
  const period = spreadMakeSeconds(w);
  cells.forEach((c, i) => {
    if (c.state !== "infected") return;
    c.life -= dt * spreadRules.drain;
    if (c.life <= 0) {
      c.state = "dead"; c.stream = -1;
      tissue[i].infected = false;
      effects.push({ pos: tissue[i].c, text: "cell spent", life: 1.6, maxLife: 1.6, kind: "info" });
      return;
    }
    const step = dt / spreadRules.switchSeconds;
    c.heat += Math.max(-step, Math.min(step, paceAsked(c) - c.heat));
    if (c.product === "suppressor") return;
    const slow = 1 / spreadRules.quietSlow;
    const pace = (1 - 0.5 * Math.min(1, c.ifn)) * (slow + (1 - slow) * outputOf(c));
    if (c.contact) {
      // Contact spread: aim at the touching cell nearest the blood, and keep
      // to it until it is taken or lost to interferon.
      if (c.bridgeTo < 0 || cells[c.bridgeTo].state !== "healthy") {
        const open = openContacts(sp0, i, cells);
        c.bridgeTo = open.length ? open.reduce((a, b) => (dist(w.cells[b].c, sp0.capillary) < dist(w.cells[a].c, sp0.capillary) ? b : a)) : -1;
        c.bridge = 0;
      }
      if (c.bridgeTo < 0) return;
      c.progress += dt * pace;
      if (c.progress < period) return;
      c.progress -= period;
      c.life -= spreadRules.costVirion;
      c.bridge += 1;
      if (c.bridge >= spreadRules.contactDose) { take(c.bridgeTo); c.bridge = 0; c.bridgeTo = -1; }
      return;
    }
    const stream = c.stream >= 0 ? sp0.streams.find((s) => s.id === c.stream) : undefined;
    if (!stream && (counts.get(i) ?? 0) >= spreadRules.looseCap) return;
    if (alive >= spreadRules.virionCap) return;
    c.progress += dt * pace;
    const each = period;
    if (c.progress < each) return;
    c.progress -= each;
    c.life -= spreadRules.costVirion;
    let j: number;
    [j, rng] = nextFloat(rng);
    const at = stream ? stream.route.points[0] : doorOf(w, i, sp0.capillary);
    born.push({ id: nextVirion++, pos: vec(at.x + (j - 0.5) * 10, at.y + (j - 0.5) * 6), vel: vec(0, 0),
      s: 0, lateral: ((nextVirion % 5) - 2) * 4, alive: true, entering: 0, enteringCell: -1, bump: 0,
      decoy: false, stream: stream ? stream.id : -1 });
    alive += 1;
  });

  // A virion on a stream goes into the stream's cell as soon as it touches
  // it, wherever the stroke ended. One left standing in the open decays.
  const targets = new Map(sp0.streams.map((st) => [st.id, st.target]));
  const pullMode = sp0.control === "pull";
  virions = [...virions.filter((v) => v.alive || v.entering > 0), ...born].map((v) => {
    if (!v.alive || v.entering > 0) return v;
    // Idle: no headway along a stream (pressed against a membrane counts), or no stream.
    const was = before.get(v.id);
    const headway = (v.stream ?? -1) >= 0 && was && was.stream === v.stream && v.s > was.s + 0.05;
    const idle = headway ? 0 : (v.idle ?? 0) + dt;
    if (idle > (pullMode ? pullRules.decay : spreadRules.decay)) return { ...v, alive: false, idle };
    v = idle === (v.idle ?? 0) ? v : { ...v, idle };
    // Antibodies coat anything in the open: a few seconds, and it is neutralised.
    if (sp0.antibodies >= 100) {
      const coat = (v.coat ?? 0) + dt;
      v = { ...v, coat, alive: coat <= spreadRules.neutralise };
      if (!v.alive) return v;
    }
    if (v.decoy) return v;
    // Pull mode: a wandering virion goes into any cell it can take that it touches.
    // During a surge they are making for the blood, and pass cells by.
    const t = pullMode && sp0.surge > 0 ? -1 : pullMode && (v.stream ?? -1) < 0 ? (() => {
      const near = nearestCell(w.cells, v.pos);
      return near.cell && near.d < 30 ? near.cell.id : -1;
    })() : (v.stream ?? -1) < 0 ? -1 : targets.get(v.stream!) ?? -1;
    if (t < 0 || cells[t].state !== "healthy" || !cells[t].susceptible) return v;
    const c = tissue[t];
    // Touching, or as close as the end of the stream (just outside the membrane) gets.
    if (cellDistance(c, v.pos) > 32) return v;
    const a = Math.atan2(v.pos.y - c.c.y, v.pos.x - c.c.x);
    return { ...v, entering: w.env.entryTime, enteringCell: t, bindAt: membranePoint(c, a), vel: vec(0, 0) };
  });

  // Inflammation: the host notices factories and crowds in the open. Each
  // step recruits a hunter, which comes from out of sight and roams where
  // your virions are thickest.
  // A quiet factory, or one making suppressor, is barely noticed.
  const factories0 = cells.reduce((n, c) => n + (c.state !== "infected" ? 0 : noiseOf(c, fam)), 0);
  const free0 = virions.filter((v) => v.alive && !v.decoy && v.entering <= 0);
  const inflammation = Math.max(0, Math.min(100, sp0.inflammation + dt * (
    spreadRules.inflameFactory * factories0 + spreadRules.inflameCrowd * free0.length / 10
    // A pull that gathers a crowd is a signal the host reads too.
    + pullRules.inflame * gathered(w, sp0.pulls) / 10 - spreadRules.inflameSettle
    // A surge is the loudest thing a virus can do.
    + (sp0.surge > 0 ? pullRules.surgeInflame : 0))));
  let recruited = sp0.recruited;
  let macrophages = w.macrophages;
  if (recruited < spreadRules.recruitCap && inflammation >= spreadRules.recruitStep * (recruited + 1)) {
    recruited += 1;
    const live = w.cells.filter((c) => cells[c.id].state === "infected");
    const focus = free0.length >= 10
      ? vec(free0.reduce((a, v) => a + v.pos.x, 0) / free0.length, free0.reduce((a, v) => a + v.pos.y, 0) / free0.length)
      : live.length ? live.reduce((a, c) => (cells[c.id].life > cells[a.id].life ? c : a)).c : w.map.start;
    let spawn = focus;
    for (let k = 0; k < 10; k++) {
      let p: Vec2;
      [p, rng] = randomFreePoint(w.map, rng, focus, 900);
      if (dist(p, focus) > 550) { spawn = p; break; }
    }
    const m = makeMacrophage(macrophages.length, spawn, 1.3 * recruited);
    macrophages = [...macrophages, { ...m, home: focus } as typeof m];
    effects.push({ pos: focus, text: "inflammation: a macrophage is recruited", life: 2.4, maxLife: 2.4, kind: "bad" });
  }

  const elapsed = sp0.elapsed + dt;
  const pulls = sp0.pulls.map((p) => ({ ...p, life: p.life - dt })).filter((p) => p.life > 0);
  const perSecond = 1 / spreadRules.antibodyQuiet + (1 / spreadRules.antibodyLoud - 1 / spreadRules.antibodyQuiet) * inflammation / 100;
  const antibodies = Math.min(100, sp0.antibodies + dt * 100 * perSecond);
  if (sp0.antibodies < 100 && antibodies >= 100) {
    effects.push({ pos: vec(sp0.capillary.x, sp0.capillary.y), text: "antibodies have arrived", life: 5, maxLife: 5, kind: "bad" });
  }
  const spread: Spread = { ...sp0, cells, streams: pruneStreams(sp0.streams, cells, virions), nextVirion, elapsed, inflammation, recruited, antibodies, pulls,
    surge: Math.max(0, sp0.surge - dt), surgeCooldown: Math.max(0, sp0.surgeCooldown - dt),
    selected: sp0.selected >= 0 && cells[sp0.selected].state === "infected" ? sp0.selected : -1 };

  // The act ends.
  const factories = cells.filter((c) => c.state === "infected").length;
  const free = virions.filter((v) => v.alive && !v.decoy).length;
  let status: Status = w.status;
  let lostReason = w.lostReason;
  if (w.escaped >= spreadRules.bloodGoal) status = "won";
  // Antibodies do not end the act: they change it. The act is lost by attrition.
  else if (factories === 0 && free === 0) {
    status = "lost";
    lostReason = antibodies >= 100 ? "antibodies neutralised the last of your virions" : "the tissue cleared every infected cell";
  }

  return { ...w, rng, cells: tissue, virions, macrophages, spread, effects, status, lostReason };
}

/** For the debug jump: an act-2 world straight from a fresh host. */
export function capillaryOf(w: World): Vec2 {
  return w.spread ? vec(w.spread.capillary.x, w.spread.capillary.y) : w.map.exit;
}
