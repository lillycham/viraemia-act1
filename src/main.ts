// Wiring only: resize, pointer input, fixed-timestep stepping, and the two
// draw calls. The simulation and the renderers know nothing about each other.

import { dist, vec, type Vec2 } from "./sim/geom";
import { STEP_DT, setRoute, stepWorld } from "./sim/step";
import { chooseProduct, releaseColony } from "./sim/colony";
import { drawColony, drawExit, drawLine } from "./render/colony";
import type { World } from "./sim/types";
import { initialWorld } from "./sim/world";
import { MetaballLayer, type Blob } from "./render/gl";
import { createHud } from "./render/hud";
import { colours } from "./render/palette";
import { drawScene } from "./render/tissue";
import { cameraTarget, followCamera, screenPoint, worldPoint, drawNavigation } from "./render/camera";

const stage = document.getElementById("stage") as HTMLDivElement;
const tissueCanvas = document.getElementById("tissue") as HTMLCanvasElement;
const glCanvas = document.getElementById("gl") as HTMLCanvasElement;
const ctx2d = tissueCanvas.getContext("2d");
if (!ctx2d) throw new Error("canvas 2d is not available");
const ctx: CanvasRenderingContext2D = ctx2d;

const gl = new MetaballLayer(glCanvas);
const hud = createHud();

const WORLD_W = 1280;
const WORLD_H = 720;

let seed = 1357;
let world: World = initialWorld(seed);
let camera = cameraTarget(world);
const crossing = document.createElement("canvas");
let crossingTime = 0;
let renderedPhase = world.phase;
let clock = 0;
let acc = 0;
let last = performance.now();
let draft: Vec2[] | null = null;
let paused = false;
let dpr = 1;
let cssW = WORLD_W;
let cssH = WORLD_H;

function resize(): void {
  const rect = stage.getBoundingClientRect();
  cssW = Math.max(1, rect.width);
  cssH = Math.max(1, rect.height);
  dpr = Math.min(2, window.devicePixelRatio || 1);

  const w = Math.round(cssW * dpr);
  const h = Math.round(cssH * dpr);
  if (tissueCanvas.width !== w || tissueCanvas.height !== h) {
    tissueCanvas.width = w;
    tissueCanvas.height = h;
  }
  gl.resize(cssW, cssH, dpr);
}

const observer = new ResizeObserver(resize);
observer.observe(stage);
resize();

function toWorld(ev: PointerEvent): Vec2 {
  const rect = tissueCanvas.getBoundingClientRect();
  const x = ((ev.clientX - rect.left) / rect.width) * WORLD_W;
  const y = ((ev.clientY - rect.top) / rect.height) * WORLD_H;
  const p = worldPoint(camera, { x, y });
  return vec(Math.max(0, Math.min(world.phase === "cell" ? 2560 : WORLD_W, p.x)),
    Math.max(0, Math.min(world.phase === "cell" ? 1440 : WORLD_H, p.y)));
}

function swarmCentre(w: World): Vec2 {
  if (w.phase === "cell") return w.colony.pos;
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

stage.addEventListener("pointerdown", (ev) => {
  if ((ev.target as HTMLElement).closest("button")) return;
  if (world.status !== "running" || crossingTime > 0 || (world.phase === "cell" && world.colony.docked)) return;
  const start = swarmCentre(world);
  draft = [start, toWorld(ev)];
  try {
    stage.setPointerCapture(ev.pointerId);
  } catch {
    // Synthetic pointers have no capture target; the drag still works.
  }
});

stage.addEventListener("pointermove", (ev) => {
  if (!draft) return;
  const p = toWorld(ev);
  const tail = draft[draft.length - 1];
  if (dist(tail, p) < 6) return;
  draft.push(p);

});

const endStroke = (): void => {
  if (draft) world = setRoute(world, draft);
  draft = null;
};
stage.addEventListener("pointerup", endStroke);
stage.addEventListener("pointercancel", () => { draft = null; });

function restart(newHost: boolean): void {
  if (newHost) seed++;
  world = initialWorld(seed); acc = 0; draft = null; paused = false;
  camera = cameraTarget(world);
  crossingTime = 0;
  renderedPhase = world.phase;
}
document.getElementById("retry")!.addEventListener("click", () => restart(false));
document.getElementById("new-host")!.addEventListener("click", () => restart(true));
document.getElementById("pause")!.addEventListener("click", () => { paused = !paused; });
for (const product of ["virions", "decoys", "suppressor"] as const) {
  document.getElementById(`make-${product}`)!.addEventListener("click", () => { world = chooseProduct(world, product); });
}
document.getElementById("release")!.addEventListener("click", () => { world = releaseColony(world); draft = null; });

window.addEventListener("keydown", (ev) => {
  if (ev.key === "r" || ev.key === "R") {
    restart(ev.shiftKey);
  }
  if (ev.code === "Space" && !(ev.target instanceof HTMLButtonElement)) { ev.preventDefault(); paused = !paused; }
  if (ev.key === "Escape") draft = null;
});
document.addEventListener("visibilitychange", () => { if (document.hidden) paused = true; });

function blobsFor(w: World): Blob[] {
  const out: Blob[] = [];
  for (const v of w.virions) {
    if (!v.alive) continue;
    const entering = v.entering > 0;
    const r = entering ? 3.4 + (1 - v.entering / w.env.entryTime) * 4 : 3.4;
    out.push({
      ...screenPoint(camera, v.pos),
      r: r * camera.zoom,
      colour: v.decoy ? colours.amber : entering ? colours.mintHot : [1, 0.3, 0.26],
    });
  }
  return out;
}

function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  clock += dt;
  crossingTime = Math.max(0, crossingTime - dt);

  acc += paused || draft || crossingTime > 0 ? 0 : dt;
  let steps = 0;
  while (acc >= STEP_DT && steps < 5) {
    world = stepWorld(STEP_DT, world);
    acc -= STEP_DT;
    steps += 1;
  }
  if (steps === 5) acc = 0;
  if (world.phase !== renderedPhase) {
    renderedPhase = world.phase;
    crossing.width = tissueCanvas.width; crossing.height = tissueCanvas.height;
    const cross = crossing.getContext("2d")!;
    cross.drawImage(tissueCanvas, 0, 0); cross.drawImage(glCanvas, 0, 0);
    crossingTime = 1.1;
    camera = cameraTarget(world);
    acc = 0;
  }

  if (!draft && !paused) camera = followCamera(camera, cameraTarget(world), dt);
  paint();
  requestAnimationFrame(frame);
}

function paint(): void {
  const scale = tissueCanvas.width / WORLD_W;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = "#02070e"; ctx.fillRect(0, 0, WORLD_W, WORLD_H);
  ctx.save();
  ctx.scale(camera.zoom, camera.zoom); ctx.translate(-camera.x, -camera.y);
  if (world.phase === "cell") drawColony(ctx, world, clock);
  else { drawScene(ctx, world, clock); drawExit(ctx, world); }
  if (draft) drawLine(ctx, draft, "#fff0bb");
  ctx.restore();
  drawNavigation(ctx, world, camera);
  gl.draw(blobsFor(world));
  if (crossingTime > 0) {
    ctx.save(); ctx.globalAlpha = crossingTime / 1.1;
    const grow = 1 + (1 - crossingTime / 1.1) * .35;
    ctx.translate(WORLD_W * .4, WORLD_H * .43); ctx.scale(grow, grow);
    ctx.drawImage(crossing, -WORLD_W * .4, -WORLD_H * .43, WORLD_W, WORLD_H);
    ctx.restore();
  }
  hud.update(world, paused, !!draft);
}

requestAnimationFrame(frame);

// A small hook for tests and for grabbing a frame when the tab is not visible.
interface DebugHook {
  draw(): void;
  step(n: number): void;
  route(points: { x: number; y: number }[]): void;
  restart(seed: number): void;
  world(): World;
  clock(): number;
}

const hook: DebugHook = {
  draw(): void {
    paint();
  },
  step(n: number): void {
    for (let i = 0; i < n; i++) world = stepWorld(STEP_DT, world);
  },
  route(points): void {
    world = setRoute(world, points);
  },
  restart(s): void {
    seed = s;
    world = initialWorld(seed);
    camera = cameraTarget(world);
    acc = 0;
  },
  world: () => world,
  clock: () => clock,
};

(window as unknown as { __viraemia: DebugHook }).__viraemia = hook;
