// Inside the host cell, after the reference look: a grainy dark cytoplasm,
// long grey ER cisternae, purple mitochondria, the blue nucleus with its pores,
// and blue sensor proteins. Everything here only reads the simulation.

import type { World } from "../sim/types";
import type { Ellipse, Interior } from "../sim/interior";

type Sheet = Interior["sheets"][number];
import { membraneX, wallDistance } from "../sim/interior";
import { genome, sensor } from "../sim/colony";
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

function drawNucleus(ctx: CanvasRenderingContext2D, io: Interior, clock: number): void {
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
  if (!r.rough) return;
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
  // The brood, circling.
  for (let i = 0; i < c.virions + c.decoys; i++) {
    const a = i * 2.4 + clock * 0.12, r = 120 + Math.sqrt(i) * 26;
    capsule(ctx, x + Math.cos(a) * r, y + Math.sin(a) * r * 0.7, a + Math.PI / 2, i >= c.virions);
  }
  // The alarm, made visible: sensors closing in on the factory.
  const crowd = Math.floor(c.alarm / 9);
  for (let i = 0; i < crowd; i++) {
    const a = i * 2.1 + clock * 0.08;
    const r = 330 - c.alarm * 1.6 + Math.sin(clock + i) * 12;
    drawSensor(ctx, x + Math.cos(a) * r, y + Math.sin(a) * r * 0.75, clock * 0.4 + i, c.alarm > 70 ? "hunt" : "patrol");
  }
}

export function drawColony(ctx: CanvasRenderingContext2D, w: World, clock: number, view: View): void {
  const io = w.interior;
  if (!io) return;
  ctx.fillStyle = grainPattern(ctx);
  ctx.fillRect(view.x - 10, view.y - 10, view.w + 20, view.h + 20);
  drawMembrane(ctx, io);
  drawNucleus(ctx, io, clock);
  for (const r of io.sheets) drawRibbon(ctx, r);
  for (const m of io.mitochondria) drawMito(ctx, m);

  const c = w.colony;
  if (!c.docked) {
    for (const s of io.sites) {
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
    for (const m of c.sensors) {
      drawSightArea(ctx, m, sensor.sense, (p) => wallDistance(io, p, 2) < 0, clock);
    }
    drawLine(ctx, w.route.points, "rgba(240,244,250,0.7)");
    for (const m of c.sensors) drawSensor(ctx, m.pos.x, m.pos.y, clock * 0.5 + m.id, m.mode);
    drawGenome(ctx, c.pos.x, c.pos.y, clock);
  } else {
    drawFactory(ctx, w, clock);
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
