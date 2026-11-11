// Act 2's state and its numbers: the front of factories, the streams, the
// interferon wave, and what a factory's life is worth.

import type { Route } from "../path";
import type { Family, Product, World } from "../types";
import { families } from "../colony";
import type { Pull } from "../pull";

/**
 * How the player steers act 2. rts: pick virions and send them, draw factory
 * streams. pull: virions wander and infect what they touch; the player only
 * places pulls that draw them.
 */
export type Control = "rts" | "pull";

export type CellState = "healthy" | "infected" | "antiviral" | "dead";

export interface SpreadCell {
  state: CellState;
  /**
   * Carries the receptor and opens onto a corridor: only these can be
   * infected. A cell sealed in by its neighbours cannot be reached.
   */
  readonly susceptible: boolean;
  /** Interferon received. At 1 a healthy cell turns antiviral. */
  ifn: number;
  /**
   * What the cell has left to give. It drains slowly on its own, and every
   * virion made spends a chunk: a factory worked hard burns out sooner.
   */
  life: number;
  progress: number;
  product: Product;
  /** Lying low: a slow trickle that barely warns the neighbours and lasts. */
  quiet: boolean;
  /**
   * How far the factory has spun up, 0 to 1. It follows the pace you ask for
   * over a few seconds, so a change of pace is a commitment: output wakes
   * slowly, and noise dies away slowly.
   */
  heat: number;
  /**
   * Spreads through its contacts, not through the open: what it makes goes
   * straight into a touching cell, where no antibody can reach it.
   */
  contact: boolean;
  /** Contact spread: the touching cell being entered, or -1, and the virions sent into it so far. */
  bridgeTo: number;
  bridge: number;
  /** Virions that have entered and not yet taken the cell. */
  dose: number;
  /** The cell's stream, or -1. */
  stream: number;
}

export interface Stream {
  readonly id: number;
  readonly route: Route;
  /** The factory that feeds it, or -1 for a one-off order. */
  readonly cell: number;
  /** The cell the stream was drawn to, or -1: its virions go in on touching it. */
  readonly target: number;
}

/** How the interferon wave behaves this run. */
export interface Wave {
  readonly kind: "race" | "siege";
  readonly name: string;
  readonly blurb: string;
  /** Interferon per second each infected cell gives each neighbour. */
  readonly emit: number;
  /**
   * Interferon per second an antiviral cell passes on: what makes it a wave.
   * A cell hears at most two antiviral neighbours, so the wave keeps a steady pace.
   */
  readonly relay: number;
  /**
   * Interferon every cell clears per second. 0: it lasts. Above twice the
   * relay, the wave cannot travel on its own: it stays where you feed it.
   */
  readonly fade: number;
}

export interface Spread {
  readonly cells: SpreadCell[];
  /** For each cell, the cells near enough to signal it. */
  readonly neighbours: readonly (readonly number[])[];
  /** For each cell, the cells whose membranes touch it: no corridor lies between them. */
  readonly contacts: readonly (readonly number[])[];
  readonly streams: Stream[];
  nextStream: number;
  nextVirion: number;
  readonly capillary: { readonly x: number; readonly y: number; readonly r: number };
  readonly wave: Wave;
  /** The infected cell whose factory panel is open, or -1. */
  selected: number;
  elapsed: number;
  /**
   * How much the host has noticed, 0 to 100. Every factory and every crowd of
   * free virions feeds it; it settles back when the infection is small. It
   * recruits hunters and turns up interferon.
   */
  inflammation: number;
  /** Hunters recruited so far, one per step of inflammation. */
  recruited: number;
  /**
   * The adaptive response, 0 to 100: antibodies arrive at 100. It builds
   * with exposure, so a loud infection brings it on and a quiet one buys time.
   */
  antibodies: number;
  control: Control;
  /** Pull mode: the pulls in the tissue, newest last. */
  pulls: Pull[];
  nextPull: number;
  /** Pull mode: seconds left of a surge to the blood, and before the next can start. */
  surge: number;
  surgeCooldown: number;
}

export const spreadRules = {
  /** Virions that must reach the blood to win the act. */
  bloodGoal: 40,
  /** Virions that must enter a cell to take it. */
  dose: 1,
  /** Seconds per virion, before the family's factory speed. */
  makeSeconds: 2.4,
  /** A factory's life: drained by time, and by what it makes. */
  life: 100,
  drain: 0.3,
  costVirion: 4,
  /** Once antibodies are here: seconds a virion lasts in the open before it is neutralised. */
  neutralise: 6,
  /** Contact spread: virions a factory must send into a touching cell to take it. */
  contactDose: 3,
  /** Membranes closer than this touch: a corridor is always wider. */
  contactGap: 24,
  /**
   * Seconds until antibodies arrive, for a host that has noticed nothing and
   * for one at full inflammation. The act is lost when they arrive.
   */
  antibodyQuiet: 720,
  antibodyLoud: 150,
  /** A cell's own loose virions, before its factory waits. */
  looseCap: 10,
  /** All virions on the map at once. */
  virionCap: 240,
  /** Cells closer than this, centre to centre, signal each other (times spacing). */
  reach: 1.6,
  /** Share of cells that carry the receptor. */
  susceptible: 0.6,
  /** How close the end of a stream must come to a membrane to enter it. */
  enterReach: 44,
  /** Interferon removed per second around a cell that makes suppressor. */
  suppress: 0.06,
  speed: 85,
  /** Seconds a virion can stand still in the open before it decays. */
  decay: 30,
  /** Inflammation per second from each factory, and from each 10 free virions. */
  inflameFactory: 0.35,
  inflameCrowd: 0.25,
  /** Inflammation lost per second. A small infection stays below the first step. */
  inflameSettle: 0.6,
  /** A hunter is recruited every this much inflammation, up to the cap. */
  recruitStep: 20,
  recruitCap: 8,
} as const;

const waves: Record<"race" | "siege", Wave> = {
  race: { kind: "race", name: "Racing wave", emit: 0.03, relay: 0.018, fade: 0,
    blurb: "Interferon spreads fast and the antiviral state lasts. Outrun it to the blood." },
  siege: { kind: "siege", name: "Siege", emit: 0.05, relay: 0.01, fade: 0.025,
    blurb: "Interferon spreads slowly and fades. Hold ground with suppressors and take back lost cells." },
};

/** The run picks the wave: the family sets its kind, an inflamed host speeds it up. */
export function waveFor(family: Family, condition: string): Wave {
  const base = family === "rna" ? waves.race : waves.siege;
  if (!condition.startsWith("Inflamed")) return base;
  return { ...base, emit: base.emit * 1.3, relay: base.relay * 1.3, name: `${base.name}, inflamed` };
}

export const lifeFor = (family: Family): number => spreadRules.life * (family === "dna" ? 1.4 : 1);

/** What act 1's factory leaves of its host for act 2: never less than a quarter. */
export const hostLifeAfter = (w: World): number => Math.max(lifeFor(w.family) * 0.25, lifeFor(w.family) - w.colony.wear);

export const spreadMakeSeconds = (w: World): number => spreadRules.makeSeconds * families[w.family].make;
