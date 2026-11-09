// Headless sanity sweep. The sim is pure, so a policy is just a function that
// redraws a route; run a thousand of them and tune Env without touching the UI.

declare const process: { argv: string[] };

import { vec, type Vec2 } from "./sim/geom";
import { STEP_DT, setRoute, stepWorld, swarmCentre } from "./sim/step";
import { findPath } from "./sim/tissue";
import { targetCell } from "./render/camera";
import type { World } from "./sim/types";
import { initialWorld } from "./sim/world";
import type { Family } from "./sim/types";
import { chooseProduct, releaseColony, routePieces } from "./sim/colony";
import { interiorPath } from "./sim/interior";

/** direct: a straight line, through cells and all. planned: a path through the gaps. */
type Policy = "direct" | "planned";

interface Result {
  readonly seed: number;
  readonly policy: Policy;
  readonly status: string;
  readonly entries: number;
  readonly lost: number;
  readonly time: number;
  readonly reason: string;
}

function plan(w: World, policy: Policy): World {
  if (w.phase === "cell") {
    if (!w.colony.docked) {
      const io = w.interior!;
      const site = io.sites.reduce((a, b) => dist2(a, w.colony.pos) < dist2(b, w.colony.pos) ? a : b);
      return setRoute(w, policy === "direct" ? [site] : interiorPath(io, w.colony.pos, site) ?? [site]);
    }
    const c = w.colony;
    const io = w.interior!;
    if (c.virions >= 8 || (c.virions >= 3 && (c.alarm > 85 || c.elapsed > 100))) return releaseColony(w);
    const made = c.virions + c.pieces.filter((p) => p.kind === "genome").length;
    const product = c.alarm > 60 ? "suppressor" : policy === "planned" && made >= 6 && c.decoys < 4 ? "decoys" : "virions";
    let next = chooseProduct(w, product);
    // Ship whatever is waiting at the factory.
    const idle = c.pieces.filter((p) => p.route.length === 0 || p.s >= p.route.length - 1).map((p) => p.id);
    if (idle.length) {
      const from = c.pieces.find((p) => p.id === idle[0])!.pos;
      const way = policy === "direct" ? [io.budding] : interiorPath(io, from, io.budding) ?? [io.budding];
      next = routePieces(next, idle, way);
    }
    return next;
  }
  const from = swarmCentre(w);
  const goal = w.phase === "escape" ? vec(w.map.exit.x, w.map.exit.y) : (() => {
    const cell = targetCell(w);
    if (!cell) return null;
    return cell.receptors.reduce((a, r) => dist2(r.tip, from) < dist2(a.tip, from) ? r : a).tip;
  })();
  if (!goal) return w;
  const way = policy === "direct" ? [goal] : findPath(w.map, w.cells, from, goal) ?? [goal];
  return setRoute(w, [from, ...way]);
}

const dist2 = (a: Vec2, b: Vec2): number => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

function run(seed: number, policy: Policy, maxSeconds = 400): Result {
  let w = plan(initialWorld(seed, family), policy);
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
const family: Family = process.argv[3] === "dna" ? "dna" : "rna";
console.log(`family ${family}`);
const policies: Policy[] = ["direct", "planned"];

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
const sample = run(9000, "planned");
console.log(
  `\nsample: seed ${sample.seed} ${sample.policy} -> ${sample.status} ` +
    `(${sample.entries} in, ${sample.lost} lost, ${sample.time.toFixed(1)}s)`,
);
