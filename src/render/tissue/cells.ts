// One cell as a fluorescence image: its membrane, its nucleus, and the labels
// its state lights.

import { ANGLES, membranePoint, radiusAt, type TissueCell } from "../../sim/tissue";
import type { World } from "../../sim/types";
import { loudnessOf } from "../../sim/pace";
import { lifeFor, type SpreadCell } from "../../sim/spread";
import { TAU, inner, channel, ramp, mix } from "./base";
import { stainFor } from "./stains";

/**
 * The receptor, labelled in its own channel: a short bright Y on the
 * membrane, with a bloom at the tip where a virion binds. Drawn as light, so
 * a cluster of them reads as a beaded, glowing stretch of membrane.
 */
export function drawReceptors(ctx: CanvasRenderingContext2D, c: TissueCell, clock: number): void {
  if (!c.permissive || c.infected) return;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.lineCap = "round";
  const stems = new Path2D(), arms = new Path2D();
  for (const r of c.receptors) {
    const dx = Math.cos(r.angle), dy = Math.sin(r.angle);
    const wob = Math.sin(clock * 1.7 + r.angle * 5) * 0.12;
    const fork = { x: r.base.x + dx * 8, y: r.base.y + dy * 8 };
    stems.moveTo(r.base.x, r.base.y); stems.lineTo(fork.x, fork.y);
    for (const side of [-1, 1]) {
      const a = r.angle + side * 0.55 + wob;
      arms.moveTo(fork.x, fork.y); arms.lineTo(fork.x + Math.cos(a) * 8, fork.y + Math.sin(a) * 8);
    }
    // The bloom: where to aim.
    const pulse = 0.75 + 0.25 * Math.sin(clock * 2.4 + r.angle * 3);
    const g = ctx.createRadialGradient(r.tip.x, r.tip.y, 0, r.tip.x, r.tip.y, 16);
    g.addColorStop(0, `rgba(47,212,255,${0.45 * pulse})`); g.addColorStop(1, "rgba(47,212,255,0)");
    ctx.fillStyle = g; ctx.fillRect(r.tip.x - 16, r.tip.y - 16, 32, 32);
  }
  for (const [width, alpha] of [[7, 0.12], [2.2, 0.9]] as const) {
    ctx.globalAlpha = alpha; ctx.lineWidth = width; ctx.strokeStyle = channel.receptor;
    ctx.stroke(stems); ctx.stroke(arms);
  }
  ctx.globalAlpha = 0.9; ctx.lineWidth = 1; ctx.strokeStyle = "#e6fbff"; ctx.stroke(arms);
  ctx.restore();
}

/* ------------------------------------------------------------ scene */

interface Adhesion { dx: number; dy: number; strength: number }

const adhesionCache = new WeakMap<readonly number[], readonly Adhesion[]>();

const membraneCache = new WeakMap<readonly number[], readonly { x: number; y: number }[]>();

function membraneSamples(c: TissueCell): readonly { x: number; y: number }[] {
  const hit = membraneCache.get(c.radii);
  if (hit) return hit;
  const points = Array.from({ length: ANGLES }, (_, k) => membranePoint(c, k / ANGLES * TAU));
  membraneCache.set(c.radii, points);
  return points;
}

/** Perpendicular distance to neighbours, so contact seams do not cross or overlap. */
function adhesionFor(c: TissueCell, w: World): readonly Adhesion[] {
  const hit = adhesionCache.get(c.radii);
  if (hit) return hit;
  const neighbours = w.cells.filter(other => other.id !== c.id &&
    Math.hypot(other.c.x - c.c.x, other.c.y - c.c.y) < c.rmax + other.rmax + 18);
  const contacts = Array.from({ length: ANGLES }, (_, k): Adhesion => {
    const p = membranePoint(c, k / ANGLES * TAU);
    let nearest = 18, contact: Adhesion = { dx: 0, dy: 0, strength: 0 };
    for (const other of neighbours) {
      if (Math.hypot(p.x - other.c.x, p.y - other.c.y) > other.rmax + 18) continue;
      const samples = membraneSamples(other);
      for (let j = 0; j < ANGLES; j++) {
        const a = samples[j], b = samples[(j + 1) % ANGLES];
        const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
        const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
        const q = { x: a.x + t * dx, y: a.y + t * dy }, d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d >= nearest) continue;
        nearest = d;
        const u = Math.max(0, Math.min(1, (18 - d) / 10));
        contact = { dx: q.x - p.x, dy: q.y - p.y, strength: u * u * (3 - 2 * u) };
      }
    }
    return contact;
  });
  adhesionCache.set(c.radii, contacts);
  return contacts;
}

/** Free edges breathe inward; compressed contact patches keep a thin separation. */
export function livingOutline(c: TissueCell, w: World, clock: number, dead: boolean): Path2D {
  const adhesion = adhesionFor(c, w);
  const contacts = w.virions.filter(v => v.alive && (v.enteringCell === c.id && v.entering > 0 ||
    v.bump > 0 && Math.abs(Math.hypot(v.pos.x - c.c.x, v.pos.y - c.c.y) -
      radiusAt(c, Math.atan2(v.pos.y - c.c.y, v.pos.x - c.c.x))) < 24));
  const points = Array.from({ length: ANGLES }, (_, k) => {
    const a = k / ANGLES * TAU;
    const stick = adhesion[k];
    // Broad lobes travel slowly around the free edge. Contact patches stay anchored.
    let dent = dead ? 2 : (5 + 4.5 * Math.sin(a * 3 + clock * 1.1 + c.id) *
      Math.sin(a * 2 - clock * 0.65)) * (1 - stick.strength * 0.95);
    for (const v of contacts) {
      const p = v.bindAt && v.entering > 0 ? v.bindAt : v.pos;
      const ca = Math.atan2(p.y - c.c.y, p.x - c.c.x);
      const delta = Math.atan2(Math.sin(a - ca), Math.cos(a - ca));
      const strength = v.entering > 0 ? Math.sin(Math.PI * Math.min(1, v.entering / w.env.entryTime)) : Math.min(1, v.bump * 4);
      dent += 12 * strength * Math.exp(-delta * delta / 0.02);
    }
    const r = radiusAt(c, a) - Math.min(16, dent);
    const gap = Math.hypot(stick.dx, stick.dy);
    // Each neighbour contributes half the correction towards a six-unit seam.
    // There is no oscillating attraction at a contact: the membranes cannot merge.
    const pull = gap > 0.001 ? (gap - 6) / (2 * gap) : 0;
    return { x: c.c.x + Math.cos(a) * r + stick.dx * stick.strength * pull,
      y: c.c.y + Math.sin(a) * r + stick.dy * stick.strength * pull };
  });
  const outline = new Path2D();
  const mid = (i: number) => ({ x: (points[i % ANGLES].x + points[(i + 1) % ANGLES].x) / 2,
    y: (points[i % ANGLES].y + points[(i + 1) % ANGLES].y) / 2 });
  const first = mid(0); outline.moveTo(first.x, first.y);
  for (let k = 1; k <= ANGLES; k++) {
    const p = points[k % ANGLES], m = mid(k); outline.quadraticCurveTo(p.x, p.y, m.x, m.y);
  }
  outline.closePath();
  return outline;
}

// Apoptosis is told by the renderer alone: the simulation only says "dead".
const diedAt = new WeakMap<readonly number[], number>();

const seenAlive = new WeakSet<readonly number[]>();

/** Seconds since this cell was seen to die. A cell first met dead is long gone. */
function sinceDeath(c: TissueCell, dead: boolean, clock: number): number {
  if (!dead) { seenAlive.add(c.radii); diedAt.delete(c.radii); return 0; }
  let at = diedAt.get(c.radii);
  if (at === undefined) { at = seenAlive.has(c.radii) ? clock : -Infinity; diedAt.set(c.radii, at); }
  return clock < at ? Infinity : clock - at;
}

/** Seconds of warning the forecast gives before a cell you could take is lost. */
const forecastWindow = 20;

/** Act 1 has no spread state yet: stain each cell as act 2 would see it now. */
export function entryStain(w: World, c: TissueCell): SpreadCell {
  return { state: c.infected ? "infected" : "healthy", susceptible: c.permissive && !c.infected, ifn: 0,
    life: lifeFor(w.family), progress: 0, product: "virions", quiet: false, heat: c.infected ? 1 : 0,
    contact: false, bridgeTo: -1, bridge: 0, dose: 0, stream: -1 };
}

export function drawFluorescentCell(ctx: CanvasRenderingContext2D, w: World, c: TissueCell, s: SpreadCell, clock: number, turnsIn = Infinity, close = false): void {
  const stain = stainFor(c, w.seed), n = stain.nucleus;
  const dead = s.state === "dead", infected = s.state === "infected", antiviral = s.state === "antiviral";
  const takeable = s.state === "healthy" && s.susceptible;
  const life = infected ? Math.max(0, s.life / lifeFor(w.family)) : dead ? 0 : 1;
  const outline = livingOutline(c, w, clock, dead);
  // The stages of a death: the nucleus condenses (pyknosis), then breaks up
  // (karyorrhexis), while the membrane blebs and the cell goes dark.
  const gone = sinceDeath(c, dead, clock);
  const pyknosis = ramp(gone, 0, 4), rhexis = ramp(gone, 4, 9);
  // Which label took on this cell's membrane and cytoplasm, and how strongly.
  const label = infected ? channel.viral : antiviral ? channel.antiviral : takeable ? channel.receptor : channel.structure;
  // A factory glows as loud as the host hears it: it brightens at once when
  // it wakes, and dims over the seconds its noise takes to die away.
  const loud = infected ? loudnessOf(s) : 0;
  const lit = infected ? mix(0.45, 0.8 + 0.2 * Math.sin(clock * 3), loud) :
    antiviral ? 0.7 : takeable ? 1.3 : dead ? mix(0.4, 0.12, pyknosis) : 0.3;
  // A cell you cannot use sits back: the eye should land on the ones that matter.
  const plain = s.state === "healthy" && !s.susceptible;
  ctx.save();
  // A cell holds no grain: it is cleaner and darker than the medium around it.
  ctx.globalAlpha = 0.45; ctx.fillStyle = "#020308"; ctx.fill(outline);
  ctx.clip(outline);
  // From here on everything is light, added to the dark.
  ctx.globalCompositeOperation = "lighter";
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  const haze = ctx.createRadialGradient(n.x, n.y, n.r * 0.6, n.x, n.y, c.rmax * 1.3);
  // The cytoplasm takes the label; the nucleus keeps its own colour.
  haze.addColorStop(0, "rgba(0,0,0,0)"); haze.addColorStop(0.07, label); haze.addColorStop(1, "rgba(0,0,0,0)");
  ctx.globalAlpha = 0.1 + 0.24 * lit; ctx.fillStyle = haze; ctx.fill(outline);
  ctx.strokeStyle = label;
  for (const [width, alpha] of [[44, 0.05], [22, 0.09], [9, 0.2]] as const) {
    ctx.globalAlpha = alpha * lit; ctx.lineWidth = width; ctx.stroke(outline);
  }

  const tone = dead ? mix(0.45, 0.15, pyknosis) : plain ? 0.6 : 0.45 + 0.55 * life;
  ctx.strokeStyle = channel.structure;
  for (const [width, alpha] of [[4, 0.04], [1, 0.24]] as const) {
    ctx.globalAlpha = alpha * tone; ctx.lineWidth = width; ctx.stroke(stain.fibres);
  }
  for (const [width, alpha] of [[5, 0.05], [1.8, 0.3]] as const) {
    ctx.globalAlpha = alpha * tone; ctx.lineWidth = width; ctx.stroke(stain.mitochondria);
  }
  ctx.fillStyle = antiviral ? channel.antiviral : channel.structure;
  ctx.globalAlpha = (antiviral ? 0.6 : 0.22) * tone; ctx.fill(stain.puncta);

  // A dying nucleus shrinks and, packed tight, stains brighter than a live one.
  ctx.save(); ctx.translate(n.x, n.y); ctx.rotate(n.rot);
  const size = stain.nuclearStain.width / 2 * mix(1, 0.55, pyknosis);
  for (const alpha of dead ? [(1 - rhexis), 0.7 * pyknosis * (1 - rhexis)] : [plain ? 0.5 : 0.7 + 0.3 * life]) {
    ctx.globalAlpha = alpha; ctx.drawImage(stain.nuclearStain, -size / 2, -size / 2, size, size);
  }
  ctx.restore();
  // Then it breaks into dense beads that drift apart and slowly dim.
  if (rhexis > 0) for (let i = 0; i < 6; i++) {
    const to = stain.factories[i], spread = 0.12 + 0.5 * Math.sqrt(rhexis);
    const x = n.x + (to.x - n.x) * spread, y = n.y + (to.y - n.y) * spread, r = n.r * (0.16 + (i % 3) * 0.05);
    const bead = ctx.createRadialGradient(x, y, 0, x, y, r * 1.8);
    bead.addColorStop(0, "#c4d2ff"); bead.addColorStop(0.45, channel.dna); bead.addColorStop(1, "rgba(0,0,0,0)");
    ctx.globalAlpha = ramp(gone, 4, 5.5) * mix(1, 0.35, ramp(gone, 10, 20));
    ctx.fillStyle = bead; ctx.fillRect(x - r * 2, y - r * 2, r * 4, r * 4);
  }

  if (infected || dead) {
    const full = 1 - life, power = dead ? mix(0.7, 0.15, ramp(gone, 0, 7)) : mix(0.45, 1, loud);
    // Replication sites beside the nucleus swell as the cell is used up.
    if (infected) for (let i = 0; i < stain.factories.length; i++) {
      const p = stain.factories[i], r = p.r * (1.6 + 1.2 * full);
      const site = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      site.addColorStop(0, channel.viral); site.addColorStop(1, "rgba(0,0,0,0)");
      ctx.globalAlpha = (0.3 + 0.4 * full) * power * (0.85 + 0.15 * Math.sin(clock * 1.8 + i));
      ctx.fillStyle = site; ctx.fillRect(p.x - r, p.y - r, r * 2, r * 2);
    }
    const count = Math.min(stain.virions.length,
      Math.ceil(3 + Math.pow(full, 0.9) * Math.max(0, stain.virions.length - 3)));
    const blur = new Path2D(), core = new Path2D();
    for (let i = 0; i < count; i++) {
      const p = stain.virions[i];
      const r = 1 + (i * 7 % 5) * 0.35;
      blur.moveTo(p.x + r * 3, p.y); blur.arc(p.x, p.y, r * 3, 0, TAU);
      core.moveTo(p.x + r, p.y); core.arc(p.x, p.y, r, 0, TAU);
    }
    ctx.globalAlpha = 0.3 * power; ctx.fillStyle = channel.viral; ctx.fill(blur);
    ctx.globalAlpha = 0.9 * power; ctx.fillStyle = "#ffd3e2"; ctx.fill(core);
  }
  ctx.restore();
  // The membrane itself: a thin line of the label, beaded where receptors cluster.
  ctx.save();
  ctx.globalCompositeOperation = "lighter"; ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.strokeStyle = label; ctx.lineWidth = 1.2; ctx.globalAlpha = Math.min(1, 0.2 + 0.6 * lit); ctx.stroke(outline);
  // Blebs: the dying membrane balloons out in bubbles, which then fade to faint bodies.
  if (dead && gone > 1) {
    const blebs = new Path2D();
    for (let i = 0; i < 11; i++) {
      const u = (i * 0.618 + c.id * 0.37) % 1, a = (i / 11 + u * 0.06) * TAU;
      const grown = ramp(gone, 1 + u * 5, 2.5 + u * 5);
      if (grown <= 0) continue;
      const r = (5 + ((i * 5) % 4) * 2.4) * grown * (1 + 0.08 * Math.sin(clock * 5 + i) * (1 - ramp(gone, 8, 11)));
      const p = inner(c, a, 1);
      blebs.moveTo(p.x + r, p.y); blebs.arc(p.x, p.y, r, 0, TAU);
    }
    const left = mix(1, 0.3, ramp(gone, 9, 14));
    ctx.fillStyle = channel.structure; ctx.globalAlpha = 0.14 * left; ctx.fill(blebs);
    ctx.strokeStyle = channel.structure; ctx.lineWidth = 1.4; ctx.globalAlpha = 0.8 * left; ctx.stroke(blebs);
  }
  if (takeable && !close) {
    ctx.setLineDash([1.5, 9]); ctx.strokeStyle = "#bff2ff"; ctx.lineWidth = 4; ctx.globalAlpha = 0.85;
    ctx.stroke(outline); ctx.setLineDash([]);
  }
  // The forecast: a cell about to turn antiviral shows it on its membrane,
  // harder as the time runs out, and counts down the last ten seconds.
  if (takeable && turnsIn < forecastWindow) {
    const urgency = 1 - turnsIn / forecastWindow;
    ctx.strokeStyle = channel.antiviral;
    ctx.lineWidth = 16; ctx.globalAlpha = 0.22 * urgency; ctx.stroke(outline);
    ctx.lineWidth = 3 + 5 * urgency;
    ctx.globalAlpha = urgency * (turnsIn < 5 ? 0.75 + 0.25 * Math.sin(clock * 10) : 0.85);
    ctx.stroke(outline);
    if (turnsIn < 10) {
      const at = inner(c, Math.atan2(c.c.y - n.y, c.c.x - n.x), 0.5);
      ctx.globalAlpha = 0.95; ctx.fillStyle = channel.antiviral;
      ctx.font = "600 54px ui-monospace, Menlo, monospace"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(String(Math.ceil(turnsIn)), at.x, at.y);
    }
  }
  // A broad, bright cup wraps around the binding virion, then draws inward.
  for (const v of w.virions) {
    if (!v.alive || v.entering <= 0 || v.enteringCell !== c.id || !v.bindAt) continue;
    const a = Math.atan2(v.bindAt.y - c.c.y, v.bindAt.x - c.c.x);
    const progress = 1 - Math.min(1, v.entering / w.env.entryTime);
    const phase = Math.sin(Math.PI * progress);
    ctx.save(); ctx.translate(v.bindAt.x, v.bindAt.y); ctx.rotate(a);
    const cup = new Path2D();
    cup.moveTo(-3, -24);
    cup.quadraticCurveTo(-20 - 8 * phase, 0, -3, 24);
    // The two lips close round the particle before it disappears into the cell.
    const opening = 13 * (1 - progress) + 3;
    cup.moveTo(-3, -24); cup.quadraticCurveTo(18, -23, 16 - 15 * progress, -opening);
    cup.moveTo(-3, 24); cup.quadraticCurveTo(18, 23, 16 - 15 * progress, opening);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const [width, alpha] of [[16, 0.12], [7, 0.4], [3.5, 1]] as const) {
      ctx.globalAlpha = (0.55 + 0.45 * phase) * alpha; ctx.strokeStyle = "#bcefff";
      ctx.lineWidth = width; ctx.stroke(cup);
    }
    ctx.restore();
  }
  ctx.restore();
}

/** Interferon reaching a cell: a yellow-green haze that grows towards the switch. */
export function drawInterferon(ctx: CanvasRenderingContext2D, c: TissueCell, s: SpreadCell, clock: number): void {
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
