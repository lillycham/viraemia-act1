// One frame on the canvas: the stage's own scene, then what the player is
// doing on top of it.

import { vec, type Vec2 } from "../sim/geom";
import { wallDistance } from "../sim/interior";
import { nearestCell } from "../sim/tissue";
import { VIEW_H, VIEW_W, drawNavigation } from "../render/camera";
import { drawColony } from "../render/colony";
import { drawScene, drawVignette } from "../render/tissue";
import type { Hud } from "../render/hud";
import { canvas, ctx } from "./dom";
import { app, veiled } from "./state";

const FIELD = "#02070e";
/** Seconds the cross-fade between stages lasts. */
export const CROSSING = 1.1;
/** The last frame of the stage just left, for the cross-fade. */
const crossing = document.createElement("canvas");

/** Keep the frame on screen now, to fade out over the next stage. */
export function holdFrame(): void {
  crossing.width = canvas.width;
  crossing.height = canvas.height;
  crossing.getContext("2d")!.drawImage(canvas, 0, 0);
}

/** The stroke being drawn: red where it runs through a wall, where nothing can follow. */
function drawDraft(points: readonly Vec2[]): void {
  const { world, camera } = app;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineWidth = 2 / camera.zoom + 0.6;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const mid = vec((a.x + b.x) / 2, (a.y + b.y) / 2);
    // In act 2, and for a factory line, the stroke only guides: the corridors are found.
    const wall = world.phase === "tissue" || app.draftLine ? false
      : world.phase === "cell" ? wallDistance(world.interior, mid, 12) < 8
      : nearestCell(world.cells, mid).d < 4;
    ctx.strokeStyle = wall ? "#ff5a5a" : "#fff0bb";
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  ctx.restore();
}

/** Act 2: a ring on each picked virion, and the box being dragged out. */
function drawPicking(): void {
  const { world, camera, box } = app;
  ctx.save();
  const picked = new Set(app.selection);
  ctx.strokeStyle = "rgba(255,240,170,0.95)";
  ctx.lineWidth = 2 / camera.zoom;
  for (const v of world.virions) {
    if (!picked.has(v.id)) continue;
    ctx.beginPath();
    ctx.arc(v.pos.x, v.pos.y, 16, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (box) {
    const x = Math.min(box.a.x, box.b.x), y = Math.min(box.a.y, box.b.y);
    ctx.fillStyle = "rgba(255,240,170,0.08)";
    ctx.fillRect(x, y, Math.abs(box.b.x - box.a.x), Math.abs(box.b.y - box.a.y));
    ctx.setLineDash([8 / camera.zoom, 6 / camera.zoom]);
    ctx.strokeRect(x, y, Math.abs(box.b.x - box.a.x), Math.abs(box.b.y - box.a.y));
  }
  ctx.restore();
}

/** Act 2, paused: the tissue is hidden while time stands still. */
function drawVeil(): void {
  ctx.fillStyle = FIELD; ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(200,216,226,0.9)"; ctx.font = "600 30px ui-monospace, Menlo, monospace";
  ctx.fillText("PAUSED", VIEW_W / 2, VIEW_H / 2 - 16);
  ctx.fillStyle = "rgba(200,216,226,0.55)"; ctx.font = "15px ui-monospace, Menlo, monospace";
  ctx.fillText("The tissue is hidden while time stands still. Space resumes.", VIEW_W / 2, VIEW_H / 2 + 20);
}

/** The stage just left, growing and fading over the new one. */
function drawCrossing(): void {
  const left = app.crossingTime / CROSSING;
  ctx.save();
  ctx.globalAlpha = left;
  const grow = 1 + (1 - left) * .35;
  ctx.translate(VIEW_W * .4, VIEW_H * .43); ctx.scale(grow, grow);
  ctx.drawImage(crossing, -VIEW_W * .4, -VIEW_H * .43, VIEW_W, VIEW_H);
  ctx.restore();
}

export function paint(hud: Hud): void {
  const { world, camera, clock } = app;
  const scale = canvas.width / VIEW_W;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = FIELD; ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  ctx.save();
  ctx.scale(camera.zoom, camera.zoom); ctx.translate(-camera.x, -camera.y);
  const view = { x: camera.x, y: camera.y, w: VIEW_W / camera.zoom, h: VIEW_H / camera.zoom };
  if (world.phase === "cell") drawColony(ctx, world, clock, view);
  else drawScene(ctx, world, clock, view);
  if (world.phase === "tissue") drawPicking();
  if (app.draft) drawDraft(app.draft);
  ctx.restore();
  drawVignette(ctx, VIEW_W, VIEW_H);
  drawNavigation(ctx, world, camera);
  if (veiled()) drawVeil();
  if (app.crossingTime > 0) drawCrossing();
  hud.update(world, app.paused, !!app.draft || !!app.box, clock - app.stageStart);
}
