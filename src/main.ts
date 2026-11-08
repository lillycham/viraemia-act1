// Wiring only: resize, pointer input, fixed-timestep stepping, and the two
// draw calls. The simulation and the renderers know nothing about each other.

import { dist, vec, type Vec2 } from "./sim/geom";
import { STEP_DT, setRoute, stepWorld, swarmCentre } from "./sim/step";
import { chooseProduct, enterCell, releaseColony } from "./sim/colony";
import { drawColony } from "./render/colony";
import type { World } from "./sim/types";
import { initialWorld } from "./sim/world";
import { MetaballLayer } from "./render/gl";
import { createHud } from "./render/hud";
import { drawScene, drawVignette } from "./render/tissue";
import { nearestCell } from "./sim/tissue";
import { wallDistance } from "./sim/interior";
import { cameraTarget, followCamera, worldPoint, drawNavigation, worldSize } from "./render/camera";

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
let userScale = 1;
/** Set by the debug hook: hold the camera still for a screenshot. */
let heldCamera = false;
let camera = cameraTarget(world, userScale);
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
  const size = worldSize(world);
  return vec(Math.max(0, Math.min(size.width, p.x)), Math.max(0, Math.min(size.height, p.y)));
}

function routeStart(w: World): Vec2 {
  return w.phase === "cell" ? w.colony.pos : swarmCentre(w);
}

// Wheel or trackpad pinch: look further along the maze before drawing.
stage.addEventListener("wheel", (ev) => {
  ev.preventDefault();
  userScale = Math.max(0.5, Math.min(1.5, userScale * Math.exp(-ev.deltaY * 0.0015)));
}, { passive: false });

stage.addEventListener("pointerdown", (ev) => {
  if ((ev.target as HTMLElement).closest("button")) return;
  if (world.status !== "running" || crossingTime > 0 || (world.phase === "cell" && world.colony.docked)) return;
  const start = routeStart(world);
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
  camera = cameraTarget(world, userScale);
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
    camera = cameraTarget(world, userScale);
    acc = 0;
  }

  if (!draft && !paused && !heldCamera) camera = followCamera(camera, cameraTarget(world, userScale), dt);
  paint();
  requestAnimationFrame(frame);
}

/** The stroke being drawn: red where it runs through a cell, where no virion can follow. */
function drawDraft(points: readonly Vec2[]): void {
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineWidth = 2 / camera.zoom + 0.6;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const mid = vec((a.x + b.x) / 2, (a.y + b.y) / 2);
    const wall = world.phase === "cell" && world.interior ? wallDistance(world.interior, mid, 12) < 8 : nearestCell(world.cells, mid).d < 4;
    ctx.strokeStyle = wall ? "#ff5a5a" : "#fff0bb";
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  ctx.restore();
}

function paint(): void {
  const scale = tissueCanvas.width / WORLD_W;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = "#02070e"; ctx.fillRect(0, 0, WORLD_W, WORLD_H);
  ctx.save();
  ctx.scale(camera.zoom, camera.zoom); ctx.translate(-camera.x, -camera.y);
  const view = { x: camera.x, y: camera.y, w: WORLD_W / camera.zoom, h: WORLD_H / camera.zoom };
  if (world.phase === "cell") drawColony(ctx, world, clock, view);
  else drawScene(ctx, world, clock, view);
  if (draft) drawDraft(draft);
  ctx.restore();
  drawVignette(ctx, WORLD_W, WORLD_H);
  drawNavigation(ctx, world, camera);
  // Every particle is drawn in 2D at this scale; the GL layer stays clear.
  gl.draw([]);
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
  look(x: number, y: number, zoom: number): void;
  /** Jump straight to escape with a brood, for checking that scene. */
  skipToEscape(): void;
  /** Jump straight into the cell. */
  skipToCell(): void;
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
    camera = cameraTarget(world, userScale);
    acc = 0;
  },
  world: () => world,
  clock: () => clock,
  skipToCell(): void {
    const host = world.cells.find(c => c.permissive)!;
    world = enterCell({ ...world, hostCell: host.id, cells: world.cells.map(c => c.id === host.id ? { ...c, infected: true } : c) });
    camera = cameraTarget(world, userScale);
  },
  skipToEscape(): void {
    const host = world.cells.find(c => c.permissive)!;
    let w: World = { ...enterCell(world), hostCell: host.id, cells: world.cells.map(c => c.id === host.id ? { ...c, infected: true } : c) };
    w = { ...w, colony: { ...w.colony, docked: true, virions: 8, decoys: 4 } };
    world = releaseColony(w);
  },
  look(x, y, zoom): void {
    heldCamera = zoom > 0;
    if (heldCamera) camera = { x: x - WORLD_W / zoom / 2, y: y - WORLD_H / zoom / 2, zoom };
  },
};

(window as unknown as { __viraemia: DebugHook }).__viraemia = hook;
