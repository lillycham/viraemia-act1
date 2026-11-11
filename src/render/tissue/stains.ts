// Stains: what a cell looks like under each fluorescent label. A stain is
// made once for a cell and kept.

import { ANGLES, membranePoint, type TissueCell } from "../../sim/tissue";
import { TAU, seeded, inner } from "./base";

interface Stain {
  nucleus: { x: number; y: number; r: number; sq: number; rot: number };
  nuclearStain: HTMLCanvasElement;
  fibres: Path2D;
  mitochondria: Path2D;
  puncta: Path2D;
  virions: { x: number; y: number }[];
  factories: { x: number; y: number; r: number }[];
}

const stainCache = new WeakMap<readonly number[], Stain>();

/** A DNA stain on a clear tile, to be added to the scene: built once per cell. */
function nuclearStain(n: Stain["nucleus"], rnd: () => number): HTMLCanvasElement {
  const tile = document.createElement("canvas");
  tile.width = tile.height = Math.ceil((n.r + 14) * 4);
  const ctx = tile.getContext("2d")!;
  ctx.scale(2, 2); ctx.translate(tile.width / 4, tile.height / 4);
  // Out-of-focus light around the nucleus.
  const glow = ctx.createRadialGradient(0, 0, n.r * 0.6, 0, 0, n.r + 13);
  glow.addColorStop(0, "rgba(70,100,255,0.4)"); glow.addColorStop(1, "rgba(70,100,255,0)");
  ctx.fillStyle = glow; ctx.beginPath(); ctx.ellipse(0, 0, n.r + 13, n.r * n.sq + 13, 0, 0, TAU); ctx.fill();
  ctx.save(); ctx.beginPath(); ctx.ellipse(0, 0, n.r, n.r * n.sq, 0, 0, TAU); ctx.clip();
  ctx.fillStyle = "#3d5ae6"; ctx.fillRect(-n.r, -n.r, n.r * 2, n.r * 2);
  // Chromatin: uneven clouds, some dense and bright, some thin.
  for (let i = 0; i < 80; i++) {
    const a = rnd() * TAU, d = Math.sqrt(rnd()) * n.r * 1.05;
    const x = Math.cos(a) * d, y = Math.sin(a) * d * n.sq, r = n.r * (0.08 + rnd() * 0.22);
    const cloud = ctx.createRadialGradient(x, y, 0, x, y, r);
    cloud.addColorStop(0, i % 3 ? "rgba(150,180,255,0.3)" : "rgba(8,14,80,0.4)");
    cloud.addColorStop(1, i % 3 ? "rgba(150,180,255,0)" : "rgba(8,14,80,0)");
    ctx.fillStyle = cloud; ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.fillStyle = "rgba(215,228,255,0.75)";
  for (let i = 0; i < 14; i++) {
    const a = rnd() * TAU, d = Math.sqrt(rnd()) * n.r * 0.9;
    ctx.beginPath(); ctx.arc(Math.cos(a) * d, Math.sin(a) * d * n.sq, 0.8 + rnd() * 1.6, 0, TAU); ctx.fill();
  }
  // Nucleoli take no DNA stain: two or three soft voids, off centre.
  ctx.globalCompositeOperation = "destination-out";
  for (let i = 0, count = 2 + Math.floor(rnd() * 2); i < count; i++) {
    const a = rnd() * TAU, d = n.r * (0.25 + rnd() * 0.35);
    const x = Math.cos(a) * d, y = Math.sin(a) * d * n.sq, r = n.r * (0.1 + rnd() * 0.16);
    const hole = ctx.createRadialGradient(x, y, r * 0.3, x, y, r);
    hole.addColorStop(0, "rgba(0,0,0,0.55)"); hole.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = hole; ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.restore();
  return tile;
}

/** Fixed stain, not fresh noise each frame: the structures belong to this cell. */
export function stainFor(c: TissueCell, seed: number): Stain {
  const hit = stainCache.get(c.radii);
  if (hit) return hit;
  const rnd = seeded(seed * 3571 + c.id * 65537);
  const na = rnd() * TAU, centre = inner(c, na, 0.12 + rnd() * 0.25);
  const clearance = Math.min(...Array.from({ length: ANGLES }, (_, k) => {
    const p = membranePoint(c, k / ANGLES * TAU); return Math.hypot(p.x - centre.x, p.y - centre.y);
  }));
  const nucleus = { ...centre, r: Math.max(10, Math.min(clearance * 0.62, c.rmax * (0.18 + rnd() * 0.1))),
    sq: 0.72 + rnd() * 0.23, rot: rnd() * TAU };
  const fibres = new Path2D(), mitochondria = new Path2D(), puncta = new Path2D();
  const pole = { x: nucleus.x - Math.cos(na) * (nucleus.r + 10), y: nucleus.y - Math.sin(na) * (nucleus.r + 10) };
  // Microtubules leave one centrosome beside the nucleus, wander, and turn to
  // run along the edge of the cell: a mesh, not spokes.
  for (let i = 0; i < 38; i++) {
    const a0 = rnd() * TAU, curl = (rnd() - 0.5) * 1.8, reach = 0.68 + rnd() * 0.24, wobble = rnd() * TAU;
    const sx = pole.x + (rnd() - 0.5) * 14, sy = pole.y + (rnd() - 0.5) * 14;
    fibres.moveTo(sx, sy);
    for (let k = 1; k <= 10; k++) {
      const u = k / 10, tip = inner(c, a0 + curl * u * u + 0.14 * Math.sin(wobble + u * 5), reach);
      fibres.lineTo(sx + (tip.x - sx) * u, sy + (tip.y - sy) * u);
    }
  }
  // Mitochondria are bright wandering threads, not lozenges.
  for (let i = 0; i < 10; i++) {
    let p = inner(c, rnd() * TAU, 0.3 + rnd() * 0.45), heading = rnd() * TAU;
    const steps = 4 + Math.floor(rnd() * 5);
    if (Math.hypot(p.x - nucleus.x, p.y - nucleus.y) < nucleus.r + 8) continue;
    mitochondria.moveTo(p.x, p.y);
    for (let k = 0; k < steps; k++) {
      heading += (rnd() - 0.5) * 1.4;
      p = { x: p.x + Math.cos(heading) * 6, y: p.y + Math.sin(heading) * 6 };
      mitochondria.lineTo(p.x, p.y);
    }
  }
  for (let i = 0; i < 115; i++) {
    const a = rnd() * TAU, d = nucleus.r + 7 + rnd() * rnd() * 65;
    const p = i < 90 ? { x: nucleus.x + Math.cos(a) * d, y: nucleus.y + Math.sin(a) * d } :
      inner(c, a, Math.sqrt(rnd()) * 0.85);
    if (Math.hypot(p.x - nucleus.x, p.y - nucleus.y) < nucleus.r + 4) continue;
    const r = 0.6 + rnd() * 1.4;
    puncta.moveTo(p.x + r, p.y); puncta.arc(p.x, p.y, r, 0, TAU);
  }
  const factories = Array.from({ length: 9 }, () => {
    const a = rnd() * TAU, r = nucleus.r + 14 + rnd() * 40;
    return { x: nucleus.x + Math.cos(a) * r, y: nucleus.y + Math.sin(a) * r * nucleus.sq, r: 5 + rnd() * 9 };
  });
  // Stable positions make the interior fill progressively rather than reshuffle.
  const virions: Stain["virions"] = [];
  const area = c.radii.reduce((sum, r, i) => sum + r * c.radii[(i + 1) % ANGLES], 0) * Math.sin(TAU / ANGLES) / 2;
  const capacity = Math.max(16, Math.min(100, Math.floor(area / 750)));
  const particleRnd = seeded(seed * 6971 + c.id * 32771);
  for (let i = 0; i < capacity * 16 && virions.length < capacity; i++) {
    const p = inner(c, particleRnd() * TAU, Math.sqrt(particleRnd()) * 0.84);
    const dx = p.x - nucleus.x, dy = p.y - nucleus.y;
    const nx = dx * Math.cos(nucleus.rot) + dy * Math.sin(nucleus.rot);
    const ny = -dx * Math.sin(nucleus.rot) + dy * Math.cos(nucleus.rot);
    if (Math.hypot(nx, ny / nucleus.sq) < nucleus.r + 15 ||
      virions.some(v => Math.hypot(p.x - v.x, p.y - v.y) < 18)) continue;
    virions.push(p);
  }
  const stain = { nucleus, nuclearStain: nuclearStain(nucleus, rnd), fibres, mitochondria, puncta, factories, virions };
  stainCache.set(c.radii, stain);
  return stain;
}
