import { initialWorld } from "./world";
import { setRoute, STEP_DT, stepWorld } from "./step";
import { alarmFloor, budToAirway, chooseProduct, enterCell, uncoat, families, genome, hostRules, landAt, orderLine, relayGain, releaseColony, take, sensor, setColonyQuiet, stopStanding } from "./colony";
import { ellipseDistance, generateInterior, inNucleus, interiorPath, interiorSight, railExtent, vesicleBlocks, wallDistance } from "./interior";
import { dist, vec } from "./geom";
import type { CellWorld, TissueWorld, World } from "./types";
import { cameraTarget, screenPoint, worldPoint } from "../render/camera";
import { fieldFor, pullRules } from "./pull";
import { placePull, removePull, setControl, startSurge } from "./spread";
import { lifeFor, openContacts, setFactoryMode } from "./spread";
import { loudnessOf, noiseOf, outputOf, paceRules } from "./pace";
import { chooseCellProduct, doorOf, guidedPath, sendVirions, setQuiet, setFactoryStream, spreadRules, startSpread, targetAt, waveFor } from "./spread";
import type { Family } from "./types";
import type { Vec2 } from "./geom";
import { centreOf, nodeOf } from "./tissue";
import { cellDistance, findPath, gateBlocks, gateOpenness, lineOfSight, nearestCell, pushOutGates } from "./tissue";

let checks = 0;
function assert(value: boolean, message: string): void {
  if (!value) throw new Error(message);
  checks++;
}
/** Into the cell with the capsid already shed: the older checks walk a bare genome. */
function enterBare(w: World): CellWorld {
  const c = enterCell(w);
  return { ...c, colony: { ...c.colony, coated: false } };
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

// ---- dynamics and conditions
{
  const names = new Set(Array.from({ length: 40 }, (_, i) => initialWorld(i + 1).env.condition));
  assert(names.size >= 4, "hosts roll different tissue conditions");
  const cellNames = new Set(Array.from({ length: 30 }, (_, i) => generateInterior(i + 1).condition.name));
  assert(cellNames.size >= 3, "cells roll different conditions");
  const gw = Array.from({ length: 20 }, (_, i) => initialWorld(i + 1)).find((x) => x.map.gates.length > 0)!;
  assert(!!gw, "some hosts have breathing junctions");
  const g = gw.map.gates[0];
  const samples = Array.from({ length: 200 }, (_, i) => gateOpenness(g, i * g.period / 200));
  assert(samples.some((o) => o > 0.9) && samples.some((o) => o === 0), "a junction opens and shuts");
  const shut = samples.findIndex((o) => o === 0) * g.period / 200;
  const mid = vec((g.a.x + g.b.x) / 2, (g.a.y + g.b.y) / 2);
  assert(dist(pushOutGates(gw.map, shut, mid, 8), mid) > 5, "a shut junction pushes things out");
  assert(gateBlocks(gw.map, shut, vec(mid.x - 60 * (g.b.y - g.a.y) / dist(g.a, g.b), mid.y + 60 * (g.b.x - g.a.x) / dist(g.a, g.b)),
    vec(mid.x + 60 * (g.b.y - g.a.y) / dist(g.a, g.b), mid.y - 60 * (g.b.x - g.a.x) / dist(g.a, g.b))), "a shut junction blocks sight through it");
  const calmEntry = advance({ ...initialWorld(1357), started: true }, 60);
  assert(!calmEntry.escalated && calmEntry.notice < calmEntry.env.swarmNotice, "an unseen entry is not swarmed after a minute");
  const noisy = initialWorld(1357);
  const sw = advance({ ...noisy, started: true, notice: noisy.env.swarmNotice }, 0.2);
  assert(sw.macrophages.filter((m) => m.kind === "neutrophil").length === sw.env.swarmSize, "the neutrophil swarm answers the innate response");
  const cleared = advance({ ...noisy, started: true, notice: 99.99 }, 0.2);
  assert(cleared.status === "lost", "at full innate response the tissue clears you");
  // The swarm keeps together as a pack.
  for (const seed of [1357, 42, 7]) {
    const base = initialWorld(seed);
    // Virions alive but out of the way, in the pocket, so the run goes on.
    const later = advance({ ...base, started: true, notice: base.env.swarmNotice }, 15);
    const pack = later.macrophages.filter((m) => m.kind === "neutrophil");
    assert(later.status === "running" && pack.length === later.env.swarmSize, `host ${seed}: the swarm is out`);
    const roaming = pack.filter((m) => m.mode === "patrol");
    assert(roaming.every((m) => dist(m.pos, pack[0].pos) < 200), `host ${seed}: the neutrophils move as one pack`);
  }
  const io = generateInterior(7);
  const ext = Array.from({ length: 300 }, (_, i) => railExtent(io.rails[0], i * io.rails[0].period / 300));
  assert(Math.max(...ext) === 1 && Math.min(...ext) < 0.2, "a rail grows to full length and collapses");
  assert(vesicleBlocks([vec(50, 0)], vec(0, 0), vec(100, 0)) && !vesicleBlocks([vec(50, 60)], vec(0, 0), vec(100, 0)), "a vesicle in the way blocks sight");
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
const quiet = { ...original, macrophages: [], escalated: true };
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
  const watched = advance(only(seen!), 1), unseen = advance(only(hidden!), 1);
  assert(watched.notice > unseen.notice + 1, "being seen raises the innate response; hiding does not");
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
  assert(interiorPath(io, io.entry, io.budding) !== null, `interior ${seed}: the budding site is reachable`);
  assert(io.rails.length >= 3, `interior ${seed}: microtubules radiate from the centrosome`);
  for (const r of io.rails) assert(interiorSight(io, r.a, r.b, 10), `interior ${seed}: every rail runs clear`);
}
{
  const inside = enterBare(walker);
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
  // Held at the very door of the factory: no docking until it lets go.
  const site = io.sites[0];
  const atDoor = { ...inside, colony: { ...inside.colony, pos: vec(site.x + 5, site.y),
    sensors: [{ ...s0, pos: vec(site.x + 5, site.y), meal: sensor.hold }] } };
  assert(!stepWorld(STEP_DT, atDoor).colony.docked, "a held genome cannot dock");
  assert(advance(atDoor, sensor.hold + 0.2).colony.docked, "the genome docks once the sensor lets go");
}

// ---- the DNA family: an open nucleus behind pores
for (let seed = 1; seed <= 25; seed++) {
  const io = generateInterior(seed, "dna");
  assert(io.pores.length === 4, `dna ${seed}: the envelope has pores`);
  assert(wallDistance(io, io.entry) > genome.radius, `dna ${seed}: the genome starts in free space`);
  for (const site of io.sites) {
    assert(inNucleus(io, site, 40), `dna ${seed}: the factory spot is inside the nucleus`);
    assert(interiorPath(io, io.entry, site) !== null, `dna ${seed}: the nucleus is reachable through a pore`);
    assert(interiorPath(io, site, io.budding) !== null, `dna ${seed}: pieces can leave the nucleus`);
  }
  assert(io.beats.every((b) => b.every((p) => !inNucleus(io, p))), `dna ${seed}: no sensor beat runs through the nucleus`);
  assert(io.proteasomes.every((p) => !inNucleus(io, p)), `dna ${seed}: proteasomes start in the cytoplasm`);
  for (const r of io.rails) assert(ellipseDistance(io.nucleus, r.b) > 0, `dna ${seed}: rails stay out of the nucleus`);
  // Away from the pores, the envelope is a wall.
  const top = vec(io.nucleus.c.x, io.nucleus.c.y - io.nucleus.ry);
  const nearPore = io.pores.some((p) => dist(p, top) < 80);
  assert(nearPore || wallDistance(io, top) < 0, `dna ${seed}: the envelope is solid between pores`);
}
assert(families.dna.senseBonus > families.rna.senseBonus, "cGAS sees further than RIG-I");
assert(families.dna.make > families.rna.make && families.dna.noise < families.rna.noise,
  "the DNA factory is slower and quieter");
{
  // Docked in the nucleus: the host's proteins cannot follow, and copies inside are safe.
  let d: World = enterBare({ ...walker, family: "dna" });
  const io = d.interior!;
  assert(d.colony.sensors.length >= 3, "dna: sensors patrol the cytoplasm");
  const way = interiorPath(io, io.entry, io.sites[0])!;
  d = setRoute(d, way);
  for (let i = 0; i < 120 * 60 && !d.colony.docked && d.status === "running"; i++) {
    d = stepWorld(STEP_DT, { ...d, colony: { ...d.colony, sensors: [] } });
  }
  assert(d.colony.docked, "dna: the genome docks once inside the nucleus");
  assert(inNucleus(io, d.colony.pos, 40), "dna: the factory is inside the nucleus");
  const n0 = enterBare({ ...walker, family: "dna" });
  // With the line stopped, copies wait where they are made.
  d = stopStanding(d);
  d = { ...d, colony: { ...d.colony, sensors: n0.colony.sensors, proteasomes: n0.colony.proteasomes } };
  let entered = false;
  for (let sec = 0; sec < 30; sec++) {
    d = advance(d, 1);
    if (d.colony.sensors.some((m) => inNucleus(d.interior!, m.pos)) || d.colony.proteasomes.some((p) => inNucleus(d.interior!, p.pos))) entered = true;
  }
  assert(!entered, "dna: sensors and proteasomes stay out of the nucleus");
  const copies = d.colony.pieces.filter((p) => p.kind === "genome").length;
  assert(copies >= 10, "dna: the factory makes copies inside the nucleus");
  assert(d.colony.pieces.every((p) => inNucleus(d.interior!, p.pos, -10)), "dna: unsent copies wait in the nucleus, unharmed");
}

// Sensors keep walking their beats: none jams against a wall.
for (let seed = 1; seed <= 25; seed++) {
  // In its capsid no sensor notices it, so every sensor keeps to its beat.
  let inside: World = enterCell({ ...initialWorld(seed), hostCell: 0 });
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

// ---- the factory (quiet: no sensors or proteasomes unless a test adds them)
let w: World = enterBare(walker);
// The older factory checks run with every station already taken.
w = { ...w, colony: { ...w.colony, pos: w.interior!.sites[0], sensors: [], proteasomes: [], holds: w.colony.holds.map(() => "taken" as const) } };
w = stepWorld(STEP_DT, w);
assert(w.colony.docked, "genome establishes factory on arrival");
assert(releaseColony(w) === w, "cannot release before producing enough offspring");
w = advance(w, 6.1);
const kindCount = (x: World, k: string) => x.colony.pieces.filter((p) => p.alive && p.kind === k).length;
assert(kindCount(w, "genome") === 4 && kindCount(w, "envelope") === 4, "the factory makes genome copies and envelopes as pieces");
assert(w.colony.virions === 0, "pieces are not offspring until they bud");
// The alarm is noise: lying low makes less of it than working flat out, and
// never takes it under the floor that rises with time.
{
  const loud = advance(w, 30), low = advance(setColonyQuiet(w, true), 30);
  assert(low.colony.alarm < loud.colony.alarm - 3, "a factory lying low raises less alarm");
  assert(low.colony.virions + low.colony.pieces.length < loud.colony.virions + loud.colony.pieces.length, "lying low makes less");
  assert(low.colony.wear < loud.colony.wear, "lying low wears the host less");
  const late = advance(setColonyQuiet({ ...w, colony: { ...w.colony, elapsed: 400 } }, true), 10);
  assert(late.colony.alarm >= alarmFloor(late.colony) - 1e-6 && alarmFloor(late.colony) > 55, "the alarm never settles below its floor");
  const worn = releaseColony({ ...loud, colony: { ...loud.colony, virions: 6, wear: 30 } });
  assert(Math.abs(worn.spread!.cells[worn.hostCell].life - (lifeFor(worn.family) - 30)) < 1e-6, "act 1's wear carries into act 2's first factory");
  const hush = releaseColony(setColonyQuiet({ ...loud, colony: { ...loud.colony, virions: 6 } }, true));
  assert(hush.spread!.cells[hush.hostCell].quiet, "a factory lying low at release lies low in act 2");
}
{
  const fresh = initialWorld(5);
  assert(enterBare({ ...fresh, notice: 50 }).colony.alarm > enterBare({ ...fresh, notice: 0 }).colony.alarm,
    "a noisy entry carries into the cell's alarm");
}
const before = w.colony.alarm;
w = advance(chooseProduct(w, "suppressor"), 4.1);
assert(w.colony.alarm < before, "suppression must buy time at an early factory");
// Coming back from suppressor, the factory wakes slowly, as in act 2.
w = advance(chooseProduct(w, "decoys"), 6.1);
assert(kindCount(w, "envelope") === 8 && kindCount(w, "genome") === 4, "the decoy product makes envelopes only");
{
  const io = w.interior!;
  const way = interiorPath(io, w.colony.pos, io.budding)!;
  const viaGolgi = [...interiorPath(io, w.colony.pos, io.golgi)!, ...interiorPath(io, io.golgi, io.budding)!];
  // Genomes alone cannot bud: they wait at the membrane for an envelope.
  let alone = orderLine(chooseProduct(w, "suppressor"), way, "genome");
  for (let i = 0; i < 120 * 60 && alone.colony.pieces.some((p) => p.kind === "genome" && dist(p.pos, io.budding) > 80); i++) alone = stepWorld(STEP_DT, alone);
  assert(alone.colony.virions === 0 && kindCount(alone, "genome") === 4, "a genome with no envelope waits at the membrane");
  // Envelopes that skip the Golgi cannot bud either.
  let rawLine = orderLine(chooseProduct(w, "suppressor"), way, "envelope");
  rawLine = advance(rawLine, 60);
  assert(rawLine.colony.decoys === 0 && rawLine.colony.pieces.every((p) => !p.mature), "an envelope that skips the Golgi stays raw");
  // Both lines: pairs bud as offspring, and the spare envelopes bud as decoys.
  let ship = orderLine(orderLine(chooseProduct(w, "suppressor"), way, "genome"), viaGolgi, "envelope");
  for (let i = 0; i < 240 * 60 && ship.colony.pieces.length > 0; i++) ship = stepWorld(STEP_DT, ship);
  assert(ship.colony.virions === 4 && ship.colony.decoys === 4, "pairs bud as offspring, and spare mature envelopes bud as decoys");
  const one = w.colony.pieces[0];
  const chomp = { ...w, colony: { ...w.colony, proteasomes: [{ id: 0, pos: one.pos, vel: vec(0, 0), home: one.pos, path: [], replan: 5, chewing: 0 }] } };
  assert(stepWorld(STEP_DT, chomp).colony.pieces.length === w.colony.pieces.length - 1, "a proteasome chews a piece it touches");
  // A line is a standing order for one kind of piece.
  let order = orderLine(chooseProduct(w, "virions"), way, "genome");
  assert(order.colony.standing.genome !== null && order.colony.standing.envelope === null, "a line stands for one kind of piece");
  const known = new Set(order.colony.pieces.map((p) => p.id));
  order = advance(order, 3.1);
  const fresh = order.colony.pieces.filter((p) => !known.has(p.id));
  assert(fresh.length === 4 && fresh.every((p) => (p.route.length > 0) === (p.kind === "genome")), "new pieces of that kind follow the line; the other kind waits");
  const halted = advance(stopStanding(order), 3.1);
  assert(halted.colony.pieces.some((p) => p.route.length === 0 && !known.has(p.id) && !fresh.some((f) => f.id === p.id)), "stopping the order leaves new pieces waiting");
  w = { ...w, colony: { ...w.colony, virions: 4, decoys: 4 } };
}

// ---- escape
const released = budToAirway(w);
assert(released.phase === "escape" && !released.started, "release opens escape with planning time");
assert(released.virions.filter(v => v.decoy).length === 4, "production carries into escape");
assert(released.virions.filter(v => !v.decoy).length === 4, "offspring are conserved at release");
const host = released.cells[released.hostCell];
assert(released.virions.every(v => dist(v.pos, host.c) < host.rmax + 120), "offspring bud from the host cell");
assert(released.virions.every(v => nearestCell(released.cells, v.pos).d > 0), "offspring bud into free space");
const hotRelease = budToAirway({ ...w, colony: { ...w.colony, alarm: 70 } });
assert(hotRelease.macrophages.length >= released.macrophages.length && hotRelease.env.macroSpeed > released.env.macroSpeed,
  "factory alarm carries into escape difficulty");
// Escape patrols never stand close enough to cover one stretch together.
for (let seed = 1; seed <= 30; seed++) {
  const t0 = initialWorld(seed);
  const host = t0.cells.find((c) => c.permissive)!;
  let e: World = enterBare({ ...t0, hostCell: host.id });
  e = budToAirway({ ...e, colony: { ...e.colony, docked: true, virions: 8, decoys: 4, alarm: 80 } });
  assert(findPath(e.map, e.cells, e.virions[0].pos, e.map.exit) !== null, `escape ${seed}: the brood buds where it can reach the airway`);
  const ms = e.macrophages;
  for (let i = 0; i < ms.length; i++) {
    for (let j = i + 1; j < ms.length; j++) {
      assert(dist(ms[i].pos, ms[j].pos) > 600, `escape ${seed}: patrols ${i} and ${j} stand apart`);
    }
  }
}
// The alarm is noise now, not a clock: a factory left working flat out is still found, only later.
assert(advance(w, 100).status === "running" && advance(w, 300).status === "lost", "an unattended loud factory is cleared in the end");
const cleared = { ...released, virions: released.virions.map(v => ({ ...v, alive: !!v.decoy })) };
assert(stepWorld(STEP_DT, cleared).status === "lost", "decoys cannot satisfy escape goal");
const ex = released.map.exit;
const safe = { ...released, started: true, macrophages: [], virions: released.virions.map(v => ({ ...v, pos: vec(ex.x, ex.y) })) };
assert(stepWorld(STEP_DT, safe).status === "won", "three real offspring complete the slice");
const hunter = { ...released, started: true, macrophages: [{ ...released.macrophages[0], pos: released.virions[0].pos, meal: 1 }] };
assert(stepWorld(STEP_DT, hunter).lost === 0, "macrophage cannot eat during meal pause");
// Capture visuals must describe the actual meal without changing the previous world.
for (const decoy of [false, true]) {
  const base = initialWorld(99);
  const prey = { ...base.virions[0], pos: vec(base.map.start.x + 8, base.map.start.y), decoy };
  const capture = { ...base, started: true, virions: [prey],
    macrophages: [{ ...base.macrophages[0], pos: { ...base.map.start }, vel: vec(0, 0) }] };
  const snapshot = JSON.stringify(capture);
  const next = stepWorld(STEP_DT, capture), m = next.macrophages[0];
  assert(!next.virions[0].alive && !!m.mealAt && dist(m.mealAt, next.virions[0].pos) < 0.001,
    "capture records where the virion was swallowed");
  assert(m.mealDecoy === decoy && m.mealDuration === m.meal && m.meal > 0,
    "capture visuals preserve particle kind and the full meal duration");
  assert(JSON.stringify(capture) === snapshot, "capture metadata does not mutate the previous world");
}
const dead = { ...w, status: "lost" as const };
assert(chooseProduct(dead, "virions") === dead && releaseColony(dead) === dead, "terminal states reject production input");

const s99 = initialWorld(99);
const r99 = [s99.map.start, vec(s99.map.start.x + 400, s99.map.start.y + 50)];
const s1 = advance(setRoute(initialWorld(99), r99), 8);
const s2 = advance(setRoute(initialWorld(99), r99), 8);
assert(JSON.stringify(s1) === JSON.stringify(s2), "seed and inputs reproduce the same run");

// ---- act 2: establishment
function act2(seed: number, family: Family = "rna", alarm = 30): TissueWorld {
  const fresh = initialWorld(seed, family);
  const host = fresh.cells.find(c => c.permissive)!;
  const inCell = enterBare({ ...fresh, hostCell: host.id, started: true, cells: fresh.cells.map(c => c.id === host.id ? { ...c, infected: true } : c) });
  return startSpread({ ...inCell, colony: { ...inCell.colony, docked: true, virions: 8, decoys: 3, alarm } });
}
const stateCount = (w: World, k: string): number => w.spread!.cells.filter(c => c.state === k).length;
assert(act2(5).phase === "tissue", "release opens act 2 in the tissue");
for (const family of ["rna", "dna"] as Family[]) {
  for (let seed = 1; seed <= 12; seed++) {
    const a = act2(seed, family, 0);
    const sp = a.spread!;
    const host = a.hostCell;
    assert(sp.cells[host].state === "infected" && sp.selected === host, `act2 ${family} ${seed}: the host cell is the first factory`);
    assert(a.virions.filter(v => !v.decoy).length === 8 && a.virions.filter(v => v.decoy).length === 3, `act2 ${family} ${seed}: the brood comes out`);
    for (const v of a.virions) assert(nearestCell(a.cells, v.pos).d > a.env.virionRadius - 1, `act2 ${family} ${seed}: virions start in free space`);
    assert(dist(sp.capillary, a.map.start) >= 900, `act2 ${family} ${seed}: the blood is clear of the airway`);
    assert(nearestCell(a.cells, sp.capillary).d >= 30, `act2 ${family} ${seed}: the capillary sits in open tissue`);
    assert(!!findPath(a.map, a.cells, doorOf(a, host, sp.capillary), sp.capillary), `act2 ${family} ${seed}: the blood can be reached from the host`);
    assert(dist(sp.capillary, a.cells[host].c) > 1200, `act2 ${family} ${seed}: the blood is a journey away`);
    assert(sp.wave.kind === (family === "rna" ? "race" : "siege"), `act2 ${family} ${seed}: the family sets the wave`);
    assert(setFactoryStream(a, (host + 1) % a.cells.length, [vec(0, 0), vec(500, 500)]) === a, `act2 ${family} ${seed}: only a factory takes a stream`);

    // A stream to a nearby susceptible cell takes it, then ends.
    const aim = a.cells.filter(c => c.id !== host && sp.cells[c.id].susceptible)
      .sort((p, q) => dist(p.c, a.cells[host].c) - dist(q.c, a.cells[host].c))
      .map(c => ({ c, d: doorOf(a, c.id, a.cells[host].c) }))
      .find(({ c, d }) => {
        if (targetAt(a, d) !== c.id || dist(doorOf(a, host, d), d) <= 80) return false;
        // A short walk, not just a short line: the maze can turn 500 units into 1800.
        const p = findPath(a.map, a.cells, doorOf(a, host, d), d);
        return !!p && p.reduce((n, q, i) => n + dist(i ? p[i - 1] : doorOf(a, host, d), q), 0) < 900;
      });
    if (!aim) continue;
    const from = doorOf(a, host, aim.d);
    const streamed = setFactoryStream(a, host, [from, ...findPath(a.map, a.cells, from, aim.d)!, aim.d]);
    assert(streamed.spread!.cells[host].stream >= 0, `act2 ${family} ${seed}: drawing sets the stream`);
    assert(streamed.virions.filter(v => (v.stream ?? -1) >= 0).length > 0, `act2 ${family} ${seed}: loose virions join the stream`);
    let t = streamed;
    for (let k = 0; k < 40 && t.spread!.cells[aim.c.id].state !== "infected"; k++) t = advance({ ...t, macrophages: [], escalated: true }, 1);
    assert(t.spread!.cells[aim.c.id].state === "infected", `act2 ${family} ${seed}: a stream takes the cell it ends at`);
    assert(t.spread!.cells[host].stream === -1, `act2 ${family} ${seed}: the stream ends when its cell falls`);

    // Drawn the way a player does: the drag ends inside the cell, not at its door.
    const inside = setFactoryStream(a, host, [from, ...findPath(a.map, a.cells, from, aim.d)!, aim.c.c]);
    let u: World = { ...inside, macrophages: [], escalated: true };
    for (let k = 0; k < 40 && u.spread!.cells[aim.c.id].state !== "infected"; k++) u = advance(u, 1);
    assert(u.spread!.cells[aim.c.id].state === "infected", `act2 ${family} ${seed}: a stream drawn into a cell takes it`);

    // A careless straight stroke, through whatever cells lie between, still gets there.
    let straight: World = { ...setFactoryStream(a, host, [a.cells[host].c, aim.c.c]), macrophages: [], escalated: true };
    const route = straight.spread!.streams.find(st => st.id === straight.spread!.cells[host].stream)!.route.points;
    for (let i = 1; i < route.length - 1; i++) {
      assert(lineOfSight(a.cells, route[i - 1], route[i], 4), `act2 ${family} ${seed}: a guided stream keeps to the corridors (leg ${i})`);
    }
    for (let k = 0; k < 40 && straight.spread!.cells[aim.c.id].state !== "infected"; k++) straight = advance(straight, 1);
    assert(straight.spread!.cells[aim.c.id].state === "infected", `act2 ${family} ${seed}: a straight stroke through cells still takes its cell`);

    // Picked virions sent with one click on a cell go in.
    const loose = a.virions.filter(v => !v.decoy).map(v => v.id);
    let sent: World = { ...sendVirions(a, loose, [aim.c.c]), macrophages: [], escalated: true };
    for (let k = 0; k < 40 && sent.spread!.cells[aim.c.id].state !== "infected"; k++) sent = advance(sent, 1);
    assert(sent.spread!.cells[aim.c.id].state === "infected", `act2 ${family} ${seed}: a click on a cell sends picked virions into it`);
  }
}
// A whole brood, decoys and all, clicked onto the nearest cell it can take.
for (let seed = 1; seed <= 12; seed++) {
  const a = act2(seed, "rna", 0);
  const sp = a.spread!;
  const home = a.cells[a.hostCell].c;
  const tgt = a.cells.filter(c => c.id !== a.hostCell && sp.cells[c.id].susceptible)
    .sort((p, q) => dist(p.c, home) - dist(q.c, home))[0];
  let w: World = { ...sendVirions(a, a.virions.map(v => v.id), [tgt.c]), macrophages: [], escalated: true };
  const route = w.spread!.streams.at(-1)!.route;
  if (route.length > 700) continue;
  for (let k = 0; k < 20 && w.spread!.cells[tgt.id].state !== "infected"; k++) w = advance(w, 1);
  assert(w.spread!.cells[tgt.id].state === "infected", `brood ${seed}: a brood sent to the next cell takes it (route ${Math.round(route.length)})`);
}
// A big crowd moves; it never jumps. A full brood sent across the map, with
// nothing hunting it: no virion may move further in one step than a fast
// virion could.
for (let seed = 1; seed <= 6; seed++) {
  const fresh = initialWorld(seed, "dna");
  const h0 = fresh.cells.find(c => c.permissive)!;
  const inCell = enterBare({ ...fresh, hostCell: h0.id, started: true, cells: fresh.cells.map(c => c.id === h0.id ? { ...c, infected: true } : c) });
  let w: World = releaseColony({ ...inCell, colony: { ...inCell.colony, docked: true, virions: 24, decoys: 12, alarm: 0 } });
  w = { ...w, macrophages: [], escalated: true };
  for (const v of w.virions) assert(nearestCell(w.cells, v.pos).d >= w.env.virionRadius - 0.5, `crowd ${seed}: the brood buds into free space`);
  w = sendVirions(w, w.virions.map(v => v.id), [vec(w.spread!.capillary.x, w.spread!.capillary.y)]);
  let worst = 0;
  for (let i = 0; i < 60 * 30; i++) {
    const before = new Map(w.virions.map(v => [v.id, v.pos]));
    w = stepWorld(STEP_DT, w);
    for (const v of w.virions) {
      const b = before.get(v.id);
      if (b && v.alive) worst = Math.max(worst, dist(b, v.pos));
    }
  }
  assert(worst < 12, `crowd ${seed}: no virion jumps (worst ${worst.toFixed(1)} units in one step)`);
}
// Inflammation: a small infection goes unnoticed; a big one is hunted.
{
  const small: TissueWorld = { ...act2(2, "dna", 0), macrophages: [], escalated: true };
  const quiet = advance(small, 60);
  assert(quiet.spread!.recruited === 0 && quiet.macrophages.length === 0, "one factory and its brood recruit no one");
  const sp = small.spread!;
  const home = small.cells[small.hostCell].c;
  const near = small.cells.filter(c => c.id !== small.hostCell).sort((p, q) => dist(p.c, home) - dist(q.c, home)).slice(0, 6).map(c => c.id);
  const crowd = Array.from({ length: 40 }, (_, i) => ({ ...small.virions[0], id: 1000 + i, decoy: false, stream: -1, idle: 0,
    pos: vec(small.virions[0].pos.x + (i % 8) * 3, small.virions[0].pos.y + Math.floor(i / 8) * 3) }));
  const big: World = { ...small, virions: [...small.virions, ...crowd], spread: { ...sp,
    cells: sp.cells.map((c, i) => near.includes(i) ? { ...c, state: "infected" as const, life: 200 } : c) } };
  const loud = advance(big, 30);
  assert(loud.spread!.inflammation > 40 && loud.spread!.recruited >= 2, `six factories and a crowd recruit hunters (inflammation ${loud.spread!.inflammation.toFixed(0)})`);
  assert(loud.macrophages.length === loud.spread!.recruited, "each step of inflammation brings one hunter");
  const hot = advance({ ...small, spread: { ...sp, inflammation: 100, recruited: 8 } }, 20);
  const cold = advance({ ...small, spread: { ...sp, inflammation: 0, recruited: 8 } }, 20);
  const heard = (w: World) => w.spread!.neighbours[w.hostCell].reduce((t, n) => t + w.spread!.cells[n].ifn, 0);
  assert(heard(hot) > heard(cold), "inflammation turns up interferon");
}
// Clocks are costs of aggression: loud play pays, quiet play buys time.
{
  const base: TissueWorld = { ...act2(9, "rna", 0), macrophages: [], escalated: true };
  const sp = base.spread!;
  // A factory worked hard burns out sooner than one lying low.
  const worked = advance(base, 40), resting = advance(setQuiet(base, true), 40);
  assert(resting.spread!.cells[base.hostCell].life > worked.spread!.cells[base.hostCell].life, "a factory lying low lasts longer than one worked hard");
  const heard = (w: World) => w.spread!.neighbours[w.hostCell].reduce((t, n) => t + w.spread!.cells[n].ifn, 0);
  assert(heard(resting) < heard(worked), "a factory lying low barely warns its neighbours");
  assert(setQuiet(base, true, (base.hostCell + 1) % base.cells.length) === base, "only a factory can lie low");
  // Antibodies come sooner for a loud host.
  const loud = advance({ ...base, spread: { ...sp, inflammation: 100, recruited: 8 } }, 30);
  const hush = advance({ ...base, spread: { ...sp, inflammation: 0, recruited: 8 } }, 30);
  assert(loud.spread!.antibodies > hush.spread!.antibodies * 2, "inflammation brings antibodies on faster");
  const due = { ...base, spread: { ...sp, antibodies: 99.99 } };
  assert(advance(due, 1).status === "running", "antibodies change the act: they do not end it");
  const coated = advance({ ...base, spread: { ...sp, antibodies: 100 } }, spreadRules.neutralise + 2);
  assert(coated.virions.every((v) => !v.alive || v.entering > 0 || ((v.coat ?? 0) > 0 && v.coat! <= spreadRules.neutralise)),
    "among antibodies, no virion lasts in the open beyond the neutralise time");
  assert(advance({ ...base, spread: { ...sp, antibodies: 0 } }, 3).virions.every((v) => v.coat === undefined),
    "before antibodies arrive, no virion is coated");
  // In act 2 the swarm answers inflammation, not the clock.
  const calm: TissueWorld = { ...act2(9, "rna", 0), macrophages: [] };
  const later = advance(setQuiet(calm, true), 45);
  assert(!later.escalated, "a quiet act 2 is never swarmed");
  const hot = advance({ ...calm, spread: { ...calm.spread!, inflammation: 60, recruited: 8 } }, 1);
  assert(hot.escalated && hot.macrophages.some(m => m.kind === "neutrophil"), "an inflamed act 2 brings the swarm");
}
// Pull mode: virions wander, take what they touch, and drift to pulls.
{
  const rts: World = { ...act2(11, "dna", 0), macrophages: [], escalated: true };
  const host = rts.hostCell;
  const aim = rts.cells.filter(c => c.id !== host && rts.spread!.cells[c.id].susceptible)
    .sort((p, q) => dist(p.c, rts.cells[host].c) - dist(q.c, rts.cells[host].c))[0];
  const streamed = setFactoryStream(rts, host, [rts.cells[host].c, aim.c]);
  const pull = setControl(streamed, "pull");
  assert(pull.spread!.streams.length === 0 && pull.virions.every(v => (v.stream ?? -1) < 0), "pull mode drops every stream and order");
  assert(setControl(pull, "pull") === pull, "switching to the same mode changes nothing");
  assert(placePull(rts, aim.c) === rts, "pulls need pull mode");
  let p3 = pull;
  for (let k = 0; k < 5; k++) p3 = placePull(p3, vec(aim.c.x + k * 10, aim.c.y));
  assert(p3.spread!.pulls.length === pullRules.max && p3.spread!.pulls[0].id === 2, "past the limit the oldest pull goes");
  assert(removePull(p3, 3).spread!.pulls.length === pullRules.max - 1, "a pull can be taken away");
  assert(advance(p3, pullRules.life + 1).spread!.pulls.length === 0, "pulls fade");
  // Touching a cell that can be taken: in pull mode a wanderer goes in; in RTS it waits for orders.
  const door = doorOf(rts, aim.id, rts.cells[host].c, false);
  const touch = (w: World): World => ({ ...w, virions: w.virions.map((v, i) => (i === 0 ? { ...v, pos: door, vel: vec(0, 0), stream: -1 } : v)) });
  assert(advance(touch(pull), 0.1).virions[0].entering > 0, "in pull mode a wandering virion takes a cell it touches");
  assert(advance(touch(rts), 0.1).virions[0].entering === 0, "in RTS mode a loose virion waits for orders");
  // A pull draws virions in reach along the corridors.
  const cap = vec(rts.spread!.capillary.x, rts.spread!.capillary.y);
  const g = rts.map.grid;
  const target = guidedPath(rts, doorOf(rts, host, cap), [cap]);
  const mid = target[Math.floor(target.length / 2)];
  const pulled = placePull(setControl(rts, "pull"), mid);
  const f = fieldFor(pulled, mid);
  const along = (w: World) => {
    const ds = w.virions.filter(v => v.alive && !v.decoy).map(v => f[nodeOf(g, v.pos)]).filter(d => d < pullRules.reach);
    return ds.length ? ds.reduce((a, b) => a + b, 0) / ds.length : Infinity;
  };
  // Put the brood about 700 units from the pull, along the corridors.
  let spot = -1;
  for (let n = 0; n < f.length && spot < 0; n++) if (g.free[n] && f[n] > 650 && f[n] < 750 && nearestCell(rts.cells, centreOf(g, n)).d > 20) spot = n;
  assert(spot >= 0, "a pull reaches 700 units along the corridors");
  const start = centreOf(g, spot);
  const placed: World = { ...pulled, virions: pulled.virions.map((v, i) => ({ ...v, pos: vec(start.x + (i % 3) * 4, start.y + Math.floor(i / 3) * 4), vel: vec(0, 0) })) };
  const before = along(placed);
  assert(along(advance(placed, 8)) < before - 150, `a pull draws virions in reach towards it (from ${before.toFixed(0)})`);
  // Two pulls either side of a crowd: it splits and goes, it does not stall between them.
  {
    // Two spots about 1000 apart along the corridors, the crowd half way.
    const fa = fieldFor(pulled, start);
    let far = -1;
    for (let n = 0; n < fa.length && far < 0; n++) if (g.free[n] && fa[n] > 950 && fa[n] < 1050 && nearestCell(rts.cells, centreOf(g, n)).d > 20) far = n;
    assert(far >= 0, "a second spot 1000 units away");
    const b = centreOf(g, far);
    const fb = fieldFor(pulled, b);
    let midN = -1;
    for (let n = 0; n < fa.length && midN < 0; n++) if (g.free[n] && Math.abs(fa[n] - fb[n]) < 30 && fa[n] + fb[n] < 1100 && nearestCell(rts.cells, centreOf(g, n)).d > 20) midN = n;
    assert(midN >= 0, "a point half way between the two spots");
    const m = centreOf(g, midN);
    // Only the crowd we placed: the factory makes nothing, and cells it brushes past are fair game.
    let two: World = placePull(placePull({ ...setControl(chooseCellProduct(rts, "suppressor"), "pull"), virions: rts.virions.map((v, i) => ({ ...v, pos: vec(m.x + (i % 3) * 4, m.y + Math.floor(i / 3) * 4), vel: vec(0, 0) })) }, start), b);
    const nearest = (w: World) => {
      const ds = w.virions.filter(v => v.alive && v.entering <= 0 && !v.decoy)
        .map(v => Math.min(fa[nodeOf(g, v.pos)], fb[nodeOf(g, v.pos)])).filter(d => d < Infinity);
      return ds.reduce((x, y) => x + y, 0) / Math.max(1, ds.length);
    };
    const was = nearest(two);
    two = advance(two, 8);
    assert(nearest(two) < was - 200, `a crowd between two pulls splits and goes (from ${was.toFixed(0)} to ${nearest(two).toFixed(0)})`);
  }
  // A pull placed on a cell, as a player clicks it, still draws: from the cell's open side.
  for (const c of rts.cells.filter(c => rts.spread!.cells[c.id].susceptible).slice(0, 10)) {
    const on = placePull(setControl(rts, "pull"), c.c);
    const p = on.spread!.pulls[0];
    const reach = fieldFor(on, p.pos).some(d => d > 0 && d < Infinity);
    assert(reach, `a pull clicked on cell ${c.id} reaches into the corridors`);
  }
  // The surge: the blood draws everyone, from beyond any pull's reach, loudly, and not again soon.
  {
    const base = { ...setControl(chooseCellProduct(rts, "suppressor"), "pull"), macrophages: [], escalated: true };
    assert(startSurge(rts) === rts, "a surge needs pull mode");
    const capF = fieldFor(base, base.spread!.capillary, Infinity);
    let far = -1;
    for (let n = 0; n < capF.length && far < 0; n++) if (g.free[n] && capF[n] > 1900 && capF[n] < 2100 && nearestCell(rts.cells, centreOf(g, n)).d > 20) far = n;
    assert(far >= 0, "a spot 2000 units from the blood");
    const at = centreOf(g, far);
    const placedFar: World = { ...base, virions: base.virions.map((v, i) => ({ ...v, pos: vec(at.x + (i % 3) * 4, at.y + Math.floor(i / 3) * 4), vel: vec(0, 0) })) };
    const toBlood = (w: World) => {
      const ds = w.virions.filter(v => v.alive && v.entering <= 0 && !v.decoy).map(v => capF[nodeOf(g, v.pos)]).filter(d => d < Infinity);
      return ds.length ? ds.reduce((x, y) => x + y, 0) / ds.length : 0;
    };
    const surged = advance(startSurge(placedFar), 12);
    const idle = advance(placedFar, 12);
    assert(toBlood(surged) < 2000 - 600 || surged.escaped > 0, `a surge draws virions from 2000 units away (now ${toBlood(surged).toFixed(0)})`);
    assert(toBlood(idle) > toBlood(surged) + 400, "without a surge they stay out of reach");
    assert(surged.spread!.inflammation > idle.spread!.inflammation + 20, "a surge is loud");
    const s1 = startSurge(base);
    assert(s1.spread!.surge > 0 && startSurge(s1) === s1, "one surge at a time");
    const after = advance(s1, pullRules.surge + 1);
    assert(after.spread!.surge === 0 && startSurge(after) === after, "a surge ends, and the next must wait");
    assert(startSurge(advance(after, pullRules.surgeCooldown)).spread!.surge > 0, "after the wait, the blood can be called again");
  }
  // A pull that gathers a crowd raises inflammation.
  const crowd = (w: World, at: Vec2): World => ({ ...w, virions: w.virions.map((v, i) => ({ ...v, pos: vec(at.x + (i % 4) * 12, at.y + Math.floor(i / 4) * 12) })) });
  const gatheredW = crowd(placePull(setControl(rts, "pull"), rts.virions[0].pos), rts.virions[0].pos);
  const lonely = crowd(setControl(rts, "pull"), rts.virions[0].pos);
  assert(stepWorld(STEP_DT, gatheredW).spread!.inflammation > stepWorld(STEP_DT, lonely).spread!.inflammation, "a pull that gathers a crowd is noticed");
  const d1 = advance(placePull(setControl(act2(8), "pull"), cap), 5), d2 = advance(placePull(setControl(act2(8), "pull"), cap), 5);
  assert(JSON.stringify(d1) === JSON.stringify(d2), "pull mode reproduces from seed and inputs");
}
// Guided paths reach far points without crossing a membrane.
for (let seed = 1; seed <= 8; seed++) {
  const a = act2(seed);
  const from = doorOf(a, a.hostCell, a.spread!.capillary);
  const path = guidedPath(a, from, [vec(a.map.width / 2, a.map.height / 2), a.spread!.capillary]);
  for (let i = 2; i < path.length - 1; i++) assert(lineOfSight(a.cells, path[i - 1], path[i], 4), `guided ${seed}: leg ${i} is clear`);
  assert(dist(path[path.length - 1], a.spread!.capillary) < 40, `guided ${seed}: the path ends at the destination`);
}
// The wave: a race travels on its own; a siege stays where it is fed.
{
  let race = act2(3, "rna", 0), siege = act2(3, "dna", 0);
  race = { ...race, macrophages: [], escalated: true }; siege = { ...siege, macrophages: [], escalated: true };
  const r = advance(race, 90), q = advance(siege, 90);
  const near = new Set([race.hostCell, ...race.spread!.neighbours[race.hostCell]]);
  const far = (w: World) => w.spread!.cells.filter((c, i) => c.state === "antiviral" && !near.has(i)).length;
  assert(far(r) > 0, "a racing wave spreads past the first neighbours");
  assert(far(q) === 0, "a siege wave stays round the factory");
  assert(stateCount(r, "antiviral") > stateCount(q, "antiviral"), "the race wave outgrows the siege");
  const quiet = advance(chooseCellProduct(siege, "suppressor"), 30);
  const loud = advance(siege, 30);
  const sum = (w: World) => w.spread!.neighbours[w.hostCell].reduce((a, n) => a + w.spread!.cells[n].ifn, 0);
  assert(sum(quiet) < sum(loud), "suppressor quiets interferon round its factory");
  assert(waveFor("rna", "Inflamed: more patrols, an early swarm").emit > waveFor("rna", "Ordinary tissue").emit, "an inflamed host speeds the wave");
}
// Decay, the blood, and the end of the act.
{
  const a = { ...act2(4), macrophages: [], escalated: true };
  const idle = advance(chooseCellProduct(a, "suppressor"), spreadRules.decay + 2);
  assert(idle.virions.filter(v => v.alive).length === 0, "virions left standing in the open decay");
  const cap = a.spread!.capillary;
  const home = { ...a, virions: a.virions.map(v => ({ ...v, pos: vec(cap.x, cap.y) })) };
  assert(stepWorld(STEP_DT, home).escaped === 8, "real virions in the capillary reach the blood; decoys do not count");
  const full = { ...a, escaped: spreadRules.bloodGoal - 1, virions: [{ ...a.virions[0], pos: vec(cap.x, cap.y) }] };
  assert(stepWorld(STEP_DT, full).status === "won", "the blood goal wins act 2");
  const gone = { ...a, virions: [], spread: { ...a.spread!, cells: a.spread!.cells.map(c => c.state === "infected" ? { ...c, state: "dead" as const } : c) } };
  assert(stepWorld(STEP_DT, gone).status === "lost", "no factories and no virions loses act 2");
  const sent = sendVirions(a, [a.virions[0].id], [a.virions[0].pos, vec(a.virions[0].pos.x + 200, a.virions[0].pos.y)]);
  assert((sent.virions[0].stream ?? -1) >= 0 && (sent.virions[1].stream ?? -1) < 0, "a drag from virions sends only those");
  const a1 = advance(act2(8), 5), a2 = advance(act2(8), 5);
  assert(JSON.stringify(a1) === JSON.stringify(a2), "act 2 reproduces from seed and inputs");
  assert(startSpread(act2(8)).phase === "tissue", "startSpread is pure on its input");
}

// ---- camera
// A change of pace is a commitment: loud before productive, and loud while cooling.
{
  const act2 = startSpread({ ...initialWorld(7), colony: { ...initialWorld(7).colony, virions: 6, product: "decoys" } });
  const sp = act2.spread!;
  const host = sp.cells.findIndex((c) => c.state === "infected");
  assert(sp.cells[host].product === "virions", "a host cell that made decoys makes virions in act 2");
  assert(chooseCellProduct(act2, "decoys", host) === act2, "an act 2 factory cannot make decoys");
  assert(sp.cells[host].heat === 1 && outputOf(sp.cells[host]) === 1, "the host cell starts at full work");
  const waking = { ...sp.cells[host], heat: 0 };
  assert(outputOf(waking) === 0 && loudnessOf(waking) === 1, "a factory that wakes is loud before it is productive");
  const cooling = { ...sp.cells[host], quiet: true };
  assert(outputOf(cooling) === 0 && loudnessOf(cooling) === 1, "a factory that goes quiet stops at once and stays loud");
  let w = setQuiet(act2, true, host);
  const noisy = noiseOf(w.spread!.cells[host], w.family);
  for (let i = 0; i < Math.ceil((paceRules.switchSeconds + 1) / STEP_DT); i++) w = stepWorld(STEP_DT, w);
  const cooled = w.spread!.cells[host];
  assert(cooled.state !== "infected" || (cooled.heat === 0 && noiseOf(cooled, w.family) < noisy),
    "a quiet factory cools in the switch time, and its noise falls with it");
}

// Contact spread: a factory takes a touching cell with no virion in the open.
{
  let found = false;
  for (let seed = 1; seed <= 30 && !found; seed++) {
    const fresh = initialWorld(seed);
    const act2 = startSpread({ ...fresh, colony: { ...fresh.colony, virions: 0 } });
    const sp = act2.spread!;
    const host = sp.cells.findIndex((c) => c.state === "infected");
    assert(sp.contacts.every((list, i) => list.every((n) => sp.contacts[n].includes(i) || sp.neighbours[n].includes(i))),
      "a contact is between two neighbours");
    const open = openContacts(sp, host);
    if (!open.length) continue;
    found = true;
    let w: World = { ...setFactoryMode(act2, "contact", host), virions: [] };
    assert(w.spread!.cells[host].contact && setFactoryMode(w, "contact", host) === w, "a factory can be set to spread by contact");
    const before = w.spread!.cells.filter((c) => c.state === "infected").length;
    for (let i = 0; i < Math.ceil(40 / STEP_DT) && w.spread!.cells.filter((c) => c.state === "infected").length === before; i++) {
      w = stepWorld(STEP_DT, w);
      assert(w.virions.every((v) => !v.alive), "contact spread puts no virion in the open");
    }
    const took = w.spread!.cells.findIndex((c, i) => c.state === "infected" && i !== host);
    assert(took >= 0 && open.includes(took), "contact spread takes a touching cell");
    assert(!w.spread!.cells[took].contact, "a cell taken by contact starts by releasing virions");
  }
  assert(found, "some host cell touches a cell it can take");
}

const camera = cameraTarget(original);
const point = vec(350, 210);
const roundtrip = worldPoint(camera, screenPoint(camera, point));
assert(Math.abs(roundtrip.x-point.x) < 1e-9 && Math.abs(roundtrip.y-point.y) < 1e-9, "camera transforms preserve pointer coordinates");
// The way in: you pick a site, and the capsid finds its own way there.
{
  const fresh = enterCell(walker);
  const io = fresh.interior;
  assert(fresh.colony.coated && fresh.colony.landing === null, "the genome enters the cell in its capsid, and waits for a choice");
  assert(io.gaps.length === 12, "the ER layers line up into four ways in");
  assert(advance(fresh, 2).colony.pos === fresh.colony.pos || dist(advance(fresh, 2).colony.pos, fresh.colony.pos) < 1, "the capsid waits until a site is picked");
  const calm = { ...fresh, colony: { ...fresh.colony, proteasomes: [] } };
  const riding = advance(landAt(calm, 0), 3);
  assert(riding.colony.landing === 0 && riding.colony.coated && dist(riding.colony.pos, io.entry) > 30, "a picked site sets the capsid on its way");
  assert(riding.colony.sensors.every((m) => m.mode === "patrol"), "no sensor notices a capsid");
  let inbound: World = landAt({ ...calm, colony: { ...calm.colony, sensors: [] } }, 0);
  for (let i = 0; i < 240 * 60 && inbound.colony.coated && inbound.status === "running"; i++) inbound = stepWorld(STEP_DT, inbound);
  assert(!inbound.colony.coated && !inbound.colony.docked, "the capsid sheds its coat at the edge of the ER");
  for (let i = 0; i < 240 * 60 && !inbound.colony.docked && inbound.status === "running"; i++) inbound = stepWorld(STEP_DT, inbound);
  assert(inbound.colony.docked && inbound.colony.standing.genome !== null, "it docks at the site, and the genome line runs by itself");
  assert(landAt(inbound, 1) === inbound, "the site cannot change once the factory stands");
  const bare = uncoat(fresh);
  assert(!bare.colony.coated && uncoat(bare) === bare, "uncoating is for good");
  const bumped = stepWorld(STEP_DT, { ...fresh, colony: { ...fresh.colony,
    proteasomes: [{ id: 0, pos: fresh.colony.pos, vel: vec(0, 0), home: fresh.colony.pos, path: [], replan: 9, chewing: 0 }] } });
  assert(!bumped.colony.coated, "a proteasome strips a capsid it touches");

  // Stations: an agent takes the Golgi, and the envelope line starts.
  const host: World = { ...inbound, colony: { ...inbound.colony, proteasomes: [] } };
  assert(host.colony.holds.every((h) => h === "host") && host.colony.holds.length === io.stations.length, "every station starts as the host's");
  const early = advance(host, 6.1);
  assert(early.colony.pieces.every((p) => p.kind === "genome"), "no envelopes are made before the Golgi is yours");
  const sent = take(host, 0);
  assert(sent.colony.holds[0] === "taking" && sent.colony.alarm > host.colony.alarm && take(sent, 0) === sent, "an agent sets off for the Golgi, and the host hears it");
  let held = sent;
  for (let i = 0; i < 120 * 60 && held.colony.holds[0] === "taking" && held.status === "running"; i++) held = stepWorld(STEP_DT, held);
  assert(held.colony.holds[0] === "taken" && held.colony.standing.envelope !== null, "the agent takes the Golgi, and the envelope line runs");
  let brood = held;
  for (let i = 0; i < 120 * 60 && brood.colony.virions === 0 && brood.status === "running"; i++) brood = stepWorld(STEP_DT, brood);
  assert(brood.colony.virions > 0, "with the Golgi taken, offspring bud with no further orders");
  const agent = sent.colony.pieces.find((p) => p.kind === "agent")!;
  const eaten = stepWorld(STEP_DT, { ...sent, colony: { ...sent.colony,
    proteasomes: [{ id: 0, pos: agent.pos, vel: vec(0, 0), home: agent.pos, path: [], replan: 9, chewing: 0 }] } });
  assert(eaten.colony.holds[0] === "host", "a station whose agent is chewed is the host's again");
  if (io.stations.some((s) => s.kind === "relay")) {
    const cut = { ...host.colony, holds: host.colony.holds.map(() => "taken" as const) };
    assert(relayGain(cut, io) < relayGain(host.colony, io) && relayGain(cut, io) > 0, "each relay you hold lets less of the sensors' alarm through");
  }
  assert(sent.colony.progress < host.colony.progress - 1, "an agent costs the factory a cycle");

  // The host escalates in three steps, and each has an answer.
  const at = (alarm: number, extra: Partial<typeof host.colony> = {}): World =>
    ({ ...host, colony: { ...host.colony, sensors: [], alarm, elapsed: 0, product: "suppressor" as const, ...extra } });
  const all = host.colony.holds.map(() => "taken" as const);
  const calmCell = advance(at(20), 1);
  assert(calmCell.colony.step === 0, "below 40 alarm the host does nothing more");
  const slowed = stepWorld(STEP_DT, at(hostRules.shutdown + 1));
  assert(slowed.colony.step === 1, "at 40 alarm the host shuts down translation");
  const pace = (x: World): number => advance({ ...x, colony: { ...x.colony, product: "virions" as const, progress: 0 } }, 1).colony.progress;
  const ribo = all.map((h, k) => (io.stations[k].kind === "ribosomes" ? h : "host" as const));
  assert(pace(slowed) < pace({ ...slowed, colony: { ...slowed.colony, holds: ribo } }) * 0.6, "the shutdown halves the factory, unless you hold the ribosomes");
  assert(advance(at(20, { step: 1 }), 1).colony.step === 1, "a host that has escalated does not forget");
  const eating = advance(at(hostRules.autophagy + 1, { holds: all.map((h, k) => (io.stations[k].kind === "lysosome" ? "host" as const : h)) }), hostRules.autophagyEvery + 1);
  assert(eating.colony.step >= 2 && eating.colony.holds.filter((h) => h === "taken").length === all.length - 2, "autophagy takes a station back");
  assert(eating.colony.holds[0] === "taken", "the Golgi is the last station the host takes back");
  const safe = advance(at(hostRules.autophagy + 1, { holds: all }), hostRules.autophagyEvery + 1);
  assert(safe.colony.holds.every((h) => h === "taken"), "with the lysosome yours, autophagy takes nothing");
  const dying = stepWorld(STEP_DT, at(hostRules.death + 1));
  assert(dying.colony.dying !== null && dying.status === "running", "at 80 alarm the cell starts to die");
  assert(advance(at(hostRules.death + 1, { alarm: hostRules.death + 1 }), hostRules.deathSeconds + 2).status === "lost", "a dying cell takes you with it");
  const relay = io.stations.findIndex((s) => s.kind === "relay");
  if (relay >= 0) assert(take(dying, relay).colony.dying! > dying.colony.dying! + 10, "a relay cut in a dying cell buys time");
}
console.log(`${checks} simulation and camera checks passed`);
