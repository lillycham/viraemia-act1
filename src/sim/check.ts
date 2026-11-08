import { initialWorld } from "./world";
import { setRoute, STEP_DT, stepWorld } from "./step";
import { chooseProduct, enterCell, factory, releaseColony } from "./colony";
import { vec } from "./geom";
import type { World } from "./types";
import { cameraTarget, screenPoint, worldPoint } from "../render/camera";
import { nucleus } from "./colony";

let checks = 0;
function assert(value: boolean, message: string): void {
  if (!value) throw new Error(message);
  checks++;
}
function advance(w: World, seconds: number): World {
  for (let i = 0; i < Math.ceil(seconds / STEP_DT); i++) w = stepWorld(STEP_DT, w);
  return w;
}
const original = initialWorld(1357);
const serial = JSON.stringify(original);
advance(setRoute(original, [vec(200, 150), vec(400, 350)]), 2);
assert(JSON.stringify(original) === serial, "simulation must not mutate its input");
assert(advance(original, 20).time === 0, "entry timer waits for first route");
let w = enterCell(original);
w = { ...w, colony: { ...w.colony, pos: factory } };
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
const released = releaseColony(w);
assert(released.phase === "escape" && !released.started, "release opens escape with planning time");
assert(released.virions.filter(v => v.decoy).length === 4, "production carries into escape");
assert(released.virions.filter(v => !v.decoy).length === 4, "offspring are conserved at release");
const hotRelease = releaseColony({ ...w, colony: { ...w.colony, alarm: 70 } });
assert(hotRelease.macrophages.length === 3 && hotRelease.env.macroSpeed > released.env.macroSpeed,
  "factory alarm carries into escape difficulty");
assert(advance(w, 100).status === "lost", "unattended factory must be cleared");
const cleared = { ...released, virions: released.virions.map(v => ({ ...v, alive: !!v.decoy })) };
assert(stepWorld(STEP_DT, cleared).status === "lost", "decoys cannot satisfy escape goal");
const safe = { ...released, started: true, macrophages: [], virions: released.virions.map(v => ({ ...v, pos: vec(1185, 100) })) };
assert(stepWorld(STEP_DT, safe).status === "won", "three real offspring complete the slice");
const hunter = { ...released, started: true, macrophages: [{ ...released.macrophages[0], pos: released.virions[0].pos, meal: 1 }] };
assert(stepWorld(STEP_DT, hunter).lost === 0, "macrophage cannot eat during meal pause");
const dead = { ...w, status: "lost" as const };
assert(chooseProduct(dead, "virions") === dead && releaseColony(dead) === dead, "terminal states reject production input");
const s1 = advance(setRoute(initialWorld(99), [vec(200,150), vec(650,360)]), 8);
const s2 = advance(setRoute(initialWorld(99), [vec(200,150), vec(650,360)]), 8);
assert(JSON.stringify(s1) === JSON.stringify(s2), "seed and inputs reproduce the same run");
console.log(`${checks} simulation checks passed`);
const camera = cameraTarget(original);
const point = vec(350, 210);
const roundtrip = worldPoint(camera, screenPoint(camera, point));
assert(Math.abs(roundtrip.x-point.x) < 1e-9 && Math.abs(roundtrip.y-point.y) < 1e-9, "camera transforms preserve pointer coordinates");
let blocked = enterCell(original);
blocked = { ...blocked, colony: { ...blocked.colony, pos: vec(nucleus.x - nucleus.rx - 25, nucleus.y) } };
blocked = advance(setRoute(blocked, [blocked.colony.pos, vec(nucleus.x, nucleus.y)]), 2);
assert(blocked.colony.pos.x < nucleus.x - nucleus.rx, "nuclear envelope blocks the route");
const brood = { ...w, colony: { ...w.colony, docked: true, virions: 24 } };
assert(cameraTarget(brood).zoom < cameraTarget({ ...brood, colony: { ...brood.colony, virions: 0 } }).zoom, "camera widens as the brood grows");
console.log(`${checks} total simulation and camera checks passed`);
