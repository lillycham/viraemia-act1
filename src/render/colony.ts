// Inside the host cell, imaged the way act 2 images the tissue: a fluorescence
// micrograph. The dark is unstained cytoplasm; everything you see is a label
// lit up, and a colour belongs to a channel, never to an object:
//
//   structure (lavender)  ER, Golgi, mitochondria, microtubules, host machinery
//   dna (blue)            the nucleus and its chromatin
//   receptor (cyan)       a way in: the membrane you crossed, factory sites, pores
//   viral (pink)          you: the genome, its copies, the factory, the brood
//   antiviral (lime)      the host's sensors, the same label as act 2's interferon
//
// Walls keep a dark body inside their lit rim, so they still read as solid.
// Everything here only reads the simulation.

import type { CellWorld, Hold, Piece, Proteasome } from "../sim/types";
import type { Ellipse, Interior, Sheet, Station } from "../sim/interior";
import { ellipseDistance, membraneRightX, membraneX, poreWidth, railExtent, railNow, vesicleRadius, vesiclesAt, wallDistance } from "../sim/interior";
import { dist } from "../sim/geom";
import { capsid, pieces, senseRange, threats } from "../sim/colony";
import { channel, drawSightArea, grainPattern, type View } from "./tissue";
import { VIEW_W } from "./camera";

const TAU = Math.PI * 2;
/** The dark body of a wall: unstained, a shade darker than the cytoplasm. */
const BODY = "#05060c";
/** The label font. Set for each frame, so a label keeps its size on screen when the view pulls back. */
let LABEL = "600 12px ui-monospace, Menlo, monospace";
/** How much to enlarge marks so they stay readable from far out: 1 up close. */
let far = 1;

const seeded = (seed: number): (() => number) => {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
};

function disc(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, colour: string): void {
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
}

/** A soft spot of light: the out-of-focus glow every stained thing has. */
function bloom(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, colour: string, alpha: number): void {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, colour);
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.globalAlpha = alpha;
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
  ctx.globalAlpha = 1;
}

/** Stroke a path several times, wide and faint to thin and bright: a lit line. */
function lit(ctx: CanvasRenderingContext2D, path: Path2D, colour: string, layers: readonly (readonly [number, number])[]): void {
  ctx.strokeStyle = colour;
  for (const [width, alpha] of layers) {
    ctx.globalAlpha = alpha;
    ctx.lineWidth = width;
    ctx.stroke(path);
  }
  ctx.globalAlpha = 1;
}

function ellipse(e: Ellipse, k = 1): Path2D {
  const p = new Path2D();
  p.ellipse(e.c.x, e.c.y, e.rx * k, e.ry * k, e.rot, 0, TAU);
  return p;
}

const polyline = (pts: readonly { x: number; y: number }[]): Path2D => {
  const p = new Path2D();
  pts.forEach((q, i) => (i ? p.lineTo(q.x, q.y) : p.moveTo(q.x, q.y)));
  return p;
};

/* ------------------------------------------------------------ cached stains */

interface Stains {
  /** The nucleus's DNA stain, on a clear tile, out of focus at this depth. */
  readonly dapi: HTMLCanvasElement;
  readonly dapiScale: number;
  readonly sheets: readonly { sheet: Sheet; path: Path2D; ribosomes: Path2D | null }[];
  /** Diffuse puncta of the structure label: free ribosomes and small vesicles. */
  readonly puncta: Path2D;
  /** The microtubule mesh that is not a rail: texture, as in every act 2 cell. */
  readonly mesh: Path2D;
  readonly west: Path2D;
  readonly east: Path2D;
}

const stainCache = new WeakMap<Interior, Stains>();

function stainsFor(io: Interior): Stains {
  const hit = stainCache.get(io);
  if (hit) return hit;
  const rnd = seeded(io.width * 31 + io.nucleus.rx * 7 + (io.family === "dna" ? 1 : 0));

  // The nucleus: a chromatin texture like act 2's nuclei, but this one fills
  // the view, so it is built at a coarser scale and drawn soft.
  const n = io.nucleus;
  const dapiScale = 0.4;
  const dapi = document.createElement("canvas");
  dapi.width = Math.ceil((n.rx + 60) * 2 * dapiScale);
  dapi.height = Math.ceil((n.ry + 60) * 2 * dapiScale);
  const d = dapi.getContext("2d")!;
  d.scale(dapiScale, dapiScale);
  d.translate(n.rx + 60, n.ry + 60);
  d.save();
  d.beginPath(); d.ellipse(0, 0, n.rx, n.ry, 0, 0, TAU); d.clip();
  const open = io.family === "dna";
  d.fillStyle = open ? "rgba(61,90,230,0.22)" : "rgba(61,90,230,0.62)";
  d.fillRect(-n.rx, -n.ry, n.rx * 2, n.ry * 2);
  for (let i = 0; i < 420; i++) {
    const a = rnd() * TAU, r = Math.sqrt(rnd()) * 1.05;
    const x = Math.cos(a) * r * n.rx, y = Math.sin(a) * r * n.ry, size = n.rx * (0.03 + rnd() * 0.09);
    const g = d.createRadialGradient(x, y, 0, x, y, size);
    const bright = i % 3 !== 0;
    g.addColorStop(0, bright ? `rgba(150,180,255,${open ? 0.12 : 0.28})` : "rgba(8,14,80,0.4)");
    g.addColorStop(1, bright ? "rgba(150,180,255,0)" : "rgba(8,14,80,0)");
    d.fillStyle = g;
    d.fillRect(x - size, y - size, size * 2, size * 2);
  }
  if (!open) {
    // Nucleoli take no DNA stain.
    d.globalCompositeOperation = "destination-out";
    for (let i = 0; i < 3; i++) {
      const a = rnd() * TAU, r = 0.2 + rnd() * 0.35;
      const x = Math.cos(a) * r * n.rx, y = Math.sin(a) * r * n.ry, size = n.rx * (0.08 + rnd() * 0.08);
      const g = d.createRadialGradient(x, y, size * 0.3, x, y, size);
      g.addColorStop(0, "rgba(0,0,0,0.6)"); g.addColorStop(1, "rgba(0,0,0,0)");
      d.fillStyle = g; d.fillRect(x - size, y - size, size * 2, size * 2);
    }
  }
  d.restore();

  const sheets = io.sheets.map((sheet) => {
    const path = polyline(sheet.pts);
    let ribosomes: Path2D | null = null;
    if (sheet.kind === "rough") {
      ribosomes = new Path2D();
      for (let i = 1; i < sheet.pts.length; i++) {
        const a = sheet.pts[i - 1], b = sheet.pts[i];
        const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
        const nx = -dy / l, ny = dx / l;
        for (const s of [-1, 1]) {
          const x = b.x + nx * s * (sheet.half + 4), y = b.y + ny * s * (sheet.half + 4);
          ribosomes.moveTo(x + 1.8, y); ribosomes.arc(x, y, 1.8, 0, TAU);
        }
      }
    }
    return { sheet, path, ribosomes };
  });

  const puncta = new Path2D();
  for (let i = 0; i < 1400; i++) {
    const p = { x: rnd() * io.width, y: rnd() * io.height };
    if (wallDistance(io, p, 30) < 6 || ellipseDistance(io.nucleus, p) < 10) continue;
    const r = 0.8 + rnd() * 1.6;
    puncta.moveTo(p.x + r, p.y); puncta.arc(p.x, p.y, r, 0, TAU);
  }

  // Microtubules leave the centrosome, wander, and bend to run along the
  // edge of the cell, as in act 2's cells. Only the rails carry anything.
  const mesh = new Path2D();
  const cs = io.centrosome;
  for (let i = 0; i < 210; i++) {
    // A third of them run the long way west, towards where you came in.
    const west = i % 3 === 0;
    const a0 = west ? Math.PI + (rnd() - 0.5) * 1.8 : rnd() * TAU, curl = (rnd() - 0.5) * 1.6;
    const reach = west ? 2400 + rnd() * 1000 : 900 + rnd() * 2600, wobble = rnd() * TAU;
    let x = cs.x + (rnd() - 0.5) * 30, y = cs.y + (rnd() - 0.5) * 30;
    mesh.moveTo(x, y);
    for (let k = 1; k <= 48; k++) {
      const u = k / 48, a = a0 + curl * u * u + 0.4 * Math.sin(wobble + u * 11);
      x += Math.cos(a) * reach / 48; y += Math.sin(a) * reach / 48;
      if (x < membraneX(y) + 20 || x > membraneRightX(y) - 20 || y < -20 || y > io.height + 20 ||
        ellipseDistance(io.nucleus, { x, y }) < 0) break;
      mesh.lineTo(x, y);
    }
  }

  // Cortical actin: a felt of short fibres just inside each membrane.
  for (let i = 0; i < 260; i++) {
    const east = i % 2 === 1;
    let y = rnd() * io.height;
    const depth = 20 + rnd() * rnd() * 220;
    let x = east ? membraneRightX(y) - depth : membraneX(y) + depth;
    let a = Math.PI / 2 + (rnd() - 0.5) * 0.9 + (rnd() < 0.5 ? Math.PI : 0);
    mesh.moveTo(x, y);
    for (let k = 0; k < 6; k++) {
      a += (rnd() - 0.5) * 0.5;
      x += Math.cos(a) * 28; y += Math.sin(a) * 28;
      mesh.lineTo(x, y);
    }
  }

  const edge = (x: (y: number) => number): Path2D => {
    const p = new Path2D();
    for (let y = -20; y <= io.height + 20; y += 16) (y === -20 ? p.moveTo(x(y), y) : p.lineTo(x(y), y));
    return p;
  };
  const stains = { dapi, dapiScale, sheets, puncta, mesh, west: edge(membraneX), east: edge(membraneRightX) };
  stainCache.set(io, stains);
  return stains;
}

/* ------------------------------------------------------------ static parts */

/**
 * The cytoplasm and the two plasma membranes. Outside them is the grainy
 * medium of the tissue; inside is darker, as an act 2 cell is.
 */
function drawGround(ctx: CanvasRenderingContext2D, w: CellWorld, view: View, st: Stains): void {
  const io = w.interior;
  ctx.fillStyle = grainPattern(ctx);
  ctx.fillRect(view.x - 10, view.y - 10, view.w + 20, view.h + 20);
  const inside = new Path2D();
  inside.moveTo(membraneX(-20), -20);
  for (let y = -20; y <= io.height + 20; y += 16) inside.lineTo(membraneX(y), y);
  for (let y = io.height + 20; y >= -20; y -= 16) inside.lineTo(membraneRightX(y), y);
  inside.closePath();
  ctx.fillStyle = "rgba(2,3,8,0.5)";
  ctx.fill(inside);

  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  // The cytoplasm takes the viral label as the factory works: the cell fills with you.
  const c = w.colony;
  const made = Math.min(1, (c.virions + c.decoys + c.pieces.length * 0.5) / 24);
  if (c.docked) {
    const r = 900 + 1600 * made;
    bloom(ctx, c.pos.x, c.pos.y, r, channel.viral, 0.05 + 0.12 * made);
  }
  lit(ctx, st.mesh, channel.structure, [[4, 0.025], [1, 0.13]]);
  ctx.fillStyle = channel.structure;
  ctx.globalAlpha = 0.2;
  ctx.fill(st.puncta);
  ctx.globalAlpha = 1;
  // The membrane you crossed still carries the receptor: cyan, as it was outside.
  lit(ctx, st.west, channel.receptor, [[44, 0.05], [22, 0.09], [9, 0.2], [1.6, 0.85]]);
  lit(ctx, st.east, channel.structure, [[44, 0.03], [18, 0.06], [6, 0.14], [1.4, 0.6]]);
  ctx.restore();
}

/** The nucleus: DNA stain, behind a lit envelope. */
function drawNucleus(ctx: CanvasRenderingContext2D, io: Interior, st: Stains, clock: number): void {
  const n = io.nucleus;
  const open = io.family === "dna";
  ctx.save();
  if (!open) {
    // A solid nucleus is a wall: darken what lies under it first.
    ctx.fillStyle = BODY;
    ctx.fill(ellipse(n));
  }
  ctx.globalCompositeOperation = "lighter";
  bloom(ctx, n.c.x, n.c.y, Math.max(n.rx, n.ry) * 1.15, "rgba(70,100,255,0.5)", open ? 0.25 : 0.4);
  ctx.save();
  ctx.translate(n.c.x, n.c.y);
  ctx.rotate(n.rot);
  const w = st.dapi.width / st.dapiScale, h = st.dapi.height / st.dapiScale;
  ctx.drawImage(st.dapi, -w / 2, -h / 2, w, h);
  ctx.restore();
  if (open) {
    // Dense chromatin and the nucleolus: walls inside the nucleus, bright with DAPI.
    for (const m of io.chromatin) {
      const body = ellipse(m);
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = "rgba(5,8,30,0.7)";
      ctx.fill(body);
      ctx.globalCompositeOperation = "lighter";
      bloom(ctx, m.c.x, m.c.y, Math.max(m.rx, m.ry) * 1.25, channel.dna, 0.35);
      ctx.fillStyle = channel.dna;
      ctx.globalAlpha = 0.45;
      ctx.fill(body);
      ctx.globalAlpha = 1;
      const rnd = seeded(Math.round(m.c.x * 13 + m.c.y));
      for (let i = 0; i < 14; i++) {
        const a = rnd() * TAU, r = Math.sqrt(rnd()) * 0.8;
        bloom(ctx, m.c.x + Math.cos(a) * m.rx * r, m.c.y + Math.sin(a) * m.ry * r, 10 + rnd() * 16, "#c4d2ff", 0.35);
      }
      lit(ctx, body, "#9fb4ff", [[6, 0.2], [1.6, 0.8]]);
    }
    // The pores: a way in, so they wear the cyan of a way in.
    for (const [i, p] of io.pores.entries()) {
      const nx = p.x - n.c.x, ny = (p.y - n.c.y) * (n.rx / n.ry);
      const l = Math.hypot(nx, ny) || 1;
      const tx = -ny / l, ty = nx / l;
      const pulse = 0.8 + 0.2 * Math.sin(clock * 1.6 + i);
      bloom(ctx, p.x, p.y, poreWidth * 1.1, channel.receptor, 0.35 * pulse);
      for (const s of [-1, 1]) {
        const rx = p.x + tx * s * (poreWidth / 2), ry = p.y + ty * s * (poreWidth / 2);
        bloom(ctx, rx, ry, 18, channel.receptor, 0.9 * pulse);
        disc(ctx, rx, ry, 4, "#e6fbff");
      }
    }
  } else {
    // The envelope, and its pores as a beaded line: decoration here.
    lit(ctx, ellipse(n), channel.dna, [[40, 0.06], [14, 0.16], [3, 0.6]]);
    lit(ctx, ellipse(n), "#c4d2ff", [[1.2, 0.5]]);
    const per = Math.PI * (n.rx + n.ry);
    const count = Math.floor(per / 46);
    ctx.fillStyle = "#c4d2ff";
    for (let i = 0; i < count; i++) {
      const a = (i / count) * TAU;
      ctx.globalAlpha = 0.45 + 0.2 * Math.sin(clock * 1.3 + i);
      ctx.beginPath();
      ctx.arc(n.c.x + Math.cos(a) * n.rx, n.c.y + Math.sin(a) * n.ry, 2.6, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

/**
 * A membrane sheet: ER, Golgi or (for an open nucleus) the envelope. A dark,
 * solid body inside a stained rim, so it reads as a wall; the rough ER carries
 * ribosomes on both faces, the place a factory can be built.
 */
function drawSheet(ctx: CanvasRenderingContext2D, s: Stains["sheets"][number]): void {
  const { sheet, path, ribosomes } = s;
  const label = sheet.kind === "envelope" ? channel.dna : channel.structure;
  const width = sheet.half * 2;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.globalCompositeOperation = "lighter";
  lit(ctx, path, label, [[width + 30, 0.045], [width + 12, 0.1]]);
  ctx.globalCompositeOperation = "source-over";
  ctx.strokeStyle = label;
  ctx.globalAlpha = sheet.kind === "golgi" ? 0.9 : 0.8;
  ctx.lineWidth = width + 2.4;
  ctx.stroke(path);
  ctx.globalAlpha = 1;
  ctx.strokeStyle = BODY;
  ctx.lineWidth = width - 1.5;
  ctx.stroke(path);
  ctx.globalCompositeOperation = "lighter";
  // The lumen holds a little of the label too.
  lit(ctx, path, label, [[Math.max(1, width - 8), sheet.kind === "golgi" ? 0.14 : 0.08]]);
  if (ribosomes) {
    ctx.fillStyle = "#dfe3ff";
    ctx.globalAlpha = 0.55;
    ctx.fill(ribosomes);
  }
  ctx.restore();
}

/** A mitochondrion: a lit outer membrane and folded cristae. */
function drawMito(ctx: CanvasRenderingContext2D, m: Ellipse): void {
  const body = ellipse(m);
  ctx.save();
  ctx.fillStyle = BODY;
  ctx.fill(body);
  ctx.globalCompositeOperation = "lighter";
  ctx.fillStyle = channel.structure;
  ctx.globalAlpha = 0.08;
  ctx.fill(body);
  ctx.globalAlpha = 1;
  lit(ctx, body, channel.structure, [[14, 0.06], [5, 0.16], [1.8, 0.75]]);
  ctx.translate(m.c.x, m.c.y);
  ctx.rotate(m.rot);
  const cristae = new Path2D();
  for (let x = -m.rx * 0.6; x <= m.rx * 0.6; x += 13) {
    const h = m.ry * 0.62 * Math.sqrt(Math.max(0, 1 - (x / (m.rx * 0.72)) ** 2));
    const up = Math.round(x / 13) % 2 === 0;
    cristae.moveTo(x, up ? -h : h);
    cristae.lineTo(x, up ? h * 0.25 : -h * 0.25);
  }
  ctx.lineCap = "round";
  lit(ctx, cristae, channel.structure, [[4, 0.1], [1.4, 0.55]]);
  ctx.restore();
}

/** Microtubules: the brightest structure, since they matter most. Motors walk them. */
function drawRails(ctx: CanvasRenderingContext2D, io: Interior, clock: number, t: number): void {
  ctx.save();
  ctx.lineCap = "round";
  ctx.globalCompositeOperation = "lighter";
  const ghost = new Path2D(), now = new Path2D();
  for (const r of io.rails) {
    ghost.moveTo(r.a.x, r.a.y); ghost.lineTo(r.b.x, r.b.y);
    const n = railNow(r, t);
    now.moveTo(n.a.x, n.a.y); now.lineTo(n.b.x, n.b.y);
  }
  // Where each will regrow to.
  ctx.setLineDash([3, 9]);
  lit(ctx, ghost, channel.structure, [[1.5, 0.18]]);
  ctx.setLineDash([]);
  lit(ctx, now, channel.structure, [[22, 0.04], [9, 0.1], [3.5, 0.32]]);
  lit(ctx, now, "#eef0ff", [[1.4, 0.85]]);
  for (const r of io.rails) {
    const n = railNow(r, t);
    const len = dist(n.a, n.b);
    ctx.fillStyle = "#eef0ff";
    for (let s = (clock * 60) % 70; s < len; s += 70) {
      const u = s / len;
      bloom(ctx, n.a.x + (n.b.x - n.a.x) * u, n.a.y + (n.b.y - n.a.y) * u, 7, channel.structure, 0.8);
    }
    // The growing tip glows; a collapsing one gutters.
    const k = railExtent(r, t);
    const collapsing = railExtent(r, t + 0.05) < k - 1e-4;
    bloom(ctx, n.b.x, n.b.y, 14, collapsing ? "rgba(180,188,255,0.5)" : "#eef0ff",
      collapsing ? 0.4 + 0.4 * Math.abs(Math.sin(clock * 14)) : 0.9);
  }
  // The centrosome lies under the ER, by the nucleus: only its rails show.
  ctx.restore();

  // Vesicles riding the rails: moving cover from the sensors.
  ctx.save();
  for (const v of vesiclesAt(io, t)) {
    disc(ctx, v.x, v.y, vesicleRadius, BODY);
    ctx.globalCompositeOperation = "lighter";
    const ring = new Path2D();
    ring.arc(v.x, v.y, vesicleRadius, 0, TAU);
    lit(ctx, ring, channel.structure, [[10, 0.08], [1.8, 0.75]]);
    ctx.globalCompositeOperation = "source-over";
  }
  ctx.restore();
}

/* ------------------------------------------------------------ live parts */

/**
 * A sensor protein (RIG-I or cGAS): the host's alarm, in the antiviral label,
 * three lobes round a bright core. It brightens while it hunts.
 */
function drawSensor(ctx: CanvasRenderingContext2D, x: number, y: number, a: number, mode: string): void {
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const hunting = mode === "hunt";
  bloom(ctx, x, y, hunting ? 46 : 34, channel.antiviral, hunting ? 0.45 : 0.25);
  ctx.translate(x, y);
  ctx.rotate(a);
  const lobes = new Path2D();
  for (let k = 0; k < 3; k++) {
    const t = (k / 3) * TAU;
    lobes.moveTo(Math.cos(t) * 7 + 7, Math.sin(t) * 7);
    lobes.arc(Math.cos(t) * 7, Math.sin(t) * 7, 7, 0, TAU);
  }
  ctx.fillStyle = channel.antiviral;
  ctx.globalAlpha = hunting ? 0.55 : 0.35;
  ctx.fill(lobes);
  lit(ctx, lobes, channel.antiviral, [[1.6, 0.95]]);
  disc(ctx, 0, 0, 4, "#f4ffd0");
  ctx.restore();
  if (mode !== "patrol") {
    ctx.font = "700 18px ui-monospace, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.fillStyle = hunting ? "#ff6a5f" : "#ffd36a";
    ctx.fillText(hunting ? "!" : "?", x, y - 24);
  }
}

/** The naked genome: a strand of the viral label, coiling as it goes. */
function drawGenome(ctx: CanvasRenderingContext2D, x: number, y: number, clock: number, integrity: number): void {
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const k = 0.45 + 0.55 * integrity / 100;
  bloom(ctx, x, y, 48, channel.viral, 0.45 * k);
  const strand = new Path2D();
  for (let i = -14; i <= 14; i += 0.5) {
    const yy = y + Math.sin(i * 0.7 + clock * 4) * 5 + Math.sin(i * 0.23) * 3;
    if (i === -14) strand.moveTo(x + i, yy); else strand.lineTo(x + i, yy);
  }
  ctx.lineCap = "round";
  lit(ctx, strand, channel.viral, [[12, 0.18 * k], [5, 0.6 * k], [2.4, k]]);
  lit(ctx, strand, "#fff0f5", [[1, 0.9 * k]]);
  ctx.restore();
}

/** The capsid: a faceted shell of the viral label round the genome. */
function drawCapsid(ctx: CanvasRenderingContext2D, x: number, y: number, clock: number): void {
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  const shell = new Path2D();
  for (let k = 0; k <= 6; k++) {
    const a = (k / 6) * TAU + clock * 0.25;
    // From far out the capsid is drawn larger than life: it is the one thing you must not lose sight of.
    const r = capsid.radius * 1.5 * (1 + (far - 1) * 0.8);
    const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
    if (k === 0) shell.moveTo(px, py); else shell.lineTo(px, py);
  }
  ctx.lineJoin = "round";
  lit(ctx, shell, channel.viral, [[10 * far, 0.16], [4 * far, 0.5], [1.8 * far, 0.95]]);
  bloom(ctx, x, y, 60 * far, channel.viral, 0.25);
  ctx.restore();
}

/** A gap in the rough ER: a way in, in the label that marks every way in. */
function drawGap(ctx: CanvasRenderingContext2D, x: number, y: number, clock: number): void {
  const pulse = 0.75 + Math.sin(clock * 2 + x * 0.01) * 0.25;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  bloom(ctx, x, y, 70, channel.receptor, 0.22 * pulse);
  ctx.setLineDash([4, 7]);
  const ring = new Path2D();
  ring.arc(x, y, 34, 0, TAU);
  lit(ctx, ring, channel.receptor, [[6, 0.2 * pulse], [1.8, 0.8 * pulse]]);
  ctx.setLineDash([]);
  ctx.restore();
}

/** A rod of the viral label: a genome copy here, a virion outside. An empty envelope is an amber shell. */
function rod(ctx: CanvasRenderingContext2D, x: number, y: number, a: number, decoy: boolean, scale = 1): void {
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.translate(x, y);
  ctx.rotate(a);
  ctx.lineCap = "round";
  const L = 9 * scale;
  const line = new Path2D();
  line.moveTo(-L, 0); line.lineTo(L, 0);
  if (decoy) {
    lit(ctx, line, "#ffab3d", [[30 * scale, 0.06], [19 * scale, 0.12]]);
    const shell = new Path2D();
    shell.roundRect(-L - 5 * scale, -5 * scale, (L + 5 * scale) * 2, 10 * scale, 5 * scale);
    lit(ctx, shell, "#ffab3d", [[2 * scale, 0.95]]);
  } else {
    lit(ctx, line, channel.viral, [[30 * scale, 0.06], [19 * scale, 0.14], [11 * scale, 0.95]]);
    const core = new Path2D();
    core.moveTo(-L * 0.6, 0); core.lineTo(L * 0.6, 0);
    lit(ctx, core, "#fff0f5", [[3.2 * scale, 0.95]]);
  }
  ctx.restore();
}

/**
 * The replication factory: double-membrane vesicles budding off the ER, in
 * the viral label, swelling as it works. As an act 2 factory does.
 */
function drawFactory(ctx: CanvasRenderingContext2D, w: CellWorld, clock: number): void {
  const c = w.colony;
  const { x, y } = c.pos;
  const made = c.virions + c.decoys + c.suppressors * 2;
  const vesicles = 5 + Math.min(26, made);
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  // Shielded ground: inside here, genome copies are hidden from the sensors.
  bloom(ctx, x, y, pieces.shield * 1.3, channel.viral, 0.22 + 0.06 * Math.sin(clock * 1.8));
  const rings = new Path2D(), inner = new Path2D();
  for (let i = 0; i < vesicles; i++) {
    const a = i * 2.39996, r = 16 + Math.sqrt(i) * 13;
    const vx = x + Math.cos(a) * r, vy = y + Math.sin(a) * r;
    rings.moveTo(vx + 9, vy); rings.arc(vx, vy, 9, 0, TAU);
    inner.moveTo(vx + 5.5, vy); inner.arc(vx, vy, 5.5, 0, TAU);
  }
  lit(ctx, rings, channel.viral, [[6, 0.18], [1.6, 0.9]]);
  lit(ctx, inner, "#ffd3e2", [[1, 0.45]]);
  // The shield's edge, faint: where a copy becomes visible.
  ctx.setLineDash([2, 10]);
  ctx.lineDashOffset = -clock * 6;
  const edge = new Path2D();
  edge.arc(x, y, pieces.shield, 0, TAU);
  lit(ctx, edge, channel.viral, [[1.4, 0.4]]);
  ctx.setLineDash([]);
  // Viral protein: puncta drifting out of the factory.
  ctx.fillStyle = channel.viral;
  for (let i = 0; i < 14 + made * 3; i++) {
    const a = i * 1.7 + clock * 0.05 * ((i % 3) - 1);
    const r = 90 + ((i * 53) % 260) + Math.sin(clock * 0.7 + i) * 8;
    const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r * 0.8;
    if (wallDistance(w.interior, { x: px, y: py }, 4) < 2) continue;
    bloom(ctx, px, py, 6, channel.viral, 0.6);
  }
  ctx.restore();
}

/** Where pieces bud: the east membrane takes the viral label, studded with glycoprotein. */
function drawBudding(ctx: CanvasRenderingContext2D, w: CellWorld, clock: number): void {
  const io = w.interior;
  const b = io.budding;
  const c = w.colony;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  bloom(ctx, b.x, b.y, pieces.budRadius * 2, channel.viral, 0.28);
  const stretch = new Path2D(), spikes = new Path2D();
  for (let y = b.y - 150; y <= b.y + 150; y += 8) {
    const x = membraneRightX(y);
    if (y === b.y - 150) stretch.moveTo(x, y); else stretch.lineTo(x, y);
    if ((y - b.y) % 16 === 0) { spikes.moveTo(x - 2, y); spikes.lineTo(x - 11, y); }
  }
  lit(ctx, stretch, channel.viral, [[22, 0.1], [7, 0.3], [2, 0.9]]);
  ctx.lineCap = "round";
  lit(ctx, spikes, channel.viral, [[5, 0.25], [1.8, 0.85]]);
  ctx.setLineDash([6, 8]);
  ctx.lineDashOffset = -clock * 12;
  const ring = new Path2D();
  ring.arc(b.x, b.y, pieces.budRadius, 0, TAU);
  lit(ctx, ring, "#ffd3e2", [[1.8, 0.7]]);
  ctx.setLineDash([]);
  ctx.restore();
  // The brood so far, bulging out through the membrane.
  for (let i = 0; i < c.virions + c.decoys; i++) {
    const y = b.y - 100 + (i % 12) * 17;
    const x = membraneRightX(y) + 12 + Math.floor(i / 12) * 24;
    rod(ctx, x, y, 0, i >= c.virions, 0.8);
  }
  ctx.fillStyle = "rgba(255,190,210,0.95)";
  ctx.font = LABEL;
  ctx.textAlign = "center";
  ctx.fillText(`${c.virions} offspring`, b.x - 40, b.y - pieces.budRadius - 12);
}

/** A proteasome: host machinery, so the structure label. A barrel, mouth open, chewing. */
function drawProteasome(ctx: CanvasRenderingContext2D, p: Proteasome, clock: number): void {
  const heading = Math.atan2(p.vel.y, p.vel.x);
  const open = p.chewing > 0 ? 0.15 + 0.25 * Math.abs(Math.sin(clock * 9)) : 0.5;
  ctx.save();
  ctx.translate(p.pos.x, p.pos.y);
  ctx.rotate(heading);
  const barrel = new Path2D();
  barrel.moveTo(0, 0);
  barrel.arc(0, 0, 22, open, TAU - open);
  barrel.closePath();
  ctx.fillStyle = BODY;
  ctx.fill(barrel);
  ctx.globalCompositeOperation = "lighter";
  bloom(ctx, 0, 0, 44, channel.structure, 0.18);
  ctx.fillStyle = channel.structure;
  ctx.globalAlpha = 0.16;
  ctx.fill(barrel);
  ctx.globalAlpha = 1;
  ctx.lineJoin = "round";
  lit(ctx, barrel, "#d7dcff", [[7, 0.15], [2, 0.9]]);
  const rings = new Path2D();
  for (const r of [8, 14]) { rings.moveTo(Math.cos(open + 0.3) * r, Math.sin(open + 0.3) * r); rings.arc(0, 0, r, open + 0.3, TAU - open - 0.3); }
  lit(ctx, rings, channel.structure, [[1.2, 0.45]]);
  if (p.chewing > 0) {
    for (let k = 0; k < 4; k++) bloom(ctx, 16 + Math.sin(clock * 12 + k) * 4, (k - 1.5) * 4, 5, channel.viral, 0.9);
  }
  ctx.restore();
}

function drawPiece(ctx: CanvasRenderingContext2D, p: Piece): void {
  const speed = Math.hypot(p.vel.x, p.vel.y);
  const a = speed > 4 ? Math.atan2(p.vel.y, p.vel.x) : p.id * 0.9;
  // An agent: a bright point of the viral label, on its way to take an organelle.
  if (p.kind === "agent") {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    bloom(ctx, p.pos.x, p.pos.y, 16 * far, channel.viral, 0.9);
    bloom(ctx, p.pos.x, p.pos.y, 6 * far, "#ffffff", 0.9);
    ctx.restore();
    return;
  }
  // A raw envelope is small and dim until the Golgi has finished it.
  const raw = p.kind === "envelope" && !p.mature;
  ctx.save();
  if (raw) ctx.globalAlpha = 0.45;
  // From far out a piece is drawn larger than life, or it would be a speck.
  const big = 1 + (far - 1) * 0.6;
  rod(ctx, p.pos.x, p.pos.y, a, p.kind !== "genome", (raw ? 0.7 : 1) * big);
  ctx.restore();
}

const stationName = { golgi: "Golgi", relay: "Relay", ribosomes: "Ribosomes", lysosome: "Lysosome" } as const;

/** The two stations with no body of their own on the map: a cluster of ribosomes, and a lysosome. */
function drawOrganelle(ctx: CanvasRenderingContext2D, s: Station): void {
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  if (s.kind === "ribosomes") {
    for (let k = 0; k < 9; k++) {
      const a = k * 2.39996, r = 10 + (k % 3) * 14;
      disc(ctx, s.body.x + Math.cos(a) * r, s.body.y + Math.sin(a) * r, 7 * (1 + (far - 1) * 0.3), channel.structure);
    }
  } else {
    const ring = new Path2D();
    ring.arc(s.body.x, s.body.y, 34, 0, TAU);
    lit(ctx, ring, channel.structure, [[10, 0.2], [3 * far, 0.9]]);
    bloom(ctx, s.body.x, s.body.y, 30, channel.structure, 0.35);
  }
  ctx.restore();
}

/**
 * A station: something you can take. The host's is a cyan ring, as every way
 * in is marked. One your agent is making for pulses. One you hold is in the
 * viral label, and needs no name any more.
 */
function drawStation(ctx: CanvasRenderingContext2D, at: { x: number; y: number }, hold: Hold, name: string, clock: number): void {
  const r = 78 + 10 * far;
  if (hold !== "taken") {
    drawTarget(ctx, at.x, at.y, r, name, hold === "taking" ? clock * 4 : clock);
    return;
  }
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  bloom(ctx, at.x, at.y, r * 1.4, channel.viral, 0.28);
  const ring = new Path2D();
  ring.arc(at.x, at.y, r, 0, TAU);
  lit(ctx, ring, channel.viral, [[8 * far, 0.2], [2.4 * far, 0.9]]);
  ctx.restore();
}

/** A way in: a cyan ring and its name, as receptors are marked outside. */
function drawTarget(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, text: string, clock: number): void {
  const pulse = 0.8 + Math.sin(clock * 2) * 0.2;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  bloom(ctx, x, y, r * 1.5, channel.receptor, 0.3 * pulse);
  ctx.setLineDash([5, 6]);
  ctx.lineDashOffset = -clock * 8;
  const ring = new Path2D();
  ring.arc(x, y, r, 0, TAU);
  lit(ctx, ring, channel.receptor, [[9, 0.25 * pulse], [2.4, pulse]]);
  ctx.setLineDash([]);
  ctx.restore();
  ctx.fillStyle = `rgba(190,245,255,${0.75 + 0.25 * pulse})`;
  ctx.font = LABEL;
  ctx.textAlign = "center";
  ctx.fillText(text, x, y - r - 10);
}

export function drawColony(ctx: CanvasRenderingContext2D, w: CellWorld, clock: number, view: View): void {
  const io = w.interior;
  if (!io) return;
  far = Math.max(1, view.w / VIEW_W);
  LABEL = `600 ${Math.round(12 * far)}px ui-monospace, Menlo, monospace`;
  const st = stainsFor(io);
  drawGround(ctx, w, view, st);
  drawNucleus(ctx, io, st, clock);
  drawRails(ctx, io, clock, w.time);
  for (const s of st.sheets) drawSheet(ctx, s);
  for (const m of io.mitochondria) drawMito(ctx, m);
  drawBudding(ctx, w, clock);
  for (const m of w.colony.sensors) {
    drawSightArea(ctx, m, senseRange(w), (p) => wallDistance(io, p, 2) < 0 || (io.family === "dna" && ellipseDistance(io.nucleus, p) < 0), clock);
  }
  for (const p of w.colony.proteasomes) drawProteasome(ctx, p, clock);

  const c = w.colony;
  if (!c.docked) {
    for (const g of io.gaps) drawGap(ctx, g.x, g.y, clock);
    // The factory sites: click one to make for it. The one you chose is yours already.
    io.sites.forEach((s, k) => drawStation(ctx, s, c.landing === k ? "taking" : "host", c.landing === null ? "Factory site" : "", clock));
    drawLine(ctx, w.route.points, "rgba(240,244,250,0.7)");
    for (const m of c.sensors) drawSensor(ctx, m.pos.x, m.pos.y, clock * 0.5 + m.id, m.mode);
    drawGenome(ctx, c.pos.x, c.pos.y, clock, c.coated ? c.integrity * 0.5 : c.integrity);
    if (c.coated) drawCapsid(ctx, c.pos.x, c.pos.y, clock);
  } else {
    drawFactory(ctx, w, clock);
    for (const p of c.pieces) {
      if (p.route.length > 0 && p.s < p.route.length - 2) drawLine(ctx, p.route.points, "rgba(240,244,250,0.35)");
    }
    // The standing lines: the route each kind of piece takes as it is made.
    for (const [kind, colour] of [["genome", "255,140,190"], ["envelope", "255,225,150"]] as const) {
      const line = c.standing[kind];
      if (!line || line.length < 2) continue;
      ctx.setLineDash([10, 8]);
      ctx.lineDashOffset = -clock * 30;
      drawLine(ctx, [c.pos, ...line], `rgba(${colour},0.55)`);
      ctx.setLineDash([]);
    }
    // The Golgi: every envelope must pass through it before it can bud.
    // The stations. One the host is using against you now calls for attention.
    const urgent = threats(c, io);
    io.stations.forEach((s, k) => {
      if (s.kind === "ribosomes" || s.kind === "lysosome") drawOrganelle(ctx, s);
      const hold = c.holds[k] ?? "host";
      drawStation(ctx, s.body, hold === "host" && urgent.includes(s.kind) ? "taking" : hold, stationName[s.kind], clock);
    });
    for (const p of c.pieces) drawPiece(ctx, p);
    // Pieces waiting at the factory: say what to do with them, in the world.
    const waiting = c.pieces.filter((p) => p.route.length === 0);
    if (waiting.length) {
      const cx = waiting.reduce((s, p) => s + p.pos.x, 0) / waiting.length;
      const cy = waiting.reduce((s, p) => s + p.pos.y, 0) / waiting.length;
      const pulse = 0.55 + 0.35 * Math.sin(clock * 3);
      ctx.strokeStyle = `rgba(255,240,200,${pulse})`;
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 5]);
      ctx.beginPath(); ctx.arc(cx, cy, 70, 0, TAU); ctx.stroke();
      ctx.setLineDash([]);
      const a = Math.atan2(io.budding.y - cy, io.budding.x - cx);
      const tip = { x: cx + Math.cos(a) * 110, y: cy + Math.sin(a) * 110 };
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 78, cy + Math.sin(a) * 78);
      ctx.lineTo(tip.x, tip.y);
      ctx.moveTo(tip.x - Math.cos(a - 0.5) * 12, tip.y - Math.sin(a - 0.5) * 12);
      ctx.lineTo(tip.x, tip.y);
      ctx.lineTo(tip.x - Math.cos(a + 0.5) * 12, tip.y - Math.sin(a + 0.5) * 12);
      ctx.stroke();
      ctx.fillStyle = `rgba(255,240,200,${pulse + 0.1})`;
      ctx.font = LABEL;
      ctx.textAlign = "center";
      ctx.fillText("DRAG FROM HERE", cx, cy - 80);
    }
    for (const m of c.sensors) drawSensor(ctx, m.pos.x, m.pos.y, clock * 0.5 + m.id, m.mode);
  }
  for (const e of w.effects) {
    ctx.fillStyle = e.kind === "good" ? "rgba(125,255,210,0.9)" : e.kind === "bad" ? "rgba(255,122,122,0.9)" : "rgba(200,216,226,0.9)";
    ctx.globalAlpha = Math.min(1, e.life / (e.maxLife * 0.6));
    ctx.font = `500 ${Math.round(13 * far)}px ui-monospace, Menlo, monospace`;
    ctx.textAlign = "center";
    ctx.fillText(e.text, e.pos.x, e.pos.y - 20);
    ctx.globalAlpha = 1;
  }
}

function drawLine(ctx: CanvasRenderingContext2D, points: readonly { x: number; y: number }[], colour: string): void {
  if (points.length < 2) return;
  ctx.strokeStyle = colour;
  ctx.lineWidth = 1.4 * far;
  ctx.beginPath();
  points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.stroke();
}
