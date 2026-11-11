// How things move: the same few rules for virions, pieces, patrols and
// sensors, so they are written once.

import { vec, type Vec2 } from "./geom";
import { pointAt, type Route } from "./path";

/**
 * Where a follower of a route belongs at arc length s: the route point, set
 * `lateral` units to one side, so a group reads as individuals.
 */
export function lanePoint(route: Route, s: number, lateral: number): Vec2 {
  const target = pointAt(route, s);
  const ahead = pointAt(route, Math.min(route.length, s + 3));
  const behind = pointAt(route, Math.max(0, s - 3));
  const tx = ahead.x - behind.x;
  const ty = ahead.y - behind.y;
  const tl = Math.hypot(tx, ty);
  const px = tl < 1e-6 ? 0 : -ty / tl;
  const py = tl < 1e-6 ? 0 : tx / tl;
  return vec(target.x + px * lateral, target.y + py * lateral);
}

/** The velocity that heads for `goal` at `speed`; none without a goal. */
export function heading(from: Vec2, goal: Vec2 | undefined, speed: number): Vec2 {
  if (!goal) return vec(0, 0);
  const dx = goal.x - from.x;
  const dy = goal.y - from.y;
  const l = Math.hypot(dx, dy);
  return l < 1e-6 ? vec(0, 0) : vec((dx / l) * speed, (dy / l) * speed);
}

/** Ease a velocity towards the one wanted: `rate` is how briskly it turns. */
export function ease(vel: Vec2, want: Vec2, rate: number, dt: number): Vec2 {
  const blend = 1 - Math.exp(-rate * dt);
  return vec(vel.x + (want.x - vel.x) * blend, vel.y + (want.y - vel.y) * blend);
}

/** One step at the current velocity. */
export const ahead = (pos: Vec2, vel: Vec2, dt: number): Vec2 => vec(pos.x + vel.x * dt, pos.y + vel.y * dt);

/**
 * Walk a beat back and forth: the post to make for, turning round at the
 * ends. Mutates the walker's place on the beat when it reaches a post.
 */
export function nextPost(m: { readonly pos: Vec2; readonly beat: readonly Vec2[]; beatAt: number; beatDir: 1 | -1 }, reach: number): Vec2 {
  const post = m.beat[m.beatAt];
  if (Math.hypot(post.x - m.pos.x, post.y - m.pos.y) < reach) {
    if (m.beatAt + m.beatDir < 0 || m.beatAt + m.beatDir >= m.beat.length) m.beatDir = m.beatDir === 1 ? -1 : 1;
    m.beatAt = Math.max(0, Math.min(m.beat.length - 1, m.beatAt + m.beatDir));
  }
  return m.beat[m.beatAt];
}
