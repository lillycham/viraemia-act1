import type { World } from "../sim/types";
import { exit, factory, hazards, nucleus } from "../sim/colony";

const TAU = Math.PI * 2;
function disc(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, colour: string): void {
  ctx.fillStyle = colour; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
}

// Static cell geography is cached; only the genome, hazards and brood animate.
let atlas: HTMLCanvasElement | null = null;
let atlasSeed = -1;
function cellAtlas(seed: number): HTMLCanvasElement {
  if (atlas && atlasSeed === seed) return atlas;
  atlas = document.createElement("canvas"); atlas.width = 2560; atlas.height = 1440; atlasSeed = seed;
  const b = atlas.getContext("2d")!;
  b.fillStyle = "#02070d"; b.fillRect(0, 0, 2560, 1440);
  const g = b.createRadialGradient(1300, 700, 100, 1300, 700, 1450);
  g.addColorStop(0, "#06243c"); g.addColorStop(1, "#020c17");
  b.fillStyle = g; b.fillRect(0, 0, 2560, 1440);

  // Membranes extend beyond the viewport. The left edge is the entry coastline.
  b.beginPath(); b.moveTo(70, -50);
  b.bezierCurveTo(140, 230, -25, 470, 65, 710);
  b.bezierCurveTo(170, 970, 25, 1170, 100, 1500);
  b.strokeStyle = "#21769a33"; b.lineWidth = 24; b.stroke();
  b.strokeStyle = "#3c9ac099"; b.lineWidth = 5; b.stroke();
  b.strokeStyle = "#a1dbe5aa"; b.lineWidth = 1; b.stroke();

  // Distant filaments are broad and low contrast; sharp ribosomes sit above them.
  for (let i = 0; i < 32; i++) {
    b.beginPath(); b.moveTo(i * 93, 0);
    b.bezierCurveTo(i * 93 - 260, 480, i * 93 + 240, 950, i * 93 - 30, 1440);
    b.strokeStyle = "#3055720c"; b.lineWidth = 4 + i % 4 * 2; b.stroke();
  }
  for (let i = 0; i < 1700; i++) {
    const x = (i * 137.19 + seed * 3) % 2560, y = (i * 81.73 + seed) % 1440;
    disc(b, x, y, .5 + i % 4 * .35, i % 3 ? "#79b9c51b" : "#90c6d540");
  }
  const n = nucleus;
  const ng = b.createRadialGradient(n.x - 80, n.y - 90, 20, n.x, n.y, 380);
  ng.addColorStop(0, "#253b72"); ng.addColorStop(.8, "#112447"); ng.addColorStop(1, "#071831");
  b.fillStyle = ng; b.beginPath(); b.ellipse(n.x, n.y, n.rx, n.ry, 0, 0, TAU); b.fill();
  b.strokeStyle = "#5c83ba66"; b.lineWidth = 9; b.stroke();
  b.strokeStyle = "#7e9fc488"; b.lineWidth = 1; b.stroke();
  b.save(); b.clip();
  for (let i = 0; i < 280; i++) {
    disc(b, n.x + Math.sin(i * 7) * 330, n.y + Math.cos(i * 3.1) * 310, 2 + i % 10, "#617bb022");
  }
  b.restore();
  for (let i = 0; i < 55; i++) {
    const a = i / 55 * TAU;
    disc(b, n.x + Math.cos(a) * n.rx, n.y + Math.sin(a) * n.ry, 3, "#bbd8e077");
  }
  b.font = "11px ui-monospace, monospace"; b.textAlign = "center"; b.fillStyle = "#7e9bb0";
  b.fillText("NUCLEAR ENVELOPE · ROUTE AROUND", n.x, n.y - n.ry + 28);

  for (let i = 0; i < 13; i++) {
    const x = 310 + i * 173, y = i % 2 ? 960 + Math.sin(i * 3) * 80 : 490 + Math.sin(i * 4) * 80;
    if (x > 950 && x < 1690 && i % 2) continue;
    b.save(); b.translate(x, y); b.rotate(Math.sin(i * 8) * .7);
    b.fillStyle = "#13233c"; b.strokeStyle = "#6984a966"; b.lineWidth = 2;
    b.beginPath(); b.ellipse(0, 0, 110, 43, 0, 0, TAU); b.fill(); b.stroke();
    b.beginPath();
    for (let k = -94; k <= 94; k += 3) {
      const yy = Math.sin(k * .2) * 31;
      if (k === -94) b.moveTo(k, yy); else b.lineTo(k, yy);
    }
    b.stroke(); b.restore();
  }
  // ER folds fill a region, with a clear approach lane at the factory's centre.
  for (let i = 0; i < 11; i++) {
    const x = 1890 + i * 48;
    b.beginPath(); b.moveTo(x + 35, 210);
    b.bezierCurveTo(x - 130, 460, x - 100, 530, x + 25, 620);
    b.strokeStyle = "#23658c55"; b.lineWidth = 17; b.stroke();
    b.strokeStyle = "#66acd177"; b.lineWidth = 2; b.stroke();
    b.beginPath(); b.moveTo(x + 30, 810);
    b.bezierCurveTo(x - 60, 900, x + 10, 1100, x + 130, 1280);
    b.strokeStyle = "#23658c55"; b.lineWidth = 17; b.stroke();
    b.strokeStyle = "#66acd177"; b.lineWidth = 2; b.stroke();
    for (let j = 0; j < 15; j++) disc(b, x + 20 + Math.sin(j) * 8, 240 + j * 23, 1.7, "#9be0dbaa");
  }
  return atlas;
}

export function drawColony(ctx: CanvasRenderingContext2D, w: World, clock: number): void {
  ctx.drawImage(cellAtlas(w.seed), 0, 0);
  for (const h of hazards(w)) {
    const halo = ctx.createRadialGradient(h.x, h.y, h.r * .6, h.x, h.y, h.r + 16);
    halo.addColorStop(0, "#864e4944"); halo.addColorStop(1, "#864e4900");
    disc(ctx, h.x, h.y, h.r + 16, "#fa84500a");
    ctx.fillStyle = halo; ctx.fillRect(h.x-h.r-16,h.y-h.r-16,(h.r+16)*2,(h.r+16)*2);
    disc(ctx, h.x, h.y, h.r, "#35252b");
    ctx.strokeStyle = "#d1856677"; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(h.x, h.y, h.r, 0, TAU); ctx.stroke();
    for (let i = 0; i < 16; i++) disc(ctx, h.x + Math.sin(i * 5) * 35, h.y + Math.cos(i * 4) * 33, 1.5 + i % 3, "#e5a96c55");
  }
  const pulse = .4 + Math.sin(clock * 2) * .1;
  ctx.strokeStyle = `rgba(127,229,192,${pulse})`; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(factory.x, factory.y, 36, 0, TAU); ctx.stroke();
  if (!w.colony.docked) {
    drawLine(ctx, w.route.points, "#a1e7d555");
    const { x, y } = w.colony.pos;
    disc(ctx, x, y, 11, "#fa68661f");
    ctx.strokeStyle = "#ff7771"; ctx.lineWidth = 1.6; ctx.beginPath();
    for (let i = -4; i <= 4; i += .5) {
      const yy = y + Math.sin(i * 1.1 + clock * 3) * 2.5;
      if (i === -4) ctx.moveTo(x + i, yy); else ctx.lineTo(x + i, yy);
    }
    ctx.stroke();
  } else {
    for (let i = 0; i < w.colony.virions + w.colony.decoys; i++) {
      const a = i * 2.4 + clock * .1, r = 20 + Math.sqrt(i) * 24;
      const x = factory.x + Math.cos(a) * r, y = factory.y + Math.sin(a) * r * .65;
      const tint = i < w.colony.virions ? "#ff7a76" : "#eccb74";
      disc(ctx, x, y, 3.4, tint);
      ctx.strokeStyle = tint; ctx.lineWidth = .7;
      for (let k = 0; k < 6; k++) { const a2 = k / 6 * TAU; ctx.beginPath(); ctx.moveTo(x+Math.cos(a2)*4,y+Math.sin(a2)*4); ctx.lineTo(x+Math.cos(a2)*6,y+Math.sin(a2)*6); ctx.stroke(); }
    }
  }
}

export function drawLine(ctx: CanvasRenderingContext2D, points: readonly { x: number; y: number }[], colour: string): void {
  if (points.length < 2) return;
  ctx.strokeStyle = colour; ctx.lineWidth = .8; ctx.beginPath();
  points.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)); ctx.stroke();
}

export function drawExit(ctx: CanvasRenderingContext2D, w: World): void {
  if (w.phase !== "escape") return;
  disc(ctx, exit.x, exit.y, 58, "#81edbb22");
  ctx.strokeStyle = "#81edbb"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(exit.x, exit.y, 58, 0, TAU); ctx.stroke();
}
