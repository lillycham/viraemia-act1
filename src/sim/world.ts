// Building a fresh run: a seeded tissue of whole cells, the swarm in an open
// pocket at the point of entry, and the macrophages already on patrol.

import { vec } from "./geom";
import { emptyRoute } from "./path";
import { nextRange } from "./rng";
import { generateTissue, randomFreePoint } from "./tissue";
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
  macroSense: 320,
  macroSpeed: 40,
  macroEatRadius: 30,
  macroMealPause: 1.8,
  macroRadius: 34,
  macroBody: 20,

  escalationAt: 75,
  timeLimit: 200,
  entryTime: 0.9,
};

export function makeMacrophage(id: number, pos: { x: number; y: number }, phase: number): Macrophage {
  return { id, pos: vec(pos.x, pos.y), vel: vec(0, 0), home: vec(pos.x, pos.y), phase,
    meal: 0, path: [], replan: 0, chasing: -1 };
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

  // Patrols wait in the middle third of the map, between you and the target.
  const macrophages: Macrophage[] = [];
  for (let i = 0; i < env.macroCount; i++) {
    const anchor = vec(env.width * (0.34 + 0.22 * i), env.height * (i % 2 ? 0.3 : 0.68));
    let p;
    [p, r] = randomFreePoint(map, r, anchor, 260);
    macrophages.push(makeMacrophage(i, p, 0.4 + i * 2.1));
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
