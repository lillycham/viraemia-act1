// The tissue layer: lumen, epithelium, nuclei, receptors, cilia, the drawn
// route and floating feedback. Particles are drawn separately, on the GPU.

import type { World } from "../sim/types";
import { colours, rgba } from "./palette";

interface Fibre {
  x1: number;
  y1: number;
  cx: number;
  cy: number;
  x2: number;
  y2: number;
  w: number;
  a: number;
}

const fibres: Fibre[] = (() => {
  let s = 0x2f6e2b1;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const out: Fibre[] = [];
  for (let i = 0; i < 46; i++) {
    const x1 = rnd() * 1280;
    const y1 = 476 + rnd() * 238;
    const x2 = x1 + (rnd() - 0.5) * 260;
    const y2 = y1 + (rnd() - 0.5) * 90;
    out.push({
      x1,
      y1,
      cx: (x1 + x2) / 2 + (rnd() - 0.5) * 90,
      cy: (y1 + y2) / 2 + (rnd() - 0.5) * 50,
      x2,
      y2,
      w: 0.6 + rnd() * 1.8,
      a: 0.08 + rnd() * 0.12,
    });
  }
  return out;
})();

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export function drawScene(ctx: CanvasRenderingContext2D, world: World, clock: number): void {
  const { env } = world;
  const top = env.lumenBottom;
  const bottom = env.tissueBottom;

  ctx.clearRect(0, 0, env.width, env.height);

  // ---- lumen
  const lumen = ctx.createLinearGradient(0, 0, 0, top);
  lumen.addColorStop(0, "#010306");
  lumen.addColorStop(0.55, "#030a13");
  lumen.addColorStop(1, "#081b2d");
  ctx.fillStyle = lumen;
  ctx.fillRect(0, 0, env.width, top);

  // Slow mucus ribbons.
  ctx.lineWidth = 26;
  for (let i = 0; i < 5; i++) {
    const y = 40 + i * 52;
    const drift = Math.sin(clock * 0.07 + i * 1.7) * 90;
    ctx.strokeStyle = rgba(0x1d7f96, 0.045 + i * 0.004);
    ctx.beginPath();
    ctx.moveTo(-120, y);
    ctx.bezierCurveTo(
      320 + drift,
      y - 26,
      820 + drift,
      y + 30,
      env.width + 120,
      y - 14,
    );
    ctx.stroke();
  }

  // ---- stroma
  const stroma = ctx.createLinearGradient(0, bottom, 0, env.height);
  stroma.addColorStop(0, "#05090f");
  stroma.addColorStop(1, "#0a0710");
  ctx.fillStyle = stroma;
  ctx.fillRect(0, bottom, env.width, env.height - bottom);

  for (const f of fibres) {
    ctx.strokeStyle = rgba(0x2b5a72, f.a);
    ctx.lineWidth = f.w;
    ctx.beginPath();
    ctx.moveTo(f.x1, f.y1);
    ctx.quadraticCurveTo(f.cx, f.cy, f.x2, f.y2);
    ctx.stroke();
  }

  // Two capillaries, so the stroma reads as tissue and not wallpaper.
  for (const [x, y, bend] of [
    [250, 560, -30],
    [880, 620, 40],
  ] as const) {
    ctx.strokeStyle = "rgba(120, 28, 48, 0.55)";
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.moveTo(x - 190, y);
    ctx.bezierCurveTo(x - 60, y + bend, x + 90, y - bend, x + 240, y + 14);
    ctx.stroke();
    ctx.strokeStyle = "rgba(226, 84, 104, 0.28)";
    ctx.lineWidth = 2.4;
    ctx.stroke();
  }

  // ---- beacons above receptor-matched cells
  for (const c of world.cells) {
    if (c.receptor !== env.playerReceptor || c.infected) continue;
    const g = ctx.createLinearGradient(0, top - 140, 0, top);
    g.addColorStop(0, "rgba(96, 245, 210, 0)");
    g.addColorStop(0.55, "rgba(96, 245, 210, 0.05)");
    g.addColorStop(1, "rgba(96, 245, 210, 0.2)");
    ctx.fillStyle = g;
    ctx.fillRect(c.x + 3, top - 140, c.w - 6, 140);

    // A small chevron, so a matching cell reads at a glance from the lumen.
    const cx = c.x + c.w / 2;
    const bob = Math.sin(clock * 2.2 + c.id) * 2;
    ctx.strokeStyle = "rgba(125, 255, 226, 0.65)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(cx - 7, top - 26 + bob);
    ctx.lineTo(cx, top - 17 + bob);
    ctx.lineTo(cx + 7, top - 26 + bob);
    ctx.stroke();
  }

  // ---- epithelium
  for (const c of world.cells) {
    const infected = c.infected;
    roundRect(ctx, c.x, c.y, c.w, c.h, 7);
    const fill = ctx.createLinearGradient(0, c.y, 0, c.y + c.h);
    if (infected) {
      fill.addColorStop(0, "#0b2b2c");
      fill.addColorStop(1, "#07171d");
    } else {
      fill.addColorStop(0, colours.cellFillTop);
      fill.addColorStop(1, colours.cellFillBottom);
    }
    ctx.fillStyle = fill;
    ctx.fill();

    ctx.strokeStyle = infected ? "rgba(96, 245, 210, 0.38)" : colours.cellStroke;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // A faint inner membrane line stops the cells reading as flat cards.
    roundRect(ctx, c.x + 2.5, c.y + 2.5, c.w - 5, c.h - 5, 5);
    ctx.strokeStyle = infected ? "rgba(96, 245, 210, 0.12)" : "rgba(70, 130, 160, 0.12)";
    ctx.lineWidth = 1;
    ctx.stroke();

    // Nucleus: DAPI blue, brighter when the cell is taken over.
    const wob = Math.sin(c.id * 12.9898) * 0.5 + 0.5;
    const nx = c.x + c.w * (0.44 + 0.12 * wob);
    const ny = c.y + c.h * (0.38 + 0.08 * wob);
    const rx = c.w * (0.21 + 0.05 * wob);
    const ry = c.h * (0.135 + 0.03 * wob);
    ctx.save();
    ctx.shadowColor = infected ? "rgba(96, 245, 210, 0.9)" : "rgba(72, 118, 255, 0.75)";
    ctx.shadowBlur = infected ? 24 : 14;
    const nuc = ctx.createRadialGradient(nx, ny - ry * 0.2, 1, nx, ny, ry);
    nuc.addColorStop(0, infected ? "#c9fff1" : colours.nucleusCore);
    nuc.addColorStop(0.45, infected ? "#59e6c4" : colours.nucleus);
    nuc.addColorStop(1, infected ? "rgba(20, 90, 80, 0.35)" : "rgba(26, 54, 150, 0.25)");
    ctx.fillStyle = nuc;
    ctx.beginPath();
    ctx.ellipse(nx, ny, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (infected) {
      const age = 1 - Math.min(1, c.pulse);
      const r = 4 + 16 * (1 - age);
      ctx.strokeStyle = `rgba(96, 245, 210, ${0.16 + 0.25 * age})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.ellipse(nx, ny, rx + r, ry + r, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // ---- apical surface
  ctx.strokeStyle = "rgba(58, 140, 160, 0.55)";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(env.margin - 8, top);
  ctx.lineTo(env.width - env.margin + 8, top);
  ctx.stroke();

  // ---- cilia, beating towards the throat
  for (const c of world.cells) {
    if (c.infected) continue;
    const n = 13;
    for (let i = 0; i < n; i++) {
      const x = c.x + ((i + 0.5) / n) * c.w;
      const beat = Math.sin(clock * 5.2 + c.id * 0.7 + i * 0.55);
      ctx.strokeStyle = `rgba(126, 226, 226, ${0.13 + 0.07 * (beat * 0.5 + 0.5)})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.quadraticCurveTo(x + beat * 3, top - 8, x + beat * 7 - 3, top - 13);
      ctx.stroke();
    }
  }

  // ---- receptor studs
  for (const c of world.cells) {
    if (c.infected) continue;
    const matches = c.receptor === env.playerReceptor;
    const cx = c.x + c.w / 2;
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.arc(cx + i * 10, top + 1.5, matches ? 3.2 : 2.3, 0, Math.PI * 2);
      if (matches) {
        ctx.save();
        ctx.shadowColor = "rgba(96, 245, 210, 0.95)";
        ctx.shadowBlur = 12;
        ctx.fillStyle = colours.good;
        ctx.fill();
        ctx.restore();
      } else {
        ctx.fillStyle = colours.receptorOther;
        ctx.fill();
      }
    }
  }

  // ---- ambient bloom under the particles (the GPU layer draws on top)
  for (const v of world.virions) {
    if (!v.alive) continue;
    const g = ctx.createRadialGradient(v.pos.x, v.pos.y, 1, v.pos.x, v.pos.y, 18);
    g.addColorStop(0, "rgba(96, 245, 210, 0.16)");
    g.addColorStop(1, "rgba(96, 245, 210, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(v.pos.x, v.pos.y, 18, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const m of world.macrophages) {
    const g = ctx.createRadialGradient(m.pos.x, m.pos.y, 4, m.pos.x, m.pos.y, 52);
    g.addColorStop(0, "rgba(255, 170, 70, 0.12)");
    g.addColorStop(1, "rgba(255, 170, 70, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(m.pos.x, m.pos.y, 52, 0, Math.PI * 2);
    ctx.fill();
  }

  // ---- the route
  const pts = world.route.points;
  if (pts.length > 1) {
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = "rgba(96, 245, 210, 0.14)";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();

    ctx.strokeStyle = "rgba(120, 250, 224, 0.55)";
    ctx.lineWidth = 1.6;
    ctx.setLineDash([6, 10]);
    ctx.lineDashOffset = -clock * 30;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
    ctx.restore();

    const end = pts[pts.length - 1];
    const pulse = 4.5 + Math.sin(clock * 4) * 1.4;
    ctx.strokeStyle = "rgba(120, 250, 224, 0.5)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(end.x, end.y, pulse, 0, Math.PI * 2);
    ctx.stroke();
  }

  // ---- floating feedback
  ctx.textAlign = "center";
  for (const e of world.effects) {
    const a = Math.min(1, e.life / (e.maxLife * 0.6));
    ctx.fillStyle =
      e.kind === "good"
        ? `rgba(125, 255, 210, ${a})`
        : e.kind === "bad"
          ? `rgba(255, 122, 122, ${a})`
          : `rgba(200, 216, 226, ${a})`;
    ctx.font = "500 12px ui-monospace, Menlo, monospace";
    ctx.fillText(e.text, e.pos.x, e.pos.y);
  }

  // ---- vignette
  const vig = ctx.createRadialGradient(640, 340, 250, 640, 340, 760);
  vig.addColorStop(0, "rgba(0, 0, 0, 0)");
  vig.addColorStop(1, "rgba(0, 0, 0, 0.5)");
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, env.width, env.height);
}
