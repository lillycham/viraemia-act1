// Wiring only: resize, pointer input, fixed-timestep stepping, and the two
// draw calls. The simulation and the renderers know nothing about each other.

import { dist, vec, type Vec2 } from "./sim/geom";
import { STEP_DT, setRoute, stepWorld, swarmCentre } from "./sim/step";
import { budToAirway, chooseProduct, enterCell, piecesNear, releaseColony, routePieces, setColonyQuiet, stopStanding } from "./sim/colony";
import { drawColony } from "./render/colony";
import type { Family, World } from "./sim/types";
import { initialWorld } from "./sim/world";
import { MetaballLayer } from "./render/gl";
import { createHud } from "./render/hud";
import { drawScene, drawVignette } from "./render/tissue";
import { nearestCell } from "./sim/tissue";
import { wallDistance } from "./sim/interior";
import { chooseCellProduct, factoryAt, selectFactory, sendVirions, setFactoryStream, placePull, pullAt, removePull, setControl, startSurge, setQuiet, stopStream, setFactoryMode, openContacts, type Control } from "./sim/spread";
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
/** How act 2 is steered: pulls (the default to try) or RTS. Remembered between visits. */
let control: Control = (() => {
  try { return localStorage.getItem("viraemia.control") === "rts" ? "rts" : "pull"; } catch { return "pull"; }
})();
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
/** Pieces picked up by the drag in progress (factory stage only), or virions in act 2. */
let draftIds: number[] | null = null;
/** Act 2: the factory whose stream the drag in progress redraws. */
let draftCell: number | null = null;
/** Act 2: the virions you have boxed, and the box being dragged out. */
let selection: number[] = [];
let box: { a: Vec2; b: Vec2 } | null = null;
/** Act 2: send the boxed virions to a point, or along a guiding stroke. */
const sendSelection = (points: readonly Vec2[]): void => {
  if (selection.length) world = sendVirions(world, selection, points);
};
/** Act 2: how far the player has panned from the front, and the pan keys held. */
let pan = vec(0, 0);
const panKeys = new Set<string>();
let paused = false;
/** Act 2: pause is for stepping away, not for planning. It hides the tissue and takes no orders. */
const veiled = (): boolean => paused && world.phase === "tissue" && world.status === "running" && !heldCamera;
/** Where the pointer is in the world: keys act on the factory under it. */
let hover: Vec2 | null = null;
/** Act 2 with pulls: the factory under the pointer, or -1. Keys act on it. */
const overFactory = (): number =>
  world.phase === "tissue" && control === "pull" && hover && !veiled() && world.status === "running" ? factoryAt(world, hover) : -1;
/** A short floating word at a place in the tissue. */
const say = (pos: Vec2, text: string, kind: "good" | "info"): void => {
  world = { ...world, effects: [...world.effects, { pos, text, life: 1.2, maxLife: 1.2, kind }] };
};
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
  // Act 2 can pull right back, or lean in to watch a stream.
  userScale = Math.max(0.6, Math.min(world.phase === "tissue" ? 2.4 : 1.4, userScale * Math.exp(-ev.deltaY * 0.0015)));
}, { passive: false });

stage.addEventListener("pointerdown", (ev) => {
  if ((ev.target as HTMLElement).closest("button")) return;
  if (world.status !== "running" || crossingTime > 0 || !familyPick.hidden) return;
  if (veiled()) return;
  if (world.phase === "tissue") {
    // Like an RTS: drag a box anywhere outside a factory to pick virions,
    // then click (or right-click) where they should go, right up against a
    // cell if you like. A drag from the picked group guides them a particular
    // way. A press inside a factory is for the factory: a tap opens its
    // panel, a drag sets its standing stream.
    const at = toWorld(ev);
    if (control === "pull") {
      // Pull mode: a press inside a factory changes its pace; on a pull, takes
      // it away; anywhere else, places one there.
      const cell = factoryAt(world, at);
      const pull = pullAt(world, at, 70 / Math.max(0.3, camera.zoom * 1.6));
      if (pull >= 0) world = removePull(world, pull);
      else if (cell >= 0 && ev.button === 0) {
        // One click switches a factory between lying low and working flat out.
        const quiet = !world.spread!.cells[cell].quiet;
        world = setQuiet(world, quiet, cell);
        say(world.cells[cell].c, quiet ? "lying low" : "waking", quiet ? "info" : "good");
      }
      else if (ev.button === 0) world = placePull(world, at);
      return;
    }
    if (ev.button === 2) { sendSelection([at]); return; }
    const cell = factoryAt(world, at);
    const picked = new Set(selection);
    if (cell >= 0) {
      world = selectFactory(world, cell);
      draftCell = cell;
      draft = [at];
    } else if (selection.length && world.virions.some((v) => picked.has(v.id) && dist(v.pos, at) < 50)) {
      draftIds = selection;
      draft = [at];
    } else {
      box = { a: at, b: at };
    }
  } else if (world.phase === "cell" && world.colony.docked) {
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
  if (box) { box.b = toWorld(ev); return; }
  if (!draft) return;
  const p = toWorld(ev);
  const tail = draft[draft.length - 1];
  if (dist(tail, p) < 6) return;
  draft.push(p);

});

const strokeLength = (pts: readonly Vec2[]): number => pts.reduce((a, p, i) => (i ? a + dist(pts[i - 1], p) : 0), 0);
const endStroke = (): void => {
  if (box && world.phase === "tissue") {
    const { a, b } = box;
    if (dist(a, b) < 12 / camera.zoom) {
      // A click on open ground: the picked virions go there.
      sendSelection([a]);
    } else {
      const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
      selection = world.virions.filter((v) => v.alive && v.entering <= 0 &&
        v.pos.x >= x0 && v.pos.x <= x1 && v.pos.y >= y0 && v.pos.y <= y1).map((v) => v.id);
    }
  } else if (draft && world.phase === "tissue") {
    if (strokeLength(draft) > 40) {
      if (draftCell !== null) world = setFactoryStream(world, draftCell, draft);
      else if (draftIds) sendSelection(draft);
    }
  } else if (draft && draftIds) world = routePieces(world, draftIds, draft);
  else if (draft) world = setRoute(world, draft);
  draft = null;
  draftIds = null;
  draftCell = null;
  box = null;
};
stage.addEventListener("pointerup", endStroke);
stage.addEventListener("pointermove", (ev) => { hover = toWorld(ev); });
stage.addEventListener("pointerleave", () => { hover = null; });
stage.addEventListener("pointercancel", () => { draft = null; draftIds = null; draftCell = null; box = null; });
// Right-click sends the picked virions, so the menu stays out of the way in act 2.
stage.addEventListener("contextmenu", (ev) => { if (world.phase === "tissue") ev.preventDefault(); });

function restart(newHost: boolean): void {
  stageStart = clock;
  if (newHost) seed++;
  world = initialWorld(seed, family); acc = 0; draft = null; paused = false;
  selection = []; box = null;
  pan = vec(0, 0);
  userScale = Math.min(userScale, 1.4);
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
  debugPanel.querySelector("#debug-family")!.textContent = family.toUpperCase();
  restart(false);
});
document.getElementById("family")!.addEventListener("click", showFamilyPick);
const controlButton = document.getElementById("control")!;
const showControl = (): void => { controlButton.textContent = control === "pull" ? "Controls: pulls" : "Controls: RTS"; };
showControl();
controlButton.addEventListener("click", () => {
  control = control === "pull" ? "rts" : "pull";
  try { localStorage.setItem("viraemia.control", control); } catch { /* storage is optional */ }
  showControl();
  selection = []; box = null; draft = null;
});
if (!readFamily()) showFamilyPick();
document.getElementById("new-host")!.addEventListener("click", () => restart(true));
document.getElementById("pause")!.addEventListener("click", () => { paused = !paused; });
for (const product of ["virions", "decoys", "suppressor"] as const) {
  document.getElementById(`make-${product}`)!.addEventListener("click", () => {
    world = world.phase === "tissue" ? chooseCellProduct(world, product) : chooseProduct(world, product);
  });
}
// The factory panel can fold away, so the factory itself stays in view.
const factoryPanel = document.getElementById("factory")!;
const toggleFactory = (): void => {
  const folded = factoryPanel.classList.toggle("collapsed");
  document.getElementById("factory-toggle")!.textContent = folded ? "Show ▴" : "Hide ▾";
};
document.getElementById("factory-toggle")!.addEventListener("click", toggleFactory);
document.getElementById("lie-low")!.addEventListener("click", () => {
  if (world.phase === "cell") { world = setColonyQuiet(world, !world.colony.quiet); return; }
  const sp = world.spread;
  if (world.phase === "tissue" && sp && sp.selected >= 0) world = setQuiet(world, !sp.cells[sp.selected].quiet);
});
const surge = (): void => { world = startSurge(world); };
document.getElementById("surge")!.addEventListener("click", surge);
const stopOrder = (): void => { world = world.phase === "tissue" ? stopStream(world) : stopStanding(world); };
document.getElementById("stop-order")!.addEventListener("click", stopOrder);
document.getElementById("release")!.addEventListener("click", () => { world = releaseColony(world); draft = null; });

window.addEventListener("keydown", (ev) => {
  if (ev.key === "r" || ev.key === "R") {
    restart(ev.shiftKey);
  }
  if (ev.code === "Space" && !(ev.target instanceof HTMLButtonElement)) { ev.preventDefault(); paused = !paused; }
  if (ev.key === "Escape") { draft = null; box = null; selection = []; }
  if ((ev.key === "f" || ev.key === "F") && ((world.phase === "cell" && world.colony.docked) || world.phase === "tissue")) toggleFactory();
  // Act 2 with pulls: Z and X set what the factory under the pointer makes.
  const key = ev.key.toLowerCase();
  const pulls = world.phase === "tissue" && control === "pull";
  if (pulls && (key === "z" || key === "x" || key === "c")) {
    const cell = overFactory();
    if (cell >= 0) {
      world = setFactoryMode(world, key === "z" ? "release" : key === "x" ? "suppress" : "contact", cell);
      const none = key === "c" && openContacts(world.spread!, cell).length === 0;
      say(world.cells[cell].c, key === "z" ? "releasing" : key === "x" ? "suppressing" : none ? "no cell in contact" : "spreading by contact",
        key === "z" ? "good" : "info");
    }
  } else if (key === "x") stopOrder();
  if (key === "b" && !veiled()) surge();
  if (panDirs[ev.key]) panKeys.add(ev.key);
});
window.addEventListener("keyup", (ev) => { panKeys.delete(ev.key); });
window.addEventListener("blur", () => panKeys.clear());
/** Act 2: arrows or WASD look around the tissue; C centres on the front again. */
const panDirs: Record<string, Vec2> = {
  ArrowLeft: vec(-1, 0), ArrowRight: vec(1, 0), ArrowUp: vec(0, -1), ArrowDown: vec(0, 1),
  a: vec(-1, 0), d: vec(1, 0), w: vec(0, -1), s: vec(0, 1),
};
// C centres the view, unless the pointer is on a factory: there it sets contact spread.
window.addEventListener("keydown", (ev) => { if ((ev.key === "c" || ev.key === "C") && overFactory() < 0) pan = vec(0, 0); });
document.addEventListener("visibilitychange", () => { if (document.hidden) paused = true; });

/* ------------------------------------------------------------ debug */

// Jump to a stage on the current host, for testing. Always starts from a fresh
// world for this seed, so a jump never inherits half-finished state.
type Jump = "cell" | "factory" | "tissue" | "escape";
function debugJump(to: Jump): void {
  const fresh = initialWorld(seed, family);
  const host = fresh.cells.find((c) => c.permissive)!;
  let w: World = enterCell({ ...fresh, hostCell: host.id, started: true,
    cells: fresh.cells.map((c) => (c.id === host.id ? { ...c, infected: true } : c)) });
  if (to !== "cell") {
    const site = w.interior!.sites[0];
    w = { ...w, colony: { ...w.colony, docked: true, pos: site, elapsed: 0, progress: 0 } };
  }
  if (to === "tissue") w = releaseColony({ ...w, colony: { ...w.colony, virions: 8, decoys: 3 } });
  if (to === "escape") w = budToAirway({ ...w, colony: { ...w.colony, virions: 8, decoys: 4 } });
  world = w;
  draft = null;
  draftIds = null;
  heldCamera = false;
  acc = 0;
  selection = [];
  box = null;
  userScale = 1;
  pan = vec(0, 0);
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
  <button data-go="tissue">Skip to act 2</button>
  <button data-go="escape">Skip to escape</button>
  <button data-go="antibodies">Antibodies arrive</button>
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
    if (world.phase === "cell") debugJump(world.colony.docked ? "factory" : "cell");
    else if (world.phase === "tissue") debugJump("tissue"); else restart(false);
  } else if (go === "brood") debugBrood();
  else if (go === "antibodies") { if (world.spread) world = { ...world, spread: { ...world.spread, antibodies: 99.9 } }; }
  else if (go === "cell" || go === "factory" || go === "tissue" || go === "escape") debugJump(go);
});
window.addEventListener("keydown", (ev) => {
  if (ev.key === "`") debugPanel.hidden = !debugPanel.hidden;
});

function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  clock += dt;
  crossingTime = Math.max(0, crossingTime - dt);

  acc += paused || draft || box || crossingTime > 0 || !familyPick.hidden ? 0 : dt;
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
    // Each stage starts at its own zoom, centred on the action.
    userScale = 1;
    pan = vec(0, 0);
    crossing.width = tissueCanvas.width; crossing.height = tissueCanvas.height;
    const cross = crossing.getContext("2d")!;
    cross.drawImage(tissueCanvas, 0, 0); cross.drawImage(glCanvas, 0, 0);
    crossingTime = 1.1;
    camera = cameraTarget(world, userScale);
    acc = 0;
  }

  if (world.spread && world.spread.control !== control) world = setControl(world, control);
  if (selection.length) {
    const live = new Set(world.virions.filter((v) => v.alive && v.entering <= 0).map((v) => v.id));
    selection = world.phase === "tissue" ? selection.filter((id) => live.has(id)) : [];
  }
  if (world.phase === "tissue") {
    for (const k of panKeys) {
      const d = panDirs[k];
      pan = vec(pan.x + d.x * dt * 900 / camera.zoom * 0.5, pan.y + d.y * dt * 900 / camera.zoom * 0.5);
    }
  } else pan = vec(0, 0);
  if (!draft && !paused && !heldCamera) camera = followCamera(camera, cameraTarget(world, userScale, pan), dt);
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
    // In act 2 the stroke only guides: the virions find the corridors themselves.
    const wall = world.phase === "tissue" ? false : world.phase === "cell" && world.interior ? wallDistance(world.interior, mid, 12) < 8 : nearestCell(world.cells, mid).d < 4;
    ctx.strokeStyle = wall ? "#ff5a5a" : "#fff0bb";
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  ctx.restore();
}

/** Act 2: a ring on each picked virion, and the box being dragged out. */
function drawPicking(): void {
  ctx.save();
  const picked = new Set(selection);
  ctx.strokeStyle = "rgba(255,240,170,0.95)";
  ctx.lineWidth = 2 / camera.zoom;
  for (const v of world.virions) {
    if (!picked.has(v.id)) continue;
    ctx.beginPath();
    ctx.arc(v.pos.x, v.pos.y, 16, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (box) {
    const x = Math.min(box.a.x, box.b.x), y = Math.min(box.a.y, box.b.y);
    ctx.fillStyle = "rgba(255,240,170,0.08)";
    ctx.fillRect(x, y, Math.abs(box.b.x - box.a.x), Math.abs(box.b.y - box.a.y));
    ctx.setLineDash([8 / camera.zoom, 6 / camera.zoom]);
    ctx.strokeRect(x, y, Math.abs(box.b.x - box.a.x), Math.abs(box.b.y - box.a.y));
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
  if (world.phase === "tissue") drawPicking();
  if (draft) drawDraft(draft);
  ctx.restore();
  drawVignette(ctx, WORLD_W, WORLD_H);
  drawNavigation(ctx, world, camera);
  if (veiled()) {
    ctx.fillStyle = "#02070e"; ctx.fillRect(0, 0, WORLD_W, WORLD_H);
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillStyle = "rgba(200,216,226,0.9)"; ctx.font = "600 30px ui-monospace, Menlo, monospace";
    ctx.fillText("PAUSED", WORLD_W / 2, WORLD_H / 2 - 16);
    ctx.fillStyle = "rgba(200,216,226,0.55)"; ctx.font = "15px ui-monospace, Menlo, monospace";
    ctx.fillText("The tissue is hidden while time stands still. Space resumes.", WORLD_W / 2, WORLD_H / 2 + 20);
  }
  // Every particle is drawn in 2D at this scale; the GL layer stays clear.
  gl.draw([]);
  if (crossingTime > 0) {
    ctx.save(); ctx.globalAlpha = crossingTime / 1.1;
    const grow = 1 + (1 - crossingTime / 1.1) * .35;
    ctx.translate(WORLD_W * .4, WORLD_H * .43); ctx.scale(grow, grow);
    ctx.drawImage(crossing, -WORLD_W * .4, -WORLD_H * .43, WORLD_W, WORLD_H);
    ctx.restore();
  }
  hud.update(world, paused, !!draft || !!box, clock - stageStart);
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
  /** Jump straight to act 2 with a brood. */
  skipToTissue(): void;
  /** Switch family and restart this host. */
  setFamily(f: Family): void;
  /** Where a world point is on screen, in client pixels: for scripted pointer tests. */
  toClient(x: number, y: number): { x: number; y: number };
  /** The virions picked by the last box. */
  selection(): number[];
  /** Switch how act 2 is steered. */
  setControl(c: Control): void;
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
  skipToTissue: () => debugJump("tissue"),
  toClient(x, y) {
    const rect = tissueCanvas.getBoundingClientRect();
    const p = { x: (x - camera.x) * camera.zoom, y: (y - camera.y) * camera.zoom };
    return { x: rect.left + p.x / WORLD_W * rect.width, y: rect.top + p.y / WORLD_H * rect.height };
  },
  selection: () => selection.slice(),
  setControl(c): void {
    control = c;
    showControl();
    if (world.spread) world = setControl(world, c);
  },
  setFamily(f): void {
    family = f;
    familyPick.hidden = true;
    debugPanel.querySelector("#debug-family")!.textContent = family.toUpperCase();
    restart(false);
  },
  skipToEscape: () => debugJump("escape"),
  look(x, y, zoom): void {
    heldCamera = zoom > 0;
    if (heldCamera) camera = { x: x - WORLD_W / zoom / 2, y: y - WORLD_H / zoom / 2, zoom };
  },
};

(window as unknown as { __viraemia: DebugHook }).__viraemia = hook;
