// Building a fresh run: a seeded tissue of whole cells, the swarm in an open
// pocket at the point of entry, and the macrophages already on patrol.

import { dist, vec, type Vec2 } from "./geom";
import { emptyRoute } from "./path";
import { nextRange } from "./rng";
import { beatAround, findPath, generateTissue, randomFreePoint } from "./tissue";
import type { Env, Macrophage, Virion, World } from "./types";

export const defaultEnv: Env = {
  width: 3800,
  height: 2300,
  cellSpacing: 470,
  gapMin: 54,
  gapMax: 130,
  permissiveCount: 3,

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
  macroRadius: 34,
  macroBody: 20,

  escalationAt: 75,
  timeLimit: 200,
  entryTime: 0.9,
};

export function makeMacrophage(id: number, pos: { x: number; y: number }, phase: number,
  beat: readonly Vec2[] = []): Macrophage {
  return { id, pos: vec(pos.x, pos.y), vel: vec(0, 0), home: vec(pos.x, pos.y), phase,
    meal: 0, path: [], replan: 0, mode: "patrol", beat, beatAt: Math.floor(beat.length / 2),
    beatDir: id % 2 ? -1 : 1, lastSeen: null, searching: 0 };
}

export function initialWorld(seed: number): World {
  const env = defaultEnv;
  const { map, cells, rng } = generateTissue(seed, {
    width: env.width,
    height: env.height,
    spacing: env.cellSpacing,
    gapMin: env.gapMin,
    gapMax: env.gapMax,
    permissiveCount: env.permissiveCount,
    pocketRadius: env.cellSpacing * 0.95,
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

  // Patrols walk beats across the ways in: one guards the approach to each
  // permissive cell, so every route has someone to slip past.
  const ways = cells.filter((c) => c.permissive).map((c) => {
    const tip = c.receptors.reduce((a, b) => dist(b.tip, map.start) < dist(a.tip, map.start) ? b : a).tip;
    return findPath(map, cells, map.start, tip);
  });
  const macrophages: Macrophage[] = [];
  for (let i = 0; i < env.macroCount; i++) {
    const way = ways[i % ways.length];
    const station = [0.72, 0.58, 0.82][i % 3];
    const beat = way ? beatAround([map.start, ...way], station, 230) : [];
    let p: Vec2;
    if (beat.length) p = beat[Math.floor(beat.length / 2)];
    else [p, r] = randomFreePoint(map, r, vec(env.width * (0.34 + 0.22 * i), env.height / 2), 260);
    macrophages.push(makeMacrophage(i, p, 0.4 + i * 2.1, beat));
  }

  return {
    phase: "entry",
    colony: { pos: vec(160, 360), integrity: 100, docked: false, elapsed: 0,
      alarm: 0, product: "virions", progress: 0, virions: 0, decoys: 0, suppressors: 0 },
    escaped: 0,
    env,
    map,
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
  };
}
