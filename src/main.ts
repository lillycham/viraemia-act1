// Wiring only: resize, pointer input, fixed-timestep stepping, and the two
// draw calls. The simulation and the renderers know nothing about each other.

import { dist, vec, type Vec2 } from "./sim/geom";
import { STEP_DT, extendRoute, setRoute, stepWorld } from "./sim/step";
import type { World } from "./sim/types";
import { initialWorld } from "./sim/world";
import { MetaballLayer, type Blob } from "./render/gl";
import { createHud } from "./render/hud";
import { colours } from "./render/palette";
import { drawScene } from "./render/tissue";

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
let clock = 0;
let acc = 0;
let last = performance.now();
let draft: Vec2[] | null = null;
let draftLive = false;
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
  return vec(
    Math.max(0, Math.min(WORLD_W, x)),
    Math.max(0, Math.min(WORLD_H, y)),
  );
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

stage.addEventListener("pointerdown", (ev) => {
  if (world.status !== "running") return;
  const start = swarmCentre(world);
  draft = [start, toWorld(ev)];
  draftLive = false;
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

  // Ignore a tiny twitch: the run starts on a real drag.
  let length = 0;
  for (let i = 1; i < draft.length; i++) length += dist(draft[i - 1], draft[i]);

  if (!draftLive && length > 18) {
    draftLive = true;
    world = setRoute(world, draft);
  } else if (draftLive) {
    world = extendRoute(world, draft);
  }
});

const endStroke = (): void => {
  draft = null;
  draftLive = false;
};
stage.addEventListener("pointerup", endStroke);
stage.addEventListener("pointercancel", endStroke);

window.addEventListener("keydown", (ev) => {
  if (ev.key === "r" || ev.key === "R") {
    seed += 1;
    world = initialWorld(seed);
    acc = 0;
    draft = null;
    draftLive = false;
  }
});

function blobsFor(w: World): Blob[] {
  const out: Blob[] = [];
  for (const v of w.virions) {
    if (!v.alive) continue;
    const entering = v.entering > 0;
    const r = entering ? 4.2 + (1 - v.entering / w.env.entryTime) * 4 : 4.2;
    out.push({
      x: v.pos.x,
      y: v.pos.y,
      r,
      colour: entering ? colours.mintHot : colours.mint,
    });
  }
  for (const m of w.macrophages) {
    out.push({
      x: m.pos.x,
      y: m.pos.y,
      r: w.env.macroRadius + Math.sin(clock * 3 + m.phase) * 1.4,
      colour: colours.amber,
    });
  }
  return out;
}

function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  clock += dt;

  acc += dt;
  let steps = 0;
  while (acc >= STEP_DT && steps < 5) {
    world = stepWorld(STEP_DT, world);
    acc -= STEP_DT;
    steps += 1;
  }
  if (steps === 5) acc = 0;

  const scale = tissueCanvas.width / WORLD_W;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  drawScene(ctx, world, clock);
  gl.draw(blobsFor(world));
  hud.update(world);

  requestAnimationFrame(frame);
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
    const scale = tissueCanvas.width / WORLD_W;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    drawScene(ctx, world, clock);
    gl.draw(blobsFor(world));
    hud.update(world);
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
    acc = 0;
  },
  world: () => world,
  clock: () => clock,
};

(window as unknown as { __viraemia: DebugHook }).__viraemia = hook;
