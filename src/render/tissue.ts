// The tissue at virion scale: a dark, grainy extracellular space and whole
// cells around it, each with its nucleus, ER, Golgi and mitochondria. Plain
// cells are grey walls; permissive cells glow blue and wear your receptor.
// Shapes come from the simulation; organelles are decoration, seeded per cell.

import { ANGLES, gateOpenness, insideClosedGate, membranePoint, nearestCell, radiusAt, type TissueCell } from "../sim/tissue";
import type { Macrophage } from "../sim/types";
import type { World } from "../sim/types";
import { interferonForecast, lifeFor, loudnessOf, spreadMakeSeconds, type SpreadCell } from "../sim/spread";
import { pullRules } from "../sim/pull";

const TAU = Math.PI * 2;

export interface View {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const seeded = (seed: number): (() => number) => {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
};

/* ------------------------------------------------------------ background */

let grain: CanvasPattern | null = null;
export function grainPattern(ctx: CanvasRenderingContext2D): CanvasPattern {
  if (grain) return grain;
  const tile = document.createElement("canvas");
  tile.width = tile.height = 256;
  const t = tile.getContext("2d")!;
  t.fillStyle = "#0b0b0c";
  t.fillRect(0, 0, 256, 256);
  const rnd = seeded(77);
  // Blotchy low-frequency mottling, then fine grain: a wet-mount look.
  for (let i = 0; i < 70; i++) {
    const x = rnd() * 256, y = rnd() * 256, r = 10 + rnd() * 30;
    const g = t.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(40,40,44,${0.08 + rnd() * 0.08})`);
    g.addColorStop(1, "rgba(40,40,44,0)");
    t.fillStyle = g;
    for (const ox of [-256, 0, 256]) for (const oy of [-256, 0, 256]) {
      t.save(); t.translate(ox, oy); t.fillRect(x - r, y - r, r * 2, r * 2); t.restore();
    }
  }
  const img = t.getImageData(0, 0, 256, 256);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rnd() - 0.5) * 14;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
  }
  t.putImageData(img, 0, 0);
  grain = ctx.createPattern(tile, "repeat")!;
  return grain;
}

/* ------------------------------------------------------------ cell art */

interface Art {
  readonly outline: Path2D;
  readonly nucleus: { x: number; y: number; r: number; rot: number; sq: number };
  readonly er: Path2D;
  readonly golgi: Path2D;
  readonly mito: { x: number; y: number; a: number; l: number }[];
  readonly vesicles: { x: number; y: number; r: number }[];
}

const artCache = new WeakMap<readonly number[], Art>();

/** A point inside the cell at a fraction of the way to the membrane. */
const inner = (c: TissueCell, a: number, f: number) => {
  const r = radiusAt(c, a) * f;
  return { x: c.c.x + Math.cos(a) * r, y: c.c.y + Math.sin(a) * r };
};

function artFor(c: TissueCell, seed: number): Art {
  const hit = artCache.get(c.radii);
  if (hit) return hit;
  const rnd = seeded(seed * 7919 + c.id * 104729 + 13);

  // The outline through midpoints, so the polygon reads as a smooth membrane.
  const outline = new Path2D();
  const pts = Array.from({ length: ANGLES }, (_, k) => membranePoint(c, (k / ANGLES) * TAU));
  const mid = (i: number) => {
    const a = pts[i % ANGLES], b = pts[(i + 1) % ANGLES];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  const m0 = mid(0);
  outline.moveTo(m0.x, m0.y);
  for (let k = 1; k <= ANGLES; k++) {
    const p = pts[k % ANGLES], m = mid(k);
    outline.quadraticCurveTo(p.x, p.y, m.x, m.y);
  }
  outline.closePath();

  // The nucleus sits off-centre, the Golgi beside it facing the cell's middle.
  const na = rnd() * TAU;
  const nAt = inner(c, na, 0.32);
  const minR = Math.min(...c.radii);
  const nucleus = { ...nAt, r: Math.min(minR * 0.5, 34 + rnd() * 26), rot: rnd() * TAU, sq: 0.8 + rnd() * 0.2 };

  // ER: curved cisternae parallel to the membrane, with flared ends (the
  // H shapes of a fixed section).
  const er = new Path2D();
  const sheets = 16 + Math.floor(rnd() * 8);
  for (let i = 0; i < sheets; i++) {
    const a0 = rnd() * TAU;
    const span = 0.18 + rnd() * 0.3;
    const f = 0.4 + rnd() * 0.48;
    const p0 = inner(c, a0, f);
    if (Math.hypot(p0.x - nucleus.x, p0.y - nucleus.y) < nucleus.r + 16) continue;
    const steps = 10;
    const line: { x: number; y: number }[] = [];
    for (let k = 0; k <= steps; k++) line.push(inner(c, a0 + (span * k) / steps, f));
    er.moveTo(line[0].x, line[0].y);
    for (const p of line.slice(1)) er.lineTo(p.x, p.y);
    for (const [end, prev] of [[line[0], line[1]], [line[steps], line[steps - 1]]]) {
      const dx = end.x - prev.x, dy = end.y - prev.y, l = Math.hypot(dx, dy) || 1;
      const nx = -dy / l * 6, ny = dx / l * 6;
      er.moveTo(end.x - nx, end.y - ny);
      er.lineTo(end.x + nx, end.y + ny);
    }
  }

  // Golgi: a fan of short stacked arcs.
  const golgi = new Path2D();
  const ga = na + Math.PI + (rnd() - 0.5) * 0.8;
  const gAt = inner(c, ga, 0.18);
  const facing = Math.atan2(nucleus.y - gAt.y, nucleus.x - gAt.x);
  for (let k = 0; k < 5; k++) {
    const rr = 16 + k * 5;
    const ox = gAt.x - Math.cos(facing) * k * 3, oy = gAt.y - Math.sin(facing) * k * 3;
    golgi.moveTo(ox + Math.cos(facing - 0.8) * rr, oy + Math.sin(facing - 0.8) * rr);
    golgi.arc(ox, oy, rr, facing - 0.8, facing + 0.8);
  }

  const mito = Array.from({ length: 4 + Math.floor(rnd() * 4) }, () => {
    const p = inner(c, rnd() * TAU, 0.45 + rnd() * 0.35);
    return { ...p, a: rnd() * TAU, l: 10 + rnd() * 8 };
  });
  const vesicles = Array.from({ length: 8 + Math.floor(rnd() * 8) }, () => {
    const p = inner(c, rnd() * TAU, 0.3 + rnd() * 0.6);
    return { ...p, r: 2 + rnd() * 3 };
  });

  const art = { outline, nucleus, er, golgi, mito, vesicles };
  artCache.set(c.radii, art);
  return art;
}

interface Tint {
  readonly fill: [string, string, string];
  readonly organelle: string;
  readonly nucleus: string;
  readonly rimOuter: string;
  readonly rim: string;
  readonly rimInner: string;
}

const plainTint: Tint = {
  fill: ["#262628", "#2b2b2e", "#3a3a3e"],
  organelle: "rgba(128,128,136,0.6)",
  nucleus: "rgba(70,70,76,0.75)",
  rimOuter: "rgba(190,190,196,0.10)",
  rim: "#a9a9ae",
  rimInner: "rgba(20,20,22,0.6)",
};
const permissiveTint: Tint = {
  fill: ["#05244a", "#083a74", "#0f5cb0"],
  organelle: "rgba(30,120,230,0.65)",
  nucleus: "rgba(24,90,190,0.55)",
  rimOuter: "rgba(20,150,255,0.22)",
  rim: "#16a2ff",
  rimInner: "rgba(150,225,255,0.55)",
};
const infectedTint: Tint = {
  fill: ["#2a0e14", "#3d121b", "#6a1a26"],
  organelle: "rgba(220,70,80,0.5)",
  nucleus: "rgba(150,40,60,0.55)",
  rimOuter: "rgba(255,60,60,0.2)",
  rim: "#ff4a4f",
  rimInner: "rgba(255,170,170,0.45)",
};

/** How a cell is stained: its colours, whether its rim glows, and whether it throbs. */
interface Look { readonly tint: Tint; readonly glow: boolean; readonly throb: boolean; }

/** Act 1 colours a cell by receptor and infection. */
const lookOf = (c: TissueCell): Look => ({
  tint: c.infected ? infectedTint : c.permissive ? permissiveTint : plainTint,
  glow: c.permissive, throb: c.infected,
});

function drawCell(ctx: CanvasRenderingContext2D, c: TissueCell, seed: number, clock: number, look = lookOf(c)): void {
  const art = artFor(c, seed);
  const t = look.tint;

  // A wide soft rim first: the glow of a stained membrane.
  ctx.lineJoin = "round";
  if (look.glow) {
    const pulse = look.throb ? 0.6 + 0.4 * Math.sin(clock * 3) : 1;
    ctx.globalAlpha = pulse;
    for (const [w, a] of [[34, 0.12], [20, 0.22], [11, 0.4]] as const) {
      ctx.strokeStyle = t.rimOuter.replace(/[\d.]+\)$/, `${a})`);
      ctx.lineWidth = w;
      ctx.stroke(art.outline);
    }
    ctx.globalAlpha = 1;
  } else {
    ctx.strokeStyle = t.rimOuter;
    ctx.lineWidth = 12;
    ctx.stroke(art.outline);
  }

  const g = ctx.createRadialGradient(c.c.x, c.c.y, 0, c.c.x, c.c.y, c.rmax);
  g.addColorStop(0, t.fill[0]);
  g.addColorStop(0.72, t.fill[1]);
  g.addColorStop(1, t.fill[2]);
  ctx.fillStyle = g;
  ctx.fill(art.outline);

  ctx.save();
  ctx.clip(art.outline);
  const n = art.nucleus;
  ctx.fillStyle = t.nucleus;
  ctx.beginPath();
  ctx.ellipse(n.x, n.y, n.r, n.r * n.sq, n.rot, 0, TAU);
  ctx.fill();
  ctx.setLineDash([2, 3]);
  ctx.strokeStyle = t.organelle;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = t.organelle;
  ctx.beginPath();
  ctx.arc(n.x + n.r * 0.2, n.y - n.r * 0.1, n.r * 0.13, 0, TAU);
  ctx.fill();

  ctx.lineCap = "round";
  ctx.strokeStyle = t.organelle;
  ctx.lineWidth = 4;
  ctx.stroke(art.er);
  ctx.lineWidth = 3;
  ctx.stroke(art.golgi);

  for (const m of art.mito) {
    ctx.save();
    ctx.translate(m.x, m.y);
    ctx.rotate(m.a);
    ctx.beginPath();
    ctx.ellipse(0, 0, m.l, 6, 0, 0, TAU);
    ctx.fillStyle = t.organelle;
    ctx.fill();
    ctx.beginPath();
    for (let k = -m.l + 4; k <= m.l - 4; k += 3) ctx.lineTo(k, (k / 3) % 2 ? -3 : 3);
    ctx.strokeStyle = t.fill[0];
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }
  ctx.fillStyle = t.organelle;
  for (const v of art.vesicles) {
    ctx.beginPath();
    ctx.arc(v.x, v.y, v.r, 0, TAU);
    ctx.fill();
  }
  // Darken just inside the membrane, so the rim reads as a lit edge.
  ctx.strokeStyle = t.rimInner;
  ctx.lineWidth = 10;
  ctx.globalAlpha = look.glow ? 0.35 : 1;
  ctx.stroke(art.outline);
  ctx.globalAlpha = 1;
  ctx.restore();

  ctx.strokeStyle = t.rim;
  ctx.lineWidth = look.glow ? 4 : 4.5;
  ctx.stroke(art.outline);
  if (look.glow) {
    ctx.strokeStyle = "rgba(200,240,255,0.7)";
    ctx.lineWidth = 1.2;
    ctx.stroke(art.outline);
  }

  if (c.pulse > 0) {
    ctx.globalAlpha = Math.min(1, c.pulse);
    ctx.strokeStyle = "#ffd0d0";
    ctx.lineWidth = 3 + (1.4 - c.pulse) * 30;
    ctx.globalAlpha = c.pulse / 1.4 * 0.5;
    ctx.stroke(art.outline);
    ctx.globalAlpha = 1;
  }
}

function drawReceptors(ctx: CanvasRenderingContext2D, c: TissueCell, clock: number): void {
  if (!c.permissive || c.infected) return;
  ctx.lineCap = "round";
  for (const r of c.receptors) {
    const dx = Math.cos(r.angle), dy = Math.sin(r.angle);
    const wob = Math.sin(clock * 1.7 + r.angle * 5) * 0.12;
    const fork = { x: r.base.x + dx * 8, y: r.base.y + dy * 8 };
    ctx.strokeStyle = "#1a78e0";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(r.base.x, r.base.y);
    ctx.lineTo(fork.x, fork.y);
    ctx.stroke();
    ctx.strokeStyle = "#4fc8ff";
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (const s of [-1, 1]) {
      const a = r.angle + s * 0.55 + wob;
      ctx.moveTo(fork.x, fork.y);
      ctx.lineTo(fork.x + Math.cos(a) * 8, fork.y + Math.sin(a) * 8);
    }
    ctx.stroke();
    ctx.fillStyle = "#b6ecff";
    for (const s of [-1, 1]) {
      const a = r.angle + s * 0.55 + wob;
      ctx.beginPath();
      ctx.arc(fork.x + Math.cos(a) * 8.5, fork.y + Math.sin(a) * 8.5, 1.4, 0, TAU);
      ctx.fill();
    }
  }
}

/* ------------------------------------------------------------ scene */

export function drawScene(ctx: CanvasRenderingContext2D, world: World, clock: number, view: View): void {
  ctx.fillStyle = grainPattern(ctx);
  ctx.fillRect(view.x - 10, view.y - 10, view.w + 20, view.h + 20);

  drawExit(ctx, world, clock);
  // Clearings: a slightly paler floor, so the open spaces read as places.
  for (const c of world.map.clearings) {
    const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, world.env.clearingRadius * 1.6);
    g.addColorStop(0, "rgba(120,130,140,0.07)");
    g.addColorStop(1, "rgba(120,130,140,0)");
    ctx.fillStyle = g;
    ctx.fillRect(c.x - 400, c.y - 400, 800, 800);
  }

  const visible = world.cells.filter((c) =>
    c.c.x + c.rmax + 40 > view.x && c.c.x - c.rmax - 40 < view.x + view.w &&
    c.c.y + c.rmax + 40 > view.y && c.c.y - c.rmax - 40 < view.y + view.h);
  const sp = world.spread;
  if (sp) {
    drawCapillary(ctx, world, clock);
    // Interferon first, under the cells: a haze that thickens as the wave arrives.
    for (const c of visible) drawInterferon(ctx, c, sp.cells[c.id], clock);
    const turnsIn = interferonForecast(world);
    for (const c of visible) drawFluorescentCell(ctx, world, c, sp.cells[c.id], clock, turnsIn[c.id]);
    for (const c of visible) drawFactory(ctx, world, c, sp.cells[c.id], sp.selected === c.id, clock);
  } else {
    for (const c of visible) drawCell(ctx, c, world.seed, clock);
    for (const c of visible) drawReceptors(ctx, c, clock);
  }
  drawGates(ctx, world, clock);

  for (const m of world.macrophages) drawSight(ctx, world, m, clock);
  if (sp) drawStreams(ctx, world, clock); else drawRoute(ctx, world, clock);
  if (sp) drawPulls(ctx, world, clock);
  drawMacrophages(ctx, world, clock);
  if (sp) drawStainedVirions(ctx, world); else drawVirions(ctx, world, clock);
  drawEffects(ctx, world, sp ? view.w / 1280 * 1.6 : 1);
}

/* ------------------------------------------------------------ act 2 */

// Act 2 is drawn as a fluorescence image: black where nothing is stained, and
// light added where something is. A colour belongs to a channel (the thing
// that was labelled), never to a cell, so game state shows as which channels
// a cell lights up.
const channel = {
  /** Every nucleus. */
  dna: "#4f6dff",
  /** Cytoskeleton and membrane: dim, and in every cell. */
  structure: "#b4bcff",
  /** The membrane of a cell you can take. */
  receptor: "#2fd4ff",
  /** Viral protein: it fills a factory as the cell wears out. */
  viral: "#ff3d7f",
  /** Interferon-stimulated genes, switched on. */
  antiviral: "#c8f04a",
} as const;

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
function stainFor(c: TissueCell, seed: number): Stain {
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

interface Adhesion { dx: number; dy: number; strength: number }
const adhesionCache = new WeakMap<readonly number[], readonly Adhesion[]>();
const membraneCache = new WeakMap<readonly number[], readonly { x: number; y: number }[]>();

function membraneSamples(c: TissueCell): readonly { x: number; y: number }[] {
  const hit = membraneCache.get(c.radii);
  if (hit) return hit;
  const points = Array.from({ length: ANGLES }, (_, k) => membranePoint(c, k / ANGLES * TAU));
  membraneCache.set(c.radii, points);
  return points;
}

/** Perpendicular distance to neighbours, so contact seams do not cross or overlap. */
function adhesionFor(c: TissueCell, w: World): readonly Adhesion[] {
  const hit = adhesionCache.get(c.radii);
  if (hit) return hit;
  const neighbours = w.cells.filter(other => other.id !== c.id &&
    Math.hypot(other.c.x - c.c.x, other.c.y - c.c.y) < c.rmax + other.rmax + 18);
  const contacts = Array.from({ length: ANGLES }, (_, k): Adhesion => {
    const p = membranePoint(c, k / ANGLES * TAU);
    let nearest = 18, contact: Adhesion = { dx: 0, dy: 0, strength: 0 };
    for (const other of neighbours) {
      if (Math.hypot(p.x - other.c.x, p.y - other.c.y) > other.rmax + 18) continue;
      const samples = membraneSamples(other);
      for (let j = 0; j < ANGLES; j++) {
        const a = samples[j], b = samples[(j + 1) % ANGLES];
        const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
        const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
        const q = { x: a.x + t * dx, y: a.y + t * dy }, d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d >= nearest) continue;
        nearest = d;
        const u = Math.max(0, Math.min(1, (18 - d) / 10));
        contact = { dx: q.x - p.x, dy: q.y - p.y, strength: u * u * (3 - 2 * u) };
      }
    }
    return contact;
  });
  adhesionCache.set(c.radii, contacts);
  return contacts;
}

/** Free edges breathe inward; compressed contact patches keep a thin separation. */
function livingOutline(c: TissueCell, w: World, clock: number, dead: boolean): Path2D {
  const adhesion = adhesionFor(c, w);
  const contacts = w.virions.filter(v => v.alive && (v.enteringCell === c.id && v.entering > 0 ||
    v.bump > 0 && Math.abs(Math.hypot(v.pos.x - c.c.x, v.pos.y - c.c.y) -
      radiusAt(c, Math.atan2(v.pos.y - c.c.y, v.pos.x - c.c.x))) < 24));
  const points = Array.from({ length: ANGLES }, (_, k) => {
    const a = k / ANGLES * TAU;
    const stick = adhesion[k];
    // Broad lobes travel slowly around the free edge. Contact patches stay anchored.
    let dent = dead ? 2 : (5 + 4.5 * Math.sin(a * 3 + clock * 1.1 + c.id) *
      Math.sin(a * 2 - clock * 0.65)) * (1 - stick.strength * 0.95);
    for (const v of contacts) {
      const p = v.bindAt && v.entering > 0 ? v.bindAt : v.pos;
      const ca = Math.atan2(p.y - c.c.y, p.x - c.c.x);
      const delta = Math.atan2(Math.sin(a - ca), Math.cos(a - ca));
      const strength = v.entering > 0 ? Math.sin(Math.PI * Math.min(1, v.entering / w.env.entryTime)) : Math.min(1, v.bump * 4);
      dent += 12 * strength * Math.exp(-delta * delta / 0.02);
    }
    const r = radiusAt(c, a) - Math.min(16, dent);
    const gap = Math.hypot(stick.dx, stick.dy);
    // Each neighbour contributes half the correction towards a six-unit seam.
    // There is no oscillating attraction at a contact: the membranes cannot merge.
    const pull = gap > 0.001 ? (gap - 6) / (2 * gap) : 0;
    return { x: c.c.x + Math.cos(a) * r + stick.dx * stick.strength * pull,
      y: c.c.y + Math.sin(a) * r + stick.dy * stick.strength * pull };
  });
  const outline = new Path2D();
  const mid = (i: number) => ({ x: (points[i % ANGLES].x + points[(i + 1) % ANGLES].x) / 2,
    y: (points[i % ANGLES].y + points[(i + 1) % ANGLES].y) / 2 });
  const first = mid(0); outline.moveTo(first.x, first.y);
  for (let k = 1; k <= ANGLES; k++) {
    const p = points[k % ANGLES], m = mid(k); outline.quadraticCurveTo(p.x, p.y, m.x, m.y);
  }
  outline.closePath();
  return outline;
}

// Apoptosis is told by the renderer alone: the simulation only says "dead".
const diedAt = new WeakMap<readonly number[], number>();
const seenAlive = new WeakSet<readonly number[]>();

/** Seconds since this cell was seen to die. A cell first met dead is long gone. */
function sinceDeath(c: TissueCell, dead: boolean, clock: number): number {
  if (!dead) { seenAlive.add(c.radii); diedAt.delete(c.radii); return 0; }
  let at = diedAt.get(c.radii);
  if (at === undefined) { at = seenAlive.has(c.radii) ? clock : -Infinity; diedAt.set(c.radii, at); }
  return clock < at ? Infinity : clock - at;
}

const ramp = (t: number, from: number, to: number) => Math.max(0, Math.min(1, (t - from) / (to - from)));
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

/** Seconds of warning the forecast gives before a cell you could take is lost. */
const forecastWindow = 20;

function drawFluorescentCell(ctx: CanvasRenderingContext2D, w: World, c: TissueCell, s: SpreadCell, clock: number, turnsIn = Infinity): void {
  const stain = stainFor(c, w.seed), n = stain.nucleus;
  const dead = s.state === "dead", infected = s.state === "infected", antiviral = s.state === "antiviral";
  const takeable = s.state === "healthy" && s.susceptible;
  const life = infected ? Math.max(0, s.life / lifeFor(w.family)) : dead ? 0 : 1;
  const outline = livingOutline(c, w, clock, dead);
  // The stages of a death: the nucleus condenses (pyknosis), then breaks up
  // (karyorrhexis), while the membrane blebs and the cell goes dark.
  const gone = sinceDeath(c, dead, clock);
  const pyknosis = ramp(gone, 0, 4), rhexis = ramp(gone, 4, 9);
  // Which label took on this cell's membrane and cytoplasm, and how strongly.
  const label = infected ? channel.viral : antiviral ? channel.antiviral : takeable ? channel.receptor : channel.structure;
  // A factory glows as loud as the host hears it: it brightens at once when
  // it wakes, and dims over the seconds its noise takes to die away.
  const loud = infected ? loudnessOf(s) : 0;
  const lit = infected ? mix(0.45, 0.8 + 0.2 * Math.sin(clock * 3), loud) :
    antiviral ? 0.7 : takeable ? 1.3 : dead ? mix(0.4, 0.12, pyknosis) : 0.3;
  // A cell you cannot use sits back: the eye should land on the ones that matter.
  const plain = s.state === "healthy" && !s.susceptible;
  ctx.save();
  // A cell holds no grain: it is cleaner and darker than the medium around it.
  ctx.globalAlpha = 0.45; ctx.fillStyle = "#020308"; ctx.fill(outline);
  ctx.clip(outline);
  // From here on everything is light, added to the dark.
  ctx.globalCompositeOperation = "lighter";
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  const haze = ctx.createRadialGradient(n.x, n.y, n.r * 0.6, n.x, n.y, c.rmax * 1.3);
  // The cytoplasm takes the label; the nucleus keeps its own colour.
  haze.addColorStop(0, "rgba(0,0,0,0)"); haze.addColorStop(0.07, label); haze.addColorStop(1, "rgba(0,0,0,0)");
  ctx.globalAlpha = 0.1 + 0.24 * lit; ctx.fillStyle = haze; ctx.fill(outline);
  ctx.strokeStyle = label;
  for (const [width, alpha] of [[44, 0.05], [22, 0.09], [9, 0.2]] as const) {
    ctx.globalAlpha = alpha * lit; ctx.lineWidth = width; ctx.stroke(outline);
  }

  const tone = dead ? mix(0.45, 0.15, pyknosis) : plain ? 0.6 : 0.45 + 0.55 * life;
  ctx.strokeStyle = channel.structure;
  for (const [width, alpha] of [[4, 0.04], [1, 0.24]] as const) {
    ctx.globalAlpha = alpha * tone; ctx.lineWidth = width; ctx.stroke(stain.fibres);
  }
  for (const [width, alpha] of [[5, 0.05], [1.8, 0.3]] as const) {
    ctx.globalAlpha = alpha * tone; ctx.lineWidth = width; ctx.stroke(stain.mitochondria);
  }
  ctx.fillStyle = antiviral ? channel.antiviral : channel.structure;
  ctx.globalAlpha = (antiviral ? 0.6 : 0.22) * tone; ctx.fill(stain.puncta);

  // A dying nucleus shrinks and, packed tight, stains brighter than a live one.
  ctx.save(); ctx.translate(n.x, n.y); ctx.rotate(n.rot);
  const size = stain.nuclearStain.width / 2 * mix(1, 0.55, pyknosis);
  for (const alpha of dead ? [(1 - rhexis), 0.7 * pyknosis * (1 - rhexis)] : [plain ? 0.5 : 0.7 + 0.3 * life]) {
    ctx.globalAlpha = alpha; ctx.drawImage(stain.nuclearStain, -size / 2, -size / 2, size, size);
  }
  ctx.restore();
  // Then it breaks into dense beads that drift apart and slowly dim.
  if (rhexis > 0) for (let i = 0; i < 6; i++) {
    const to = stain.factories[i], spread = 0.12 + 0.5 * Math.sqrt(rhexis);
    const x = n.x + (to.x - n.x) * spread, y = n.y + (to.y - n.y) * spread, r = n.r * (0.16 + (i % 3) * 0.05);
    const bead = ctx.createRadialGradient(x, y, 0, x, y, r * 1.8);
    bead.addColorStop(0, "#c4d2ff"); bead.addColorStop(0.45, channel.dna); bead.addColorStop(1, "rgba(0,0,0,0)");
    ctx.globalAlpha = ramp(gone, 4, 5.5) * mix(1, 0.35, ramp(gone, 10, 20));
    ctx.fillStyle = bead; ctx.fillRect(x - r * 2, y - r * 2, r * 4, r * 4);
  }

  if (infected || dead) {
    const full = 1 - life, power = dead ? mix(0.7, 0.15, ramp(gone, 0, 7)) : mix(0.45, 1, loud);
    // Replication sites beside the nucleus swell as the cell is used up.
    if (infected) for (let i = 0; i < stain.factories.length; i++) {
      const p = stain.factories[i], r = p.r * (1.6 + 1.2 * full);
      const site = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      site.addColorStop(0, channel.viral); site.addColorStop(1, "rgba(0,0,0,0)");
      ctx.globalAlpha = (0.3 + 0.4 * full) * power * (0.85 + 0.15 * Math.sin(clock * 1.8 + i));
      ctx.fillStyle = site; ctx.fillRect(p.x - r, p.y - r, r * 2, r * 2);
    }
    const count = Math.min(stain.virions.length,
      Math.ceil(3 + Math.pow(full, 0.9) * Math.max(0, stain.virions.length - 3)));
    const blur = new Path2D(), core = new Path2D();
    for (let i = 0; i < count; i++) {
      const p = stain.virions[i];
      const r = 1 + (i * 7 % 5) * 0.35;
      blur.moveTo(p.x + r * 3, p.y); blur.arc(p.x, p.y, r * 3, 0, TAU);
      core.moveTo(p.x + r, p.y); core.arc(p.x, p.y, r, 0, TAU);
    }
    ctx.globalAlpha = 0.3 * power; ctx.fillStyle = channel.viral; ctx.fill(blur);
    ctx.globalAlpha = 0.9 * power; ctx.fillStyle = "#ffd3e2"; ctx.fill(core);
  }
  ctx.restore();
  // The membrane itself: a thin line of the label, beaded where receptors cluster.
  ctx.save();
  ctx.globalCompositeOperation = "lighter"; ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.strokeStyle = label; ctx.lineWidth = 1.2; ctx.globalAlpha = Math.min(1, 0.2 + 0.6 * lit); ctx.stroke(outline);
  // Blebs: the dying membrane balloons out in bubbles, which then fade to faint bodies.
  if (dead && gone > 1) {
    const blebs = new Path2D();
    for (let i = 0; i < 11; i++) {
      const u = (i * 0.618 + c.id * 0.37) % 1, a = (i / 11 + u * 0.06) * TAU;
      const grown = ramp(gone, 1 + u * 5, 2.5 + u * 5);
      if (grown <= 0) continue;
      const r = (5 + ((i * 5) % 4) * 2.4) * grown * (1 + 0.08 * Math.sin(clock * 5 + i) * (1 - ramp(gone, 8, 11)));
      const p = inner(c, a, 1);
      blebs.moveTo(p.x + r, p.y); blebs.arc(p.x, p.y, r, 0, TAU);
    }
    const left = mix(1, 0.3, ramp(gone, 9, 14));
    ctx.fillStyle = channel.structure; ctx.globalAlpha = 0.14 * left; ctx.fill(blebs);
    ctx.strokeStyle = channel.structure; ctx.lineWidth = 1.4; ctx.globalAlpha = 0.8 * left; ctx.stroke(blebs);
  }
  if (takeable) {
    ctx.setLineDash([1.5, 9]); ctx.strokeStyle = "#bff2ff"; ctx.lineWidth = 4; ctx.globalAlpha = 0.85;
    ctx.stroke(outline); ctx.setLineDash([]);
  }
  // The forecast: a cell about to turn antiviral shows it on its membrane,
  // harder as the time runs out, and counts down the last ten seconds.
  if (takeable && turnsIn < forecastWindow) {
    const urgency = 1 - turnsIn / forecastWindow;
    ctx.strokeStyle = channel.antiviral;
    ctx.lineWidth = 16; ctx.globalAlpha = 0.22 * urgency; ctx.stroke(outline);
    ctx.lineWidth = 3 + 5 * urgency;
    ctx.globalAlpha = urgency * (turnsIn < 5 ? 0.75 + 0.25 * Math.sin(clock * 10) : 0.85);
    ctx.stroke(outline);
    if (turnsIn < 10) {
      const at = inner(c, Math.atan2(c.c.y - n.y, c.c.x - n.x), 0.5);
      ctx.globalAlpha = 0.95; ctx.fillStyle = channel.antiviral;
      ctx.font = "600 54px ui-monospace, Menlo, monospace"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(String(Math.ceil(turnsIn)), at.x, at.y);
    }
  }
  // A broad, bright cup wraps around the binding virion, then draws inward.
  for (const v of w.virions) {
    if (!v.alive || v.entering <= 0 || v.enteringCell !== c.id || !v.bindAt) continue;
    const a = Math.atan2(v.bindAt.y - c.c.y, v.bindAt.x - c.c.x);
    const progress = 1 - Math.min(1, v.entering / w.env.entryTime);
    const phase = Math.sin(Math.PI * progress);
    ctx.save(); ctx.translate(v.bindAt.x, v.bindAt.y); ctx.rotate(a);
    const cup = new Path2D();
    cup.moveTo(-3, -24);
    cup.quadraticCurveTo(-20 - 8 * phase, 0, -3, 24);
    // The two lips close round the particle before it disappears into the cell.
    const opening = 13 * (1 - progress) + 3;
    cup.moveTo(-3, -24); cup.quadraticCurveTo(18, -23, 16 - 15 * progress, -opening);
    cup.moveTo(-3, 24); cup.quadraticCurveTo(18, 23, 16 - 15 * progress, opening);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const [width, alpha] of [[16, 0.12], [7, 0.4], [3.5, 1]] as const) {
      ctx.globalAlpha = (0.55 + 0.45 * phase) * alpha; ctx.strokeStyle = "#bcefff";
      ctx.lineWidth = width; ctx.stroke(cup);
    }
    ctx.restore();
  }
  ctx.restore();
}

/** Interferon reaching a cell: a yellow-green haze that grows towards the switch. */
function drawInterferon(ctx: CanvasRenderingContext2D, c: TissueCell, s: SpreadCell, clock: number): void {
  if (s.ifn < 0.05 || s.state === "dead") return;
  const k = Math.min(1, s.ifn);
  const r = c.rmax * (1.05 + 0.25 * k);
  const g = ctx.createRadialGradient(c.c.x, c.c.y, c.rmax * 0.6, c.c.x, c.c.y, r);
  const a = (s.state === "antiviral" ? 0.16 : 0.1 + 0.22 * k) * (0.85 + 0.15 * Math.sin(clock * 2 + c.id));
  g.addColorStop(0, `rgba(200,255,90,${a})`);
  g.addColorStop(1, "rgba(200,255,90,0)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(c.c.x, c.c.y, r, 0, TAU);
  ctx.fill();
  // A healthy cell close to switching gets a warning ring: the share it has heard.
  if (s.state === "healthy" && s.susceptible && s.ifn > 0.2) {
    ctx.strokeStyle = `rgba(220,255,120,${0.25 + 0.5 * k})`;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(c.c.x, c.c.y, c.rmax * 0.42, -Math.PI / 2, -Math.PI / 2 + TAU * k);
    ctx.stroke();
  }
}

/** A factory: a ring for the life it has left, a tick for each virion it makes. */
function drawFactory(ctx: CanvasRenderingContext2D, w: World, c: TissueCell, s: SpreadCell, selected: boolean, clock: number): void {
  if (s.state !== "infected") return;
  const life = Math.max(0, s.life / lifeFor(w.family));
  const n = stainFor(c, w.seed).nucleus;
  const marker = inner(c, Math.atan2(c.c.y - n.y, c.c.x - n.x), 0.55);
  const r = 24;
  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(255,90,90,0.25)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(marker.x, marker.y, r, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = life < 0.25 ? `rgba(255,200,150,${0.6 + 0.4 * Math.sin(clock * 8)})` : "#ff6b6b";
  ctx.beginPath();
  ctx.arc(marker.x, marker.y, r, -Math.PI / 2, -Math.PI / 2 + TAU * life);
  ctx.stroke();
  // What it makes, in the middle.
  const each = spreadMakeSeconds(w) * (s.product === "decoys" ? 0.7 : 1);
  const made = s.product === "suppressor" ? 1 : Math.min(1, s.progress / each);
  ctx.fillStyle = s.product === "decoys" ? "#ffb54a" : s.product === "suppressor" ? "#b9e85a" : "#ff5a50";
  ctx.globalAlpha = 0.35 + 0.65 * made;
  ctx.beginPath();
  ctx.arc(marker.x, marker.y, 5 + 4 * made, 0, TAU);
  ctx.fill();
  ctx.globalAlpha = 1;
  if (selected) {
    ctx.setLineDash([10, 8]);
    ctx.lineDashOffset = -clock * 20;
    ctx.strokeStyle = "rgba(255,240,200,0.9)";
    ctx.lineWidth = 2.5;
    ctx.stroke(livingOutline(c, w, clock, false));
    ctx.setLineDash([]);
  }
}

/** Every stream: a faint lane with dashes flowing towards where it ends. */
function drawStreams(ctx: CanvasRenderingContext2D, w: World, clock: number): void {
  const sp = w.spread!;
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  for (const st of sp.streams) {
    const pts = st.route.points;
    if (pts.length < 2) continue;
    const live = st.cell >= 0 && sp.cells[st.cell].stream === st.id;
    const lit = live && st.cell === sp.selected;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.strokeStyle = live ? "rgba(255,120,110,0.16)" : "rgba(255,255,255,0.07)";
    ctx.lineWidth = 12;
    ctx.stroke();
    ctx.setLineDash([12, 14]);
    ctx.lineDashOffset = -clock * 40;
    // A stream no factory feeds any more is only stragglers: keep it faint.
    ctx.strokeStyle = lit ? "rgba(255,230,220,0.95)" : live ? "rgba(255,170,160,0.6)" : "rgba(230,236,244,0.18)";
    ctx.lineWidth = lit ? 3 : 2;
    ctx.stroke();
    ctx.setLineDash([]);
    // The cell the stream is aimed at, while it can still be taken.
    const target = st.target >= 0 && sp.cells[st.target].state === "healthy" && sp.cells[st.target].susceptible ? w.cells[st.target] : null;
    if (target) {
      ctx.setLineDash([8, 10]);
      ctx.lineDashOffset = clock * 16;
      ctx.strokeStyle = lit ? "rgba(255,230,220,0.9)" : "rgba(255,170,160,0.5)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(target.c.x, target.c.y, target.rmax + 14, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (!live && st.cell >= 0) continue;
    const end = pts[pts.length - 1];
    ctx.beginPath();
    ctx.arc(end.x, end.y, 9 + Math.sin(clock * 4) * 2, 0, TAU);
    ctx.strokeStyle = lit ? "rgba(255,240,230,0.95)" : "rgba(255,200,190,0.55)";
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Pulls: a signal in the tissue. A soft bloom where virions gather, rings
 * drawn inwards like a scent being followed, and an arc for the time it has left.
 */
function drawPulls(ctx: CanvasRenderingContext2D, w: World, clock: number): void {
  const sp = w.spread!;
  for (const p of sp.pulls) {
    const k = p.life / pullRules.life;
    const fade = Math.min(1, p.life / 4);
    const g = ctx.createRadialGradient(p.pos.x, p.pos.y, 0, p.pos.x, p.pos.y, pullRules.gather * 1.8);
    g.addColorStop(0, `rgba(140,230,255,${0.16 * fade})`);
    g.addColorStop(1, "rgba(140,230,255,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.pos.x, p.pos.y, pullRules.gather * 1.8, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = `rgba(160,235,255,${0.5 * fade})`;
    ctx.lineWidth = 3;
    for (let r = 0; r < 3; r++) {
      const u = 1 - ((clock * 0.5 + r / 3) % 1);
      ctx.globalAlpha = u;
      ctx.beginPath();
      ctx.arc(p.pos.x, p.pos.y, 30 + u * pullRules.gather, 0, TAU);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = `rgba(200,245,255,${0.9 * fade})`;
    ctx.lineWidth = 6;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(p.pos.x, p.pos.y, 22, -Math.PI / 2, -Math.PI / 2 + TAU * k);
    ctx.stroke();
    ctx.fillStyle = `rgba(220,250,255,${fade})`;
    ctx.beginPath();
    ctx.arc(p.pos.x, p.pos.y, 7, 0, TAU);
    ctx.fill();
  }
}

/** The blood: a capillary cut across, red cells tumbling through it. */
function drawCapillary(ctx: CanvasRenderingContext2D, w: World, clock: number): void {
  const cap = w.spread!.capillary;
  // A surge: the blood's call, a wide red bloom that throbs.
  const surging = w.spread!.surge > 0;
  const bloom = surging ? 7 + Math.sin(clock * 5) * 1.2 : 3;
  const g = ctx.createRadialGradient(cap.x, cap.y, cap.r * 0.3, cap.x, cap.y, cap.r * bloom);
  g.addColorStop(0, surging ? "rgba(255,70,90,0.45)" : "rgba(255,70,90,0.28)");
  g.addColorStop(1, "rgba(255,70,90,0)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cap.x, cap.y, cap.r * bloom, 0, TAU);
  ctx.fill();
  // The endothelium: a thin wall with a gap you slip through.
  ctx.strokeStyle = "#ff8fa0";
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(cap.x, cap.y, cap.r, 0, TAU);
  ctx.stroke();
  ctx.fillStyle = "rgba(90,8,20,0.85)";
  ctx.beginPath();
  ctx.arc(cap.x, cap.y, cap.r - 3, 0, TAU);
  ctx.fill();
  for (let k = 0; k < 7; k++) {
    const a = clock * 0.6 + k * 0.9;
    const rr = (cap.r - 22) * (0.25 + 0.7 * ((k * 0.37 + clock * 0.1) % 1));
    const x = cap.x + Math.cos(a) * rr, y = cap.y + Math.sin(a * 1.3) * rr;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.fillStyle = "#e0303f";
    ctx.beginPath();
    ctx.ellipse(0, 0, 14, 9, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "#a01826";
    ctx.beginPath();
    ctx.ellipse(0, 0, 6, 4, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = "rgba(255,200,210,0.95)";
  ctx.font = "600 24px ui-monospace, Menlo, monospace";
  ctx.textAlign = "center";
  ctx.fillText(`BLOOD  ${w.escaped}`, cap.x, cap.y - cap.r - 16);
}

function drawExit(ctx: CanvasRenderingContext2D, world: World, clock: number): void {
  const e = world.map.exit;
  const live = world.phase === "escape";
  // The airway pocket you came in by: a faint wash of mucus in entry, a lit
  // way out in escape.
  const g = ctx.createRadialGradient(e.x, e.y, 0, e.x, e.y, e.r * 2.4);
  g.addColorStop(0, live ? "rgba(140,255,200,0.16)" : "rgba(170,200,220,0.05)");
  g.addColorStop(1, "rgba(140,255,200,0)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(e.x, e.y, e.r * 2.4, 0, TAU);
  ctx.fill();
  if (!live) return;
  ctx.setLineDash([6, 8]);
  ctx.lineDashOffset = -clock * 12;
  ctx.strokeStyle = "rgba(140,255,200,0.7)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(e.x, e.y, e.r, 0, TAU);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = "rgba(170,255,215,0.85)";
  ctx.font = "600 13px ui-monospace, Menlo, monospace";
  ctx.textAlign = "center";
  ctx.fillText("AIRWAY", e.x, e.y + 4);
}

function drawRoute(ctx: CanvasRenderingContext2D, world: World, clock: number): void {
  const pts = world.route.points;
  if (pts.length < 2) return;
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.strokeStyle = "rgba(255,255,255,0.12)";
  ctx.lineWidth = 6;
  ctx.stroke();
  ctx.strokeStyle = "rgba(240,244,250,0.85)";
  ctx.lineWidth = 1.4;
  ctx.stroke();
  const end = pts[pts.length - 1];
  ctx.beginPath();
  ctx.arc(end.x, end.y, 4 + Math.sin(clock * 4) * 1, 0, TAU);
  ctx.strokeStyle = "rgba(255,255,255,0.8)";
  ctx.stroke();
  ctx.restore();
}

/** A capsid: a red lozenge with its genome coiled inside, dotted with spikes. */
function drawVirions(ctx: CanvasRenderingContext2D, world: World, clock: number): void {
  for (const v of world.virions) {
    if (!v.alive) continue;
    const speed = Math.hypot(v.vel.x, v.vel.y);
    const a = speed > 4 ? Math.atan2(v.vel.y, v.vel.x) : v.id * 0.7;
    const k = v.entering > 0 ? Math.max(0.2, v.entering / world.env.entryTime) : 1;
    const L = 11 * k, H = 6.5 * k;
    ctx.save();
    ctx.translate(v.pos.x, v.pos.y);
    ctx.rotate(a);
    ctx.globalAlpha = v.entering > 0 ? 0.4 + 0.6 * k : 1;
    ctx.beginPath();
    ctx.roundRect(-L, -H, L * 2, H * 2, 3.5 * k);
    ctx.fillStyle = v.decoy ? "#d68a1c" : "#e3241f";
    ctx.fill();
    ctx.strokeStyle = v.decoy ? "#ffd27a" : "#ff8a7a";
    ctx.lineWidth = 1;
    ctx.stroke();
    // Spikes as a dotted halo.
    ctx.setLineDash([1.2, 2.6]);
    ctx.beginPath();
    ctx.roundRect(-L - 2.6, -H - 2.6, L * 2 + 5.2, H * 2 + 5.2, 5 * k);
    ctx.strokeStyle = v.decoy ? "rgba(255,210,120,0.9)" : "rgba(255,120,110,0.95)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.setLineDash([]);
    if (!v.decoy) {
      // The genome. Decoys are empty envelopes.
      ctx.beginPath();
      for (let x = -L + 3; x <= L - 3; x += 1) {
        const y = Math.sin(x * 1.3 + clock * 4 + v.id) * H * 0.4;
        if (x === -L + 3) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = "rgba(255,240,235,0.95)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
  }
}

/**
 * Act 2: a free virion is a bright rod in the viral channel, the same stain
 * that fills a factory, with its genome as a pale streak. A decoy is an empty
 * amber shell. They are the brightest small things in the dark corridors.
 */
function drawStainedVirions(ctx: CanvasRenderingContext2D, world: World): void {
  ctx.save();
  ctx.globalCompositeOperation = "lighter"; ctx.lineCap = "round";
  for (const v of world.virions) {
    if (!v.alive) continue;
    const speed = Math.hypot(v.vel.x, v.vel.y);
    const a = speed > 4 ? Math.atan2(v.vel.y, v.vel.x) : v.id * 0.7;
    const k = v.entering > 0 ? Math.max(0.2, v.entering / world.env.entryTime) : 1;
    const fade = v.entering > 0 ? 0.4 + 0.6 * k : 1, L = 8 * k;
    const x = Math.cos(a) * L, y = Math.sin(a) * L;
    const rod = (width: number, alpha: number, reach = 1) => {
      ctx.lineWidth = width * k; ctx.globalAlpha = alpha * fade;
      ctx.beginPath(); ctx.moveTo(v.pos.x - x * reach, v.pos.y - y * reach);
      ctx.lineTo(v.pos.x + x * reach, v.pos.y + y * reach); ctx.stroke();
    };
    ctx.strokeStyle = v.decoy ? "#ffab3d" : channel.viral;
    rod(30, 0.06); rod(19, 0.14);
    if (v.decoy) {
      ctx.save(); ctx.translate(v.pos.x, v.pos.y); ctx.rotate(a);
      ctx.lineWidth = 2 * k; ctx.globalAlpha = 0.95 * fade;
      ctx.beginPath(); ctx.roundRect(-L - 5 * k, -5 * k, (L + 5 * k) * 2, 10 * k, 5 * k); ctx.stroke();
      ctx.restore();
    } else {
      rod(11, 0.95);
      ctx.strokeStyle = "#fff0f5"; rod(3.2, 0.95, 0.6);
    }
  }
  ctx.restore();
}

/**
 * What a patrol can see: rays out to its sense range, stopped by membranes.
 * The same rule as the simulation (range and line of sight), so the shape is
 * honest: outside it you are hidden.
 */
function drawSight(ctx: CanvasRenderingContext2D, world: World, m: Macrophage, clock: number): void {
  const range = m.kind === "neutrophil" ? world.env.swarmSense : world.env.macroSense;
  drawSightArea(ctx, m, range, (p) => nearestCell(world.cells, p).d < 0 || insideClosedGate(world.map, world.time, p), clock);
}

/** A patrol sight area: rays to range R, stopped where `blocked` says a wall is. */
export function drawSightArea(
  ctx: CanvasRenderingContext2D,
  m: Macrophage,
  R: number,
  blocked: (p: { x: number; y: number }) => boolean,
  clock: number,
): void {
  const rays = 72;
  const poly: { x: number; y: number }[] = [];
  for (let k = 0; k < rays; k++) {
    const a = (k / rays) * TAU;
    const dx = Math.cos(a), dy = Math.sin(a);
    let d = 0;
    while (d < R) {
      const step = Math.min(R - d, 14);
      const p = { x: m.pos.x + dx * (d + step), y: m.pos.y + dy * (d + step) };
      if (blocked(p)) break;
      d += step;
    }
    poly.push({ x: m.pos.x + dx * d, y: m.pos.y + dy * d });
  }
  const hunting = m.mode === "hunt";
  const searching = m.mode === "search";
  const rgb = hunting ? "255,90,80" : searching ? "255,200,90" : "80,255,150";
  ctx.beginPath();
  poly.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  const g = ctx.createRadialGradient(m.pos.x, m.pos.y, 0, m.pos.x, m.pos.y, R);
  g.addColorStop(0, `rgba(${rgb},${hunting ? 0.2 : 0.13})`);
  g.addColorStop(1, `rgba(${rgb},${hunting ? 0.1 : 0.06})`);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.setLineDash([3, 7]);
  ctx.lineDashOffset = -clock * 6;
  ctx.strokeStyle = `rgba(${rgb},${hunting ? 0.7 : 0.45})`;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.setLineDash([]);
}

/** ! while hunting, ? while searching. */
function drawAlert(ctx: CanvasRenderingContext2D, m: Macrophage, r: number): void {
  if (m.mode === "patrol") return;
  ctx.font = "700 20px ui-monospace, Menlo, monospace";
  ctx.textAlign = "center";
  ctx.fillStyle = m.mode === "hunt" ? "#ff6a5f" : "#ffd36a";
  ctx.fillText(m.mode === "hunt" ? "!" : "?", m.pos.x, m.pos.y - r * 1.5);
}

/**
 * Macrophages: big, soft, amoeboid, and fluorescent green, like a GFP-tagged
 * immune cell. Bigger than a virion by far; a little smaller than a channel.
 */
function drawMacrophages(ctx: CanvasRenderingContext2D, world: World, clock: number): void {
  for (const m of world.macrophages) {
    const swarm = m.kind === "neutrophil";
    const r = swarm ? 15 : world.env.macroRadius;
    const rnd = seeded(m.id * 97 + 11);
    const lobes = Array.from({ length: 4 }, () => ({ a: rnd() * TAU, w: 0.2 + rnd() * 0.12, amp: 0.25 + rnd() * 0.2 }));
    const heading = Math.atan2(m.vel.y, m.vel.x);
    const moving = Math.hypot(m.vel.x, m.vel.y) > 8;
    const mealProgress = m.meal > 0 ? 1 - Math.min(1, m.meal / (m.mealDuration ?? world.env.macroMealPause)) : 1;
    const captureAngle = m.mealAt ? Math.atan2(m.mealAt.y - m.pos.y, m.mealAt.x - m.pos.x) : heading;
    const cup = m.meal > 0 ? Math.max(0, 1 - mealProgress * 3) : 0;
    const shape = (a: number): number => {
      let s = 1 + Math.sin(a * 3 + m.id + clock * 0.9) * 0.07 + Math.sin(a * 5 - clock * 0.6) * 0.05;
      for (const l of lobes) {
        const d = Math.atan2(Math.sin(a - l.a - clock * 0.15), Math.cos(a - l.a - clock * 0.15));
        s += l.amp * (0.7 + 0.3 * Math.sin(clock + l.a)) * Math.exp(-(d * d) / (2 * l.w * l.w));
      }
      if (moving) {
        // A pseudopod reaching ahead.
        const d = Math.atan2(Math.sin(a - heading), Math.cos(a - heading));
        const stride = 0.8 + 0.2 * Math.sin(clock * 2.2 + m.phase);
        s += 0.42 * stride * Math.exp(-(d * d) / 0.32);
        const rear = Math.atan2(Math.sin(a - heading - Math.PI), Math.cos(a - heading - Math.PI));
        s -= 0.16 * stride * Math.exp(-(rear * rear) / 0.5);
      }
      if (cup > 0) {
        // Two arms surround the capture site, then close and relax.
        const opening = 0.15 + 0.5 * cup;
        for (const side of [-1, 1]) {
          const d = Math.atan2(Math.sin(a - captureAngle - side * opening), Math.cos(a - captureAngle - side * opening));
          s += 0.45 * cup * Math.exp(-d * d / 0.055);
        }
      }
      return s;
    };
    const outline = new Path2D();
    for (let i = 0; i <= 90; i++) {
      const a = (i / 90) * TAU;
      const px = m.pos.x + Math.cos(a) * r * shape(a);
      const py = m.pos.y + Math.sin(a) * r * shape(a);
      if (i === 0) outline.moveTo(px, py); else outline.lineTo(px, py);
    }
    outline.closePath();

    const halo = ctx.createRadialGradient(m.pos.x, m.pos.y, r * 0.5, m.pos.x, m.pos.y, r * 3.2);
    // Neutrophils glow yellow-green, apart from the green macrophages.
    const hue = swarm ? "200,255,70" : "60,255,140";
    halo.addColorStop(0, `rgba(${hue},0.16)`);
    halo.addColorStop(1, `rgba(${hue},0)`);
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(m.pos.x, m.pos.y, r * 3.2, 0, TAU);
    ctx.fill();

    const g = ctx.createRadialGradient(m.pos.x, m.pos.y, 0, m.pos.x, m.pos.y, r * 1.4);
    g.addColorStop(0, swarm ? "rgba(70,90,20,0.85)" : "rgba(20,90,50,0.85)");
    g.addColorStop(1, swarm ? "rgba(140,170,30,0.75)" : "rgba(30,160,80,0.75)");
    ctx.fillStyle = g;
    ctx.fill(outline);
    ctx.strokeStyle = "rgba(20,255,120,0.25)";
    ctx.lineWidth = 9;
    ctx.stroke(outline);
    ctx.strokeStyle = swarm ? "#d6ff5a" : "#4dff9a";
    ctx.lineWidth = 2.2;
    ctx.stroke(outline);

    // A lobed nucleus and some granules.
    ctx.fillStyle = "rgba(10,50,30,0.8)";
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      ctx.arc(m.pos.x + Math.cos(k * 2.1 + m.id) * r * 0.25, m.pos.y + Math.sin(k * 2.1 + m.id) * r * 0.25, r * 0.22, 0, TAU);
      ctx.fill();
    }
    ctx.fillStyle = "rgba(160,255,200,0.6)";
    for (let k = 0; k < 9; k++) {
      const a = rnd() * TAU, d = rnd() * r * 0.8;
      ctx.beginPath();
      ctx.arc(m.pos.x + Math.cos(a) * d, m.pos.y + Math.sin(a) * d, 1.6, 0, TAU);
      ctx.fill();
    }
    drawAlert(ctx, m, r);
    if (m.meal > 0) {
      const travel = Math.min(1, mealProgress * 3);
      const startDistance = m.mealAt ? Math.min(r * 1.2, Math.hypot(m.mealAt.x - m.pos.x, m.mealAt.y - m.pos.y)) : r;
      const d = startDistance * (1 - travel) + r * 0.15 * travel;
      const x = m.pos.x + Math.cos(captureAngle) * d, y = m.pos.y + Math.sin(captureAngle) * d;
      ctx.save(); ctx.globalAlpha = Math.min(1, m.meal / 0.7);
      ctx.strokeStyle = "rgba(180,255,200,0.65)"; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(x, y, 7 + (1 - travel) * 3, 0, TAU); ctx.stroke();
      ctx.fillStyle = m.mealDecoy ? "#ffbb55" : "#ff6866";
      ctx.beginPath();
      ctx.ellipse(x, y, 5 * (1 - mealProgress * 0.65), 3 * (1 - mealProgress * 0.65), captureAngle, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
  }
}

/** `scale` keeps labels readable when the camera is pulled back. */
function drawEffects(ctx: CanvasRenderingContext2D, world: World, scale = 1): void {
  ctx.textAlign = "center";
  for (const e of world.effects) {
    const a = Math.min(1, e.life / (e.maxLife * 0.6));
    ctx.fillStyle = e.kind === "good" ? `rgba(125,255,210,${a})` : e.kind === "bad" ? `rgba(255,122,122,${a})` : `rgba(200,216,226,${a})`;
    ctx.font = `500 ${Math.round(13 * scale)}px ui-monospace, Menlo, monospace`;
    ctx.fillText(e.text, e.pos.x, e.pos.y - 18);
  }
}

/** Screen-space vignette: the edge of the objective's field. */
export function drawVignette(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const vig = ctx.createRadialGradient(width / 2, height / 2, height * 0.35, width / 2, height / 2, height * 0.95);
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(1, "rgba(0,0,0,0.55)");
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, width, height);
}

/**
 * Breathing junctions: where two membranes press together and part again.
 * Shut, the plug is solid membrane; open, a faint seam shows where it will close.
 */
function drawGates(ctx: CanvasRenderingContext2D, world: World, clock: number): void {
  ctx.lineCap = "round";
  for (const g of world.map.gates) {
    const o = gateOpenness(g, world.time);
    const len = Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y);
    const mx = (g.a.x + g.b.x) / 2, my = (g.a.y + g.b.y) / 2;
    if (o < 1) {
      // The two membranes reach in from either side and meet in the middle.
      const reach = (1 - o) * 0.5;
      for (const [from, sign] of [[g.a, 1], [g.b, -1]] as const) {
        const tx = from.x + (g.b.x - g.a.x) * reach * sign, ty = from.y + (g.b.y - g.a.y) * reach * sign;
        // Solid membrane bulging in from each cell: a pale rim round a cell-coloured body.
        ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(tx, ty);
        ctx.strokeStyle = "rgba(190,190,196,0.18)";
        ctx.lineWidth = 46;
        ctx.stroke();
        ctx.strokeStyle = "#b4b4b9";
        ctx.lineWidth = 34;
        ctx.stroke();
        ctx.strokeStyle = "#2e2e31";
        ctx.lineWidth = 27;
        ctx.stroke();
      }
    }
    // A ticking ring: how long until it changes.
    const pulse = 0.35 + 0.25 * Math.sin(clock * 4);
    ctx.strokeStyle = o > 0.5 ? `rgba(140,255,200,${pulse})` : `rgba(255,200,120,${pulse})`;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 4]);
    ctx.beginPath(); ctx.arc(mx, my, len * 0.5 + 10, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
  }
}
