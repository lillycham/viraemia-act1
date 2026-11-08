// The tissue layer: the lumen, one row of very large epithelial cells, the
// cilia that comb the surface, and the route you drew. The epithelium only
// changes when a cell is taken, so its interior is baked once and redrawn on
// that change; everything that moves is painted per frame.

import { apicalSurface } from "../sim/geom";
import type { Cell, World } from "../sim/types";

const TAU = Math.PI * 2;
const BAKE_SCALE = 2;

/** A small deterministic generator, so the cell layout is stable per seed. */
const seeded = (seed: number): (() => number) => {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
};

let bake: HTMLCanvasElement | null = null;
let bakeKey = "";

function bakeTissue(world: World): HTMLCanvasElement {
  const key = `${world.seed}:${world.env.cellCount}:${world.cells
    .map((c) => (c.infected ? 1 : 0))
    .join("")}`;

  if (bake && bakeKey === key) return bake;
  if (!bake) bake = document.createElement("canvas");

  const { width, height } = world.env;
  bake.width = width * BAKE_SCALE;
  bake.height = height * BAKE_SCALE;
  const b = bake.getContext("2d");
  if (!b) throw new Error("the tissue bake needs a 2d context");
  b.setTransform(BAKE_SCALE, 0, 0, BAKE_SCALE, 0, 0);
  paintTissue(b, world);
  bakeKey = key;
  return bake;
}

/** The apical surface of the epithelium at x, shared with the simulation. */
const surfaceOf =
  (world: World) =>
  (x: number): number =>
    apicalSurface(world.env.lumenBottom, world.env.width, world.seed, x);

/* ---------------------------------------------------------------- static */

function paintTissue(b: CanvasRenderingContext2D, world: World): void {
  const { width, height, lumenBottom } = world.env;
  const surf = surfaceOf(world);
  const rnd = seeded(world.seed);

  /* ---- lumen */
  const lumen = b.createLinearGradient(0, 0, 0, lumenBottom);
  lumen.addColorStop(0, "#010306");
  lumen.addColorStop(0.5, "#030c15");
  lumen.addColorStop(0.85, "#071827");
  lumen.addColorStop(1, "#0b2434");
  b.fillStyle = lumen;
  b.fillRect(0, 0, width, lumenBottom + 90);

  // Far cells, out of focus. Nothing about them reacts to a virion.
  b.save();
  b.filter = "blur(26px)";
  for (let i = 0; i < 3; i++) {
    const cx = rnd() * width;
    const cy = rnd() * lumenBottom * 0.55;
    const r = 150 + rnd() * 190;
    b.fillStyle = `rgba(34,96,122,${0.04 + rnd() * 0.035})`;
    b.beginPath();
    b.ellipse(cx, cy, r, r * (0.5 + rnd() * 0.35), rnd() * 3, 0, TAU);
    b.fill();
  }
  b.restore();

  // A fold of tissue beyond the frame: you are inside something.
  b.save();
  b.filter = "blur(26px)";
  b.fillStyle = "rgba(20,62,82,0.1)";
  b.beginPath();
  b.ellipse(300, -210, 620, 300, 0.06, 0, TAU);
  b.fill();
  b.restore();

  // Debris at three depths: big and soft, small and sharp.
  for (let i = 0; i < 26; i++) {
    const near = i % 3 === 0;
    const bx = rnd() * width;
    const by = rnd() * lumenBottom * 0.9;
    const r = near ? 6 + rnd() * 12 : 1.5 + rnd() * 3.5;
    b.save();
    if (near) b.filter = "blur(3px)";
    b.fillStyle = `rgba(120,175,195,${near ? 0.07 : 0.12})`;
    b.beginPath();
    b.ellipse(bx, by, r, r * (0.5 + rnd() * 0.6), rnd() * 3, 0, TAU);
    b.fill();
    b.restore();
  }

  /* ---- epithelium */
  const bed = b.createLinearGradient(0, lumenBottom, 0, height);
  bed.addColorStop(0, "#07161f");
  bed.addColorStop(1, "#03080e");
  b.fillStyle = bed;
  b.fillRect(0, lumenBottom - 40, width, height - lumenBottom + 40);

  for (const c of world.cells) {
    paintCell(b, c, surf, seeded(world.seed + c.id * 7717 + 13));
  }

  // Lateral membranes: constricted at the apex, bowed along their length.
  for (let i = 0; i < world.cells.length - 1; i++) {
    const c = world.cells[i];
    const bx = c.x + c.w + world.env.cellGap / 2;
    for (const off of [-3.4, 3.4]) {
      b.beginPath();
      let first = true;
      for (let y = surf(bx + off); y < height + 40; y += 9) {
        const t = Math.min(1, (y - surf(bx)) / 90);
        const wx =
          bx + off * (0.35 + 0.65 * t) +
          Math.sin(y * 0.019 + i * 2.4) * 5 +
          Math.sin(y * 0.006 + 1.1) * 7;
        if (first) {
          b.moveTo(wx, y);
          first = false;
        } else b.lineTo(wx, y);
      }
      b.strokeStyle = `rgba(58,124,150,${off < 0 ? 0.4 : 0.18})`;
      b.lineWidth = 1.3;
      b.stroke();
    }
  }

  // Apical surface: a shadow, a glycocalyx band, and the membrane itself.
  const surfacePath = (): void => {
    b.beginPath();
    for (let x = -30; x <= width + 30; x += 6) {
      if (x === -30) b.moveTo(x, surf(x));
      else b.lineTo(x, surf(x));
    }
  };

  surfacePath();
  b.strokeStyle = "rgba(2,8,14,0.55)";
  b.lineWidth = 18;
  b.stroke();

  const gly = b.createLinearGradient(0, lumenBottom - 26, 0, lumenBottom + 8);
  gly.addColorStop(0, "rgba(90,200,205,0)");
  gly.addColorStop(1, "rgba(90,200,205,0.07)");
  b.strokeStyle = gly;
  b.lineWidth = 12;
  b.stroke();

  surfacePath();
  b.strokeStyle = "rgba(130,220,235,0.55)";
  b.lineWidth = 2;
  b.stroke();

  // The hair fringe, at the smallest scale on screen.
  b.strokeStyle = "rgba(150,225,235,0.1)";
  b.lineWidth = 1;
  for (let x = -30; x <= width + 30; x += 5) {
    const y = surf(x);
    b.beginPath();
    b.moveTo(x, y);
    b.lineTo(x + Math.sin(x * 0.9) * 1.5, y - (3.5 + Math.sin(x * 1.7) * 1.5));
    b.stroke();
  }
}

function paintCell(
  b: CanvasRenderingContext2D,
  c: Cell,
  surf: (x: number) => number,
  rnd: () => number,
): void {
  const w = c.w;
  const top = surf(c.x + w / 2);
  const height = c.y + c.h;
  const h = height - top;
  const taken = c.infected;

  b.save();
  b.beginPath();
  b.moveTo(c.x, height + 60);
  for (let x = c.x; x <= c.x + w; x += 6) b.lineTo(x, surf(x));
  b.lineTo(c.x + w, height + 60);
  b.closePath();
  b.clip();

  const g = b.createLinearGradient(0, top, 0, height);
  if (taken) {
    g.addColorStop(0, "#0e3138");
    g.addColorStop(0.4, "#0a2429");
    g.addColorStop(1, "#050f14");
  } else {
    g.addColorStop(0, "#0d2534");
    g.addColorStop(0.4, "#0a1d29");
    g.addColorStop(1, "#050c14");
  }
  b.fillStyle = g;
  b.fillRect(c.x - 4, top - 30, w + 8, height - top + 90);

  const cx = c.x + w / 2;
  const cy = top + h * 0.42;

  const haze = b.createRadialGradient(cx, cy, 10, cx, cy, w * 0.7);
  haze.addColorStop(0, taken ? "rgba(52,150,150,0.14)" : "rgba(46,120,150,0.12)");
  haze.addColorStop(1, "rgba(46,120,150,0)");
  b.fillStyle = haze;
  b.fillRect(c.x, top, w, h);

  // Endoplasmic reticulum.
  for (let i = 0; i < 7; i++) {
    const ry = cy + (rnd() - 0.3) * h * 0.38;
    const rw = w * (0.2 + rnd() * 0.16);
    const rx = cx + (rnd() - 0.5) * w * 0.2;
    b.beginPath();
    b.ellipse(rx, ry, rw, rw * (0.2 + rnd() * 0.18), -0.5 + rnd(), 0.3, 2.7);
    b.strokeStyle = "rgba(70,150,175,0.12)";
    b.lineWidth = 1.1;
    b.stroke();
  }

  // Mitochondria, denser towards the base.
  for (let i = 0; i < 10; i++) {
    const px = c.x + w * (0.08 + rnd() * 0.84);
    const py = top + h * (0.14 + Math.pow(rnd(), 0.7) * 0.82);
    const length = 16 + rnd() * 40;
    const a = rnd() * TAU;
    b.beginPath();
    b.moveTo(px - (Math.cos(a) * length) / 2, py - (Math.sin(a) * length) / 2);
    b.lineTo(px + (Math.cos(a) * length) / 2, py + (Math.sin(a) * length) / 2);
    b.lineCap = "round";
    b.strokeStyle = "rgba(196,126,64,0.12)";
    b.lineWidth = 8;
    b.stroke();
    b.strokeStyle = "rgba(230,170,110,0.14)";
    b.lineWidth = 0.9;
    b.stroke();
  }

  // A vacuole or two: big, empty, indifferent.
  const vacuoles = 1 + Math.floor(rnd() * 2);
  for (let i = 0; i < vacuoles; i++) {
    const vx = c.x + w * (0.2 + rnd() * 0.6);
    const vy = top + h * (0.2 + rnd() * 0.55);
    const r = 22 + rnd() * 26;
    const vg = b.createRadialGradient(vx, vy, r * 0.2, vx, vy, r);
    vg.addColorStop(0, "rgba(10,32,46,0.55)");
    vg.addColorStop(1, "rgba(24,70,92,0.12)");
    b.fillStyle = vg;
    b.beginPath();
    b.arc(vx, vy, r, 0, TAU);
    b.fill();
    b.strokeStyle = "rgba(96,180,200,0.16)";
    b.lineWidth = 1.2;
    b.stroke();
  }

  // Vesicles.
  for (let i = 0; i < 18; i++) {
    const vx = c.x + w * (0.06 + rnd() * 0.88);
    const vy = top + h * (0.05 + rnd() * 0.92);
    b.beginPath();
    b.arc(vx, vy, 2 + rnd() * 4.5, 0, TAU);
    b.fillStyle = "rgba(28,76,100,0.3)";
    b.fill();
    b.strokeStyle = "rgba(110,190,205,0.14)";
    b.lineWidth = 0.8;
    b.stroke();
  }

  // Ribosomes: the texture that says how small a virion is.
  for (let i = 0; i < 380; i++) {
    b.fillStyle = `rgba(140,205,215,${0.05 + rnd() * 0.13})`;
    b.fillRect(c.x + rnd() * w, top + rnd() * h, 1.2, 1.2);
  }

  // Golgi stack.
  const gx = cx + (rnd() - 0.5) * w * 0.34;
  const gy = cy + h * 0.19;
  for (let i = 0; i < 4; i++) {
    b.beginPath();
    b.arc(gx, gy + i * 8, 18 + i * 3, Math.PI * 1.12, Math.PI * 1.88);
    b.strokeStyle = "rgba(96,190,180,0.11)";
    b.lineWidth = 2.2;
    b.stroke();
  }

  // Nucleus: present, not a spotlight.
  const nx = cx + (rnd() - 0.5) * w * 0.16;
  const ny = top + h * 0.34;
  const rx = w * (0.13 + rnd() * 0.03);
  const ry = rx * (1.1 + rnd() * 0.25);

  b.save();
  b.shadowColor = taken ? "rgba(96,245,210,0.5)" : "rgba(60,104,235,0.4)";
  b.shadowBlur = 26;
  const ng = b.createRadialGradient(nx - rx * 0.3, ny - ry * 0.35, 2, nx, ny, ry);
  if (taken) {
    ng.addColorStop(0, "#c9fff1");
    ng.addColorStop(0.35, "#59e6c4");
    ng.addColorStop(1, "rgba(18,78,70,0.35)");
  } else {
    ng.addColorStop(0, "#b6c9ff");
    ng.addColorStop(0.35, "#3f6cf0");
    ng.addColorStop(1, "rgba(18,38,110,0.35)");
  }
  b.fillStyle = ng;
  b.beginPath();
  b.ellipse(nx, ny, rx, ry, 0.14, 0, TAU);
  b.fill();
  b.restore();

  // Chromatin, so the nucleus has its own interior.
  b.save();
  b.beginPath();
  b.ellipse(nx, ny, rx, ry, 0.14, 0, TAU);
  b.clip();
  for (let i = 0; i < 16; i++) {
    b.fillStyle = taken
      ? `rgba(220,255,245,${0.05 + rnd() * 0.12})`
      : `rgba(190,208,255,${0.05 + rnd() * 0.12})`;
    b.beginPath();
    b.ellipse(
      nx + (rnd() - 0.5) * rx * 1.8,
      ny + (rnd() - 0.5) * ry * 1.8,
      3 + rnd() * 9,
      2 + rnd() * 6,
      rnd() * 3,
      0,
      TAU,
    );
    b.fill();
  }
  b.restore();

  b.beginPath();
  b.ellipse(nx, ny, rx + 2.5, ry + 2.5, 0.14, 0, TAU);
  b.strokeStyle = taken ? "rgba(150,255,232,0.3)" : "rgba(120,150,255,0.22)";
  b.lineWidth = 1.1;
  b.stroke();

  b.beginPath();
  b.arc(nx + rx * 0.2, ny + ry * 0.08, rx * 0.3, 0, TAU);
  b.fillStyle = taken ? "rgba(200,255,245,0.4)" : "rgba(170,190,255,0.26)";
  b.fill();

  b.restore();
}

/* --------------------------------------------------------------- dynamic */

export function drawScene(
  ctx: CanvasRenderingContext2D,
  world: World,
  clock: number,
): void {
  const { width, height } = world.env;
  const surf = surfaceOf(world);

  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(bakeTissue(world), 0, 0, width, height);

  drawCilia(ctx, world, surf, clock);
  drawReceptors(ctx, world, surf, clock);
  drawRoute(ctx, world, clock);
  drawVirions(ctx, world);
  drawMacrophages(ctx, world, clock);
  drawEffects(ctx, world);
  drawVignette(ctx, width, height);
}

function drawCilia(
  ctx: CanvasRenderingContext2D,
  world: World,
  surf: (x: number) => number,
  clock: number,
): void {
  const { width } = world.env;
  ctx.lineCap = "round";
  for (let x = 34; x < width - 22; x += 60) {
    const jitter = Math.sin(x * 0.9 + world.seed) * 7;
    for (let s = -1; s <= 1; s++) {
      const bx = x + s * 9 + jitter;
      const by = surf(bx) - 1;
      const beat = Math.sin(clock * 4.2 + bx * 0.02);
      const h = 26 + beat * 4;
      const bend = Math.sin(clock * 2.1 + bx * 0.05 + s) * 9;

      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.quadraticCurveTo(bx + bend * 0.4, by - h * 0.65, bx + bend, by - h);
      ctx.strokeStyle = "rgba(126,226,226,0.15)";
      ctx.lineWidth = 0.9;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(bx + bend, by - h);
      ctx.lineTo(bx + bend - 4.5, by - h - 5.5);
      ctx.moveTo(bx + bend, by - h);
      ctx.lineTo(bx + bend + 4.5, by - h - 5.5);
      ctx.strokeStyle = "rgba(150,240,236,0.18)";
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
  }
}

function drawReceptors(
  ctx: CanvasRenderingContext2D,
  world: World,
  surf: (x: number) => number,
  clock: number,
): void {
  ctx.lineCap = "round";
  for (const c of world.cells) {
    if (c.infected) continue;
    const hot = c.receptor === world.env.playerReceptor;
    const pulse = hot ? 0.72 + Math.sin(clock * 2.6 + c.id) * 0.18 : 1;
    const rnd = seeded(world.seed + c.id * 5231 + 7);

    for (let x = c.x + 26; x < c.x + c.w - 20; ) {
      const y = surf(x) - 2;
      const h = 9;

      if (hot) {
        ctx.save();
        ctx.shadowColor = `rgba(96,245,210,${0.9 * pulse})`;
        ctx.shadowBlur = 16;
      }
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y - h);
      ctx.strokeStyle = hot
        ? `rgba(160,255,235,${0.9 * pulse})`
        : "rgba(141,114,192,0.34)";
      ctx.lineWidth = hot ? 2.4 : 1.5;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(x, y - h - 2.8, hot ? 4.3 : 2.2, 0, TAU);
      ctx.fillStyle = hot
        ? `rgba(190,255,240,${0.98 * pulse})`
        : "rgba(141,114,192,0.4)";
      ctx.fill();
      if (hot) ctx.restore();

      x += 30 + rnd() * 30;
    }
  }
}

function drawRoute(
  ctx: CanvasRenderingContext2D,
  world: World,
  clock: number,
): void {
  const pts = world.route.points;
  if (pts.length < 2) return;

  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.strokeStyle = "rgba(244,248,255,0.9)";
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.restore();

  const start = pts[0];
  const end = pts[pts.length - 1];

  ctx.beginPath();
  ctx.arc(start.x, start.y, 3.4, 0, TAU);
  ctx.fillStyle = "rgba(255,82,82,0.9)";
  ctx.fill();

  const pulse = 4.2 + Math.sin(clock * 4) * 0.9;
  ctx.save();
  ctx.shadowColor = "rgba(255,82,82,0.9)";
  ctx.shadowBlur = 12;
  ctx.beginPath();
  ctx.arc(end.x, end.y, pulse, 0, TAU);
  ctx.fillStyle = "#ff5252";
  ctx.fill();
  ctx.restore();
}

function drawVirions(ctx: CanvasRenderingContext2D, world: World): void {
  for (const v of world.virions) {
    if (!v.alive) continue;
    const { x, y } = v.pos;

    // The halo is much larger than the body: the body is the small thing.
    const g = ctx.createRadialGradient(x, y, 1, x, y, 20);
    const tint = v.decoy ? "240,195,100" : "255,95,85";
    g.addColorStop(0, `rgba(${tint},0.42)`);
    g.addColorStop(0.4, `rgba(${tint},0.12)`);
    g.addColorStop(1, `rgba(${tint},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, 20, 0, TAU);
    ctx.fill();

    // Spike proteins, still readable at four pixels across.
    ctx.strokeStyle = v.decoy ? "rgba(255,222,145,0.8)" : "rgba(255,170,155,0.8)";
    ctx.lineWidth = 1;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + 0.4;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * 3.2, y + Math.sin(a) * 3.2);
      ctx.lineTo(x + Math.cos(a) * 6.4, y + Math.sin(a) * 6.4);
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(x, y, 2.6, 0, TAU);
    ctx.fillStyle = "rgba(245,255,252,0.95)";
    ctx.fill();
  }
}

function drawMacrophages(
  ctx: CanvasRenderingContext2D,
  world: World,
  clock: number,
): void {
  for (const m of world.macrophages) {
    const r = world.env.macroRadius;
    const seed = m.id * 97 + 11;

    const lobes: { a: number; w: number; amp: number }[] = [];
    const rnd = seeded(seed);
    for (let i = 0; i < 4; i++) {
      lobes.push({ a: rnd() * TAU, w: 0.16 + rnd() * 0.12, amp: 0.28 + rnd() * 0.2 });
    }

    const shape = (a: number): number => {
      let s =
        1 +
        Math.sin(a * 3 + seed + clock * 0.35) * 0.07 +
        Math.sin(a * 5 + 1.4 - clock * 0.22) * 0.045;
      for (const l of lobes) {
        const d = Math.atan2(Math.sin(a - l.a), Math.cos(a - l.a));
        const reach = 0.85 + 0.15 * Math.sin(clock * 0.5 + l.a);
        s += l.amp * reach * Math.exp(-(d * d) / (2 * l.w * l.w));
      }
      return s;
    };

    const outline = (): void => {
      ctx.beginPath();
      const n = 160;
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * TAU;
        const px = m.pos.x + Math.cos(a) * r * shape(a);
        const py = m.pos.y + Math.sin(a) * r * shape(a) * 0.84;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    };

    outline();
    const g = ctx.createRadialGradient(
      m.pos.x - r * 0.25,
      m.pos.y - r * 0.3,
      r * 0.15,
      m.pos.x,
      m.pos.y,
      r * 1.2,
    );
    g.addColorStop(0, "rgba(64,88,118,0.72)");
    g.addColorStop(0.6, "rgba(26,42,62,0.66)");
    g.addColorStop(1, "rgba(10,18,30,0.24)");
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = "rgba(132,168,196,0.28)";
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.save();
    outline();
    ctx.clip();

    for (let i = 0; i < 220; i++) {
      const a = rnd() * TAU;
      const d = Math.sqrt(rnd()) * r * 1.05;
      ctx.fillStyle = `rgba(170,200,225,${0.015 + rnd() * 0.05})`;
      ctx.fillRect(
        m.pos.x + Math.cos(a) * d,
        m.pos.y + Math.sin(a) * d * 0.84,
        1.2,
        1.2,
      );
    }

    // One nucleus, still larger than a whole virion.
    ctx.beginPath();
    ctx.ellipse(
      m.pos.x - r * 0.1,
      m.pos.y + r * 0.08,
      r * 0.34,
      r * 0.24,
      0.35,
      0,
      TAU,
    );
    ctx.fillStyle = "rgba(74,100,196,0.22)";
    ctx.fill();
    ctx.strokeStyle = "rgba(130,160,250,0.2)";
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // The edge you can be caught by, lit from the lumen side.
    ctx.strokeStyle = "rgba(255,170,70,0.26)";
    ctx.lineWidth = 3;
    outline();
    ctx.stroke();
    ctx.restore();
  }
}

function drawEffects(ctx: CanvasRenderingContext2D, world: World): void {
  ctx.textAlign = "center";
  for (const e of world.effects) {
    const a = Math.min(1, e.life / (e.maxLife * 0.6));
    ctx.fillStyle =
      e.kind === "good"
        ? `rgba(125,255,210,${a})`
        : e.kind === "bad"
          ? `rgba(255,122,122,${a})`
          : `rgba(200,216,226,${a})`;
    ctx.font = "500 12px ui-monospace, Menlo, monospace";
    ctx.fillText(e.text, e.pos.x, e.pos.y);
  }
}

function drawVignette(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): void {
  const vig = ctx.createRadialGradient(
    width / 2,
    height * 0.52,
    height * 0.3,
    width / 2,
    height * 0.52,
    height * 0.95,
  );
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(1, "rgba(0,0,0,0.5)");
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, width, height);
}
