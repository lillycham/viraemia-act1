// Wiring only: the page's buttons, the fixed-timestep loop, and one paint a
// frame. The simulation and the renderers know nothing about each other, and
// neither knows about the page.

import { vec } from "./sim/geom";
import { STEP_DT, stepWorld } from "./sim/step";
import { chooseProduct, releaseColony, setColonyQuiet, uncoat } from "./sim/colony";
import { chooseCellProduct, setControl, setQuiet } from "./sim/spread";
import type { Family } from "./sim/types";
import { cameraTarget, followCamera } from "./render/camera";
import { createHud } from "./render/hud";
import { $, canvas, familyPick, stage } from "./app/dom";
import { createDebug } from "./app/debug";
import { listen, panView, stopOrder, surge } from "./app/input";
import { CROSSING, holdFrame, paint } from "./app/paint";
import { saveControl, saveFamily, savedFamily } from "./app/prefs";
import { app, restart } from "./app/state";

const hud = createHud();
const repaint = (): void => paint(hud);

/* ------------------------------------------------------------ the canvas */

function resize(): void {
  const rect = stage.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.round(Math.max(1, rect.width) * dpr);
  const h = Math.round(Math.max(1, rect.height) * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
}
new ResizeObserver(resize).observe(stage);
resize();

/* ------------------------------------------------------------ the buttons */

// Pick a family: shown on the first visit and from the Family button. The
// host waits while you choose.
const pickFamily = (f: Family): void => {
  app.family = f;
  saveFamily(f);
  debug.showFamily();
};
familyPick.addEventListener("click", (ev) => {
  const f = (ev.target as HTMLElement).closest("button")?.dataset.family;
  if (f !== "rna" && f !== "dna") return;
  pickFamily(f);
  familyPick.hidden = true;
  restart(false);
});
$("family").addEventListener("click", () => { familyPick.hidden = false; });
if (!savedFamily()) familyPick.hidden = false;

const controlButton = $("control");
const showControl = (): void => { controlButton.textContent = app.control === "pull" ? "Controls: pulls" : "Controls: RTS"; };
showControl();
controlButton.addEventListener("click", () => {
  app.control = app.control === "pull" ? "rts" : "pull";
  saveControl(app.control);
  showControl();
  app.selection = [];
  app.box = null;
  app.draft = null;
});

$("retry").addEventListener("click", () => restart(false));
$("new-host").addEventListener("click", () => restart(true));
$("pause").addEventListener("click", () => { app.paused = !app.paused; });
$("surge").addEventListener("click", surge);
$("uncoat").addEventListener("click", () => { app.world = uncoat(app.world); });
$("stop-order").addEventListener("click", stopOrder);
$("release").addEventListener("click", () => { app.world = releaseColony(app.world); app.draft = null; });

for (const product of ["virions", "decoys", "suppressor"] as const) {
  $(`make-${product}`).addEventListener("click", () => {
    app.world = app.world.phase === "tissue" ? chooseCellProduct(app.world, product) : chooseProduct(app.world, product);
  });
}
$("lie-low").addEventListener("click", () => {
  const { world } = app;
  if (world.phase === "cell") app.world = setColonyQuiet(world, !world.colony.quiet);
  else if (world.phase === "tissue" && world.spread.selected >= 0) {
    app.world = setQuiet(world, !world.spread.cells[world.spread.selected].quiet);
  }
});

// The factory panel can fold away, so the factory itself stays in view.
const toggleFactory = (): void => {
  const folded = $("factory").classList.toggle("collapsed");
  $("factory-toggle").textContent = folded ? "Show ▴" : "Hide ▾";
};
$("factory-toggle").addEventListener("click", toggleFactory);

const debug = createDebug(repaint, pickFamily, showControl);
listen(toggleFactory, debug.toggle);

/* ------------------------------------------------------------ the loop */

/** Time stands still while you draw, choose a family, or cross between stages. */
const waiting = (): boolean =>
  app.paused || !!app.draft || !!app.box || app.crossingTime > 0 || !familyPick.hidden;

/** A new stage: fade the old one out, and start the view over, centred on the action. */
function crossInto(): void {
  app.shownPhase = app.world.phase;
  app.stageStart = app.clock;
  app.userScale = 1;
  app.pan = vec(0, 0);
  holdFrame();
  app.crossingTime = CROSSING;
  app.camera = cameraTarget(app.world, app.userScale);
  app.acc = 0;
}

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  app.clock += dt;
  app.crossingTime = Math.max(0, app.crossingTime - dt);

  // Fixed steps, at most five a frame: a slow frame drops time, not accuracy.
  app.acc += waiting() ? 0 : dt;
  let steps = 0;
  while (app.acc >= STEP_DT && steps < 5) {
    app.world = stepWorld(STEP_DT, app.world);
    app.acc -= STEP_DT;
    steps += 1;
  }
  if (steps === 5) app.acc = 0;
  if (app.world.phase !== app.shownPhase) crossInto();

  if (app.world.phase === "tissue" && app.world.spread.control !== app.control) app.world = setControl(app.world, app.control);
  if (app.selection.length) {
    const live = new Set(app.world.virions.filter((v) => v.alive && v.entering <= 0).map((v) => v.id));
    app.selection = app.world.phase === "tissue" ? app.selection.filter((id) => live.has(id)) : [];
  }
  panView(dt);
  if (!app.draft && !app.paused && !app.heldCamera) {
    app.camera = followCamera(app.camera, cameraTarget(app.world, app.userScale, app.pan), dt);
  }
  repaint();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
