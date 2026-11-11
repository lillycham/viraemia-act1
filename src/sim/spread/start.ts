// The start of act 2: the brood leaves the host cell, the blood is placed far
// away, and patrols take up posts on the way to it.

import { dist, vec, type Vec2 } from "../geom";
import { makeRoute } from "../path";
import { nextFloat, rngFrom } from "../rng";
import { beatAround, cellDistance, centreOf, findPath, membranePoint, nearestCell, pushOut } from "../tissue";
import type { TissueWorld, Virion, World } from "../types";
import { makeMacrophage } from "../world";
import { type SpreadCell, type Spread, spreadRules, waveFor, hostLifeAfter } from "./model";
import { doorOf, reachable } from "./ground";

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

/** Release the brood into the tissue: act 2 begins at the host cell. */
export function startSpread(w: World): TissueWorld {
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
  return { ...w, phase: "tissue", interior: null, spread, virions, macrophages, route: makeRoute([]), time: 0, lost: 0,
    escaped: 0, effects: [], escalated: false, started: true, alertAt: null, alertTime: -999,
    env: { ...w.env, virionSpeed: spreadRules.speed },
    cells: w.cells.map((c) => ({ ...c, infected: c.id === host.id })) };
}
