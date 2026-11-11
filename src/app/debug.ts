// Tools for testing: a panel that jumps between stages, and a hook on the
// window for scripted checks and for grabbing a frame.

import { vec } from "../sim/geom";
import { STEP_DT, setRoute, stepWorld } from "../sim/step";
import { budToAirway, enterCell, releaseColony } from "../sim/colony";
import { interiorPath } from "../sim/interior";
import { setControl, type Control } from "../sim/spread";
import type { Family, World } from "../sim/types";
import { initialWorld } from "../sim/world";
import { VIEW_H, VIEW_W } from "../render/camera";
import { $, canvas } from "./dom";
import { app, present, restart } from "./state";

type Jump = "cell" | "factory" | "tissue" | "escape";
const isJump = (s: string | undefined): s is Jump => s === "cell" || s === "factory" || s === "tissue" || s === "escape";

/**
 * Jump to a stage on the current host. Always starts from a fresh world for
 * this seed, so a jump never inherits half-finished state.
 */
function jump(to: Jump): void {
  const fresh = initialWorld(app.seed, app.family);
  const host = fresh.cells.find((c) => c.permissive)!;
  let w: World = enterCell({ ...fresh, hostCell: host.id, started: true,
    cells: fresh.cells.map((c) => (c.id === host.id ? { ...c, infected: true } : c)) });
  if (to !== "cell" && w.phase === "cell") {
    w = { ...w, colony: { ...w.colony, docked: true, coated: false, landing: 0, pos: w.interior.sites[0], elapsed: 0, progress: 0,
      standing: { genome: interiorPath(w.interior, w.interior.sites[0], w.interior.budding) ?? [w.interior.budding], envelope: null } } };
  }
  if (to === "tissue") w = releaseColony({ ...w, colony: { ...w.colony, virions: 8, decoys: 3 } });
  if (to === "escape") w = budToAirway({ ...w, colony: { ...w.colony, virions: 8, decoys: 4 } });
  app.heldCamera = false;
  present(w, 1);
}

/** Six more offspring budded, in the factory. */
function addBrood(): void {
  if (app.world.phase !== "cell" || !app.world.colony.docked) jump("factory");
  app.world = { ...app.world, colony: { ...app.world.colony, virions: app.world.colony.virions + 6 } };
}

/** The same host with the other family, at the stage you were in. */
function replayAs(family: Family): void {
  const { world } = app;
  app.family = family;
  if (world.phase === "cell") jump(world.colony.docked ? "factory" : "cell");
  else if (world.phase === "tissue") jump("tissue");
  else restart(false);
}

export interface DebugTools {
  /** Show or hide the panel. */
  toggle(): void;
  /** The family changed elsewhere: show it on the panel. */
  showFamily(): void;
}

/**
 * Build the panel: press ` (backtick) to show or hide it, or open with
 * ?debug. `pickFamily` saves a new family and `showControl` shows the
 * control mode on its button; both belong to main.
 */
export function createDebug(repaint: () => void, pickFamily: (f: Family) => void, showControl: () => void): DebugTools {
  const panel = document.createElement("div");
  panel.id = "debug";
  panel.innerHTML = `<b>DEBUG</b>
  <button data-go="family">Family: <span id="debug-family"></span></button>
  <button data-go="cell">Skip to cell</button>
  <button data-go="factory">Skip to factory</button>
  <button data-go="brood">+6 offspring budded</button>
  <button data-go="tissue">Skip to act 2</button>
  <button data-go="escape">Skip to escape</button>
  <button data-go="antibodies">Antibodies arrive</button>
  <small>\` hides this</small>`;
  panel.hidden = !new URLSearchParams(location.search).has("debug");
  $("hud").appendChild(panel);
  const showFamily = (): void => { panel.querySelector("#debug-family")!.textContent = app.family.toUpperCase(); };
  showFamily();

  panel.addEventListener("click", (ev) => {
    const go = (ev.target as HTMLElement).closest("button")?.dataset.go;
    if (go === "family") {
      pickFamily(app.family === "rna" ? "dna" : "rna");
      replayAs(app.family);
    } else if (go === "brood") addBrood();
    else if (go === "antibodies") {
      if (app.world.phase === "tissue") app.world = { ...app.world, spread: { ...app.world.spread, antibodies: 99.9 } };
    } else if (isJump(go)) jump(go);
  });

  // A small hook for tests and for grabbing a frame when the tab is not visible.
  const hook = {
    draw: repaint,
    step(n: number): void {
      for (let i = 0; i < n; i++) app.world = stepWorld(STEP_DT, app.world);
    },
    route(points: { x: number; y: number }[]): void {
      app.world = setRoute(app.world, points);
    },
    restart(seed: number): void {
      app.seed = seed;
      present(initialWorld(seed, app.family), app.userScale);
    },
    world: (): World => app.world,
    clock: (): number => app.clock,
    /** Hold the camera on a point at a zoom; zoom 0 lets it follow again. */
    look(x: number, y: number, zoom: number): void {
      app.heldCamera = zoom > 0;
      if (app.heldCamera) app.camera = { x: x - VIEW_W / zoom / 2, y: y - VIEW_H / zoom / 2, zoom };
    },
    skipToCell: (): void => jump("cell"),
    skipToTissue: (): void => jump("tissue"),
    skipToEscape: (): void => jump("escape"),
    /** Switch family and restart this host. */
    setFamily(f: Family): void {
      app.family = f;
      $("family-pick").hidden = true;
      showFamily();
      restart(false);
    },
    /** Where a world point is on screen, in client pixels: for scripted pointer tests. */
    toClient(x: number, y: number): { x: number; y: number } {
      const rect = canvas.getBoundingClientRect();
      const p = vec((x - app.camera.x) * app.camera.zoom, (y - app.camera.y) * app.camera.zoom);
      return { x: rect.left + p.x / VIEW_W * rect.width, y: rect.top + p.y / VIEW_H * rect.height };
    },
    /** The virions picked by the last box. */
    selection: (): number[] => app.selection.slice(),
    /** Switch how act 2 is steered. */
    setControl(c: Control): void {
      app.control = c;
      showControl();
      app.world = setControl(app.world, c);
    },
  };
  (window as unknown as { __viraemia: typeof hook }).__viraemia = hook;

  return { toggle: () => { panel.hidden = !panel.hidden; }, showFamily };
}
