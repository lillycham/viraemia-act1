// What moves in the tissue: virions, and the patrols with their sight areas.

import { insideClosedGate, nearestCell } from "../../sim/tissue";
import type { Macrophage, World } from "../../sim/types";
import { spreadRules } from "../../sim/spread";
import { TAU, seeded, channel, antibody } from "./base";

/**
 * Act 2: a free virion is a bright rod in the viral channel, the same stain
 * that fills a factory, with its genome as a pale streak. A decoy is an empty
 * amber shell. They are the brightest small things in the dark corridors.
 */
export function drawStainedVirions(ctx: CanvasRenderingContext2D, world: World): void {
  ctx.save();
  ctx.globalCompositeOperation = "lighter"; ctx.lineCap = "round";
  for (const v of world.virions) {
    if (!v.alive) continue;
    const speed = Math.hypot(v.vel.x, v.vel.y);
    const a = speed > 4 ? Math.atan2(v.vel.y, v.vel.x) : v.id * 0.7;
    const k = v.entering > 0 ? Math.max(0.2, v.entering / world.env.entryTime) : 1;
    // Antibodies stick to a virion in the open: it dims as they cover it.
    const coat = Math.min(1, (v.coat ?? 0) / spreadRules.neutralise);
    const fade = (v.entering > 0 ? 0.4 + 0.6 * k : 1) * (1 - 0.6 * coat), L = 8 * k;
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
    if (coat > 0 && v.entering <= 0) {
      const stuck = new Path2D();
      for (let j = 0; j < Math.ceil(coat * 5); j++) {
        const b = v.id + j * TAU / 5;
        antibody(stuck, v.pos.x + Math.cos(b) * 17, v.pos.y + Math.sin(b) * 17, b + Math.PI, 9);
      }
      ctx.strokeStyle = "#ffe9a8"; ctx.lineWidth = 1.6; ctx.globalAlpha = 0.95; ctx.stroke(stuck);
    }
  }
  ctx.restore();
}

/**
 * What a patrol can see: rays out to its sense range, stopped by membranes.
 * The same rule as the simulation (range and line of sight), so the shape is
 * honest: outside it you are hidden.
 */
export function drawSight(ctx: CanvasRenderingContext2D, world: World, m: Macrophage, clock: number): void {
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
export function drawMacrophages(ctx: CanvasRenderingContext2D, world: World, clock: number): void {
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
