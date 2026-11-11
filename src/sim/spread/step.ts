// The act 2 half of a step: what happens to the front after everyone has
// moved. Like the tissue step, it copies what can change into a frame and
// lets each part of the act work on the frame in turn.

import { dist, vec, type Vec2 } from "../geom";
import { nextFloat, type Rng } from "../rng";
import { cellDistance, membranePoint, nearestCell, randomFreePoint } from "../tissue";
import type { Cell, Effect, Macrophage, Status, TissueWorld, Virion, World } from "../types";
import { makeMacrophage } from "../world";
import { gathered, pullRules } from "../pull";
import { say } from "../effects";
import { noiseOf, warmed, workRate } from "../pace";
import { lifeFor, spreadMakeSeconds, spreadRules, type Spread, type SpreadCell, type Wave } from "./model";
import { doorOf, openContacts } from "./ground";
import { pruneStreams } from "./orders";
import { interferonRates } from "./interferon";

/** One act 2 step, under way. `w` is the world after everyone has moved; `sp` is its front. */
interface Front {
  readonly w: TissueWorld;
  readonly sp: Spread;
  readonly dt: number;
  /** Fresh copies, changed in place. `tissue` is the cells as the map sees them. */
  readonly cells: SpreadCell[];
  readonly tissue: Cell[];
  readonly effects: Effect[];
  virions: readonly Virion[];
  macrophages: readonly Macrophage[];
  rng: Rng;
  nextVirion: number;
}

/** A cell falls to you: it becomes a factory at full pace. */
function take(f: Front, id: number): void {
  const c = f.cells[id];
  c.state = "infected"; c.life = lifeFor(f.w.family); c.progress = 0; c.dose = 0; c.stream = -1; c.quiet = false; c.heat = 1;
  c.product = "virions"; c.contact = false; c.bridgeTo = -1; c.bridge = 0;
  f.tissue[id].infected = true;
  f.tissue[id].pulse = 1.4;
  say(f.effects, f.tissue[id].c, "cell taken", "good", 1.8);
}

/**
 * Doses: virions that finished entering a cell this step. `prev` is the world
 * before the step, so the ones that have just gone in can be told apart.
 * A stream whose cell has fallen has done its job: the factory holds its
 * virions again until you draw the next one.
 */
function countDoses(f: Front, before: ReadonlyMap<number, Virion>): void {
  const taken: number[] = [];
  for (const v of f.virions) {
    const was = before.get(v.id);
    if (!was || !was.alive || was.entering <= 0 || v.alive || v.enteringCell < 0) continue;
    const c = f.cells[v.enteringCell];
    if (c.state !== "healthy" || !c.susceptible) continue;
    c.dose += 1;
    if (c.dose >= spreadRules.dose) { take(f, v.enteringCell); taken.push(v.enteringCell); }
  }
  if (!taken.length) return;
  for (const st of f.sp.streams) {
    if (st.cell < 0 || f.cells[st.cell].stream !== st.id) continue;
    if (taken.includes(st.target)) f.cells[st.cell].stream = -1;
  }
}

/** Interferon moves, and cells turn antiviral or recover. */
function spreadInterferon(f: Front, wave: Wave): void {
  const rates = interferonRates(f.cells, f.sp.neighbours, wave, f.w.family);
  f.cells.forEach((c, i) => {
    if (c.state === "dead") return;
    c.ifn = Math.max(0, Math.min(1.5, c.ifn + rates[i] * f.dt));
    if (c.state === "healthy" && c.ifn >= 1) {
      c.state = "antiviral"; c.dose = 0;
    } else if (c.state === "antiviral" && c.ifn < 0.35) {
      c.state = "healthy";
    }
  });
}

/**
 * Contact spread: aim at the touching cell nearest the blood, and keep to it
 * until it is taken or lost to interferon. The work goes straight in.
 */
function bridge(f: Front, c: SpreadCell, i: number, pace: number, period: number): void {
  const { w, sp, cells, dt } = f;
  if (c.bridgeTo < 0 || cells[c.bridgeTo].state !== "healthy") {
    const open = openContacts(sp, i, cells);
    c.bridgeTo = open.length ? open.reduce((a, b) => (dist(w.cells[b].c, sp.capillary) < dist(w.cells[a].c, sp.capillary) ? b : a)) : -1;
    c.bridge = 0;
  }
  if (c.bridgeTo < 0) return;
  c.progress += dt * pace;
  if (c.progress < period) return;
  c.progress -= period;
  c.life -= spreadRules.costVirion;
  c.bridge += 1;
  if (c.bridge >= spreadRules.contactDose) { take(f, c.bridgeTo); c.bridge = 0; c.bridgeTo = -1; }
}

/**
 * Factories. Interferon inside a cell slows its ribosomes; every factory
 * wears its cell out. Returns the virions made this step.
 */
function runFactories(f: Front): Virion[] {
  const { w, sp, cells, dt } = f;
  // A factory with no stream holds back once enough of its virions wait loose round it.
  const loose = new Map<number, number>();
  for (const v of f.virions) {
    if (!v.alive || (v.stream ?? -1) >= 0) continue;
    const owner = nearestCell(w.cells, v.pos).cell?.id ?? -1;
    loose.set(owner, (loose.get(owner) ?? 0) + 1);
  }
  let alive = f.virions.filter((v) => v.alive).length;
  const born: Virion[] = [];
  const period = spreadMakeSeconds(w);
  cells.forEach((c, i) => {
    if (c.state !== "infected") return;
    c.life -= dt * spreadRules.drain;
    if (c.life <= 0) {
      c.state = "dead"; c.stream = -1;
      f.tissue[i].infected = false;
      say(f.effects, f.tissue[i].c, "cell spent", "info", 1.6);
      return;
    }
    c.heat = warmed(c, dt);
    if (c.product === "suppressor") return;
    const pace = (1 - 0.5 * Math.min(1, c.ifn)) * workRate(c);
    if (c.contact) { bridge(f, c, i, pace, period); return; }
    const stream = c.stream >= 0 ? sp.streams.find((s) => s.id === c.stream) : undefined;
    if (!stream && (loose.get(i) ?? 0) >= spreadRules.looseCap) return;
    if (alive >= spreadRules.virionCap) return;
    c.progress += dt * pace;
    if (c.progress < period) return;
    c.progress -= period;
    c.life -= spreadRules.costVirion;
    let j: number;
    [j, f.rng] = nextFloat(f.rng);
    const at = stream ? stream.route.points[0] : doorOf(w, i, sp.capillary);
    born.push({ id: f.nextVirion++, pos: vec(at.x + (j - 0.5) * 10, at.y + (j - 0.5) * 6), vel: vec(0, 0),
      s: 0, lateral: ((f.nextVirion % 5) - 2) * 4, alive: true, entering: 0, enteringCell: -1, bump: 0,
      decoy: false, stream: stream ? stream.id : -1 });
    alive += 1;
  });
  return born;
}

/**
 * The cell a free virion would enter now, or -1. On a stream, it is the
 * stream's cell. In pull mode a wandering virion goes into any cell it
 * touches; during a surge it is making for the blood, and passes cells by.
 */
function aimOf(f: Front, v: Virion, targets: ReadonlyMap<number, number>): number {
  const onStream = (v.stream ?? -1) >= 0;
  if (f.sp.control === "pull") {
    if (f.sp.surge > 0) return -1;
    if (!onStream) {
      const near = nearestCell(f.w.cells, v.pos);
      return near.cell && near.d < 30 ? near.cell.id : -1;
    }
  }
  return onStream ? targets.get(v.stream!) ?? -1 : -1;
}

/**
 * What becomes of each virion in the open: one left standing decays,
 * antibodies neutralise it, or it reaches a cell it can take and goes in.
 */
function settleVirions(f: Front, born: readonly Virion[], before: ReadonlyMap<number, Virion>): void {
  const { w, sp, cells, dt } = f;
  const targets = new Map(sp.streams.map((st) => [st.id, st.target]));
  const patience = sp.control === "pull" ? pullRules.decay : spreadRules.decay;
  f.virions = [...f.virions.filter((v) => v.alive || v.entering > 0), ...born].map((v) => {
    if (!v.alive || v.entering > 0) return v;
    // Idle: no headway along a stream (pressed against a membrane counts), or no stream.
    const was = before.get(v.id);
    const headway = (v.stream ?? -1) >= 0 && was && was.stream === v.stream && v.s > was.s + 0.05;
    const idle = headway ? 0 : (v.idle ?? 0) + dt;
    if (idle > patience) return { ...v, alive: false, idle };
    v = idle === (v.idle ?? 0) ? v : { ...v, idle };
    // Antibodies coat anything in the open: a few seconds, and it is neutralised.
    if (sp.antibodies >= 100) {
      const coat = (v.coat ?? 0) + dt;
      v = { ...v, coat, alive: coat <= spreadRules.neutralise };
      if (!v.alive) return v;
    }
    if (v.decoy) return v;
    const t = aimOf(f, v, targets);
    if (t < 0 || cells[t].state !== "healthy" || !cells[t].susceptible) return v;
    const c = f.tissue[t];
    // Touching, or as close as the end of the stream (just outside the membrane) gets.
    if (cellDistance(c, v.pos) > 32) return v;
    const a = Math.atan2(v.pos.y - c.c.y, v.pos.x - c.c.x);
    return { ...v, entering: w.env.entryTime, enteringCell: t, bindAt: membranePoint(c, a), vel: vec(0, 0) };
  });
}

/**
 * Inflammation: the host notices factories and crowds in the open. A quiet
 * factory, or one making suppressor, is barely noticed. Each step of
 * inflammation recruits a hunter, which comes from out of sight and roams
 * where your virions are thickest.
 */
function inflame(f: Front): { inflammation: number; recruited: number } {
  const { w, sp, cells, dt } = f;
  const factories = cells.reduce((n, c) => n + (c.state !== "infected" ? 0 : noiseOf(c, w.family)), 0);
  const free = f.virions.filter((v) => v.alive && !v.decoy && v.entering <= 0);
  const inflammation = Math.max(0, Math.min(100, sp.inflammation + dt * (
    spreadRules.inflameFactory * factories + spreadRules.inflameCrowd * free.length / 10
    // A pull that gathers a crowd is a signal the host reads too.
    + pullRules.inflame * gathered(w, sp.pulls) / 10 - spreadRules.inflameSettle
    // A surge is the loudest thing a virus can do.
    + (sp.surge > 0 ? pullRules.surgeInflame : 0))));
  if (sp.recruited >= spreadRules.recruitCap || inflammation < spreadRules.recruitStep * (sp.recruited + 1)) {
    return { inflammation, recruited: sp.recruited };
  }
  const recruited = sp.recruited + 1;
  const live = w.cells.filter((c) => cells[c.id].state === "infected");
  const focus = free.length >= 10
    ? vec(free.reduce((a, v) => a + v.pos.x, 0) / free.length, free.reduce((a, v) => a + v.pos.y, 0) / free.length)
    : live.length ? live.reduce((a, c) => (cells[c.id].life > cells[a.id].life ? c : a)).c : w.map.start;
  let spawn = focus;
  for (let k = 0; k < 10; k++) {
    let p: Vec2;
    [p, f.rng] = randomFreePoint(w.map, f.rng, focus, 900);
    if (dist(p, focus) > 550) { spawn = p; break; }
  }
  const m = makeMacrophage(f.macrophages.length, spawn, 1.3 * recruited);
  f.macrophages = [...f.macrophages, { ...m, home: focus }];
  say(f.effects, focus, "inflammation: a macrophage is recruited", "bad", 2.4);
  return { inflammation, recruited };
}

/** The adaptive response builds with exposure: a loud infection brings antibodies on, a quiet one buys time. */
function raiseAntibodies(f: Front, inflammation: number): number {
  const { sp, dt } = f;
  const perSecond = 1 / spreadRules.antibodyQuiet + (1 / spreadRules.antibodyLoud - 1 / spreadRules.antibodyQuiet) * inflammation / 100;
  const antibodies = Math.min(100, sp.antibodies + dt * 100 * perSecond);
  if (sp.antibodies < 100 && antibodies >= 100) say(f.effects, sp.capillary, "antibodies have arrived", "bad", 5);
  return antibodies;
}

/** How the act stands. Antibodies do not end it: they change it. The act is lost by attrition. */
function verdict(f: Front, antibodies: number): { status: Status; lostReason: string } {
  const { w } = f;
  if (w.escaped >= spreadRules.bloodGoal) return { status: "won", lostReason: w.lostReason };
  const factories = f.cells.filter((c) => c.state === "infected").length;
  const free = f.virions.filter((v) => v.alive && !v.decoy).length;
  if (factories === 0 && free === 0) {
    return { status: "lost", lostReason: antibodies >= 100 ? "antibodies neutralised the last of your virions" : "the tissue cleared every infected cell" };
  }
  return { status: w.status, lostReason: w.lostReason };
}

/**
 * The act-2 half of a step: called after stepWorld has moved everyone. `prev`
 * is the world before the step, so a virion that finished entering a cell
 * this step can be counted towards that cell's dose.
 */
export function stepSpread(dt: number, prev: World, w: TissueWorld): TissueWorld {
  if (w.status !== "running") return w;
  const sp = w.spread;
  const f: Front = {
    w, sp, dt,
    cells: sp.cells.map((c) => ({ ...c })),
    tissue: w.cells.map((c) => ({ ...c })),
    effects: w.effects,
    virions: w.virions,
    macrophages: w.macrophages,
    rng: w.rng,
    nextVirion: sp.nextVirion,
  };
  // Interferon rides on inflammation: a big infection is a loud one.
  const boost = 1 + sp.inflammation / 100;
  const wave = { ...sp.wave, emit: sp.wave.emit * boost, relay: sp.wave.relay * boost };
  const before = new Map(prev.virions.map((v) => [v.id, v]));

  countDoses(f, before);
  spreadInterferon(f, wave);
  settleVirions(f, runFactories(f), before);
  const { inflammation, recruited } = inflame(f);
  const antibodies = raiseAntibodies(f, inflammation);

  const spread: Spread = {
    ...sp,
    cells: f.cells,
    streams: pruneStreams(sp.streams, f.cells, f.virions),
    nextVirion: f.nextVirion,
    elapsed: sp.elapsed + dt,
    inflammation,
    recruited,
    antibodies,
    pulls: sp.pulls.map((p) => ({ ...p, life: p.life - dt })).filter((p) => p.life > 0),
    surge: Math.max(0, sp.surge - dt),
    surgeCooldown: Math.max(0, sp.surgeCooldown - dt),
    selected: sp.selected >= 0 && f.cells[sp.selected].state === "infected" ? sp.selected : -1,
  };
  return { ...w, ...verdict(f, antibodies), rng: f.rng, cells: f.tissue, virions: [...f.virions], macrophages: [...f.macrophages], spread, effects: f.effects };
}
