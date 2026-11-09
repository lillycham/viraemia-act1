// Wiring only: resize, pointer input, fixed-timestep stepping, and the two
// draw calls. The simulation and the renderers know nothing about each other.

import { dist, vec, type Vec2 } from "./sim/geom";
import { STEP_DT, setRoute, stepWorld, swarmCentre } from "./sim/step";
import { chooseProduct, enterCell, piecesNear, releaseColony, routePieces, stopStanding } from "./sim/colony";
import { drawColony } from "./render/colony";
import type { Family, World } from "./sim/types";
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
// The family is the player's pick, remembered between visits when storage allows.
const readFamily = (): Family | null => {
  try {
    const f = localStorage.getItem("viraemia.family");
    return f === "rna" || f === "dna" ? f : null;
  } catch { return null; }
};
let family: Family = readFamily() ?? "rna";
let world: World = initialWorld(seed, family);
let userScale = 1;
/** Set by the debug hook: hold the camera still for a screenshot. */
let heldCamera = false;
let camera = cameraTarget(world, userScale);
const crossing = document.createElement("canvas");
let crossingTime = 0;
let renderedPhase = world.phase;
let clock = 0;
/** When the current stage began, on the render clock: the condition card shows for a moment. */
let stageStart = 0;
let acc = 0;
let last = performance.now();
let draft: Vec2[] | null = null;
/** Pieces picked up by the drag in progress (factory stage only). */
let draftIds: number[] | null = null;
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
  userScale = Math.max(0.6, Math.min(1.4, userScale * Math.exp(-ev.deltaY * 0.0015)));
}, { passive: false });

stage.addEventListener("pointerdown", (ev) => {
  if ((ev.target as HTMLElement).closest("button")) return;
  if (world.status !== "running" || crossingTime > 0 || !familyPick.hidden) return;
  if (world.phase === "cell" && world.colony.docked) {
    // In the factory, a drag starts on the pieces you want to send: those
    // under the pointer, or everything waiting at the factory.
    const at = toWorld(ev);
    // At the factory, a drag takes everything waiting there; elsewhere, what is under the pointer.
    let ids = dist(at, world.colony.pos) < 140
      ? world.colony.pieces.filter((p) => p.route.length === 0).map((p) => p.id)
      : [];
    if (ids.length === 0) ids = piecesNear(world, at);
    if (ids.length === 0) return;
    draftIds = ids;
    draft = [at];
  } else {
    draft = [routeStart(world), toWorld(ev)];
  }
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
  if (draft && draftIds) world = routePieces(world, draftIds, draft);
  else if (draft) world = setRoute(world, draft);
  draft = null;
  draftIds = null;
};
stage.addEventListener("pointerup", endStroke);
stage.addEventListener("pointercancel", () => { draft = null; draftIds = null; });

function restart(newHost: boolean): void {
  stageStart = clock;
  if (newHost) seed++;
  world = initialWorld(seed, family); acc = 0; draft = null; paused = false;
  camera = cameraTarget(world, userScale);
  crossingTime = 0;
  renderedPhase = world.phase;
}
document.getElementById("retry")!.addEventListener("click", () => restart(false));

// Pick a family: shown on the first visit and from the Family button. The
// host waits while you choose.
const familyPick = document.getElementById("family-pick")!;
const showFamilyPick = (): void => { familyPick.hidden = false; };
familyPick.addEventListener("click", (ev) => {
  const f = (ev.target as HTMLElement).closest("button")?.dataset.family;
  if (f !== "rna" && f !== "dna") return;
  family = f;
  try { localStorage.setItem("viraemia.family", f); } catch { /* storage is optional */ }
  familyPick.hidden = true;
  restart(false);
});
document.getElementById("family")!.addEventListener("click", showFamilyPick);
if (!readFamily()) showFamilyPick();
document.getElementById("new-host")!.addEventListener("click", () => restart(true));
document.getElementById("pause")!.addEventListener("click", () => { paused = !paused; });
for (const product of ["virions", "decoys", "suppressor"] as const) {
  document.getElementById(`make-${product}`)!.addEventListener("click", () => { world = chooseProduct(world, product); });
}
// The factory panel can fold away, so the factory itself stays in view.
const factoryPanel = document.getElementById("factory")!;
const toggleFactory = (): void => {
  const folded = factoryPanel.classList.toggle("collapsed");
  document.getElementById("factory-toggle")!.textContent = folded ? "Show ▴" : "Hide ▾";
};
document.getElementById("factory-toggle")!.addEventListener("click", toggleFactory);
document.getElementById("stop-order")!.addEventListener("click", () => { world = stopStanding(world); });
document.getElementById("release")!.addEventListener("click", () => { world = releaseColony(world); draft = null; });

window.addEventListener("keydown", (ev) => {
  if (ev.key === "r" || ev.key === "R") {
    restart(ev.shiftKey);
  }
  if (ev.code === "Space" && !(ev.target instanceof HTMLButtonElement)) { ev.preventDefault(); paused = !paused; }
  if (ev.key === "Escape") draft = null;
  if ((ev.key === "f" || ev.key === "F") && world.phase === "cell" && world.colony.docked) toggleFactory();
  if (ev.key === "x" || ev.key === "X") world = stopStanding(world);
});
document.addEventListener("visibilitychange", () => { if (document.hidden) paused = true; });

/* ------------------------------------------------------------ debug */

// Jump to a stage on the current host, for testing. Always starts from a fresh
// world for this seed, so a jump never inherits half-finished state.
type Jump = "cell" | "factory" | "escape";
function debugJump(to: Jump): void {
  const fresh = initialWorld(seed, family);
  const host = fresh.cells.find((c) => c.permissive)!;
  let w: World = enterCell({ ...fresh, hostCell: host.id, started: true,
    cells: fresh.cells.map((c) => (c.id === host.id ? { ...c, infected: true } : c)) });
  if (to !== "cell") {
    const site = w.interior!.sites[0];
    w = { ...w, colony: { ...w.colony, docked: true, pos: site, elapsed: 0, progress: 0 } };
  }
  if (to === "escape") w = releaseColony({ ...w, colony: { ...w.colony, virions: 8, decoys: 4 } });
  world = w;
  draft = null;
  draftIds = null;
  heldCamera = false;
  acc = 0;
  camera = cameraTarget(world, userScale);
  renderedPhase = world.phase;
  crossingTime = 0;
  stageStart = clock;
}
function debugBrood(): void {
  if (world.phase !== "cell" || !world.colony.docked) debugJump("factory");
  world = { ...world, colony: { ...world.colony, virions: world.colony.virions + 6 } };
}

// A small panel: press ` (backtick) to show or hide it, or open with ?debug.
const debugPanel = document.createElement("div");
debugPanel.id = "debug";
debugPanel.innerHTML = `<b>DEBUG</b>
  <button data-go="family">Family: <span id="debug-family"></span></button>
  <button data-go="cell">Skip to cell</button>
  <button data-go="factory">Skip to factory</button>
  <button data-go="brood">+6 offspring budded</button>
  <button data-go="escape">Skip to escape</button>
  <small>\` hides this</small>`;
debugPanel.hidden = !new URLSearchParams(location.search).has("debug");
debugPanel.querySelector("#debug-family")!.textContent = family.toUpperCase();
document.getElementById("hud")!.appendChild(debugPanel);
debugPanel.addEventListener("click", (ev) => {
  const go = (ev.target as HTMLElement).closest("button")?.dataset.go;
  if (go === "family") {
    family = family === "rna" ? "dna" : "rna";
    try { localStorage.setItem("viraemia.family", family); } catch { /* storage is optional */ }
    debugPanel.querySelector("#debug-family")!.textContent = family.toUpperCase();
    if (world.phase === "cell") debugJump(world.colony.docked ? "factory" : "cell"); else restart(false);
  } else if (go === "brood") debugBrood();
  else if (go === "cell" || go === "factory" || go === "escape") debugJump(go);
});
window.addEventListener("keydown", (ev) => {
  if (ev.key === "`") debugPanel.hidden = !debugPanel.hidden;
});

function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  clock += dt;
  crossingTime = Math.max(0, crossingTime - dt);

  acc += paused || draft || crossingTime > 0 || !familyPick.hidden ? 0 : dt;
  let steps = 0;
  while (acc >= STEP_DT && steps < 5) {
    world = stepWorld(STEP_DT, world);
    acc -= STEP_DT;
    steps += 1;
  }
  if (steps === 5) acc = 0;
  if (world.phase !== renderedPhase) {
    renderedPhase = world.phase;
    stageStart = clock;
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
  hud.update(world, paused, !!draft, clock - stageStart);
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
  /** Switch family and restart this host. */
  setFamily(f: Family): void;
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
    world = initialWorld(seed, family);
    camera = cameraTarget(world, userScale);
    acc = 0;
  },
  world: () => world,
  clock: () => clock,
  skipToCell: () => debugJump("cell"),
  setFamily(f): void { family = f; familyPick.hidden = true; restart(false); },
  skipToEscape: () => debugJump("escape"),
  look(x, y, zoom): void {
    heldCamera = zoom > 0;
    if (heldCamera) camera = { x: x - WORLD_W / zoom / 2, y: y - WORLD_H / zoom / 2, zoom };
  },
};

(window as unknown as { __viraemia: DebugHook }).__viraemia = hook;
