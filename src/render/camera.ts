import { clamp, dist, type Vec2 } from "../sim/geom";
import type { Cell, World } from "../sim/types";
import { swarmCentre } from "../sim/virions";

export interface Camera { x: number; y: number; zoom: number; }
export const VIEW_W = 1280;
export const VIEW_H = 720;
export const screenPoint = (c: Camera, p: Vec2): Vec2 => ({ x: (p.x - c.x) * c.zoom, y: (p.y - c.y) * c.zoom });
export const worldPoint = (c: Camera, p: Vec2): Vec2 => ({ x: p.x / c.zoom + c.x, y: p.y / c.zoom + c.y });

function focusOf(w: World): Vec2 {
  if (w.phase === "tissue" && w.spread) {
    // The front: the middle of your factories, or of what is left of you.
    const live = w.cells.filter((c) => w.spread.cells[c.id].state === "infected");
    if (live.length) return { x: live.reduce((s, c) => s + c.c.x, 0) / live.length, y: live.reduce((s, c) => s + c.c.y, 0) / live.length };
  }
  if (w.phase === "cell") {
    // The factory stage looks at the whole line: from the factory to the budding site.
    if (w.colony.docked) return { x: (w.colony.pos.x + w.interior.budding.x) / 2, y: (w.colony.pos.y + w.interior.budding.y) / 2 };
    return w.colony.pos;
  }
  return swarmCentre(w);
}

export function worldSize(w: World): { width: number; height: number } {
  return w.phase === "cell" && w.interior ? { width: w.interior.width, height: w.interior.height } : { width: w.map.width, height: w.map.height };
}

/** The nearest cell you could still enter. */
export function targetCell(w: World): Cell | undefined {
  const from = swarmCentre(w);
  let best: Cell | undefined;
  for (const c of w.cells) {
    if (!c.permissive || c.infected) continue;
    if (!best || dist(c.c, from) < dist(best.c, from)) best = c;
  }
  return best;
}

/**
 * `scale` is the player's own zoom, from the wheel or pinch; `pan` is how far
 * the player has looked away from the focus (act 2 only).
 */
export function cameraTarget(w: World, scale = 1, pan: Vec2 = { x: 0, y: 0 }): Camera {
  const f = focusOf(w);
  const p = { x: f.x + pan.x, y: f.y + pan.y };
  // Close in: you see a little way ahead and no further. The pressure is the point.
  // Act 2 pulls back to the whole front.
  // Act 2 pulls back to the whole front. So does the factory stage: the
  // assembly line crosses the whole cell, and you plan it from above.
  const base = w.phase === "tissue" ? 0.42 : w.phase === "cell" ? (w.colony.docked ? 0.32 : 0.6) : 1.5;
  const { width, height } = worldSize(w);
  const zoom = Math.max(base * scale, VIEW_W / width, VIEW_H / height);
  const ax = 0.5;
  const ay = 0.5;
  return { x: clamp(p.x - VIEW_W / zoom * ax, 0, width - VIEW_W / zoom),
    y: clamp(p.y - VIEW_H / zoom * ay, 0, height - VIEW_H / zoom), zoom };
}

export function followCamera(c: Camera, target: Camera, dt: number): Camera {
  const a = 1 - Math.exp(-dt * 3);
  return { x: c.x + (target.x - c.x) * a, y: c.y + (target.y - c.y) * a,
    zoom: c.zoom + (target.zoom - c.zoom) * a };
}

/** Which way a point lies from the swarm, in words, for the objective line. */
export function compass(from: Vec2, to: Vec2): string {
  const dx = to.x - from.x, dy = to.y - from.y;
  const a = Math.atan2(dy, dx) * 180 / Math.PI;
  const names = ["to the right", "below and to the right", "below", "below and to the left",
    "to the left", "above and to the left", "above", "above and to the right"];
  return names[((Math.round(a / 45) % 8) + 8) % 8];
}

export function drawNavigation(ctx: CanvasRenderingContext2D, w: World, c: Camera): void {
  if (w.status !== "running") return;
  const cell = targetCell(w);
  const site = (w.family === "dna" ? w.interior?.pores : w.interior?.sites)?.reduce((a, b) => dist(a, w.colony.pos) < dist(b, w.colony.pos) ? a : b);
  const target = w.phase === "tissue" && w.spread ? w.spread.capillary
    : w.phase === "cell" ? (w.colony.docked ? w.interior.budding : site ?? w.colony.pos) : w.phase === "escape" ? w.map.exit
    : cell ? cell.c : focusOf(w);
  const p = screenPoint(c, target);
  const visible = p.x > 60 && p.x < VIEW_W - 60 && p.y > 110 && p.y < VIEW_H - 60;
  if (visible) return;
  const x = clamp(p.x, 70, VIEW_W - 70), y = clamp(p.y, 130, VIEW_H - 70);
  const label = w.phase === "tissue" ? "BLOOD" : w.phase === "cell" ? (w.colony.docked ? "BUDDING SITE" : w.family === "dna" ? "NUCLEAR PORE" : "FACTORY SITE") : w.phase === "escape" ? "AIRWAY" : "PERMISSIVE CELL";
  ctx.save(); ctx.translate(x, y);
  ctx.strokeStyle = w.phase === "entry" ? "#4fc8ff" : w.phase === "tissue" ? "#ff8fa0" : "#a5e9d0";
  ctx.fillStyle = w.phase === "entry" ? "#9fe0ff" : w.phase === "tissue" ? "#ffc0ca" : "#c0efdf";
  ctx.lineWidth = 2;
  if (!visible) {
    const angle = Math.atan2(p.y - y, p.x - x);
    ctx.save(); ctx.rotate(angle); ctx.beginPath(); ctx.moveTo(-9, -7); ctx.lineTo(4, 0); ctx.lineTo(-9, 7); ctx.stroke(); ctx.restore();
  } else { ctx.beginPath(); ctx.arc(0, 0, 14, 0, Math.PI * 2); ctx.stroke(); }
  ctx.font = "11px ui-monospace, monospace";
  ctx.textAlign = x > VIEW_W - 200 ? "right" : x < 200 ? "left" : "center";
  ctx.fillText(label, 0, -18);
  ctx.restore();
}
