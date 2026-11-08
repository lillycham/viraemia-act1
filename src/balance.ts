// Headless sanity sweep. The sim is pure, so a policy is just a function that
// redraws a route; run a thousand of them and tune Env without touching the UI.

declare const process: { argv: string[] };

import { apicalSurface, vec, type Vec2 } from "./sim/geom";
import { STEP_DT, setRoute, stepWorld } from "./sim/step";
import type { World } from "./sim/types";
import { initialWorld } from "./sim/world";
import { chooseProduct, releaseColony, factory, exit } from "./sim/colony";

type Policy = "direct" | "surface";

interface Result {
  readonly seed: number;
  readonly policy: Policy;
  readonly status: string;
  readonly entries: number;
  readonly lost: number;
  readonly time: number;
  readonly reason: string;
}

function swarmCentre(w: World): Vec2 {
  let n = 0;
  let x = 0;
  let y = 0;
  for (const v of w.virions) {
    if (!v.alive || v.entering > 0) continue;
    n += 1;
    x += v.pos.x;
    y += v.pos.y;
  }
  return n === 0 ? vec(122, 252) : vec(x / n, y / n);
}

function plan(w: World, policy: Policy): World {
  if (w.phase === "cell") {
    if (!w.colony.docked) return setRoute(w, w.colony.pos.x < 1750
      ? [w.colony.pos, vec(w.colony.pos.x, 570), vec(1760, 570), factory] : [w.colony.pos, factory]);
    if (w.colony.virions < 12) return chooseProduct(w, "virions");
    if (policy === "surface" && w.colony.decoys < 6) return chooseProduct(w, "decoys");
    return releaseColony(w);
  }
  if (w.phase === "escape") {
    const from = swarmCentre(w);
    return setRoute(w, policy === "direct" ? [from, exit] : [from, vec(from.x, 80), vec(exit.x, 80), exit]);
  }
  const targets = w.cells.filter(
    (c) => !c.infected && c.receptor === w.env.playerReceptor,
  );
  if (targets.length === 0) return w;

  const from = swarmCentre(w);
  let best = targets[0];
  let bestD = Math.abs(from.x - (best.x + best.w / 2));
  for (const c of targets) {
    const d = Math.abs(from.x - (c.x + c.w / 2));
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  const cx = best.x + best.w / 2;
  const surfaceY = apicalSurface(w.env.lumenBottom, w.env.width, w.seed, cx) - 8;

  const points: Vec2[] =
    policy === "direct"
      ? [from, vec(cx, surfaceY + 38)]
      : [
          from,
          vec(from.x, surfaceY),
          vec(cx, surfaceY),
          vec(cx, surfaceY + 38),
        ];

  return setRoute(w, points);
}

function run(seed: number, policy: Policy, maxSeconds = 160): Result {
  let w = plan(initialWorld(seed), policy);
  let plannedFor = -1;
  let sincePlan = 0;
  let t = 0;

  while (w.status === "running" && t < maxSeconds) {
    w = stepWorld(STEP_DT, w);
    t += STEP_DT;
    sincePlan += STEP_DT;
    // Like a player: redraw after an entry, or when a route has gone stale.
    if (w.status === "running" && (w.entries !== plannedFor || sincePlan > 3)) {
      plannedFor = w.entries;
      sincePlan = 0;
      w = plan(w, policy);
    }
  }

  return {
    seed,
    policy,
    status: w.status,
    entries: w.entries,
    lost: w.lost,
    time: t,
    reason: w.lostReason || (w.status === "won" ? "offspring escaped" : "timeout"),
  };
}

const seeds = Number(process.argv[2] ?? 200);
const policies: Policy[] = ["direct", "surface"];

for (const policy of policies) {
  const results = Array.from({ length: seeds }, (_, i) => run(9000 + i, policy));
  const wins = results.filter((r) => r.status === "won").length;
  const losses = results.filter((r) => r.status === "lost").length;
  const stuck = results.length - wins - losses;
  const entries = results.reduce((a, r) => a + r.entries, 0) / results.length;
  const lost = results.reduce((a, r) => a + r.lost, 0) / results.length;
  const time = results.reduce((a, r) => a + r.time, 0) / results.length;
  const reasons = new Map<string, number>();
  for (const r of results) {
    if (r.status !== "running") {
      reasons.set(r.reason, (reasons.get(r.reason) ?? 0) + 1);
    }
  }
  console.log(
    `${policy.padEnd(8)} win ${(100 * wins / seeds).toFixed(0).padStart(3)}%  ` +
      `lost ${(100 * losses / seeds).toFixed(0).padStart(3)}%  ` +
      `stuck ${stuck}  entries ${entries.toFixed(2)}  ` +
      `virions lost ${lost.toFixed(2)}  t ${time.toFixed(0)}s`,
  );
  for (const [reason, n] of [...reasons].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(n).padStart(4)}  ${reason}`);
  }
}

// One detailed example, for eyeballing a run.
const sample = run(9000, "direct");
console.log(
  `\nsample: seed ${sample.seed} ${sample.policy} -> ${sample.status} ` +
    `(${sample.entries} in, ${sample.lost} lost, ${sample.time.toFixed(1)}s)`,
);
