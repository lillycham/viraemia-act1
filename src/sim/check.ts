import { initialWorld } from "./world";
import { setRoute, STEP_DT, stepWorld } from "./step";
import { chooseProduct, enterCell, genome, releaseColony, sensor } from "./colony";
import { generateInterior, interiorPath, interiorSight, wallDistance } from "./interior";
import { dist, vec } from "./geom";
import type { World } from "./types";
import { cameraTarget, screenPoint, worldPoint } from "../render/camera";
import { cellDistance, findPath, lineOfSight, nearestCell } from "./tissue";

let checks = 0;
function assert(value: boolean, message: string): void {
  if (!value) throw new Error(message);
  checks++;
}
function advance(w: World, seconds: number): World {
  for (let i = 0; i < Math.ceil(seconds / STEP_DT); i++) w = stepWorld(STEP_DT, w);
  return w;
}

// ---- the tissue
for (let seed = 1; seed <= 40; seed++) {
  const t = initialWorld(seed);
  const targets = t.cells.filter(c => c.permissive);
  assert(targets.length === t.env.permissiveCount, `seed ${seed}: permissive cells placed`);
  assert(nearestCell(t.cells, t.map.start).d > 120, `seed ${seed}: the landing pocket is open`);
  assert(t.map.ways.length === targets.length && t.map.ways.some(w => w.chokes.length >= 1), `seed ${seed}: the ways in have chokepoints`);
  assert(t.macrophages.every(m => m.beat.length > 2), `seed ${seed}: every patrol has a beat`);
  for (const v of t.virions) assert(nearestCell(t.cells, v.pos).d > t.env.virionRadius, `seed ${seed}: virions start in free space`);
  for (const c of targets) {
    for (const r of c.receptors) {
      assert(cellDistance(c, r.tip) > 8, `seed ${seed}: receptor tips stand off the membrane`);
      const other = t.cells.filter(o => o.id !== c.id);
      assert(nearestCell(other, r.tip).d > 0, `seed ${seed}: receptor tips are not inside a neighbour`);
    }
    const way = findPath(t.map, t.cells, t.map.start, c.receptors[0].tip);
    assert(way !== null && way.length > 0, `seed ${seed}: every permissive cell is reachable from the pocket`);
  }
  assert(JSON.stringify(initialWorld(seed).cells.map(c => c.radii)) === JSON.stringify(t.cells.map(c => c.radii)),
    `seed ${seed}: generation is deterministic`);
}

// ---- entry
const original = initialWorld(1357);
const serial = JSON.stringify(original);
advance(setRoute(original, [original.map.start, vec(original.map.start.x + 300, original.map.start.y)]), 2);
assert(JSON.stringify(original) === serial, "simulation must not mutate its input");
assert(advance(original, 20).time === 0, "entry timer waits for first route");

// A route straight through a cell is blocked by the membrane.
const wall = original.cells.reduce((a, c) => dist(c.c, original.map.start) < dist(a.c, original.map.start) ? c : a);
let walled = setRoute(original, [original.map.start, wall.c]);
walled = advance(walled, 12);
assert(walled.virions.every(v => !v.alive || cellDistance(wall, v.pos) > walled.env.virionRadius - 1),
  "membranes are walls");

// Following a planned path reaches a receptor and opens the cell.
const target = original.cells.find(c => c.permissive)!;
const tip = target.receptors[0].tip;
const quiet = { ...original, macrophages: [] };
const way = findPath(quiet.map, quiet.cells, quiet.map.start, tip)!;
let walker = setRoute(quiet, [quiet.map.start, ...way]);
for (let i = 0; i < 200 * 60 && walker.phase === "entry" && walker.status === "running"; i++) walker = stepWorld(STEP_DT, walker);
assert(walker.phase === "cell", "a virion that follows a path to a receptor enters the cell");
assert(walker.cells[walker.hostCell]?.permissive && walker.cells[walker.hostCell].infected, "the entered cell becomes the host");

// ---- stealth
{
  const base = { ...original, started: true };
  const m0 = base.macrophages[0];
  assert(m0.beat.length > 2, "entry patrols walk a beat");
  // Find a spot in range but behind a cell, and one in plain sight.
  const g = base.map.grid;
  let hidden: { x: number; y: number } | null = null;
  let seen: { x: number; y: number } | null = null;
  for (let n = 0; n < g.free.length && (!hidden || !seen); n++) {
    if (!g.free[n]) continue;
    const p = vec((n % g.cols + 0.5) * g.size, (Math.floor(n / g.cols) + 0.5) * g.size);
    const d = dist(p, m0.pos);
    if (d < 120 || d > base.env.macroSense - 40) continue;
    if (lineOfSight(base.cells, m0.pos, p, 4)) seen = seen ?? p; else hidden = hidden ?? p;
  }
  assert(!!hidden && !!seen, "the test finds hidden and visible spots");
  const only = (p: { x: number; y: number }): World => ({ ...base, macrophages: [m0],
    virions: [{ ...base.virions[0], pos: vec(p.x, p.y) }] });
  assert(stepWorld(STEP_DT, only(hidden!)).macrophages[0].mode === "patrol", "a virion behind a cell stays hidden");
  const spotted = stepWorld(STEP_DT, only(seen!));
  assert(spotted.macrophages[0].mode === "hunt", "a virion in plain sight is noticed");
  const gone = { ...spotted, virions: [{ ...spotted.virions[0], pos: vec(hidden!.x, hidden!.y) }] };
  let lostTrail = stepWorld(STEP_DT, gone);
  assert(lostTrail.macrophages[0].mode === "search", "losing sight starts a search");
  lostTrail = { ...lostTrail, virions: [{ ...lostTrail.virions[0], pos: base.map.start, vel: vec(0, 0) }], route: base.route };
  lostTrail = advance(lostTrail, 6);
  assert(lostTrail.macrophages[0].mode === "patrol", "a search gives up and the patrol returns to its beat");
}

// ---- the cell interior
for (let seed = 1; seed <= 25; seed++) {
  const io = generateInterior(seed);
  assert(wallDistance(io, io.entry) > genome.radius, `interior ${seed}: the genome starts in free space`);
  assert(io.sites.length > 0, `interior ${seed}: there is a factory site`);
  for (const site of io.sites) {
    assert(interiorPath(io, io.entry, site) !== null, `interior ${seed}: every factory site is reachable`);
  }
  assert(io.beats.length >= 3, `interior ${seed}: sensors guard the ER layers`);
}
{
  const inside = enterCell(walker);
  const io = inside.interior!;
  // Straight at the nucleus: the ER stops the genome.
  const pushed = advance(setRoute(inside, [io.nucleus.c]), 20);
  assert(wallDistance(io, pushed.colony.pos) >= genome.radius - 1, "membranes stop the genome");
  assert(!pushed.colony.docked, "a straight line does not reach the factory");
  // A sensor that sees the genome raises the alarm; one behind the ER does not.
  const s0 = inside.colony.sensors[0];
  let seenAt = null, hiddenAt = null;
  for (let a = 0; a < 64 && (!seenAt || !hiddenAt); a++) {
    for (const r of [120, 180]) {
      const p = vec(s0.pos.x + Math.cos(a / 64 * 6.283) * r, s0.pos.y + Math.sin(a / 64 * 6.283) * r);
      if (wallDistance(io, p) < genome.radius + 4) continue;
      if (interiorSight(io, s0.pos, p, 3)) seenAt = seenAt ?? p; else hiddenAt = hiddenAt ?? p;
    }
  }
  assert(!!seenAt && !!hiddenAt, "the test finds seen and hidden spots near a sensor");
  const at = (p: { x: number; y: number }) => ({ ...inside, colony: { ...inside.colony, pos: vec(p.x, p.y), sensors: [s0] } });
  const seenW = stepWorld(STEP_DT, at(seenAt!));
  const hiddenW = stepWorld(STEP_DT, at(hiddenAt!));
  assert(seenW.colony.alarm > hiddenW.colony.alarm, "being seen raises the alarm");
  assert(seenW.colony.sensors[0].mode === "hunt" && hiddenW.colony.sensors[0].mode === "patrol", "sensors need line of sight");
  const caught = advance({ ...at(s0.pos) }, 1);
  assert(caught.colony.integrity < 100 - sensor.damage * 0.5, "a bound sensor degrades the genome");
}

// Sensors keep walking their beats: none jams against a wall.
for (let seed = 1; seed <= 25; seed++) {
  let inside = enterCell({ ...initialWorld(seed), hostCell: 0 });
  // Park the genome out of everyone’s sight, at the entry, with no route.
  for (let window = 0; window < 5; window++) {
    // Furthest each sensor gets from where the window began: a sensor that
    // turns round at the end of its beat still counts as moving.
    const before = inside.colony.sensors.map((m) => m.pos);
    const reach = before.map(() => 0);
    for (let sec = 0; sec < 6; sec++) {
      inside = advance(inside, 1);
      inside.colony.sensors.forEach((m, i) => { reach[i] = Math.max(reach[i], dist(m.pos, before[i])); });
    }
    reach.forEach((r, i) => {
      assert(r > 30, `interior ${seed}: sensor ${i} keeps moving on its beat`);
    });
  }
}

// ---- the factory
let w = enterCell(walker);
w = { ...w, colony: { ...w.colony, pos: w.interior!.sites[0] } };
w = stepWorld(STEP_DT, w);
assert(w.colony.docked, "genome establishes factory on arrival");
assert(releaseColony(w) === w, "cannot release before producing enough offspring");
w = advance(w, 6.1);
assert(w.colony.virions === 4, "factory produces offspring over time");
const before = w.colony.alarm;
w = advance(chooseProduct(w, "suppressor"), 4.1);
assert(w.colony.alarm < before, "suppression must buy time at an early factory");
w = advance(chooseProduct(w, "decoys"), 4.1);
assert(w.colony.decoys === 4, "decoys accumulate independently of offspring");

// ---- escape
const released = releaseColony(w);
assert(released.phase === "escape" && !released.started, "release opens escape with planning time");
assert(released.virions.filter(v => v.decoy).length === 4, "production carries into escape");
assert(released.virions.filter(v => !v.decoy).length === 4, "offspring are conserved at release");
const host = released.cells[released.hostCell];
assert(released.virions.every(v => dist(v.pos, host.c) < host.rmax + 120), "offspring bud from the host cell");
assert(released.virions.every(v => nearestCell(released.cells, v.pos).d > 0), "offspring bud into free space");
const hotRelease = releaseColony({ ...w, colony: { ...w.colony, alarm: 70 } });
assert(hotRelease.macrophages.length === 3 && hotRelease.env.macroSpeed > released.env.macroSpeed,
  "factory alarm carries into escape difficulty");
assert(advance(w, 100).status === "lost", "unattended factory must be cleared");
const cleared = { ...released, virions: released.virions.map(v => ({ ...v, alive: !!v.decoy })) };
assert(stepWorld(STEP_DT, cleared).status === "lost", "decoys cannot satisfy escape goal");
const ex = released.map.exit;
const safe = { ...released, started: true, macrophages: [], virions: released.virions.map(v => ({ ...v, pos: vec(ex.x, ex.y) })) };
assert(stepWorld(STEP_DT, safe).status === "won", "three real offspring complete the slice");
const hunter = { ...released, started: true, macrophages: [{ ...released.macrophages[0], pos: released.virions[0].pos, meal: 1 }] };
assert(stepWorld(STEP_DT, hunter).lost === 0, "macrophage cannot eat during meal pause");
const dead = { ...w, status: "lost" as const };
assert(chooseProduct(dead, "virions") === dead && releaseColony(dead) === dead, "terminal states reject production input");

const s99 = initialWorld(99);
const r99 = [s99.map.start, vec(s99.map.start.x + 400, s99.map.start.y + 50)];
const s1 = advance(setRoute(initialWorld(99), r99), 8);
const s2 = advance(setRoute(initialWorld(99), r99), 8);
assert(JSON.stringify(s1) === JSON.stringify(s2), "seed and inputs reproduce the same run");

// ---- camera
const camera = cameraTarget(original);
const point = vec(350, 210);
const roundtrip = worldPoint(camera, screenPoint(camera, point));
assert(Math.abs(roundtrip.x-point.x) < 1e-9 && Math.abs(roundtrip.y-point.y) < 1e-9, "camera transforms preserve pointer coordinates");
const brood = { ...w, colony: { ...w.colony, docked: true, virions: 24 } };
assert(cameraTarget(brood).zoom < cameraTarget({ ...brood, colony: { ...brood.colony, virions: 0 } }).zoom, "camera widens as the brood grows");
console.log(`${checks} simulation and camera checks passed`);
