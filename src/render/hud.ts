import type { TissueWorld, World } from "../sim/types";
import { alarmFloor, escapeGoal, families, makeSeconds } from "../sim/colony";
import { compass, targetCell } from "./camera";
import { swarmCentre } from "../sim/virions";
import { hostLifeAfter, lifeFor, spreadMakeSeconds, spreadRules } from "../sim/spread";
import { pullRules } from "../sim/pull";

/** Act 2, one step at a time. */
function spreadStep(w: TissueWorld): string {
  const sp = w.spread;
  const left = spreadRules.bloodGoal - w.escaped;
  const where = compass(focusOfFactories(w), sp.capillary);
  if (left <= 0) return "Enough virions have reached the blood.";
  if (sp.antibodies >= 100) {
    return `Antibodies neutralise a virion in the open in ${spreadRules.neutralise} seconds. Spread by contact (C over a factory), and release only close to the blood, ${where}. ${left} to go.`;
  }
  if (sp.control === "pull") {
    return sp.pulls.length === 0
      ? `Your virions wander and take any blue cell they touch. Click to place a pull: virions in reach drift to it. Pull ${left} into the blood, ${where}.`
      : sp.surge > 0 ? `Surging: every free virion makes for the blood, ${where}. The host is watching.`
      : `${left} more virions to the blood, ${where}. Up to ${pullRules.max} pulls, and they fade. When you have a crowd, surge to the blood.`;
  }
  if (sp.streams.length === 0) {
    return `Drag from your factory (red) to a blue cell to take it. Every cell you take becomes a factory. Then stream ${left} virions into the blood, ${where}.`;
  }
  return sp.wave.kind === "race"
    ? `${left} more virions to the blood, ${where}. The interferon wave does not fade: take cells ahead of it.`
    : `${left} more virions to the blood, ${where}. Interferon fades: suppress it near your factories and take back lost cells.`;
}
function focusOfFactories(w: TissueWorld): { x: number; y: number } {
  const live = w.cells.filter((c) => w.spread.cells[c.id].state === "infected");
  return live.length ? { x: live.reduce((s, c) => s + c.c.x, 0) / live.length, y: live.reduce((s, c) => s + c.c.y, 0) / live.length } : swarmCentre(w);
}

export interface Hud { update(world: World, paused: boolean, drawing: boolean, sinceStage: number): void; }
const $ = (id: string): HTMLElement => document.getElementById(id)!;

/** The factory, one step at a time: what to do next. */
function factoryStep(w: World): string {
  const c = w.colony;
  const atFactory = c.pieces.filter((p) => p.route.length === 0).length;
  if (c.virions >= escapeGoal) return c.quiet
    ? `${c.virions} offspring budded, lying low. Build quietly, then release. Every copy wears out this cell, your first factory in act 2.`
    : `${c.virions} offspring budded. Release now, or bud more. Lie low to build quietly: less alarm, a third of the pace. Every copy wears out this cell, your first factory in act 2.`;
  const noLine = !c.standing.genome ? "genome" : !c.standing.envelope ? "envelope" : null;
  if (noLine === "envelope" && c.standing.genome) return "The genome line runs to the budding site. An offspring needs an envelope too: drag from the factory to the Golgi, and the envelopes go through it and on to the budding site.";
  if (noLine === "genome" && c.standing.envelope) return "The envelope line runs through the Golgi. Now drag from the factory towards the budding site, any way but through the Golgi, for the genome copies.";
  if (!noLine && c.virions < escapeGoal) return `Both lines run: new pieces follow them. ${escapeGoal - c.virions} more offspring to bud. Draw from the factory to change a line; X stops both.`;
  if (atFactory > 0) return w.family === "dna"
    ? "Lay two lines. Drag from the nucleus to the Golgi: envelopes go that way. Drag from the nucleus any other way: genome copies go that way. Both end at the budding site."
    : "Lay two lines. Drag from the factory to the Golgi: envelopes go that way. Drag from the factory any other way: genome copies go that way. Both end at the budding site.";
  if (c.pieces.length > 0) return `Pieces on the way. ${escapeGoal - c.virions} more offspring must bud before you can leave. Watch for proteasomes.`;
  return "Factory established. Pick what to make in the panel (F hides it). Pieces appear here at the factory.";
}

export function createHud(): Hud {
  return { update(w, paused, drawing, sinceStage): void {
    const c = w.colony;
    const cell = w.phase === "cell";
    const sp = w.phase === "tissue" ? w.spread : null;
    $("phase").textContent = w.phase === "entry" ? "01 / ENTRY" : cell ? "02 / ECLIPSE" : sp ? "03 / ESTABLISHMENT" : "RELEASE";
    const cell0 = w.phase === "entry" ? targetCell(w) : undefined;
    $("objective").textContent = w.phase === "tissue" ? spreadStep(w) : w.phase === "entry"
      ? cell0 ? `A cell with your receptor lies ${compass(swarmCentre(w), cell0.c)}. Bind to one of its receptors.${w.started ? " Patrols that see you raise the innate response." : ""}` : "Bind to a receptor."
      : cell ? c.docked ? factoryStep(w) : c.coated
        ? "Your capsid hides the genome. Ride the microtubules: off them a capsid only drifts. Make for a gap in the ER, marked in cyan, and uncoat there (U). Keep clear of proteasomes."
        : w.family === "dna"
        ? "Slip through the ER to a nuclear pore and into the nucleus. cGAS senses DNA in the cytoplasm; inside the nucleus you are safe."
        : "Slip through the ER to a factory site on the rough ER by the nucleus. Sensors that see your genome raise the alarm."
      : `Bud out and lead ${escapeGoal} offspring back to the airway ${compass(swarmCentre(w), w.map.exit)}.`;
    $("virions").textContent = String(cell ? c.virions : w.virions.filter(v => v.alive && !v.decoy).length);
    if (sp) {
      $("entries-stat").hidden = false;
      $("entries-label").textContent = "blood";
      $("entries").textContent = `${w.escaped} / ${spreadRules.bloodGoal}`;
      // The host's notice: factories and crowds raise it, and it recruits hunters.
      $("innate").style.width = `${sp.inflammation}%`;
      $("alarm-label").textContent = `inflammation ${Math.floor(sp.inflammation)}% · ${sp.recruited} recruited${sp.antibodies >= 100 ? " · antibodies" : ""}`;
      // Time left before antibodies: it drains faster the more the host has noticed.
      $("clock").style.width = `${Math.max(0, 100 - sp.antibodies)}%`;
    }
    // Integrity only matters on the way in: hide it once the factory is running.
    if (!sp) $("entries-stat").hidden = cell && c.docked;
    if (!sp) $("entries-label").textContent = cell ? "integrity" : w.phase === "escape" ? "escaped" : "entered";
    if (!sp) $("entries").textContent = cell ? `${Math.ceil(c.integrity)}%` : w.phase === "escape" ? `${w.escaped} / 3` : `${w.entries} / 1`;
    // Act 1's pressure is noise, as act 2's is: the bar is what the host has
    // noticed. In the cell, the thin bar is time before the floor reaches the top.
    if (!sp) $("innate").style.width = `${cell ? c.alarm : w.notice}%`;
    if (!sp) $("alarm-label").textContent = cell
      ? `alarm ${Math.floor(c.alarm)}%${c.docked && c.quiet ? " · lying low" : ""}`
      : `innate response ${Math.floor(w.notice)}% · ${w.escalated ? "swarm out" : `swarm at ${w.env.swarmNotice}%`}`;
    if (!sp) $("clock").style.width = `${cell ? 100 - alarmFloor(c) : 100 - w.notice}%`;
    $("hint").textContent = drawing ? "PLANNING · release to commit · Esc cancels" : paused ? "PAUSED · Space to resume"
      : sp && sp.control === "pull" ? "Click to place a pull · click a pull to take it away · B surges to the blood · click a factory to lie low or wake · over a factory: Z releases, X suppresses, C spreads by contact · arrows look around, C centres"
      : sp ? "Drag from a factory to set its stream · drag a box to pick virions, click to send them · Esc clears · arrows look around, C centres"
      : cell && c.docked ? "Drag from the factory to lay a line: through the Golgi for envelopes, any other way for genomes · every line ends at the budding site · scroll zooms, arrows look around · drag from moving pieces to redirect them · X stops both lines · F hides the panel"
      : "Drag a route through the gaps · scroll to zoom · time pauses while drawing · Space pauses · R retries";
    $("pause").textContent = paused ? "Resume" : "Pause";
    $("uncoat").hidden = !(cell && !c.docked && c.coated && w.status === "running");
    // The surge button: pull mode only, with its state on its face.
    const surgeBtn = $("surge") as HTMLButtonElement;
    surgeBtn.hidden = !sp || sp.control !== "pull" || w.status !== "running";
    if (sp && !surgeBtn.hidden) {
      surgeBtn.classList.toggle("live", sp.surge > 0);
      surgeBtn.disabled = sp.surge <= 0 && sp.surgeCooldown > 0;
      surgeBtn.textContent = sp.surge > 0 ? `Surging · ${Math.ceil(sp.surge)}s`
        : sp.surgeCooldown > 0 ? `Surge ready in ${Math.ceil(sp.surgeCooldown)}s` : "Surge to the blood (B)";
    }
    const sel = sp && sp.selected >= 0 ? sp.cells[sp.selected] : null;
    // With pulls there is no panel: a click and two keys do its work.
    $("factory").hidden = w.status !== "running" || (sp ? !sel || sp.control === "pull" : !cell || !c.docked);
    $("release").hidden = !!sp;
    if (sp && sel) {
      const stream = sp.streams.find((s) => s.id === sel.stream);
      const end = stream?.route.points[stream.route.points.length - 1];
      const to = sp.control === "pull" ? "releasing into the tissue" : !end ? "no stream, virions wait here" : Math.hypot(end.x - sp.capillary.x, end.y - sp.capillary.y) < sp.capillary.r ? "streaming to the blood" : "streaming to a cell";
      $("stock").textContent = `${sel.quiet ? "lying low · " : ""}cell ${Math.ceil(sel.life / lifeFor(w.family) * 100)}% left · interferon ${Math.round(Math.min(1, sel.ifn) * 100)}% · ${to}`;
      const each = spreadMakeSeconds(w) * (sel.product === "decoys" ? 0.7 : 1);
      $("production").style.width = `${sel.product === "suppressor" ? 100 : Math.min(100, sel.progress / each * 100)}%`;
      $("make-virions").querySelector("small")!.innerHTML = `1 virion / ${+spreadMakeSeconds(w).toFixed(1)}s<br>Takes cells, fills the blood`;
      $("make-decoys").querySelector("small")!.innerHTML = `1 decoy / ${+(spreadMakeSeconds(w) * 0.7).toFixed(1)}s<br>Patrols chase them first`;
      $("make-suppressor").querySelector("small")!.innerHTML = `Makes nothing<br>Quiets interferon nearby`;
      for (const p of ["virions", "decoys", "suppressor"] as const) $(`make-${p}`).setAttribute("aria-pressed", String(sel.product === p));
      $("stop-order").hidden = !stream;
      $("lie-low").hidden = false;
      $("lie-low").setAttribute("aria-pressed", String(sel.quiet));
    }
    if (!sp) {
      // Act 1 teaches act 2's pace first: the same button, the same rule.
      $("lie-low").hidden = !(cell && c.docked);
      $("lie-low").setAttribute("aria-pressed", String(c.quiet));
      $("lie-low").querySelector("small")!.innerHTML = "A third of the pace<br>Much less alarm";
      $("release").querySelector("small")!.innerHTML = c.virions < escapeGoal
        ? `Needs ${escapeGoal} budded offspring<br>Spread into the tissue`
        : `Host cell ${Math.round(hostLifeAfter(w) / lifeFor(w.family) * 100)}% left<br>for act 2`;
    }
    $("make-decoys").hidden = !!sp;
    if (!sp) {
    const waiting = c.pieces.filter((p) => p.route.length === 0).length;
    const raw = c.pieces.filter((p) => p.kind === "envelope" && !p.mature).length;
    $("stock").textContent = `${waiting} waiting · ${c.pieces.length - waiting} on the way · ${raw} raw envelopes · budded ${c.virions} offspring, ${c.decoys} decoys · ${c.alarm >= 65 ? "3" : "2"} escape patrols`;
    $("production").style.width = `${Math.min(100, c.progress / makeSeconds(w, c.product) * 100)}%`;
    const secs = (p: "virions" | "decoys" | "suppressor") => `${+makeSeconds(w, p).toFixed(1)}s`;
    $("make-virions").querySelector("small")!.innerHTML = `2 genomes + 2 envelopes / ${secs("virions")}<br>A pair buds as one offspring`;
    $("make-decoys").querySelector("small")!.innerHTML = `2 envelopes / ${secs("decoys")}<br>Spare ones bud as decoys`;
    $("make-suppressor").querySelector("small")!.innerHTML = `−14 alarm / ${secs("suppressor")}<br>Buy time, delay offspring`;
    for (const p of ["virions", "decoys", "suppressor"] as const) {
      $(`make-${p}`).setAttribute("aria-pressed", String(c.product === p));
    }
    $("stop-order").hidden = !c.standing.genome && !c.standing.envelope;
    }
    ($("release") as HTMLButtonElement).disabled = c.virions < 3;
    const terminal = w.status !== "running";
    $("banner").classList.toggle("hidden", !terminal);
    $("banner").classList.toggle("win", w.status === "won");
    $("banner").classList.toggle("lose", w.status === "lost");
    $("banner-title").textContent = w.status === "won" ? (sp ? "viraemia" : "a lineage begins") : "cleared";
    $("banner-text").textContent = w.status === "won"
      ? sp ? `${w.escaped} virions reached the blood. Act 3, the whole body, would begin here.`
        : `${w.escaped} offspring escaped. You completed this first-act slice.` : w.lostReason;
    $("seed").textContent = `${families[w.family].name.toUpperCase()} · HOST ${w.seed}`;
    // The host’s condition: a card at the start of each stage, then a small label.
    const condition = sp ? sp.wave.name : cell ? w.interior?.condition.name ?? "" : w.env.condition;
    $("condition").textContent = condition;
    $("condition-card-text").textContent = sp ? `${sp.wave.name}. ${sp.wave.blurb}` : condition;
    const fresh = sinceStage < (sp ? 6 : 3.5) && !(cell && c.docked);
    $("condition-card").classList.toggle("hidden", !fresh || w.status !== "running");
  } };
}
