// Breathing junctions: shortcuts between corridors that open and close. A
// shut gate blocks movement and sight.

import { clamp, dist, vec, type Vec2 } from "../geom";
import type { TissueMap, Gate } from "./shape";

/** How open a gate is at time t: 0 shut, 1 open. Open for 45% of each cycle. */
export function gateOpenness(g: Gate, t: number): number {
  const u = (((t + g.phase) / g.period) % 1 + 1) % 1;
  const ramp = 0.8 / g.period;
  if (u < 0.45) return Math.min(1, u / ramp, (0.45 - u) / ramp);
  return 0;
}

const gateHalf = 13;

function segPointDist(p: Vec2, a: Vec2, b: Vec2): { d: number; q: Vec2 } {
  const abx = b.x - a.x, aby = b.y - a.y;
  const l2 = abx * abx + aby * aby;
  const u = l2 < 1e-9 ? 0 : clamp(((p.x - a.x) * abx + (p.y - a.y) * aby) / l2, 0, 1);
  const q = vec(a.x + abx * u, a.y + aby * u);
  return { d: dist(p, q), q };
}

/** Push a disc out of every closed gate plug. */
export function pushOutGates(map: TissueMap, t: number, p: Vec2, rad: number): Vec2 {
  let out = p;
  for (const g of map.gates) {
    if (gateOpenness(g, t) > 0.5) continue;
    const { d, q } = segPointDist(out, g.a, g.b);
    if (d < gateHalf + rad) {
      if (d < 1e-6) {
        // Exactly on the plug: push out along its normal.
        const l = dist(g.a, g.b) || 1;
        const nx = -(g.b.y - g.a.y) / l, ny = (g.b.x - g.a.x) / l;
        out = vec(out.x + nx * (gateHalf + rad), out.y + ny * (gateHalf + rad));
      } else {
        const k = (gateHalf + rad - d) / d;
        out = vec(out.x + (out.x - q.x) * k, out.y + (out.y - q.y) * k);
      }
    }
  }
  return out;
}

/** Does a closed gate block the straight line from a to b? */
export function gateBlocks(map: TissueMap, t: number, a: Vec2, b: Vec2): boolean {
  for (const g of map.gates) {
    if (gateOpenness(g, t) > 0.5) continue;
    for (let k = 0; k <= 8; k++) {
      const p = vec(g.a.x + (g.b.x - g.a.x) * k / 8, g.a.y + (g.b.y - g.a.y) * k / 8);
      if (segPointDist(p, a, b).d < gateHalf) return true;
    }
  }
  return false;
}

/** Is p inside a closed gate plug at time t? (For drawing sight areas.) */
export function insideClosedGate(map: TissueMap, t: number, p: Vec2): boolean {
  return map.gates.some((g) => gateOpenness(g, t) <= 0.5 && segPointDist(p, g.a, g.b).d < gateHalf);
}
