// The player's hands: the pointer and the keys. Input never steps the world;
// it only gives orders, which the simulation takes as pure functions.

import { dist, vec, type Vec2 } from "../sim/geom";
import { setRoute } from "../sim/step";
import { swarmCentre } from "../sim/virions";
import { guideLine, orderLine, piecesNear, routePieces, stopStanding, uncoat } from "../sim/colony";
import { factoryAt, openContacts, placePull, pullAt, removePull, selectFactory, sendVirions, setFactoryMode, setFactoryStream, setQuiet, startSurge, stopStream, type FactoryMode } from "../sim/spread";
import { VIEW_H, VIEW_W, worldPoint, worldSize } from "../render/camera";
import { canvas, familyPick, stage } from "./dom";
import { app, dropGesture, overFactory, restart, say, veiled } from "./state";

/** Where a pointer event is in the world, kept inside the map. */
function toWorld(ev: PointerEvent): Vec2 {
  const rect = canvas.getBoundingClientRect();
  const x = ((ev.clientX - rect.left) / rect.width) * VIEW_W;
  const y = ((ev.clientY - rect.top) / rect.height) * VIEW_H;
  const p = worldPoint(app.camera, { x, y });
  const size = worldSize(app.world);
  return vec(Math.max(0, Math.min(size.width, p.x)), Math.max(0, Math.min(size.height, p.y)));
}

/** Act 2: send the boxed virions to a point, or along a guiding stroke. */
function sendSelection(points: readonly Vec2[]): void {
  if (app.selection.length) app.world = sendVirions(app.world, app.selection, points);
}

export const surge = (): void => { app.world = startSurge(app.world); };
/** Stop the standing order: the factory's stream in act 2, the convoy route in the cell. */
export const stopOrder = (): void => {
  app.world = app.world.phase === "tissue" ? stopStream(app.world) : stopStanding(app.world);
};

/**
 * Act 2 with pulls: a press on a pull takes it away; inside a factory, it
 * switches the factory between lying low and working flat out; anywhere
 * else, it places a pull.
 */
function pressWithPulls(ev: PointerEvent, at: Vec2): void {
  const { world } = app;
  if (world.phase !== "tissue") return;
  const cell = factoryAt(world, at);
  const pull = pullAt(world, at, 70 / Math.max(0.3, app.camera.zoom * 1.6));
  if (pull >= 0) app.world = removePull(world, pull);
  else if (cell >= 0 && ev.button === 0) {
    const quiet = !world.spread.cells[cell].quiet;
    app.world = setQuiet(world, quiet, cell);
    say(world.cells[cell].c, quiet ? "lying low" : "waking", quiet ? "info" : "good");
  } else if (ev.button === 0) app.world = placePull(world, at);
}

/**
 * Act 2 as an RTS: drag a box anywhere outside a factory to pick virions,
 * then click (or right-click) where they should go, right up against a cell
 * if you like. A drag from the picked group guides them a particular way. A
 * press inside a factory is for the factory: a tap opens its panel, a drag
 * sets its standing stream.
 */
function pressAsRts(ev: PointerEvent, at: Vec2): void {
  if (ev.button === 2) { sendSelection([at]); return; }
  const cell = factoryAt(app.world, at);
  const picked = new Set(app.selection);
  if (cell >= 0) {
    app.world = selectFactory(app.world, cell);
    app.draftCell = cell;
    app.draft = [at];
  } else if (app.selection.length && app.world.virions.some((v) => picked.has(v.id) && dist(v.pos, at) < 50)) {
    app.draftIds = app.selection;
    app.draft = [at];
  } else {
    app.box = { a: at, b: at };
  }
}

/**
 * In the factory stage, a drag that starts at the factory lays a standing
 * line. A drag that starts on moving pieces sends those pieces another way.
 */
function pressInFactory(at: Vec2): boolean {
  if (dist(at, app.world.colony.pos) < 140) {
    app.draftLine = true;
  } else {
    const ids = piecesNear(app.world, at);
    if (ids.length === 0) return false;
    app.draftIds = ids;
  }
  app.draft = [at];
  return true;
}

function onPointerDown(ev: PointerEvent): void {
  const { world } = app;
  if ((ev.target as HTMLElement).closest("button")) return;
  if (world.status !== "running" || app.crossingTime > 0 || !familyPick.hidden) return;
  if (veiled()) return;
  const at = toWorld(ev);
  if (world.phase === "tissue") {
    if (app.control === "pull") { pressWithPulls(ev, at); return; }
    pressAsRts(ev, at);
    if (ev.button === 2) return;
  } else if (world.phase === "cell" && world.colony.docked) {
    if (!pressInFactory(at)) return;
  } else {
    // A route starts where you are: the genome, or the middle of the swarm.
    app.draft = [world.phase === "cell" ? world.colony.pos : swarmCentre(world), at];
  }
  try {
    stage.setPointerCapture(ev.pointerId);
  } catch {
    // Synthetic pointers have no capture target; the drag still works.
  }
}

function onPointerMove(ev: PointerEvent): void {
  const p = toWorld(ev);
  app.hover = p;
  if (app.box) { app.box.b = p; return; }
  if (!app.draft) return;
  if (dist(app.draft[app.draft.length - 1], p) >= 6) app.draft.push(p);
}

const strokeLength = (pts: readonly Vec2[]): number => pts.reduce((a, p, i) => (i ? a + dist(pts[i - 1], p) : 0), 0);

/** The gesture ends: a box picks virions, a stroke becomes an order. */
function onPointerUp(): void {
  const { world, box, draft, draftIds, draftCell } = app;
  if (box && world.phase === "tissue") {
    const { a, b } = box;
    if (dist(a, b) < 12 / app.camera.zoom) {
      // A click on open ground: the picked virions go there.
      sendSelection([a]);
    } else {
      const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
      app.selection = world.virions.filter((v) => v.alive && v.entering <= 0 &&
        v.pos.x >= x0 && v.pos.x <= x1 && v.pos.y >= y0 && v.pos.y <= y1).map((v) => v.id);
    }
  } else if (draft && world.phase === "tissue") {
    if (strokeLength(draft) > 40) {
      if (draftCell !== null) app.world = setFactoryStream(world, draftCell, draft);
      else if (draftIds) sendSelection(draft);
    }
  } else if (draft && app.draftLine) {
    // The stroke is a guide: the pieces find the gaps and corridors themselves.
    const line = strokeLength(draft) > 40 ? guideLine(world, draft) : null;
    if (line) app.world = orderLine(world, line.points, line.kind);
  } else if (draft && draftIds) app.world = routePieces(world, draftIds, draft);
  else if (draft) app.world = setRoute(world, draft);
  dropGesture();
}

/** Act 2 and the factory stage: arrows or WASD look around. */
const panDirs: Record<string, Vec2> = {
  ArrowLeft: vec(-1, 0), ArrowRight: vec(1, 0), ArrowUp: vec(0, -1), ArrowDown: vec(0, 1),
  a: vec(-1, 0), d: vec(1, 0), w: vec(0, -1), s: vec(0, 1),
};
const panKeys = new Set<string>();

/** Act 2 and the factory stage: move the view by the pan keys held. */
export function panView(dt: number): void {
  const { world } = app;
  if (world.phase !== "tissue" && !(world.phase === "cell" && world.colony.docked)) { app.pan = vec(0, 0); return; }
  for (const k of panKeys) {
    const d = panDirs[k];
    app.pan = vec(app.pan.x + d.x * dt * 900 / app.camera.zoom * 0.5, app.pan.y + d.y * dt * 900 / app.camera.zoom * 0.5);
  }
}

/** Act 2 with pulls: Z, X and C set what the factory under the pointer does with its work. */
const modeKeys: Record<string, FactoryMode> = { z: "release", x: "suppress", c: "contact" };

function setModeUnderPointer(mode: FactoryMode): void {
  const cell = overFactory();
  if (cell < 0 || app.world.phase !== "tissue") return;
  app.world = setFactoryMode(app.world, mode, cell);
  const none = mode === "contact" && app.world.phase === "tissue" && openContacts(app.world.spread, cell).length === 0;
  const word = mode === "release" ? "releasing" : mode === "suppress" ? "suppressing" : none ? "no cell in contact" : "spreading by contact";
  say(app.world.cells[cell].c, word, mode === "release" ? "good" : "info");
}

function onKeyDown(ev: KeyboardEvent, toggleFactory: () => void, toggleDebug: () => void): void {
  const { world } = app;
  const key = ev.key.toLowerCase();
  if (key === "r") restart(ev.shiftKey);
  if (ev.code === "Space" && !(ev.target instanceof HTMLButtonElement)) { ev.preventDefault(); app.paused = !app.paused; }
  if (ev.key === "Escape") { app.draft = null; app.box = null; app.selection = []; }
  if (key === "f" && ((world.phase === "cell" && world.colony.docked) || world.phase === "tissue")) toggleFactory();
  if (ev.key === "`") toggleDebug();
  // C centres the view, unless the pointer is on a factory: there it sets contact spread.
  if (key === "c" && overFactory() < 0) app.pan = vec(0, 0);
  const mode = world.phase === "tissue" && app.control === "pull" ? modeKeys[key] : undefined;
  if (mode) setModeUnderPointer(mode);
  else if (key === "x") stopOrder();
  if (key === "b" && !veiled()) surge();
  if (key === "u") app.world = uncoat(app.world);
  if (panDirs[ev.key]) panKeys.add(ev.key);
}

/** Listen to the pointer and the keys. The two toggles belong to panels that main owns. */
export function listen(toggleFactory: () => void, toggleDebug: () => void): void {
  // Wheel or trackpad pinch: look further along the maze before drawing.
  // Act 2 can pull right back, or lean in to watch a stream.
  stage.addEventListener("wheel", (ev) => {
    ev.preventDefault();
    const { world } = app;
    // The factory stage starts pulled right back, so it can lean in a long way.
    const most = world.phase === "tissue" ? 2.4 : world.phase === "cell" ? (world.colony.docked ? 4.5 : 2.4) : 1.4;
    app.userScale = Math.max(0.6, Math.min(most, app.userScale * Math.exp(-ev.deltaY * 0.0015)));
  }, { passive: false });
  stage.addEventListener("pointerdown", onPointerDown);
  stage.addEventListener("pointermove", onPointerMove);
  stage.addEventListener("pointerup", onPointerUp);
  stage.addEventListener("pointerleave", () => { app.hover = null; });
  stage.addEventListener("pointercancel", dropGesture);
  // Right-click sends the picked virions, so the menu stays out of the way in act 2.
  stage.addEventListener("contextmenu", (ev) => { if (app.world.phase === "tissue") ev.preventDefault(); });

  window.addEventListener("keydown", (ev) => onKeyDown(ev, toggleFactory, toggleDebug));
  window.addEventListener("keyup", (ev) => { panKeys.delete(ev.key); });
  window.addEventListener("blur", () => panKeys.clear());
  document.addEventListener("visibilitychange", () => { if (document.hidden) app.paused = true; });
}
