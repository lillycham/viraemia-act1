// World state. The simulation is pure: stepWorld takes a world and a timestep
// and returns the next world. Rendering only reads it; input only sets routes.

import type { Vec2 } from "./geom";
import type { Route } from "./path";
import type { Rng } from "./rng";
import type { TissueCell, TissueMap } from "./tissue";
import type { Interior } from "./interior";
import type { Spread } from "./spread";

/** Every tunable number in the game. A balance run is one seed and one Env. */
export interface Env {
  /** The tissue map, in world units. A virion is about 20 units long. */
  readonly width: number;
  readonly height: number;
  /** Mean distance between cell centres: the scale of the level. */
  readonly cellSpacing: number;
  readonly gapMin: number;
  readonly gapMax: number;
  readonly permissiveCount: number;
  /** Gap between cells pressed together by a tight junction: a wall. */
  readonly sealGap: number;
  /** Width of a chokepoint on a way in. */
  readonly chokeWidth: number;
  /** Side branches off the routes: dead ends and false shortcuts. */
  readonly branches: number;
  /** Extra links between routes: a longer way round a guard. */
  readonly links: number;

  readonly virionCount: number;
  readonly entriesToWin: number;
  /** How fast a virion crawls along a drawn route, in world units per second. */
  readonly virionSpeed: number;
  /** Spring towards the route point, and its damping. */
  readonly followK: number;
  readonly followDamp: number;
  readonly virionRadius: number;
  /** How close to a receptor tip a virion must come to bind. */
  readonly bindRadius: number;

  /** The name of this host’s tissue condition, shown at the start. */
  readonly condition: string;
  /** Open clearings on the ways in, and their radius. */
  readonly clearings: number;
  readonly clearingRadius: number;
  /** Breathing junctions: shortcuts that open and close. */
  readonly gates: number;
  /**
   * The innate response in the tissue, 0 to 100: what the host has noticed.
   * It starts at noticeStart, creeps up by noticeDrift a second once you
   * move, and jumps when a patrol sees you (noticeSeen a second) or eats one
   * of you (noticeEngulf). The swarm comes at swarmNotice; at 100 the tissue
   * clears you. Noise, not a clock, as in act 2.
   */
  readonly noticeStart: number;
  readonly noticeDrift: number;
  readonly noticeSeen: number;
  readonly noticeEngulf: number;
  readonly swarmNotice: number;
  /** The neutrophil swarm: how many, how far it sees, how fast. */
  readonly swarmSize: number;
  readonly swarmSense: number;
  readonly swarmSpeed: number;

  readonly macroCount: number;
  readonly macroSense: number;
  readonly macroSpeed: number;
  readonly macroEatRadius: number;
  readonly macroMealPause: number;
  /** Drawn radius. */
  readonly macroRadius: number;
  /** Collision radius: a macrophage squeezes through narrower gaps than it looks. */
  readonly macroBody: number;

  /** Seconds before the airway closes in escape (the stage after act 3). */
  readonly timeLimit: number;
  /** Seconds spent binding and fusing through a membrane. */
  readonly entryTime: number;
}

export type Cell = TissueCell;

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
  /** Where the virion binds, while entering. */
  bindAt?: Vec2;
  /** Seconds of recoil after hitting the wrong membrane. */
  bump: number;
  /** Act 2: the stream this virion follows, or -1 when it waits loose. */
  stream?: number;
  /** Act 2: seconds spent standing still. A virion left waiting decays. */
  idle?: number;
  /** Act 2: seconds spent in the open among antibodies. A coated virion is neutralised. */
  coat?: number;
}

export interface Macrophage {
  readonly id: number;
  pos: Vec2;
  vel: Vec2;
  readonly home: Vec2;
  readonly phase: number;
  /** Seconds of chewing after a meal. */
  meal: number;
  /** Visual record of the last capture; does not affect movement or combat. */
  mealAt?: Vec2;
  mealDuration?: number;
  mealDecoy?: boolean;
  /** Waypoints still to visit, nearest first. */
  path: Vec2[];
  /** Seconds until the next pathfinding pass. */
  replan: number;
  /** Patrol: walk the beat. Hunt: a virion is in sight. Search: lost sight, checking where it was. */
  mode: "patrol" | "hunt" | "search";
  /** The beat, walked back and forth. Empty: wander near home instead. */
  readonly beat: readonly Vec2[];
  beatAt: number;
  beatDir: 1 | -1;
  lastSeen: Vec2 | null;
  /** Seconds spent searching. */
  searching: number;
  /** Seconds left ignoring targets, after letting go of one. */
  cooldown: number;
  /** Macrophages hold posts; neutrophils swarm to where you were last seen. */
  kind: "macrophage" | "neutrophil";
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

/** The virus family: it picks the route through the cell. */
export type Family = "rna" | "dna";

/** What every stage of a run has. */
interface WorldBase {
  readonly family: Family;
  colony: Colony;
  escaped: number;
  readonly env: Env;
  readonly map: TissueMap;
  /** The cell you entered, or -1. Escape buds from it. */
  hostCell: number;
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
  /** Entry: the innate response, 0 to 100. See Env.noticeStart. */
  notice: number;
  /** Where a patrol last saw a virion, and when: the swarm heads there. */
  alertAt: Vec2 | null;
  alertTime: number;
}

/**
 * A world is in one stage, and the stage says what it holds. The inside of
 * the host cell exists only in the cell stage; the front of factories exists
 * only in act 2. Check `phase` and the compiler knows which is there.
 */
/** Entry: the swarm looks for a receptor. */
export interface EntryWorld extends WorldBase { readonly phase: "entry"; readonly interior: null; readonly spread: null }
/** The cell: the genome, then the factory. `interior` is made on entry. */
export interface CellWorld extends WorldBase { readonly phase: "cell"; readonly interior: Interior; readonly spread: null }
/** Act 2: the tissue as a front of factories, made on release. */
export interface TissueWorld extends WorldBase { readonly phase: "tissue"; readonly interior: null; readonly spread: Spread }
/** The airway escape: the stage that waits for the end of the run. */
export interface EscapeWorld extends WorldBase { readonly phase: "escape"; readonly interior: null; readonly spread: null }

export type World = EntryWorld | CellWorld | TissueWorld | EscapeWorld;
/** The stages played in the open tissue, between the cells. */
export type OpenWorld = EntryWorld | TissueWorld | EscapeWorld;

export type Product = "virions" | "decoys" | "suppressor";
/**
 * What the factory makes. A genome copy and an envelope are the two halves of
 * an offspring. An agent is a viral protein sent to take over an organelle.
 */
export type PieceKind = "genome" | "envelope" | "agent";
/** Who runs an organelle: the host, you, or the host with your agent on its way. */
export type Hold = "host" | "taking" | "taken";
/** Something the factory made, on its way to the budding site. */
export interface Piece {
  readonly id: number;
  readonly kind: PieceKind;
  pos: Vec2;
  vel: Vec2;
  route: Route;
  s: number;
  lateral: number;
  alive: boolean;
  /** An envelope that has passed through the Golgi: only a mature one can bud. */
  mature?: boolean;
  /** Seconds a mature envelope has waited at the budding site for a genome. */
  wait?: number;
  /** An agent: the station it is sent to take. */
  target?: number;
}
/**
 * The factory's standing lines: the route each kind of piece sets off along
 * as it is made. Null: that kind waits at the factory.
 */
export type Lines = Record<"genome" | "envelope", Vec2[] | null>;
export interface Proteasome {
  readonly id: number;
  pos: Vec2;
  vel: Vec2;
  readonly home: Vec2;
  path: Vec2[];
  replan: number;
  /** Seconds still chewing the last bite. */
  chewing: number;
}
export interface Colony {
  pos: Vec2;
  /**
   * Still in its capsid. A capsid hides the genome from sensors and rides the
   * rails, but it is slow off them and too big for the ER. Uncoating is for good.
   */
  coated: boolean;
  integrity: number;
  docked: boolean;
  elapsed: number;
  alarm: number;
  /**
   * Lying low: a third of the pace and much less noise, as in act 2. The
   * factory follows the pace asked over a few seconds (heat, 0 to 1): it is
   * loud at once when it wakes and slow to quieten.
   */
  quiet: boolean;
  heat: number;
  /**
   * What the factory has spent of its host. The host becomes act 2's first
   * factory, and starts that act with this much less life.
   */
  wear: number;
  product: Product;
  progress: number;
  virions: number;
  decoys: number;
  suppressors: number;
  /** RIG-I-like sensors patrolling the cytoplasm. */
  sensors: Macrophage[];
  /** Blind roamers that chew pieces. */
  proteasomes: Proteasome[];
  /** What the factory has made and not yet budded. virions/decoys count what budded. */
  pieces: Piece[];
  nextPiece: number;
  /** The pieces last sent somewhere: the camera follows them. */
  focus: number[];
  standing: Lines;
  /** The factory site the capsid is making for, or null before one is picked. */
  landing: number | null;
  /** Who runs each station of the cell, in the order of Interior.stations. */
  holds: Hold[];
  /**
   * How far the host has escalated, 0 to 3. It only goes up: a cell that has
   * noticed you does not forget.
   */
  step: number;
  /** Autophagy: seconds until the host takes a station back. */
  autophagy: number;
  /** The cell is dying: seconds left before it takes you with it. Null until then. */
  dying: number | null;
}
