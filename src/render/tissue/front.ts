// Act 2 on top of the cells: factories, streams, pulls, contact bridges,
// antibodies and the blood.

import { type TissueCell, randomFreePoint } from "../../sim/tissue";
import type { TissueWorld, World } from "../../sim/types";
import { lifeFor, spreadMakeSeconds, spreadRules, type SpreadCell } from "../../sim/spread";
import { rngFrom } from "../../sim/rng";
import { pullRules } from "../../sim/pull";
import { TAU, type View, inner, channel, antibody } from "./base";
import { stainFor } from "./stains";
import { livingOutline } from "./cells";

const antibodySpots = new WeakMap<object, { x: number; y: number }[]>();

/** Once they arrive, antibodies drift through every corridor: the open is no longer yours. */
export function drawAntibodies(ctx: CanvasRenderingContext2D, w: TissueWorld, clock: number, view: View): void {
  const sp = w.spread;
  // A few scouts show in the last stretch, so the arrival is no surprise.
  const share = sp.antibodies >= 100 ? 1 : Math.max(0, (sp.antibodies - 85) / 15) * 0.3;
  if (share <= 0) return;
  let spots = antibodySpots.get(w.map.grid);
  if (!spots) {
    spots = [];
    let rng = rngFrom(w.seed ^ 0xab1b0d);
    const mid = { x: w.map.width / 2, y: w.map.height / 2 };
    for (let i = 0; i < 420; i++) {
      let p: { x: number; y: number };
      [p, rng] = randomFreePoint(w.map, rng, mid, Math.max(w.map.width, w.map.height));
      spots.push(p);
    }
    antibodySpots.set(w.map.grid, spots);
  }
  const ys = new Path2D();
  const count = Math.floor(spots.length * share);
  for (let i = 0; i < count; i++) {
    const p = spots[i];
    if (p.x < view.x - 20 || p.x > view.x + view.w + 20 || p.y < view.y - 20 || p.y > view.y + view.h + 20) continue;
    const t = clock * 0.5 + i * 1.7;
    antibody(ys, p.x + Math.cos(t) * 7, p.y + Math.sin(t * 1.3) * 7, t * 0.6 + i, 9);
  }
  ctx.save();
  ctx.globalCompositeOperation = "lighter"; ctx.lineCap = "round"; ctx.strokeStyle = "#ffe9a8";
  ctx.lineWidth = 4; ctx.globalAlpha = 0.12; ctx.stroke(ys);
  ctx.lineWidth = 1.5; ctx.globalAlpha = 0.6; ctx.stroke(ys);
  ctx.restore();
}

/** Contact spread: a strand of viral stain grows across the seam into the next cell. */
function drawBridge(ctx: CanvasRenderingContext2D, w: World, c: TissueCell, s: SpreadCell): void {
  if (!s.contact || s.bridgeTo < 0) return;
  const to = w.cells[s.bridgeTo];
  const a = Math.atan2(to.c.y - c.c.y, to.c.x - c.c.x);
  const from = inner(c, a, 0.55), end = inner(to, a + Math.PI, 0.5);
  const k = Math.min(1, (s.bridge + s.progress / spreadMakeSeconds(w)) / spreadRules.contactDose);
  const tip = { x: from.x + (end.x - from.x) * k, y: from.y + (end.y - from.y) * k };
  ctx.save();
  ctx.globalCompositeOperation = "lighter"; ctx.lineCap = "round"; ctx.strokeStyle = channel.viral;
  ctx.setLineDash([3, 9]); ctx.lineWidth = 2.5; ctx.globalAlpha = 0.65;
  ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(end.x, end.y); ctx.stroke();
  ctx.setLineDash([]);
  for (const [width, alpha] of [[18, 0.12], [8, 0.3], [3, 0.95]] as const) {
    ctx.lineWidth = width; ctx.globalAlpha = alpha;
    ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(tip.x, tip.y); ctx.stroke();
  }
  ctx.fillStyle = "#ffd3e2"; ctx.globalAlpha = 0.95;
  ctx.beginPath(); ctx.arc(tip.x, tip.y, 4, 0, TAU); ctx.fill();
  ctx.restore();
}

/** A factory: a ring for the life it has left, a tick for each virion it makes. */
export function drawFactory(ctx: CanvasRenderingContext2D, w: World, c: TissueCell, s: SpreadCell, selected: boolean, clock: number): void {
  if (s.state !== "infected") return;
  drawBridge(ctx, w, c, s);
  const life = Math.max(0, s.life / lifeFor(w.family));
  const n = stainFor(c, w.seed).nucleus;
  const marker = inner(c, Math.atan2(c.c.y - n.y, c.c.x - n.x), 0.55);
  const r = 24;
  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(255,90,90,0.25)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(marker.x, marker.y, r, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = life < 0.25 ? `rgba(255,200,150,${0.6 + 0.4 * Math.sin(clock * 8)})` : "#ff6b6b";
  ctx.beginPath();
  ctx.arc(marker.x, marker.y, r, -Math.PI / 2, -Math.PI / 2 + TAU * life);
  ctx.stroke();
  // What it makes, in the middle.
  const each = spreadMakeSeconds(w) * (s.product === "decoys" ? 0.7 : 1);
  const made = s.product === "suppressor" ? 1 : Math.min(1, s.progress / each);
  ctx.fillStyle = s.product === "suppressor" ? "#b9e85a" : s.contact ? "#ffd3e2" : "#ff5a50";
  ctx.globalAlpha = 0.35 + 0.65 * made;
  ctx.beginPath();
  ctx.arc(marker.x, marker.y, 5 + 4 * made, 0, TAU);
  ctx.fill();
  ctx.globalAlpha = 1;
  if (selected) {
    ctx.setLineDash([10, 8]);
    ctx.lineDashOffset = -clock * 20;
    ctx.strokeStyle = "rgba(255,240,200,0.9)";
    ctx.lineWidth = 2.5;
    ctx.stroke(livingOutline(c, w, clock, false));
    ctx.setLineDash([]);
  }
}

/** Every stream: a faint lane with dashes flowing towards where it ends. */
export function drawStreams(ctx: CanvasRenderingContext2D, w: TissueWorld, clock: number): void {
  const sp = w.spread;
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  for (const st of sp.streams) {
    const pts = st.route.points;
    if (pts.length < 2) continue;
    const live = st.cell >= 0 && sp.cells[st.cell].stream === st.id;
    const lit = live && st.cell === sp.selected;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.strokeStyle = live ? "rgba(255,120,110,0.16)" : "rgba(255,255,255,0.07)";
    ctx.lineWidth = 12;
    ctx.stroke();
    ctx.setLineDash([12, 14]);
    ctx.lineDashOffset = -clock * 40;
    // A stream no factory feeds any more is only stragglers: keep it faint.
    ctx.strokeStyle = lit ? "rgba(255,230,220,0.95)" : live ? "rgba(255,170,160,0.6)" : "rgba(230,236,244,0.18)";
    ctx.lineWidth = lit ? 3 : 2;
    ctx.stroke();
    ctx.setLineDash([]);
    // The cell the stream is aimed at, while it can still be taken.
    const target = st.target >= 0 && sp.cells[st.target].state === "healthy" && sp.cells[st.target].susceptible ? w.cells[st.target] : null;
    if (target) {
      ctx.setLineDash([8, 10]);
      ctx.lineDashOffset = clock * 16;
      ctx.strokeStyle = lit ? "rgba(255,230,220,0.9)" : "rgba(255,170,160,0.5)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(target.c.x, target.c.y, target.rmax + 14, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (!live && st.cell >= 0) continue;
    const end = pts[pts.length - 1];
    ctx.beginPath();
    ctx.arc(end.x, end.y, 9 + Math.sin(clock * 4) * 2, 0, TAU);
    ctx.strokeStyle = lit ? "rgba(255,240,230,0.95)" : "rgba(255,200,190,0.55)";
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Pulls: a signal in the tissue. A soft bloom where virions gather, rings
 * drawn inwards like a scent being followed, and an arc for the time it has left.
 */
export function drawPulls(ctx: CanvasRenderingContext2D, w: TissueWorld, clock: number): void {
  const sp = w.spread;
  for (const p of sp.pulls) {
    const k = p.life / pullRules.life;
    const fade = Math.min(1, p.life / 4);
    const g = ctx.createRadialGradient(p.pos.x, p.pos.y, 0, p.pos.x, p.pos.y, pullRules.gather * 1.8);
    g.addColorStop(0, `rgba(140,230,255,${0.16 * fade})`);
    g.addColorStop(1, "rgba(140,230,255,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.pos.x, p.pos.y, pullRules.gather * 1.8, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = `rgba(160,235,255,${0.5 * fade})`;
    ctx.lineWidth = 3;
    for (let r = 0; r < 3; r++) {
      const u = 1 - ((clock * 0.5 + r / 3) % 1);
      ctx.globalAlpha = u;
      ctx.beginPath();
      ctx.arc(p.pos.x, p.pos.y, 30 + u * pullRules.gather, 0, TAU);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = `rgba(200,245,255,${0.9 * fade})`;
    ctx.lineWidth = 6;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(p.pos.x, p.pos.y, 22, -Math.PI / 2, -Math.PI / 2 + TAU * k);
    ctx.stroke();
    ctx.fillStyle = `rgba(220,250,255,${fade})`;
    ctx.beginPath();
    ctx.arc(p.pos.x, p.pos.y, 7, 0, TAU);
    ctx.fill();
  }
}

/** The blood: a capillary cut across, red cells tumbling through it. */
export function drawCapillary(ctx: CanvasRenderingContext2D, w: TissueWorld, clock: number): void {
  const cap = w.spread.capillary;
  // A surge: the blood's call, a wide red bloom that throbs.
  const surging = w.spread.surge > 0;
  const bloom = surging ? 7 + Math.sin(clock * 5) * 1.2 : 3;
  const g = ctx.createRadialGradient(cap.x, cap.y, cap.r * 0.3, cap.x, cap.y, cap.r * bloom);
  g.addColorStop(0, surging ? "rgba(255,70,90,0.45)" : "rgba(255,70,90,0.28)");
  g.addColorStop(1, "rgba(255,70,90,0)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cap.x, cap.y, cap.r * bloom, 0, TAU);
  ctx.fill();
  // The endothelium: a thin wall with a gap you slip through.
  ctx.strokeStyle = "#ff8fa0";
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(cap.x, cap.y, cap.r, 0, TAU);
  ctx.stroke();
  ctx.fillStyle = "rgba(90,8,20,0.85)";
  ctx.beginPath();
  ctx.arc(cap.x, cap.y, cap.r - 3, 0, TAU);
  ctx.fill();
  for (let k = 0; k < 7; k++) {
    const a = clock * 0.6 + k * 0.9;
    const rr = (cap.r - 22) * (0.25 + 0.7 * ((k * 0.37 + clock * 0.1) % 1));
    const x = cap.x + Math.cos(a) * rr, y = cap.y + Math.sin(a * 1.3) * rr;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.fillStyle = "#e0303f";
    ctx.beginPath();
    ctx.ellipse(0, 0, 14, 9, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "#a01826";
    ctx.beginPath();
    ctx.ellipse(0, 0, 6, 4, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
  ctx.fillStyle = "rgba(255,200,210,0.95)";
  ctx.font = "600 24px ui-monospace, Menlo, monospace";
  ctx.textAlign = "center";
  ctx.fillText(`BLOOD  ${w.escaped}`, cap.x, cap.y - cap.r - 16);
}
