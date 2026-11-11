// Everything the app remembers between frames, in one place. The world is
// pure data that the simulation replaces; the rest is the player's view of it
// and the gesture in progress.

import { vec, type Vec2 } from "../sim/geom";
import { effect } from "../sim/effects";
import { factoryAt, type Control } from "../sim/spread";
import type { Family, World } from "../sim/types";
import { initialWorld } from "../sim/world";
import { cameraTarget, type Camera } from "../render/camera";
import { savedControl, savedFamily } from "./prefs";

export interface App {
  world: World;
  seed: number;
  /** The player's pick, remembered between visits. */
  family: Family;
  /** How act 2 is steered, remembered between visits. */
  control: Control;
  paused: boolean;

  camera: Camera;
  /** The player's own zoom, from the wheel or a pinch. */
  userScale: number;
  /** Set by the debug hook: hold the camera still for a screenshot. */
  heldCamera: boolean;
  /** Act 2: how far the player has panned from the front. */
  pan: Vec2;
  /** Where the pointer is in the world: keys act on the factory under it. */
  hover: Vec2 | null;

  /** Seconds on the render clock, and when the current stage began on it. */
  clock: number;
  stageStart: number;
  /** Simulation time owed to the fixed-step loop. */
  acc: number;
  /** The stage last painted, and seconds left of the cross-fade into it. */
  shownPhase: World["phase"];
  crossingTime: number;

  /** The stroke being drawn. */
  draft: Vec2[] | null;
  /** Pieces picked up by the drag in progress (factory stage), or virions in act 2. */
  draftIds: number[] | null;
  /** The cell: the drag in progress started at the factory, and lays a standing line. */
  draftLine: boolean;
  /** Act 2: the factory whose stream the drag in progress redraws. */
  draftCell: number | null;
  /** Act 2: the virions you have boxed, and the box being dragged out. */
  selection: number[];
  box: { a: Vec2; b: Vec2 } | null;
}

const family = savedFamily() ?? "rna";
const world = initialWorld(1357, family);

export const app: App = {
  world,
  seed: 1357,
  family,
  control: savedControl(),
  paused: false,
  camera: cameraTarget(world, 1),
  userScale: 1,
  heldCamera: false,
  pan: vec(0, 0),
  hover: null,
  clock: 0,
  stageStart: 0,
  acc: 0,
  shownPhase: world.phase,
  crossingTime: 0,
  draft: null,
  draftIds: null,
  draftLine: false,
  draftCell: null,
  selection: [],
  box: null,
};

/** Act 2: pause is for stepping away, not for planning. It hides the tissue and takes no orders. */
export const veiled = (): boolean =>
  app.paused && app.world.phase === "tissue" && app.world.status === "running" && !app.heldCamera;

/** Act 2 with pulls: the factory under the pointer, or -1. Keys act on it. */
export const overFactory = (): number =>
  app.world.phase === "tissue" && app.control === "pull" && app.hover && !veiled() && app.world.status === "running"
    ? factoryAt(app.world, app.hover) : -1;

/** A short floating word at a place in the world. */
export function say(pos: Vec2, text: string, kind: "good" | "info"): void {
  app.world = { ...app.world, effects: [...app.world.effects, effect(pos, text, kind, 1.2)] };
}

/** Drop the gesture in progress. */
export function dropGesture(): void {
  app.draft = null;
  app.draftIds = null;
  app.draftLine = false;
  app.draftCell = null;
  app.box = null;
}

/** Put a world on stage: a new run, or a jump to another stage. The view starts over with it. */
export function present(world: World, userScale: number): void {
  app.world = world;
  app.acc = 0;
  dropGesture();
  app.selection = [];
  app.pan = vec(0, 0);
  app.userScale = userScale;
  app.camera = cameraTarget(world, userScale);
  app.shownPhase = world.phase;
  app.crossingTime = 0;
  app.stageStart = app.clock;
}

/** Start the host again, or move on to a new one. */
export function restart(newHost: boolean): void {
  if (newHost) app.seed++;
  app.paused = false;
  present(initialWorld(app.seed, app.family), Math.min(app.userScale, 1.4));
}
