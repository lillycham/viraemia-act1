// Building a fresh run: the epithelium, the swarm at the point of entry, and
// the macrophages already on patrol.

import { vec } from "./geom";
import { emptyRoute } from "./path";
import { nextRange, rngFrom, shuffle, type Rng } from "./rng";
import type { Cell, Env, Macrophage, Virion, World } from "./types";

export const defaultEnv: Env = {
  width: 1280,
  height: 720,
  lumenBottom: 330,
  tissueBottom: 720,
  margin: 20,

  cellCount: 5,
  cellGap: 10,

  virionCount: 5,
  entriesToWin: 1,
  playerReceptor: 1,
  virionSpeed: 50,
  followK: 11,
  followDamp: 5.2,
  lumenDrift: 210,
  driftPulse: 0.55,
  driftEscalation: 1.5,
  virionRadius: 5,

  macroCount: 2,
  macroSense: 200,
  macroSpeed: 36,
  macroEatRadius: 26,
  macroMealPause: 1.8,
  macroRadius: 46,

  escalationAt: 70,
  timeLimit: 150,
  entryTime: 0.55,
};

/** Cell layout: a row of columnar epithelial cells between two margins. */
export function cellGeometry(env: Env): { x: number; w: number }[] {
  const span = env.width - env.margin * 2;
  const slot = span / env.cellCount;
  const out: { x: number; w: number }[] = [];
  for (let i = 0; i < env.cellCount; i++) {
    out.push({
      x: env.margin + i * slot + env.cellGap / 2,
      w: slot - env.cellGap,
    });
  }
  return out;
}

/** Three cells carry the receptor your spike fits, of five. */
function matchIndices(rng: Rng, count: number): [number[], Rng] {
  const all = Array.from({ length: count }, (_, i) => i);
  const [shuffled, r] = shuffle(rng, all);
  return [shuffled.slice(0, Math.min(3, count)).sort((a, b) => a - b), r];
}

export function initialWorld(seed: number): World {
  const env = defaultEnv;
  const rng = rngFrom(seed);
  const [matching, rng2] = matchIndices(rng, env.cellCount);

  const geom = cellGeometry(env);
  const cells: Cell[] = geom.map((g, i) => ({
    id: i,
    x: g.x,
    y: env.lumenBottom,
    w: g.w,
    h: env.tissueBottom - env.lumenBottom,
    receptor: matching.includes(i)
      ? env.playerReceptor
      : i % 2 === 0
        ? 0
        : 2,
    infected: false,
    pulse: 0,
  }));

  let r = rng2;
  const spawn: [number, number][] = [
    [0, 0],
    [17, 8],
    [31, 2],
    [9, 21],
    [24, 24],
  ];
  const virions: Virion[] = [];
  for (let i = 0; i < env.virionCount; i++) {
    const [jx, r2] = nextRange(r, -3, 3);
    const [jy, r3] = nextRange(r2, -3, 3);
    r = r3;
    const [ox, oy] = spawn[i % spawn.length];
    virions.push({
      id: i,
      pos: vec(200 + ox + jx, 235 + oy + jy),
      vel: vec(0, 0),
      s: 0,
      lateral: (i - (env.virionCount - 1) / 2) * 6.5,
      alive: true,
      entering: 0,
      enteringCell: -1,
      bump: 0,
    });
  }

  const macrophages: Macrophage[] = [
    { id: 0, pos: vec(600, 150), vel: vec(0, 0), home: vec(600, 150), phase: 0.4, meal: 0 },
    { id: 1, pos: vec(1010, 196), vel: vec(0, 0), home: vec(1010, 196), phase: 2.6, meal: 0 },
  ].slice(0, env.macroCount);

  return {
    phase: "entry",
    colony: { pos: vec(160, 360), integrity: 100, docked: false, elapsed: 0,
      alarm: 0, product: "virions", progress: 0, virions: 0, decoys: 0, suppressors: 0 },
    escaped: 0,
    env,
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
