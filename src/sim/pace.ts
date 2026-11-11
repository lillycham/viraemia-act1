// The pace of a factory. Act 1's factory and every act 2 factory follow one
// rule: a change of pace is a commitment. A factory that wakes is loud at once
// and reaches full output slowly; one that goes quiet stops at once and stays
// loud while it cools.

import type { Family, Product } from "./types";

/** What the rule needs to know of a factory. */
export interface Paced {
  readonly quiet: boolean;
  /** How far the factory has spun up, 0 to 1. It follows the pace asked. */
  readonly heat: number;
  readonly product: Product;
}

export const paceRules = {
  /** Lying low: this many times slower. */
  quietSlow: 3,
  /** Seconds a factory takes to spin up to full work, or to go quiet. */
  switchSeconds: 6,
} as const;

/**
 * The share of a factory's noise left when it lies low. RNA replication makes
 * double-stranded RNA that sensors catch even at a trickle, so an RNA virus
 * cannot hide as well as a DNA one.
 */
export const quietNoise = (family: Family): number => (family === "rna" ? 0.5 : 0.2);

/** The pace a factory is asked for: 1 for full work, 0 when it lies low or makes suppressor. */
const paceAsked = (c: Paced): number => (c.quiet || c.product === "suppressor" ? 0 : 1);
/** How hard a factory works, 0 to 1: it wakes slowly and stops at once. */
export const outputOf = (c: Paced): number => Math.min(c.heat, paceAsked(c));
/** How loud a factory is, 0 to 1: loud at once when it wakes, and slow to go quiet. */
export const loudnessOf = (c: Paced): number => Math.max(c.heat, paceAsked(c));
/** The share of full noise a factory makes now. */
export const noiseOf = (c: Paced, family: Family): number =>
  quietNoise(family) + (1 - quietNoise(family)) * loudnessOf(c);
/** The warning a factory gives: a suppressor factory gives none once it has cooled. */
export const warningOf = (c: Paced, family: Family): number =>
  c.product === "suppressor" ? c.heat : noiseOf(c, family);

/** The heat after dt seconds: it moves towards the pace asked. */
export function warmed(c: Paced, dt: number): number {
  const step = dt / paceRules.switchSeconds;
  return c.heat + Math.max(-step, Math.min(step, paceAsked(c) - c.heat));
}

/** Work done per second, as a share of full work: lying low is a slow trickle, not a stop. */
export function workRate(c: Paced): number {
  const slow = 1 / paceRules.quietSlow;
  return slow + (1 - slow) * outputOf(c);
}
