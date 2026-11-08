import { clamp, type Vec2 } from "../sim/geom";
import type { World } from "../sim/types";
import { exit, factory } from "../sim/colony";

export interface Camera { x: number; y: number; zoom: number; }
export const screenPoint = (c: Camera, p: Vec2): Vec2 => ({ x: (p.x - c.x) * c.zoom, y: (p.y - c.y) * c.zoom });
export const worldPoint = (c: Camera, p: Vec2): Vec2 => ({ x: p.x / c.zoom + c.x, y: p.y / c.zoom + c.y });

export function focusOf(w: World): Vec2 {
  if (w.phase === "cell") return w.colony.docked ? factory : w.colony.pos;
  const live = w.virions.filter(v => v.alive && !v.decoy);
  if (!live.length) return exit;
  return { x: live.reduce((s,v) => s + v.pos.x, 0) / live.length,
    y: live.reduce((s,v) => s + v.pos.y, 0) / live.length };
}

export function cameraTarget(w: World): Camera {
  const p = focusOf(w);
  const zoom = w.phase === "entry" ? 2.65 : w.phase === "escape" ? 1.45
    : w.colony.docked ? 2.4 - Math.min(1.35, w.colony.virions / 18) : 2.4;
  const width = w.phase === "cell" ? 2560 : 1280;
  const height = w.phase === "cell" ? 1440 : 720;
  return { x: clamp(p.x - 1280 / zoom * 0.4, 0, width - 1280 / zoom),
    y: clamp(p.y - 720 / zoom * (w.phase === "entry" ? 0.3 : 0.43), 0, height - 720 / zoom), zoom };
}

export function followCamera(c: Camera, target: Camera, dt: number): Camera {
  const a = 1 - Math.exp(-dt * 3);
  return { x: c.x + (target.x - c.x) * a, y: c.y + (target.y - c.y) * a,
    zoom: c.zoom + (target.zoom - c.zoom) * a };
}

export function drawNavigation(ctx: CanvasRenderingContext2D, w: World, c: Camera): void {
  if (w.status !== "running" || (w.phase === "cell" && w.colony.docked)) return;
  const focus = focusOf(w);
  const candidates = w.cells.filter(v => !v.infected && v.receptor === w.env.playerReceptor);
  const cell = candidates.sort((a,b) => Math.abs(a.x + a.w/2 - focus.x) - Math.abs(b.x + b.w/2 - focus.x))[0];
  const target = w.phase === "cell" ? factory : w.phase === "escape" ? exit
    : cell ? { x: cell.x + cell.w / 2, y: cell.y + 24 } : focus;
  const p = screenPoint(c, target);
  const visible = p.x > 85 && p.x < 1195 && p.y > 125 && p.y < 615;
  const x = clamp(p.x, 85, 1195), y = clamp(p.y, 145, 610);
  const label = w.phase === "cell" ? "ER MEMBRANES" : w.phase === "escape" ? "ESCAPE" : "MATCHING RECEPTOR";
  ctx.save(); ctx.translate(x, y);
  ctx.strokeStyle = "#a5e9d0"; ctx.fillStyle = "#c0efdf"; ctx.lineWidth = 1.5;
  if (!visible) {
    const angle = Math.atan2(p.y-y, p.x-x);
    ctx.save(); ctx.rotate(angle); ctx.beginPath(); ctx.moveTo(-7,-5); ctx.lineTo(2,0); ctx.lineTo(-7,5); ctx.stroke(); ctx.restore();
  } else { ctx.beginPath(); ctx.arc(0,0,14,0,Math.PI*2); ctx.stroke(); }
  ctx.font = "10px ui-monospace, monospace";
  ctx.textAlign = x > 1000 ? "right" : x < 180 ? "left" : "center";
  ctx.fillText(label, 0, -23);
  ctx.restore();
}
