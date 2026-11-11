// Headless sanity sweep. The sim is pure, so a policy is just a function that
// redraws a route; run a thousand of them and tune Env without touching the UI.

declare const process: { argv: string[] };

import { vec, type Vec2 } from "./sim/geom";
import { STEP_DT, setRoute, stepWorld } from "./sim/step";
import { swarmCentre } from "./sim/virions";
import { findPath, nearestCell } from "./sim/tissue";
import { targetCell } from "./render/camera";
import type { TissueWorld, World } from "./sim/types";
import { initialWorld } from "./sim/world";
import type { Family } from "./sim/types";
import { chooseProduct, orderLine, releaseColony, setColonyQuiet, uncoat } from "./sim/colony";
import { inEr, interiorPath } from "./sim/interior";
import { chooseCellProduct, doorOf, placePull, setControl, setFactoryStream, setQuiet, startSurge, targetAt } from "./sim/spread";

/**
 * Act 2 in pull mode: no orders, only pulls. One on the blood once a factory
 * is near it or there are three factories; the rest on blue cells ahead of
 * the front, towards the blood. A pull is renewed before it fades.
 */
function planPull(w0: World): World {
  let w = setControl(w0, "pull");
  const sp = w.spread!;
  const cap = vec(sp.capillary.x, sp.capillary.y);
  const factories = w.cells.filter((c) => sp.cells[c.id].state === "infected");
  const wants: Vec2[] = [];
  if (factories.length >= 3 || factories.some((c) => dist(c.c, cap) < 1300)) wants.push(cap);
  const ahead = w.cells
    .filter((c) => sp.cells[c.id].state === "healthy" && sp.cells[c.id].susceptible && sp.cells[c.id].ifn < 0.5
      && factories.some((f) => dist(f.c, c.c) < 1200))
    .sort((a, b) => dist(a.c, cap) - dist(b.c, cap));
  for (const c of ahead) {
    if (wants.length >= 3) break;
    wants.push(doorOf(w, c.id, cap, false));
  }
  for (const want of wants) {
    if (!w.spread!.pulls.some((p) => dist(p.pos, want) < 50 && p.life > 5)) w = placePull(w, want);
  }
  // Surge with a crowd, or when time is running out.
  const free = w.virions.filter((v) => v.alive && !v.decoy && v.entering <= 0).length;
  if (free >= 25 || w.spread!.antibodies > 70) w = startSurge(w);
  return w;
}
import { dist } from "./sim/geom";

/**
 * Act 2: each factory streams to the nearest cell it can take, or to the
 * blood once there are enough factories or the blood is close. Suppress when
 * interferon builds up in a siege.
 */
function planSpread(w: TissueWorld, policy: Policy): World {
  const sp = w.spread;
  const cap = vec(sp.capillary.x, sp.capillary.y);
  const factories = sp.cells.map((c, i) => ({ c, i })).filter((f) => f.c.state === "infected");
  const aimed = new Set<number>();
  for (const s of sp.streams) {
    const end = s.route.points[s.route.points.length - 1];
    const t = targetAt(w, end);
    if (t >= 0) aimed.add(t);
  }
  let next: World = w;
  // The factory nearest the blood feeds it; the rest keep taking cells.
  const nearest = factories.reduce((a, b) => dist(w.cells[a.i].c, cap) < dist(w.cells[b.i].c, cap) ? a : b, factories[0])?.i ?? -1;
  for (const { c, i } of factories) {
    const product = sp.wave.kind === "siege" && c.ifn > 0.7 && factories.length > 1 ? "suppressor" : "virions";
    next = chooseCellProduct(next, product, i);
    // The quiet style: every factory lies low but the one feeding the blood.
    if (style === "quiet") next = setQuiet(next, !(factories.length >= 2 && i === nearest && dist(w.cells[i].c, cap) < 1600), i);
    const stream = next.spread!.streams.find((s) => s.id === c.stream);
    if (stream) {
      const end = stream.route.points[stream.route.points.length - 1];
      if (dist(end, cap) < sp.capillary.r || targetAt(next, end) >= 0) continue;
    }
    const door = doorOf(next, i, cap);
    if (policy === "direct") { next = setFactoryStream(next, i, [door, cap]); continue; }
    const toBlood = dist(w.cells[i].c, cap) < 1300 || (factories.length >= 3 && i === nearest);
    let goal: Vec2 | null = toBlood ? cap : null;
    if (!goal) {
      const options = w.cells
        .filter((t) => sp.cells[t.id].state === "healthy" && sp.cells[t.id].susceptible && !aimed.has(t.id)
          && sp.cells[t.id].ifn < 0.5 && dist(t.c, w.cells[i].c) < 1400)
        // Ahead, towards the blood, and past the neighbours this factory is already warning.
        .sort((a, b) => dist(a.c, cap) + 0.4 * dist(a.c, w.cells[i].c) - dist(b.c, cap) - 0.4 * dist(b.c, w.cells[i].c));
      for (const t of options.slice(0, 4)) {
        const d = doorOf(next, t.id, w.cells[i].c);
        if (targetAt(next, d) === t.id && findPath(w.map, w.cells, door, d)) { goal = d; aimed.add(t.id); break; }
      }
    }
    goal = goal ?? cap;
    const way = findPath(w.map, w.cells, door, goal);
    if (way) next = setFactoryStream(next, i, [door, ...way, goal]);
  }
  return next;
}

/** direct: a straight line, through cells and all. planned: a path through the gaps. */
type Policy = "direct" | "planned";

interface Result {
  readonly digest: number;
  readonly seed: number;
  readonly policy: Policy;
  readonly status: string;
  readonly entries: number;
  readonly lost: number;
  readonly time: number;
  readonly reason: string;
  /** The furthest stage reached, and blood reached in act 2. */
  readonly phase: string;
  readonly blood: number;
  readonly taken: number;
}

function plan(w: World, policy: Policy): World {
  if (w.phase === "tissue") return style === "pull" ? planPull(w) : planSpread(w, policy);
  if (w.phase === "cell") {
    if (!w.colony.docked) {
      const io = w.interior;
      const site = io.sites.reduce((a, b) => dist2(a, w.colony.pos) < dist2(b, w.colony.pos) ? a : b);
      // Keep the capsid on until the ER is close: it hides the genome on the way.
      const pos = w.colony.pos;
      const to = dist(pos, io.nucleus.c) || 1;
      const ahead = vec(pos.x + (io.nucleus.c.x - pos.x) / to * 90, pos.y + (io.nucleus.c.y - pos.y) / to * 90);
      if (w.colony.coated && inEr(io, ahead)) return setRoute(uncoat(w), interiorPath(io, pos, site) ?? [site]);
      return setRoute(w, policy === "direct" ? [site] : interiorPath(io, w.colony.pos, site) ?? [site]);
    }
    const c = w.colony;
    const io = w.interior;
    if (c.virions >= 8 || (c.virions >= 3 && (c.alarm > 85 || c.elapsed > 100))) return releaseColony(w);
    const made = c.virions + c.pieces.filter((p) => p.kind === "genome").length;
    const product = c.alarm > 60 ? "suppressor" : policy === "planned" && made >= 6 && c.decoys < 4 ? "decoys" : "virions";
    let next = chooseProduct(w, product);
    // The quiet style starts in act 1: once the brood can leave, lie low and build.
    if (style === "quiet" && c.virions >= 3) next = setColonyQuiet(next, true);
    // Lay the two lines once: genomes straight to the membrane, envelopes through the Golgi.
    const leg = (from: Vec2, to: Vec2): Vec2[] => (policy === "direct" ? [to] : interiorPath(io, from, to) ?? [to]);
    if (!c.standing.genome) next = orderLine(next, leg(c.pos, io.budding), "genome");
    if (!c.standing.envelope) next = orderLine(next, [...leg(c.pos, io.golgi), ...leg(io.golgi, io.budding)], "envelope");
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

/**
 * A running hash of what a run did (FNV-1a over rounded state). Two builds
 * that print the same digest played every run alike, so a refactor that keeps
 * the digest changed no behaviour.
 */
function mix(h: number, w: World): number {
  const put = (x: number): void => {
    let n = Math.round(x * 1000) | 0;
    for (let k = 0; k < 4; k++) { h = Math.imul(h ^ (n & 255), 16777619) >>> 0; n >>= 8; }
  };
  put(["entry", "cell", "tissue", "escape"].indexOf(w.phase));
  for (const x of [w.time, w.entries, w.lost, w.escaped, w.notice, w.rng.state % 65536]) put(x);
  const c = w.colony;
  for (const x of [c.pos.x, c.pos.y, c.alarm, c.integrity, c.heat, c.wear, c.progress, c.virions, c.decoys, c.pieces.length]) put(x);
  for (const p of c.pieces) { put(p.pos.x); put(p.pos.y); }
  for (const m of [...w.macrophages, ...c.sensors, ...c.proteasomes]) { put(m.pos.x); put(m.pos.y); }
  for (const v of w.virions) if (v.alive) { put(v.id); put(v.pos.x); put(v.pos.y); }
  const sp = w.spread;
  if (sp) {
    for (const x of [sp.inflammation, sp.antibodies, sp.recruited, sp.surge, sp.pulls.length, sp.streams.length]) put(x);
    for (const k of sp.cells) { put(["healthy", "infected", "antiviral", "dead"].indexOf(k.state)); put(k.ifn); put(k.life); put(k.heat); }
  }
  return h;
}

function run(seed: number, policy: Policy, maxSeconds = 1000): Result {
  let w = plan(initialWorld(seed, family), policy);
  let plannedFor = -1;
  let sincePlan = 0;
  let t = 0;
  let digest = 2166136261;
  let steps = 0;

  while (w.status === "running" && t < maxSeconds) {
    w = stepWorld(STEP_DT, w);
    t += STEP_DT;
    if (++steps % 20 === 0) digest = mix(digest, w);
    if (trace && w.phase === "tissue" && Math.round(w.spread.elapsed * 60) % 1200 === 0) {
      const sp = w.spread!;
      const n = (k: string) => sp.cells.filter((c) => c.state === k).length;
      const free = w.virions.filter((v) => v.alive);
      const ends = sp.streams.filter((st) => st.cell >= 0 && sp.cells[st.cell].stream === st.id).map((st) => { const e = st.route.points[st.route.points.length - 1]; const near = nearestCell(w.cells, e); const tc = near.cell ? sp.cells[near.cell.id] : null; const at = dist(e, sp.capillary) < sp.capillary.r ? 'BLOOD' : tc ? `${tc.state}${tc.susceptible ? '' : '/nr'} d${Math.round(near.d)} ifn${tc.ifn.toFixed(2)} dose${tc.dose}` : '?'; const on = w.virions.filter((v) => v.alive && v.stream === st.id).map((v) => `${Math.round(st.route.length - v.s)}/${Math.round(dist(v.pos, e))}${v.entering > 0 ? 'E' : ''}`).join(','); return `${st.cell}: len ${Math.round(st.route.length)} -> ${at} [${on}]`; });
      const onStream = free.filter((v) => (v.stream ?? -1) >= 0);
      const stuck = onStream.filter((v) => Math.hypot(v.vel.x, v.vel.y) < 5).length;
      console.log(`t2=${sp.elapsed.toFixed(0)} inf ${n("infected")} av ${n("antiviral")} dead ${n("dead")} free ${free.length} streaming ${onStream.length} slow ${stuck} blood ${w.escaped} lost ${w.lost} cap (${Math.round(sp.capillary.x)},${Math.round(sp.capillary.y)}) streams ${ends.join("; ")}`);
    }
    sincePlan += STEP_DT;
    // Like a player: redraw after an entry, or when a route has gone stale.
    if (w.status === "running" && (w.entries !== plannedFor || sincePlan > 3)) {
      plannedFor = w.entries;
      sincePlan = 0;
      w = plan(w, policy);
    }
  }

  return {
    digest: mix(digest, w),
    seed,
    policy,
    status: w.status,
    entries: w.entries,
    lost: w.lost,
    time: t,
    reason: w.lostReason || (w.status === "won" ? "reached the blood" : "timeout"),
    phase: w.phase,
    blood: w.phase === "tissue" ? w.escaped : 0,
    taken: w.spread ? w.spread.cells.filter((c) => c.state !== "healthy" && c.state !== "antiviral").length : 0,
  };
}

const trace = process.argv[4] === "trace";
/** Act 2 style: loud (every factory flat out) or quiet (lie low, one feeds the blood). */
const style = process.argv[5] === "quiet" ? "quiet" : process.argv[5] === "pull" ? "pull" : "loud";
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
  const act2 = results.filter((r) => r.phase === "tissue");
  if (act2.length) {
    const avg = (k: "blood" | "taken" | "time") => (act2.reduce((a, r) => a + r[k], 0) / act2.length).toFixed(1);
    console.log(`  act 2 reached ${act2.length}/${seeds}: won ${act2.filter((r) => r.status === "won").length}, blood ${avg("blood")}, cells taken ${avg("taken")}, run ${avg("time")}s`);
  }
  for (const [reason, n] of [...reasons].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(n).padStart(4)}  ${reason}`);
  }
  const all = results.reduce((h, r) => Math.imul(h ^ r.digest, 16777619) >>> 0, 2166136261);
  console.log(`  digest ${all.toString(16).padStart(8, "0")}`);
}

// One detailed example, for eyeballing a run.
const sample = run(9000, "planned");
console.log(
  `\nsample: seed ${sample.seed} ${sample.policy} -> ${sample.status} ` +
    `(${sample.entries} in, ${sample.lost} lost, ${sample.time.toFixed(1)}s)`,
);
