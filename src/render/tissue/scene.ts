// The whole tissue scene, back to front.

import { gateOpenness } from "../../sim/tissue";
import type { World } from "../../sim/types";
import { interferonForecast } from "../../sim/spread";
import { TAU, type View, seeded } from "./base";
import { drawReceptors, entryStain, drawFluorescentCell, drawInterferon } from "./cells";
import { drawAntibodies, drawFactory, drawStreams, drawPulls, drawCapillary } from "./front";
import { drawStainedVirions, drawSight, drawMacrophages } from "./actors";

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
    // Entry is the same specimen as act 2, imaged closer: the same stains,
    // the same channels. Only the receptor is labelled more finely, because
    // here you bind to one by hand.
    for (const c of visible) drawFluorescentCell(ctx, world, c, entryStain(world, c), clock, Infinity, true);
    for (const c of visible) drawReceptors(ctx, c, clock);
  }
  drawGates(ctx, world, clock);

  for (const m of world.macrophages) drawSight(ctx, world, m, clock);
  if (sp) drawAntibodies(ctx, world, clock, view);
  if (sp) drawStreams(ctx, world, clock); else drawRoute(ctx, world, clock);
  if (sp) drawPulls(ctx, world, clock);
  drawMacrophages(ctx, world, clock);
  drawStainedVirions(ctx, world);
  drawEffects(ctx, world, sp ? view.w / 1280 * 1.6 : 1);
}

/* ------------------------------------------------------------ act 2 */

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
        // Membrane bulging in from each cell, stained like any other: a thin
        // lit rim round a body as dark as the inside of a cell.
        ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(tx, ty);
        ctx.strokeStyle = "rgba(180,188,255,0.07)";
        ctx.lineWidth = 46;
        ctx.stroke();
        ctx.strokeStyle = "rgba(180,188,255,0.55)";
        ctx.lineWidth = 32;
        ctx.stroke();
        ctx.strokeStyle = "#05060c";
        ctx.lineWidth = 29;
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
