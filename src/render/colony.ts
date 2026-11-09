// Inside the host cell, after the reference look: a grainy dark cytoplasm,
// long grey ER cisternae, purple mitochondria, the blue nucleus with its pores,
// and blue sensor proteins. Everything here only reads the simulation.

import type { Piece, Proteasome, World } from "../sim/types";
import type { Ellipse, Interior, Sheet } from "../sim/interior";
import { ellipseDistance, membraneRightX, membraneX, poreWidth, railExtent, railNow, vesicleRadius, vesiclesAt, wallDistance } from "../sim/interior";
import { dist } from "../sim/geom";
import { genome, pieces, senseRange } from "../sim/colony";
import { drawSightArea, grainPattern, type View } from "./tissue";

const TAU = Math.PI * 2;

function disc(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, colour: string): void {
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
}

function ellipsePath(ctx: CanvasRenderingContext2D, e: Ellipse, k = 1): void {
  ctx.beginPath();
  ctx.ellipse(e.c.x, e.c.y, e.rx * k, e.ry * k, e.rot, 0, TAU);
}

/* ------------------------------------------------------------ static parts */

function drawMembrane(ctx: CanvasRenderingContext2D, io: Interior): void {
  // The plasma membrane of the cell you entered: blue, as it was outside.
  ctx.beginPath();
  ctx.moveTo(-200, -10);
  for (let y = -10; y <= io.height + 10; y += 20) ctx.lineTo(membraneX(y), y);
  ctx.lineTo(-200, io.height + 10);
  ctx.closePath();
  ctx.fillStyle = "#06213f";
  ctx.fill();
  ctx.beginPath();
  for (let y = -10; y <= io.height + 10; y += 20) {
    if (y === -10) ctx.moveTo(membraneX(y), y); else ctx.lineTo(membraneX(y), y);
  }
  for (const [w, c] of [[30, "rgba(20,150,255,0.10)"], [14, "rgba(20,150,255,0.25)"], [5, "#16a2ff"], [1.4, "rgba(200,240,255,0.8)"]] as const) {
    ctx.strokeStyle = c;
    ctx.lineWidth = w;
    ctx.stroke();
  }
}

/** An open nucleus (DNA family): a dark room you can enter, chromatin glowing in it. */
function drawOpenNucleus(ctx: CanvasRenderingContext2D, io: Interior, clock: number): void {
  const n = io.nucleus;
  ellipsePath(ctx, n, 1.03);
  ctx.fillStyle = "rgba(30,120,255,0.10)";
  ctx.fill();
  const g = ctx.createRadialGradient(n.c.x, n.c.y, 0, n.c.x, n.c.y, Math.max(n.rx, n.ry));
  g.addColorStop(0, "#051a3a");
  g.addColorStop(0.85, "#06224a");
  g.addColorStop(1, "#0b3570");
  ellipsePath(ctx, n);
  ctx.fillStyle = g;
  ctx.fill();
  // Loose chromatin: faint DAPI haze.
  ctx.save();
  ellipsePath(ctx, n);
  ctx.clip();
  for (let i = 0; i < 90; i++) {
    const a = i * 2.39996, r = Math.sqrt(i / 90) * n.rx * 0.95;
    disc(ctx, n.c.x + Math.cos(a) * r, n.c.y + Math.sin(a) * r * (n.ry / n.rx), 8 + (i % 5) * 5, "rgba(80,150,255,0.05)");
  }
  ctx.restore();
  // Dense chromatin and the nucleolus: walls, bright like DAPI.
  for (const m of io.chromatin) {
    ellipsePath(ctx, m, 1.18);
    ctx.fillStyle = "rgba(90,160,255,0.12)";
    ctx.fill();
    ellipsePath(ctx, m);
    ctx.fillStyle = "#1d5fc4";
    ctx.fill();
    ctx.strokeStyle = "#7fb8ff";
    ctx.lineWidth = 2;
    ctx.stroke();
    for (let i = 0; i < 9; i++) {
      const a = i * 2.39996 + m.rot, r = Math.sqrt((i + 0.5) / 9) * 0.7;
      disc(ctx, m.c.x + Math.cos(a) * m.rx * r, m.c.y + Math.sin(a) * m.ry * r, 5 + (i % 3) * 3, "rgba(150,200,255,0.35)");
    }
  }
  // The pores: yellow-green rings either side of each gap.
  for (const [i, p] of io.pores.entries()) {
    const nx = p.x - n.c.x, ny = (p.y - n.c.y) * (n.rx / n.ry);
    const l = Math.hypot(nx, ny) || 1;
    const tx = -ny / l, ty = nx / l;
    const pulse = 0.8 + 0.2 * Math.sin(clock * 1.6 + i);
    const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, poreWidth);
    glow.addColorStop(0, `rgba(217,236,106,${0.22 * pulse})`);
    glow.addColorStop(1, "rgba(217,236,106,0)");
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(p.x, p.y, poreWidth, 0, TAU); ctx.fill();
    for (const s of [-1, 1]) {
      const rx = p.x + tx * s * (poreWidth / 2), ry = p.y + ty * s * (poreWidth / 2);
      disc(ctx, rx, ry, 11 * pulse, "#d9ec6a");
      disc(ctx, rx, ry, 5, "#56661a");
    }
  }
}

function drawNucleus(ctx: CanvasRenderingContext2D, io: Interior, clock: number): void {
  if (io.family === "dna") { drawOpenNucleus(ctx, io, clock); return; }
  const n = io.nucleus;
  for (const [k, c] of [[1.04, "rgba(30,120,255,0.10)"], [1.02, "rgba(30,120,255,0.18)"]] as const) {
    ellipsePath(ctx, n, k);
    ctx.fillStyle = c;
    ctx.fill();
  }
  const g = ctx.createRadialGradient(n.c.x, n.c.y, 0, n.c.x, n.c.y, Math.max(n.rx, n.ry));
  g.addColorStop(0, "#06244e");
  g.addColorStop(0.8, "#0a3c80");
  g.addColorStop(1, "#1466c8");
  ellipsePath(ctx, n);
  ctx.fillStyle = g;
  ctx.fill();
  // Chromatin: faint mottling.
  ctx.save();
  ellipsePath(ctx, n);
  ctx.clip();
  for (let i = 0; i < 70; i++) {
    const a = i * 2.39996, r = Math.sqrt(i / 70) * n.rx * 0.95;
    disc(ctx, n.c.x + Math.cos(a) * r, n.c.y + Math.sin(a) * r * (n.ry / n.rx), 10 + (i % 5) * 6, "rgba(60,140,255,0.06)");
  }
  ctx.restore();
  ellipsePath(ctx, n);
  ctx.strokeStyle = "#2a9cff";
  ctx.lineWidth = 5;
  ctx.stroke();
  // Nuclear pores, yellow-green like the reference.
  const per = Math.PI * (n.rx + n.ry);
  const count = Math.floor(per / 46);
  for (let i = 0; i < count; i++) {
    const a = (i / count) * TAU;
    const pulse = 0.8 + 0.2 * Math.sin(clock * 1.3 + i);
    disc(ctx, n.c.x + Math.cos(a) * n.rx, n.c.y + Math.sin(a) * n.ry, 4.2 * pulse, "#d9ec6a");
  }
}

function strokeRibbon(ctx: CanvasRenderingContext2D, r: Sheet): void {
  ctx.beginPath();
  r.pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
}

function drawRibbon(ctx: CanvasRenderingContext2D, r: Sheet): void {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (r.kind === "envelope") {
    // The nuclear envelope: a blue double membrane.
    strokeRibbon(ctx, r);
    ctx.strokeStyle = "rgba(20,150,255,0.14)";
    ctx.lineWidth = r.half * 2 + 14;
    ctx.stroke();
    ctx.strokeStyle = "#2a9cff";
    ctx.lineWidth = r.half * 2;
    ctx.stroke();
    ctx.strokeStyle = "#062a5c";
    ctx.lineWidth = r.half * 2 - 7;
    ctx.stroke();
    return;
  }
  if (r.kind === "golgi") {
    // Golgi cisternae: flattened purple sacs, like the reference fan.
    strokeRibbon(ctx, r);
    ctx.strokeStyle = "rgba(130,120,230,0.16)";
    ctx.lineWidth = r.half * 2 + 12;
    ctx.stroke();
    ctx.strokeStyle = "#6e68c8";
    ctx.lineWidth = r.half * 2;
    ctx.stroke();
    ctx.strokeStyle = "#3f3a94";
    ctx.lineWidth = r.half * 2 - 8;
    ctx.stroke();
    const end = r.pts[r.pts.length - 1];
    disc(ctx, end.x + 16, end.y - 6, 9, "#6e68c8");
    return;
  }
  strokeRibbon(ctx, r);
  ctx.strokeStyle = "rgba(160,160,168,0.12)";
  ctx.lineWidth = r.half * 2 + 12;
  ctx.stroke();
  ctx.strokeStyle = "#9b9ba2";
  ctx.lineWidth = r.half * 2;
  ctx.stroke();
  ctx.strokeStyle = "#55555c";
  ctx.lineWidth = r.half * 2 - 8;
  ctx.stroke();
  // The lumen, speckled.
  ctx.setLineDash([2, 5]);
  ctx.strokeStyle = "rgba(150,150,160,0.5)";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.setLineDash([]);
  if (r.kind !== "rough") return;
  // Ribosomes on both faces: the rough ER you are looking for.
  for (let i = 1; i < r.pts.length; i += 1) {
    const a = r.pts[i - 1], b = r.pts[i];
    const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
    const nx = -dy / l, ny = dx / l;
    for (const s of [-1, 1]) {
      disc(ctx, b.x + nx * s * (r.half + 4), b.y + ny * s * (r.half + 4), 2.4, "#f0d36a");
    }
  }
}

function drawMito(ctx: CanvasRenderingContext2D, m: Ellipse): void {
  ellipsePath(ctx, m, 1.12);
  ctx.fillStyle = "rgba(120,110,230,0.14)";
  ctx.fill();
  ellipsePath(ctx, m);
  ctx.fillStyle = "#5b55b0";
  ctx.fill();
  ctx.strokeStyle = "#a9a3f0";
  ctx.lineWidth = 3;
  ctx.stroke();
  ellipsePath(ctx, m, 0.72);
  ctx.fillStyle = "#3a3584";
  ctx.fill();
  // Cristae.
  ctx.save();
  ctx.translate(m.c.x, m.c.y);
  ctx.rotate(m.rot);
  ctx.strokeStyle = "rgba(170,165,240,0.75)";
  ctx.lineWidth = 2.4;
  ctx.lineCap = "round";
  for (let x = -m.rx * 0.6; x <= m.rx * 0.6; x += 13) {
    const h = m.ry * 0.62 * Math.sqrt(Math.max(0, 1 - (x / (m.rx * 0.72)) ** 2));
    const up = Math.round(x / 13) % 2 === 0;
    ctx.beginPath();
    ctx.moveTo(x, up ? -h : h);
    ctx.lineTo(x, up ? h * 0.25 : -h * 0.25);
    ctx.stroke();
  }
  ctx.restore();
}

/* ------------------------------------------------------------ live parts */

/** A sensor protein: three blue lobes, like the RIG-I shapes in the reference. */
function drawSensor(ctx: CanvasRenderingContext2D, x: number, y: number, a: number, mode: string): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(a);
  const body = mode === "hunt" ? "#5aa8ff" : "#2f7fff";
  for (let k = 0; k < 3; k++) {
    const t = (k / 3) * TAU;
    disc(ctx, Math.cos(t) * 7, Math.sin(t) * 7, 7, body);
  }
  disc(ctx, 0, 0, 6, "#9cd0ff");
  ctx.strokeStyle = "rgba(200,230,255,0.8)";
  ctx.lineWidth = 1.2;
  for (let k = 0; k < 3; k++) {
    const t = (k / 3) * TAU;
    ctx.beginPath();
    ctx.arc(Math.cos(t) * 7, Math.sin(t) * 7, 7, 0, TAU);
    ctx.stroke();
  }
  ctx.restore();
  if (mode !== "patrol") {
    ctx.font = "700 18px ui-monospace, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.fillStyle = mode === "hunt" ? "#ff6a5f" : "#ffd36a";
    ctx.fillText(mode === "hunt" ? "!" : "?", x, y - 22);
  }
}

/** The naked genome: a red strand, coiling as it goes. */
function drawGenome(ctx: CanvasRenderingContext2D, x: number, y: number, clock: number): void {
  const g = ctx.createRadialGradient(x, y, 0, x, y, 34);
  g.addColorStop(0, "rgba(255,60,50,0.35)");
  g.addColorStop(1, "rgba(255,60,50,0)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, 34, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = "#ff4a42";
  ctx.lineWidth = 2.6;
  ctx.lineCap = "round";
  ctx.beginPath();
  for (let i = -14; i <= 14; i += 0.5) {
    const yy = y + Math.sin(i * 0.7 + clock * 4) * 5 + Math.sin(i * 0.23) * 3;
    if (i === -14) ctx.moveTo(x + i, yy); else ctx.lineTo(x + i, yy);
  }
  ctx.stroke();
  disc(ctx, x - 14, y + Math.sin(-14 * 0.7 + clock * 4) * 5 + Math.sin(-14 * 0.23) * 3, 3.4, "#ffd0c8");
}

function capsule(ctx: CanvasRenderingContext2D, x: number, y: number, a: number, decoy: boolean): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(a);
  ctx.beginPath();
  ctx.roundRect(-10, -6, 20, 12, 3.5);
  ctx.fillStyle = decoy ? "#d68a1c" : "#e3241f";
  ctx.fill();
  ctx.setLineDash([1.2, 2.6]);
  ctx.beginPath();
  ctx.roundRect(-12.5, -8.5, 25, 17, 5);
  ctx.strokeStyle = decoy ? "rgba(255,210,120,0.9)" : "rgba(255,120,110,0.95)";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

/** The replication factory: membrane vesicles budding off the ER, and the brood. */
function drawFactory(ctx: CanvasRenderingContext2D, w: World, clock: number): void {
  const c = w.colony;
  const { x, y } = c.pos;
  const made = c.virions + c.decoys + c.suppressors * 2;
  const vesicles = 5 + Math.min(26, made);
  for (let i = 0; i < vesicles; i++) {
    const a = i * 2.39996, r = 16 + Math.sqrt(i) * 13;
    const vx = x + Math.cos(a) * r, vy = y + Math.sin(a) * r;
    disc(ctx, vx, vy, 9, "rgba(120,20,30,0.75)");
    ctx.strokeStyle = "#ff8a80";
    ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.arc(vx, vy, 9, 0, TAU); ctx.stroke();
    ctx.strokeStyle = "rgba(255,170,160,0.5)";
    ctx.beginPath(); ctx.arc(vx, vy, 6, 0, TAU); ctx.stroke();
  }
  // Viral proteins: red dashes drifting out of the factory.
  for (let i = 0; i < 10 + made * 2; i++) {
    const a = i * 1.7 + clock * 0.05 * ((i % 3) - 1);
    const r = 90 + ((i * 53) % 220) + Math.sin(clock * 0.7 + i) * 8;
    const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r * 0.8;
    if (wallDistance(w.interior!, { x: px, y: py }, 4) < 2) continue;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(i * 0.9 + clock * 0.3);
    ctx.fillStyle = "#ff3b33";
    ctx.fillRect(-4, -1.2, 8, 2.4);
    ctx.restore();
  }
}

export function drawColony(ctx: CanvasRenderingContext2D, w: World, clock: number, view: View): void {
  const io = w.interior;
  if (!io) return;
  ctx.fillStyle = grainPattern(ctx);
  ctx.fillRect(view.x - 10, view.y - 10, view.w + 20, view.h + 20);
  drawMembrane(ctx, io);
  drawRightMembrane(ctx, io);
  drawNucleus(ctx, io, clock);
  drawRails(ctx, io, clock, w.time);
  for (const r of io.sheets) drawRibbon(ctx, r);
  for (const m of io.mitochondria) drawMito(ctx, m);
  drawBudding(ctx, w, clock);
  for (const m of w.colony.sensors) {
    drawSightArea(ctx, m, senseRange(w), (p) => wallDistance(io, p, 2) < 0 || (io.family === "dna" && ellipseDistance(io.nucleus, p) < 0), clock);
  }
  for (const p of w.colony.proteasomes) drawProteasome(ctx, p, clock);

  const c = w.colony;
  if (!c.docked) {
    if (io.family === "dna") {
      // Say where to go: through any pore into the nucleus.
      ctx.font = "600 11px ui-monospace, Menlo, monospace";
      ctx.textAlign = "center";
      for (const p of io.pores) {
        ctx.fillStyle = `rgba(217,236,106,${0.6 + Math.sin(clock * 2) * 0.2})`;
        ctx.fillText("NUCLEAR PORE", p.x, p.y - 34);
      }
    }
    for (const s of io.family === "dna" ? [] : io.sites) {
      const pulse = 0.4 + Math.sin(clock * 2) * 0.15;
      ctx.strokeStyle = `rgba(240,211,106,${pulse})`;
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 6]);
      ctx.beginPath();
      ctx.arc(s.x, s.y, genome.dockRadius, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = `rgba(240,211,106,${pulse + 0.3})`;
      ctx.font = "600 11px ui-monospace, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.fillText("FACTORY SITE", s.x, s.y - genome.dockRadius - 8);
    }
    drawLine(ctx, w.route.points, "rgba(240,244,250,0.7)");
    for (const m of c.sensors) drawSensor(ctx, m.pos.x, m.pos.y, clock * 0.5 + m.id, m.mode);
    drawGenome(ctx, c.pos.x, c.pos.y, clock);
  } else {
    drawFactory(ctx, w, clock);
    for (const p of c.pieces) {
      if (p.route.length > 0 && p.s < p.route.length - 2) drawLine(ctx, p.route.points, "rgba(240,244,250,0.35)");
    }
    if (c.standing && c.standing.length > 1) {
      // The standing order: the route new pieces will take.
      ctx.setLineDash([10, 8]);
      ctx.lineDashOffset = -clock * 30;
      drawLine(ctx, [c.pos, ...c.standing], "rgba(255,225,150,0.55)");
      ctx.setLineDash([]);
      const mid = c.standing[Math.floor(c.standing.length / 2)];
      ctx.fillStyle = "rgba(255,225,150,0.8)";
      ctx.font = "600 11px ui-monospace, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.fillText("STANDING ORDER", mid.x, mid.y - 14);
    }
    for (const p of c.pieces) drawPiece(ctx, p, clock);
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
      ctx.font = "600 12px ui-monospace, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.fillText("DRAG FROM HERE", cx, cy - 80);
    }
    for (const m of c.sensors) drawSensor(ctx, m.pos.x, m.pos.y, clock * 0.5 + m.id, m.mode);
  }
  for (const e of w.effects) {
    ctx.fillStyle = e.kind === "good" ? "rgba(125,255,210,0.9)" : e.kind === "bad" ? "rgba(255,122,122,0.9)" : "rgba(200,216,226,0.9)";
    ctx.globalAlpha = Math.min(1, e.life / (e.maxLife * 0.6));
    ctx.font = "500 13px ui-monospace, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.fillText(e.text, e.pos.x, e.pos.y - 20);
    ctx.globalAlpha = 1;
  }
}

export function drawLine(ctx: CanvasRenderingContext2D, points: readonly { x: number; y: number }[], colour: string): void {
  if (points.length < 2) return;
  ctx.strokeStyle = colour;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.stroke();
}

/* ------------------------------------------------------------ new regions */

function drawRightMembrane(ctx: CanvasRenderingContext2D, io: Interior): void {
  ctx.beginPath();
  ctx.moveTo(io.width + 200, -10);
  for (let y = -10; y <= io.height + 10; y += 20) ctx.lineTo(membraneRightX(y), y);
  ctx.lineTo(io.width + 200, io.height + 10);
  ctx.closePath();
  ctx.fillStyle = "#06213f";
  ctx.fill();
  ctx.beginPath();
  for (let y = -10; y <= io.height + 10; y += 20) {
    if (y === -10) ctx.moveTo(membraneRightX(y), y); else ctx.lineTo(membraneRightX(y), y);
  }
  for (const [w, c] of [[30, "rgba(20,150,255,0.10)"], [14, "rgba(20,150,255,0.25)"], [5, "#16a2ff"], [1.4, "rgba(200,240,255,0.8)"]] as const) {
    ctx.strokeStyle = c;
    ctx.lineWidth = w;
    ctx.stroke();
  }
}

/** Microtubules: thin grey rails, with motor proteins walking them. */
function drawRails(ctx: CanvasRenderingContext2D, io: Interior, clock: number, t: number): void {
  ctx.lineCap = "round";
  for (const r of io.rails) {
    // Where it will regrow to: a faint ghost of the full rail.
    ctx.setLineDash([3, 9]);
    ctx.strokeStyle = "rgba(190,190,200,0.13)";
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(r.a.x, r.a.y); ctx.lineTo(r.b.x, r.b.y); ctx.stroke();
    ctx.setLineDash([]);
    const now = railNow(r, t);
    ctx.strokeStyle = "rgba(190,190,200,0.16)";
    ctx.lineWidth = 16;
    ctx.beginPath(); ctx.moveTo(now.a.x, now.a.y); ctx.lineTo(now.b.x, now.b.y); ctx.stroke();
    ctx.strokeStyle = "#a6a6ae";
    ctx.lineWidth = 4;
    ctx.stroke();
    const len = dist(now.a, now.b);
    for (let s = (clock * 60) % 70; s < len; s += 70) {
      const u = s / len;
      disc(ctx, now.a.x + (now.b.x - now.a.x) * u, now.a.y + (now.b.y - now.a.y) * u, 3.2, "rgba(230,230,240,0.85)");
    }
    // The growing tip glows; a collapsing one flickers red.
    const k = railExtent(r, t);
    const collapsing = railExtent(r, t + 0.05) < k - 1e-4;
    disc(ctx, now.b.x, now.b.y, 6, collapsing ? "rgba(255,120,110,0.8)" : "rgba(220,240,255,0.85)");
  }
  // Vesicles riding the rails: moving cover from the sensors.
  for (const v of vesiclesAt(io, t)) {
    disc(ctx, v.x, v.y, vesicleRadius + 5, "rgba(170,190,230,0.10)");
    disc(ctx, v.x, v.y, vesicleRadius, "rgba(60,70,100,0.92)");
    ctx.strokeStyle = "#b9c6ea";
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(v.x, v.y, vesicleRadius, 0, TAU); ctx.stroke();
    ctx.strokeStyle = "rgba(185,198,234,0.45)";
    ctx.beginPath(); ctx.arc(v.x, v.y, vesicleRadius - 5, 0, TAU); ctx.stroke();
  }
  // The centrosome: two centrioles at right angles.
  const c = io.centrosome;
  ctx.fillStyle = "#c9c9d2";
  ctx.save(); ctx.translate(c.x, c.y);
  ctx.fillRect(-16, -6, 32, 12);
  ctx.rotate(Math.PI / 2);
  ctx.fillRect(-16, -6 + 10, 32, 12);
  ctx.restore();
}

function drawBudding(ctx: CanvasRenderingContext2D, w: World, clock: number): void {
  const io = w.interior!;
  const b = io.budding;
  const g = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, pieces.budRadius * 1.8);
  g.addColorStop(0, "rgba(255,70,60,0.22)");
  g.addColorStop(1, "rgba(255,70,60,0)");
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(b.x, b.y, pieces.budRadius * 1.8, 0, TAU); ctx.fill();
  ctx.setLineDash([6, 8]);
  ctx.lineDashOffset = -clock * 12;
  ctx.strokeStyle = "rgba(255,120,110,0.75)";
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(b.x, b.y, pieces.budRadius, 0, TAU); ctx.stroke();
  ctx.setLineDash([]);
  // Viral glycoproteins studding the membrane here.
  for (let y = b.y - 120; y <= b.y + 120; y += 14) {
    const x = membraneRightX(y);
    ctx.strokeStyle = "#ff5a50";
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x - 2, y); ctx.lineTo(x - 11, y); ctx.stroke();
  }
  // The brood so far, bulging out through the membrane.
  const c = w.colony;
  for (let i = 0; i < c.virions + c.decoys; i++) {
    const y = b.y - 100 + (i % 12) * 17;
    const x = membraneRightX(y) + 10 + Math.floor(i / 12) * 22;
    capsule(ctx, x, y, Math.PI / 2, i >= c.virions);
  }
  ctx.fillStyle = "rgba(255,170,160,0.9)";
  ctx.font = "600 12px ui-monospace, Menlo, monospace";
  ctx.textAlign = "center";
  ctx.fillText(`BUDDING SITE · ${c.virions} offspring · ${c.decoys} decoys`, b.x - 40, b.y - pieces.budRadius - 12);
}

/** A proteasome: a purple barrel, mouth open, chewing. */
function drawProteasome(ctx: CanvasRenderingContext2D, p: Proteasome, clock: number): void {
  const heading = Math.atan2(p.vel.y, p.vel.x);
  const open = p.chewing > 0 ? 0.15 + 0.25 * Math.abs(Math.sin(clock * 9)) : 0.5;
  ctx.save();
  ctx.translate(p.pos.x, p.pos.y);
  ctx.rotate(heading);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, 24, open, TAU - open);
  ctx.closePath();
  ctx.fillStyle = "#5d58b8";
  ctx.fill();
  ctx.strokeStyle = "#b8b3f5";
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(-4, 0, 14, open + 0.3, TAU - open - 0.3);
  ctx.strokeStyle = "rgba(40,36,110,0.9)";
  ctx.lineWidth = 6;
  ctx.stroke();
  if (p.chewing > 0) {
    for (let k = 0; k < 4; k++) disc(ctx, 14 + Math.sin(clock * 12 + k) * 4, (k - 1.5) * 4, 1.8, "#ff5a50");
  }
  ctx.restore();
}

/** A piece: a genome copy (red coil in a capsule) or an empty envelope. */
function drawPiece(ctx: CanvasRenderingContext2D, p: Piece, clock: number): void {
  const speed = Math.hypot(p.vel.x, p.vel.y);
  const a = speed > 4 ? Math.atan2(p.vel.y, p.vel.x) : p.id * 0.9;
  ctx.save();
  ctx.translate(p.pos.x, p.pos.y);
  ctx.rotate(a);
  ctx.beginPath();
  ctx.roundRect(-14, -7, 28, 14, 7);
  if (p.kind === "genome") {
    ctx.fillStyle = "rgba(90,20,24,0.9)";
    ctx.fill();
    ctx.strokeStyle = "#ff7a70";
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.beginPath();
    for (let x = -10; x <= 10; x += 1) {
      const y = Math.sin(x * 0.9 + clock * 5 + p.id) * 3.5;
      if (x === -10) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = "#ff4a42";
    ctx.lineWidth = 2;
    ctx.stroke();
  } else {
    ctx.setLineDash([2, 2.5]);
    ctx.strokeStyle = "#ffc35a";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();
}
