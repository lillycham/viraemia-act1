// World state. The simulation is pure: stepWorld takes a world and a timestep
// and returns the next world. Rendering only reads it; input only sets routes.

import type { Vec2 } from "./geom";
import type { Route } from "./path";
import type { Rng } from "./rng";

/** Every tunable number in the game. A balance run is one seed and one Env. */
export interface Env {
  readonly width: number;
  readonly height: number;
  /** The apical surface: the top of the epithelium. */
  readonly lumenBottom: number;
  /** The bottom of the epithelium. Below this is stroma. */
  readonly tissueBottom: number;
  readonly margin: number;

  readonly cellCount: number;
  readonly cellGap: number;

  readonly virionCount: number;
  readonly entriesToWin: number;
  /** The one receptor your strain carries. */
  readonly playerReceptor: number;
  /** How fast a virion crawls along a drawn route, in world px per second. */
  readonly virionSpeed: number;
  /** Spring towards the route point, and its damping. */
  readonly followK: number;
  readonly followDamp: number;
  /** Leftward acceleration from the cilia, inside the lumen. */
  readonly lumenDrift: number;
  readonly driftPulse: number;
  readonly driftEscalation: number;
  readonly virionRadius: number;

  readonly macroCount: number;
  readonly macroSense: number;
  readonly macroSpeed: number;
  readonly macroEatRadius: number;
  readonly macroMealPause: number;
  readonly macroRadius: number;

  /** Seconds before the innate response brings another macrophage and stronger drift. */
  readonly escalationAt: number;
  /** Seconds before the epithelium shuts the run down. */
  readonly timeLimit: number;
  /** Seconds spent fusing through a membrane. */
  readonly entryTime: number;
}

export interface Cell {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly receptor: number;
  /** A virion has fused through this membrane; no second entry. */
  infected: boolean;
  /** Counts up while the entry animation runs. */
  pulse: number;
}

export interface Virion {
  decoy?: boolean;
  readonly id: number;
  pos: Vec2;
  vel: Vec2;
  /** Arc length along the current route. */
  s: number;
  /** Fixed sideways offset from the route, so the swarm reads as individuals. */
  readonly lateral: number;
  alive: boolean;
  /** Seconds left in the entry animation; 0 when free. */
  entering: number;
  /** Cell being entered, or -1. */
  enteringCell: number;
  /** Seconds of recoil after hitting the wrong membrane. */
  bump: number;
}

export interface Macrophage {
  readonly id: number;
  pos: Vec2;
  vel: Vec2;
  readonly home: Vec2;
  readonly phase: number;
  /** Seconds of chewing after a meal. */
  meal: number;
}

export type EffectKind = "good" | "bad" | "info";

export interface Effect {
  readonly pos: Vec2;
  readonly text: string;
  life: number;
  readonly maxLife: number;
  readonly kind: EffectKind;
}

export type Status = "running" | "won" | "lost";

export interface World {
  phase: "entry" | "cell" | "escape";
  colony: Colony;
  escaped: number;
  readonly env: Env;
  readonly seed: number;
  rng: Rng;
  /** Seconds since the first route was drawn. The host waits while you read. */
  time: number;
  /** False until the player commits to a route. */
  started: boolean;
  readonly cells: Cell[];
  readonly virions: Virion[];
  readonly macrophages: Macrophage[];
  route: Route;
  entries: number;
  lost: number;
  status: Status;
  lostReason: string;
  readonly effects: Effect[];
  escalated: boolean;
}

export type Product = "virions" | "decoys" | "suppressor";
export interface Colony {
  pos: Vec2;
  integrity: number;
  docked: boolean;
  elapsed: number;
  alarm: number;
  product: Product;
  progress: number;
  virions: number;
  decoys: number;
  suppressors: number;
}
