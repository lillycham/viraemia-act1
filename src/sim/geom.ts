// Tiny 2D vector helpers. Vectors are plain values; nothing mutates in place.

export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

export const vec = (x: number, y: number): Vec2 => ({ x, y });

export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });

export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
export const len = (a: Vec2): number => Math.hypot(a.x, a.y);
export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

export const norm = (a: Vec2): Vec2 => {
  const l = len(a);
  return l < 1e-9 ? { x: 0, y: 0 } : { x: a.x / l, y: a.y / l };
};

export const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});

export const clamp = (v: number, lo: number, hi: number): number =>
  v < lo ? lo : v > hi ? hi : v;

export const clamp01 = (v: number): number => clamp(v, 0, 1);

/**
 * The apical surface of the epithelium at x. The simulation and the renderer
 * both use it: a virion that crosses this line is at the membrane.
 */
export function apicalSurface(
  lumenBottom: number,
  width: number,
  seed: number,
  x: number,
): number {
  const half = width / 2;
  return (
    lumenBottom +
    Math.sin(x * 0.0043 + seed * 0.7) * 13 +
    Math.sin(x * 0.011 + 2.1) * 5 +
    Math.sin(x * 0.031 + 0.4) * 2 +
    Math.pow((x - half) / half, 2) * 52
  );
}
