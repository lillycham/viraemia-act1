// Building a fresh run: a seeded tissue of whole cells, the swarm in an open
// pocket at the point of entry, and the macrophages already on patrol.

import { dist, vec, type Vec2 } from "./geom";
import { emptyRoute } from "./path";
import { nextFloat, nextRange, rngFrom } from "./rng";
import { beatAround, findPath, generateTissue, randomFreePoint } from "./tissue";
import type { Env, Macrophage, Virion, World, Family } from "./types";

const defaultEnv: Env = {
  width: 3800,
  height: 2300,
  cellSpacing: 470,
  gapMin: 42,
  gapMax: 72,
  permissiveCount: 3,
  sealGap: 4,
  chokeWidth: 30,
  branches: 8,
  links: 2,

  virionCount: 4,
  entriesToWin: 1,
  virionSpeed: 58,
  followK: 11,
  followDamp: 5.2,
  virionRadius: 8,
  bindRadius: 20,

  macroCount: 3,
  macroSense: 270,
  macroSpeed: 40,
  macroEatRadius: 30,
  macroMealPause: 1.8,
  macroRadius: 24,
  macroBody: 13,

  condition: "Ordinary tissue",
  clearings: 2,
  clearingRadius: 210,
  gates: 4,
  noticeStart: 0,
  /** About twelve minutes from nothing to 100: the slow way still ends. */
  noticeDrift: 0.14,
  noticeSeen: 3,
  noticeEngulf: 10,
  swarmNotice: 45,
  swarmSize: 3,
  swarmSense: 190,
  /** Just slower than a virion: see the pack first and you can outrun it. */
  swarmSpeed: 56,
  timeLimit: 200,
  entryTime: 0.9,
};

export function makeMacrophage(id: number, pos: { x: number; y: number }, phase: number,
  beat: readonly Vec2[] = []): Macrophage {
  return { id, pos: vec(pos.x, pos.y), vel: vec(0, 0), home: vec(pos.x, pos.y), phase,
    meal: 0, path: [], replan: 0, mode: "patrol", beat, beatAt: Math.floor(beat.length / 2),
    beatDir: id % 2 ? -1 : 1, lastSeen: null, searching: 0, cooldown: 0, kind: "macrophage" };
}

/**
 * Each host rolls a tissue condition: it changes the shape of the maze and
 * how hard the host pushes back, so no two hosts feel quite the same.
 */
const tissueConditions: readonly { name: string; env: Partial<Env> }[] = [
  { name: "Ordinary tissue", env: {} },
  { name: "Inflamed: more patrols, a host already on edge", env: { macroCount: 4, noticeStart: 25, swarmNotice: 40, swarmSize: 4, gates: 3 } },
  { name: "Dense: narrow corridors, few branches", env: { gapMin: 34, gapMax: 50, branches: 4, links: 1, clearings: 1, gates: 2 } },
  { name: "Leaky: many breathing junctions", env: { gates: 8, clearings: 2, links: 1 } },
  { name: "Open: wide clearings, more ways round", env: { clearings: 3, clearingRadius: 270, branches: 10, links: 3, gates: 3, swarmSize: 2 } },
];

function conditionFor(seed: number): number {
  return Math.floor(nextFloat(rngFrom(seed ^ 0xc0de))[0] * tissueConditions.length);
}

export function initialWorld(seed: number, family: Family = "rna"): World {
  const cond = tissueConditions[conditionFor(seed)];
  const env: Env = { ...defaultEnv, ...cond.env, condition: cond.name };
  const { map, cells, rng } = generateTissue(seed, {
    width: env.width,
    height: env.height,
    spacing: env.cellSpacing,
    gapMin: env.gapMin,
    gapMax: env.gapMax,
    permissiveCount: env.permissiveCount,
    pocketRadius: env.cellSpacing * 0.45,
    sealGap: env.sealGap,
    chokeWidth: env.chokeWidth,
    branches: env.branches,
    links: env.links,
    clearings: env.clearings,
    clearingRadius: env.clearingRadius,
    gates: env.gates,
  });

  let r = rng;
  const virions: Virion[] = [];
  for (let i = 0; i < env.virionCount; i++) {
    let jx: number, jy: number;
    [jx, r] = nextRange(r, -4, 4);
    [jy, r] = nextRange(r, -4, 4);
    virions.push({
      id: i,
      pos: vec(map.start.x + (i % 2) * 22 - 11 + jx, map.start.y + Math.floor(i / 2) * 22 - 11 + jy),
      vel: vec(0, 0),
      s: 0,
      lateral: (i - (env.virionCount - 1) / 2) * 4,
      alive: true,
      entering: 0,
      enteringCell: -1,
      bump: 0,
    });
  }

  // Patrols guard the chokepoints. Each way in gets a guard on its last
  // chokepoint; spare patrols take the first ones. A beat runs through the
  // choke and a little either side, so there is a moment to slip through.
  const posts: Vec2[] = [
    ...map.ways.map((w) => w.chokes[w.chokes.length - 1]),
    ...map.ways.map((w) => w.chokes[0]),
  ].filter((p): p is Vec2 => !!p);
  const macrophages: Macrophage[] = [];
  for (let i = 0; i < env.macroCount; i++) {
    const post = posts[i];
    let beat: Vec2[] = [];
    if (post) {
      const way = map.ways.find((w) => w.chokes.includes(post))!;
      const path = findPath(map, cells, map.start, way.tip);
      if (path) {
        const line = [map.start, ...path];
        // Where along the path the choke falls.
        let best = 0, bestD = Infinity, run = 0;
        for (let k = 1; k < line.length; k++) {
          const seg = dist(line[k - 1], line[k]);
          for (let u = 0; u <= 1; u += 0.05) {
            const q = vec(line[k - 1].x + (line[k].x - line[k - 1].x) * u, line[k - 1].y + (line[k].y - line[k - 1].y) * u);
            const d = dist(q, post);
            if (d < bestD) { bestD = d; best = run + seg * u; }
          }
          run += seg;
        }
        beat = beatAround(line, best / run, 170);
      }
    }
    let p: Vec2;
    if (beat.length) p = beat[Math.floor(beat.length / 2)];
    else [p, r] = randomFreePoint(map, r, vec(env.width * (0.34 + 0.22 * i), env.height / 2), 400);
    macrophages.push(makeMacrophage(i, p, 0.4 + i * 2.1, beat));
  }

  return {
    phase: "entry",
    family,
    colony: { pos: vec(160, 360), coated: true, integrity: 100, docked: false, elapsed: 0,
      alarm: 0, quiet: false, heat: 1, wear: 0, product: "virions", progress: 0, virions: 0, decoys: 0, suppressors: 0, sensors: [],
      proteasomes: [], pieces: [], nextPiece: 0, focus: [], standing: { genome: null, envelope: null }, landing: null, holds: [], step: 0, autophagy: 0, dying: null },
    escaped: 0,
    env,
    map,
    interior: null,
    spread: null,
    hostCell: -1,
    seed,
    rng: r,
    time: 0,
    started: false,
    cells,
    virions,
    macrophages,
    route: emptyRoute,
    entries: 0,
    lost: 0,
    status: "running",
    lostReason: "",
    effects: [],
    escalated: false,
    notice: env.noticeStart,
    alertAt: null,
    alertTime: -999,
  };
}
