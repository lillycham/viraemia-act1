// Floating labels: the short words that rise from where something happened.

import { vec, type Vec2 } from "./geom";
import type { Effect, EffectKind } from "./types";

export function effect(pos: Vec2, text: string, kind: EffectKind, life = 1.3): Effect {
  return { pos: vec(pos.x, pos.y), text, life, maxLife: life, kind };
}

export function say(effects: Effect[], pos: Vec2, text: string, kind: EffectKind, life = 1.3): void {
  effects.push(effect(pos, text, kind, life));
}

/** As say, but nudged up when another label is already in the same spot. */
export function sayApart(effects: Effect[], pos: Vec2, text: string, kind: EffectKind, life = 1.3): void {
  let dy = 0;
  for (const e of effects) {
    if (Math.abs(e.pos.x - pos.x) < 54 && Math.abs(e.pos.y - (pos.y + dy)) < 16) dy -= 13;
  }
  say(effects, vec(pos.x, pos.y + dy), text, kind, life);
}

/** Labels rise and fade; the spent ones go. */
export function fade(effects: readonly Effect[], dt: number): Effect[] {
  const out: Effect[] = [];
  for (const e of effects) {
    const life = e.life - dt;
    if (life > 0) out.push({ ...e, life, pos: vec(e.pos.x, e.pos.y - 16 * dt) });
  }
  return out;
}
