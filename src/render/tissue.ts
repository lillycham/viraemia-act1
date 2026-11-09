// The tissue at virion scale: a dark, grainy extracellular space and whole
// cells around it, each with its nucleus, ER, Golgi and mitochondria. Plain
// cells are grey walls; permissive cells glow blue and wear your receptor.
// Shapes come from the simulation; organelles are decoration, seeded per cell.

import { ANGLES, gateOpenness, insideClosedGate, membranePoint, nearestCell, radiusAt, type TissueCell } from "../sim/tissue";
import type { Macrophage } from "../sim/types";
import type { World } from "../sim/types";
import { lifeFor, spreadMakeSeconds, type SpreadCell } from "../sim/spread";
import { pullRules } from "../sim/pull";

const TAU = Math.PI * 2;

export interface View {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const seeded = (seed: number): (() => number) => {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
};

/* ------------------------------------------------------------ background */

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

interface Art {
  readonly outline: Path2D;
  readonly nucleus: { x: number; y: number; r: number; rot: number; sq: number };
  readonly er: Path2D;
  readonly golgi: Path2D;
  readonly mito: { x: number; y: number; a: number; l: number }[];
  readonly vesicles: { x: number; y: number; r: number }[];
}

const artCache = new WeakMap<readonly number[], Art>();

/** A point inside the cell at a fraction of the way to the membrane. */
const inner = (c: TissueCell, a: number, f: number) => {
  const r = radiusAt(c, a) * f;
  return { x: c.c.x + Math.cos(a) * r, y: c.c.y + Math.sin(a) * r };
};

function artFor(c: TissueCell, seed: number): Art {
  const hit = artCache.get(c.radii);
  if (hit) return hit;
  const rnd = seeded(seed * 7919 + c.id * 104729 + 13);

  // The outline through midpoints, so the polygon reads as a smooth membrane.
  const outline = new Path2D();
  const pts = Array.from({ length: ANGLES }, (_, k) => membranePoint(c, (k / ANGLES) * TAU));
  const mid = (i: number) => {
    const a = pts[i % ANGLES], b = pts[(i + 1) % ANGLES];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  const m0 = mid(0);
  outline.moveTo(m0.x, m0.y);
  for (let k = 1; k <= ANGLES; k++) {
    const p = pts[k % ANGLES], m = mid(k);
    outline.quadraticCurveTo(p.x, p.y, m.x, m.y);
  }
  outline.closePath();

  // The nucleus sits off-centre, the Golgi beside it facing the cell's middle.
  const na = rnd() * TAU;
  const nAt = inner(c, na, 0.32);
  const minR = Math.min(...c.radii);
  const nucleus = { ...nAt, r: Math.min(minR * 0.5, 34 + rnd() * 26), rot: rnd() * TAU, sq: 0.8 + rnd() * 0.2 };

  // ER: curved cisternae parallel to the membrane, with flared ends (the
  // H shapes of a fixed section).
  const er = new Path2D();
  const sheets = 16 + Math.floor(rnd() * 8);
  for (let i = 0; i < sheets; i++) {
    const a0 = rnd() * TAU;
    const span = 0.18 + rnd() * 0.3;
    const f = 0.4 + rnd() * 0.48;
    const p0 = inner(c, a0, f);
    if (Math.hypot(p0.x - nucleus.x, p0.y - nucleus.y) < nucleus.r + 16) continue;
    const steps = 10;
    const line: { x: number; y: number }[] = [];
    for (let k = 0; k <= steps; k++) line.push(inner(c, a0 + (span * k) / steps, f));
    er.moveTo(line[0].x, line[0].y);
    for (const p of line.slice(1)) er.lineTo(p.x, p.y);
    for (const [end, prev] of [[line[0], line[1]], [line[steps], line[steps - 1]]]) {
      const dx = end.x - prev.x, dy = end.y - prev.y, l = Math.hypot(dx, dy) || 1;
      const nx = -dy / l * 6, ny = dx / l * 6;
      er.moveTo(end.x - nx, end.y - ny);
      er.lineTo(end.x + nx, end.y + ny);
    }
  }

  // Golgi: a fan of short stacked arcs.
  const golgi = new Path2D();
  const ga = na + Math.PI + (rnd() - 0.5) * 0.8;
  const gAt = inner(c, ga, 0.18);
  const facing = Math.atan2(nucleus.y - gAt.y, nucleus.x - gAt.x);
  for (let k = 0; k < 5; k++) {
    const rr = 16 + k * 5;
    const ox = gAt.x - Math.cos(facing) * k * 3, oy = gAt.y - Math.sin(facing) * k * 3;
    golgi.moveTo(ox + Math.cos(facing - 0.8) * rr, oy + Math.sin(facing - 0.8) * rr);
    golgi.arc(ox, oy, rr, facing - 0.8, facing + 0.8);
  }

  const mito = Array.from({ length: 4 + Math.floor(rnd() * 4) }, () => {
    const p = inner(c, rnd() * TAU, 0.45 + rnd() * 0.35);
    return { ...p, a: rnd() * TAU, l: 10 + rnd() * 8 };
  });
  const vesicles = Array.from({ length: 8 + Math.floor(rnd() * 8) }, () => {
    const p = inner(c, rnd() * TAU, 0.3 + rnd() * 0.6);
    return { ...p, r: 2 + rnd() * 3 };
  });

  const art = { outline, nucleus, er, golgi, mito, vesicles };
  artCache.set(c.radii, art);
  return art;
}

interface Tint {
  readonly fill: [string, string, string];
  readonly organelle: string;
  readonly nucleus: string;
  readonly rimOuter: string;
  readonly rim: string;
  readonly rimInner: string;
}

const plainTint: Tint = {
  fill: ["#262628", "#2b2b2e", "#3a3a3e"],
  organelle: "rgba(128,128,136,0.6)",
  nucleus: "rgba(70,70,76,0.75)",
  rimOuter: "rgba(190,190,196,0.10)",
  rim: "#a9a9ae",
  rimInner: "rgba(20,20,22,0.6)",
};
const permissiveTint: Tint = {
  fill: ["#05244a", "#083a74", "#0f5cb0"],
  organelle: "rgba(30,120,230,0.65)",
  nucleus: "rgba(24,90,190,0.55)",
  rimOuter: "rgba(20,150,255,0.22)",
  rim: "#16a2ff",
  rimInner: "rgba(150,225,255,0.55)",
};
/** Act 2: a cell interferon has reached, its antiviral genes switched on. */
const antiviralTint: Tint = {
  fill: ["#1d2a10", "#2c3d14", "#4b6a1c"],
  organelle: "rgba(190,230,90,0.45)",
  nucleus: "rgba(150,200,70,0.5)",
  rimOuter: "rgba(200,255,90,0.18)",
  rim: "#b9e85a",
  rimInner: "rgba(230,255,170,0.4)",
};
/** Act 2: a factory that wore its cell out. */
const deadTint: Tint = {
  fill: ["#0c0907", "#120d0a", "#1e1612"],
  organelle: "rgba(90,70,60,0.35)",
  nucleus: "rgba(60,45,40,0.4)",
  rimOuter: "rgba(120,90,80,0.06)",
  rim: "#4a3a33",
  rimInner: "rgba(10,8,6,0.6)",
};
const infectedTint: Tint = {
  fill: ["#2a0e14", "#3d121b", "#6a1a26"],
  organelle: "rgba(220,70,80,0.5)",
  nucleus: "rgba(150,40,60,0.55)",
  rimOuter: "rgba(255,60,60,0.2)",
  rim: "#ff4a4f",
  rimInner: "rgba(255,170,170,0.45)",
};

/** How a cell is stained: its colours, whether its rim glows, and whether it throbs. */
interface Look { readonly tint: Tint; readonly glow: boolean; readonly throb: boolean; }

/** Act 1 colours a cell by receptor and infection. */
const lookOf = (c: TissueCell): Look => ({
  tint: c.infected ? infectedTint : c.permissive ? permissiveTint : plainTint,
  glow: c.permissive, throb: c.infected,
});

function drawCell(ctx: CanvasRenderingContext2D, c: TissueCell, seed: number, clock: number, look = lookOf(c)): void {
  const art = artFor(c, seed);
  const t = look.tint;

  // A wide soft rim first: the glow of a stained membrane.
  ctx.lineJoin = "round";
  if (look.glow) {
    const pulse = look.throb ? 0.6 + 0.4 * Math.sin(clock * 3) : 1;
    ctx.globalAlpha = pulse;
    for (const [w, a] of [[34, 0.12], [20, 0.22], [11, 0.4]] as const) {
      ctx.strokeStyle = t.rimOuter.replace(/[\d.]+\)$/, `${a})`);
      ctx.lineWidth = w;
      ctx.stroke(art.outline);
    }
    ctx.globalAlpha = 1;
  } else {
    ctx.strokeStyle = t.rimOuter;
    ctx.lineWidth = 12;
    ctx.stroke(art.outline);
  }

  const g = ctx.createRadialGradient(c.c.x, c.c.y, 0, c.c.x, c.c.y, c.rmax);
  g.addColorStop(0, t.fill[0]);
  g.addColorStop(0.72, t.fill[1]);
  g.addColorStop(1, t.fill[2]);
  ctx.fillStyle = g;
  ctx.fill(art.outline);

  ctx.save();
  ctx.clip(art.outline);
  const n = art.nucleus;
  ctx.fillStyle = t.nucleus;
  ctx.beginPath();
  ctx.ellipse(n.x, n.y, n.r, n.r * n.sq, n.rot, 0, TAU);
  ctx.fill();
  ctx.setLineDash([2, 3]);
  ctx.strokeStyle = t.organelle;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = t.organelle;
  ctx.beginPath();
  ctx.arc(n.x + n.r * 0.2, n.y - n.r * 0.1, n.r * 0.13, 0, TAU);
  ctx.fill();

  ctx.lineCap = "round";
  ctx.strokeStyle = t.organelle;
  ctx.lineWidth = 4;
  ctx.stroke(art.er);
  ctx.lineWidth = 3;
  ctx.stroke(art.golgi);

  for (const m of art.mito) {
    ctx.save();
    ctx.translate(m.x, m.y);
    ctx.rotate(m.a);
    ctx.beginPath();
    ctx.ellipse(0, 0, m.l, 6, 0, 0, TAU);
    ctx.fillStyle = t.organelle;
    ctx.fill();
    ctx.beginPath();
    for (let k = -m.l + 4; k <= m.l - 4; k += 3) ctx.lineTo(k, (k / 3) % 2 ? -3 : 3);
    ctx.strokeStyle = t.fill[0];
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }
  ctx.fillStyle = t.organelle;
  for (const v of art.vesicles) {
    ctx.beginPath();
    ctx.arc(v.x, v.y, v.r, 0, TAU);
    ctx.fill();
  }
  // Darken just inside the membrane, so the rim reads as a lit edge.
  ctx.strokeStyle = t.rimInner;
  ctx.lineWidth = 10;
  ctx.globalAlpha = look.glow ? 0.35 : 1;
  ctx.stroke(art.outline);
  ctx.globalAlpha = 1;
  ctx.restore();

  ctx.strokeStyle = t.rim;
  ctx.lineWidth = look.glow ? 4 : 4.5;
  ctx.stroke(art.outline);
  if (look.glow) {
    ctx.strokeStyle = "rgba(200,240,255,0.7)";
    ctx.lineWidth = 1.2;
    ctx.stroke(art.outline);
  }

  if (c.pulse > 0) {
    ctx.globalAlpha = Math.min(1, c.pulse);
    ctx.strokeStyle = "#ffd0d0";
    ctx.lineWidth = 3 + (1.4 - c.pulse) * 30;
    ctx.globalAlpha = c.pulse / 1.4 * 0.5;
    ctx.stroke(art.outline);
    ctx.globalAlpha = 1;
  }
}

function drawReceptors(ctx: CanvasRenderingContext2D, c: TissueCell, clock: number): void {
  if (!c.permissive || c.infected) return;
  ctx.lineCap = "round";
  for (const r of c.receptors) {
    const dx = Math.cos(r.angle), dy = Math.sin(r.angle);
    const wob = Math.sin(clock * 1.7 + r.angle * 5) * 0.12;
    const fork = { x: r.base.x + dx * 8, y: r.base.y + dy * 8 };
    ctx.strokeStyle = "#1a78e0";
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(r.base.x, r.base.y);
    ctx.lineTo(fork.x, fork.y);
    ctx.stroke();
    ctx.strokeStyle = "#4fc8ff";
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (const s of [-1, 1]) {
      const a = r.angle + s * 0.55 + wob;
      ctx.moveTo(fork.x, fork.y);
      ctx.lineTo(fork.x + Math.cos(a) * 8, fork.y + Math.sin(a) * 8);
    }
    ctx.stroke();
    ctx.fillStyle = "#b6ecff";
    for (const s of [-1, 1]) {
      const a = r.angle + s * 0.55 + wob;
      ctx.beginPath();
      ctx.arc(fork.x + Math.cos(a) * 8.5, fork.y + Math.sin(a) * 8.5, 1.4, 0, TAU);
      ctx.fill();
    }
  }
}

/* ------------------------------------------------------------ scene */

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
    for (const c of visible) drawCell(ctx, c, world.seed, clock, spreadLook(c, sp.cells[c.id]));
    for (const c of visible) drawFactory(ctx, world, c, sp.cells[c.id], sp.selected === c.id, clock);
  } else {
    for (const c of visible) drawCell(ctx, c, world.seed, clock);
    for (const c of visible) drawReceptors(ctx, c, clock);
  }
  drawGates(ctx, world, clock);

  for (const m of world.macrophages) drawSight(ctx, world, m, clock);
  if (sp) drawStreams(ctx, world, clock); else drawRoute(ctx, world, clock);
  if (sp) drawPulls(ctx, world, clock);
  drawMacrophages(ctx, world, clock);
  drawVirions(ctx, world, clock);
  drawEffects(ctx, world, sp ? view.w / 1280 * 1.6 : 1);
}

/* ------------------------------------------------------------ act 2 */

/** A cell's stain in act 2: its state, and whether it carries your receptor. */
function spreadLook(c: TissueCell, s: SpreadCell): Look {
  if (s.state === "infected") return { tint: infectedTint, glow: true, throb: true };
  if (s.state === "antiviral") return { tint: antiviralTint, glow: true, throb: false };
  if (s.state === "dead") return { tint: deadTint, glow: false, throb: false };
  return s.susceptible ? { tint: permissiveTint, glow: true, throb: false } : lookOf({ ...c, permissive: false, infected: false });
}

/** Interferon reaching a cell: a yellow-green haze that grows towards the switch. */
function drawInterferon(ctx: CanvasRenderingContext2D, c: TissueCell, s: SpreadCell, clock: number): void {
  if (s.ifn < 0.05 || s.state === "dead") return;
  const k = Math.min(1, s.ifn);
  const r = c.rmax * (1.05 + 0.25 * k);
  const g = ctx.createRadialGradient(c.c.x, c.c.y, c.rmax * 0.6, c.c.x, c.c.y, r);
  const a = (s.state === "antiviral" ? 0.16 : 0.1 + 0.22 * k) * (0.85 + 0.15 * Math.sin(clock * 2 + c.id));
  g.addColorStop(0, `rgba(200,255,90,${a})`);
  g.addColorStop(1, "rgba(200,255,90,0)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(c.c.x, c.c.y, r, 0, TAU);
  ctx.fill();
  // A healthy cell close to switching gets a warning ring: the share it has heard.
  if (s.state === "healthy" && s.susceptible && s.ifn > 0.2) {
    ctx.strokeStyle = `rgba(220,255,120,${0.25 + 0.5 * k})`;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(c.c.x, c.c.y, c.rmax * 0.42, -Math.PI / 2, -Math.PI / 2 + TAU * k);
    ctx.stroke();
  }
}

/** A factory: a ring for the life it has left, a tick for each virion it makes. */
function drawFactory(ctx: CanvasRenderingContext2D, w: World, c: TissueCell, s: SpreadCell, selected: boolean, clock: number): void {
  if (s.state !== "infected") return;
  const life = Math.max(0, s.life / lifeFor(w.family));
  const r = c.rmax * 0.42;
  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(255,90,90,0.25)";
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(c.c.x, c.c.y, r, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = life < 0.25 ? `rgba(255,200,150,${0.6 + 0.4 * Math.sin(clock * 8)})` : "#ff6b6b";
  ctx.beginPath();
  ctx.arc(c.c.x, c.c.y, r, -Math.PI / 2, -Math.PI / 2 + TAU * life);
  ctx.stroke();
  // What it makes, in the middle.
  const each = spreadMakeSeconds(w) * (s.product === "decoys" ? 0.7 : 1);
  const made = s.product === "suppressor" ? 1 : Math.min(1, s.progress / each);
  ctx.fillStyle = s.product === "decoys" ? "#ffb54a" : s.product === "suppressor" ? "#b9e85a" : "#ff5a50";
  ctx.globalAlpha = 0.35 + 0.65 * made;
  ctx.beginPath();
  ctx.arc(c.c.x, c.c.y, 10 + 8 * made, 0, TAU);
  ctx.fill();
  ctx.globalAlpha = 1;
  if (selected) {
    ctx.setLineDash([10, 8]);
    ctx.lineDashOffset = -clock * 20;
    ctx.strokeStyle = "rgba(255,240,200,0.9)";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(c.c.x, c.c.y, c.rmax + 22, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

/** Every stream: a faint lane with dashes flowing towards where it ends. */
function drawStreams(ctx: CanvasRenderingContext2D, w: World, clock: number): void {
  const sp = w.spread!;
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
function drawPulls(ctx: CanvasRenderingContext2D, w: World, clock: number): void {
  const sp = w.spread!;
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
function drawCapillary(ctx: CanvasRenderingContext2D, w: World, clock: number): void {
  const cap = w.spread!.capillary;
  // A surge: the blood's call, a wide red bloom that throbs.
  const surging = w.spread!.surge > 0;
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

/** A capsid: a red lozenge with its genome coiled inside, dotted with spikes. */
function drawVirions(ctx: CanvasRenderingContext2D, world: World, clock: number): void {
  for (const v of world.virions) {
    if (!v.alive) continue;
    const speed = Math.hypot(v.vel.x, v.vel.y);
    const a = speed > 4 ? Math.atan2(v.vel.y, v.vel.x) : v.id * 0.7;
    const k = v.entering > 0 ? Math.max(0.2, v.entering / world.env.entryTime) : 1;
    const L = 11 * k, H = 6.5 * k;
    ctx.save();
    ctx.translate(v.pos.x, v.pos.y);
    ctx.rotate(a);
    ctx.globalAlpha = v.entering > 0 ? 0.4 + 0.6 * k : 1;
    ctx.beginPath();
    ctx.roundRect(-L, -H, L * 2, H * 2, 3.5 * k);
    ctx.fillStyle = v.decoy ? "#d68a1c" : "#e3241f";
    ctx.fill();
    ctx.strokeStyle = v.decoy ? "#ffd27a" : "#ff8a7a";
    ctx.lineWidth = 1;
    ctx.stroke();
    // Spikes as a dotted halo.
    ctx.setLineDash([1.2, 2.6]);
    ctx.beginPath();
    ctx.roundRect(-L - 2.6, -H - 2.6, L * 2 + 5.2, H * 2 + 5.2, 5 * k);
    ctx.strokeStyle = v.decoy ? "rgba(255,210,120,0.9)" : "rgba(255,120,110,0.95)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.setLineDash([]);
    if (!v.decoy) {
      // The genome. Decoys are empty envelopes.
      ctx.beginPath();
      for (let x = -L + 3; x <= L - 3; x += 1) {
        const y = Math.sin(x * 1.3 + clock * 4 + v.id) * H * 0.4;
        if (x === -L + 3) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = "rgba(255,240,235,0.95)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
  }
}

/**
 * What a patrol can see: rays out to its sense range, stopped by membranes.
 * The same rule as the simulation (range and line of sight), so the shape is
 * honest: outside it you are hidden.
 */
function drawSight(ctx: CanvasRenderingContext2D, world: World, m: Macrophage, clock: number): void {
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
function drawMacrophages(ctx: CanvasRenderingContext2D, world: World, clock: number): void {
  for (const m of world.macrophages) {
    const swarm = m.kind === "neutrophil";
    const r = swarm ? 15 : world.env.macroRadius;
    const rnd = seeded(m.id * 97 + 11);
    const lobes = Array.from({ length: 4 }, () => ({ a: rnd() * TAU, w: 0.2 + rnd() * 0.12, amp: 0.25 + rnd() * 0.2 }));
    const heading = Math.atan2(m.vel.y, m.vel.x);
    const moving = Math.hypot(m.vel.x, m.vel.y) > 8;
    const shape = (a: number): number => {
      let s = 1 + Math.sin(a * 3 + m.id + clock * 0.9) * 0.07 + Math.sin(a * 5 - clock * 0.6) * 0.05;
      for (const l of lobes) {
        const d = Math.atan2(Math.sin(a - l.a - clock * 0.15), Math.cos(a - l.a - clock * 0.15));
        s += l.amp * (0.7 + 0.3 * Math.sin(clock + l.a)) * Math.exp(-(d * d) / (2 * l.w * l.w));
      }
      if (moving) {
        // A pseudopod reaching ahead.
        const d = Math.atan2(Math.sin(a - heading), Math.cos(a - heading));
        s += 0.35 * Math.exp(-(d * d) / 0.12);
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
      ctx.fillStyle = "rgba(255,80,70,0.7)";
      ctx.beginPath();
      ctx.arc(m.pos.x, m.pos.y, 5 * Math.min(1, m.meal), 0, TAU);
      ctx.fill();
    }
  }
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
        // Solid membrane bulging in from each cell: a pale rim round a cell-coloured body.
        ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(tx, ty);
        ctx.strokeStyle = "rgba(190,190,196,0.18)";
        ctx.lineWidth = 46;
        ctx.stroke();
        ctx.strokeStyle = "#b4b4b9";
        ctx.lineWidth = 34;
        ctx.stroke();
        ctx.strokeStyle = "#2e2e31";
        ctx.lineWidth = 27;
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
