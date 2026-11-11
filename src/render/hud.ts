import type { TissueWorld, World } from "../sim/types";
import { alarmFloor, escapeGoal, families, makeSeconds, threats } from "../sim/colony";
import { compass, targetCell } from "./camera";
import { swarmCentre } from "../sim/virions";
import { hostLifeAfter, lifeFor, spreadMakeSeconds, spreadRules } from "../sim/spread";

/** Act 2 in a few words: what to do now. */
function spreadStep(w: TissueWorld): string {
  const sp = w.spread;
  const left = spreadRules.bloodGoal - w.escaped;
  const where = compass(focusOfFactories(w), sp.capillary);
  if (left <= 0) return "The blood is yours";
  if (sp.antibodies >= 100) return `Antibodies. Spread by contact (C). ${left} to go`;
  if (sp.control === "pull") {
    return sp.pulls.length === 0 ? `Click to place a pull. Blood: ${where}`
      : sp.surge > 0 ? "Surging to the blood"
      : `${left} more to the blood, ${where}`;
  }
  if (sp.streams.length === 0) return "Drag from your factory to a blue cell";
  return `${left} more to the blood, ${where}`;
}
function focusOfFactories(w: TissueWorld): { x: number; y: number } {
  const live = w.cells.filter((c) => w.spread.cells[c.id].state === "infected");
  return live.length ? { x: live.reduce((s, c) => s + c.c.x, 0) / live.length, y: live.reduce((s, c) => s + c.c.y, 0) / live.length } : swarmCentre(w);
}

export interface Hud { update(world: World, paused: boolean, drawing: boolean, sinceStage: number): void; }
const $ = (id: string): HTMLElement => document.getElementById(id)!;

/** The factory, one step at a time: what to do next. */
/** The cell stage in a few words: what to do now. */
function cellStep(w: World): string {
  const c = w.colony;
  if (!c.docked) return c.landing === null ? "Pick a factory site" : c.coated ? "Riding in" : "Slipping through the ER";
  if (w.phase !== "cell") return "";
  const io = w.interior;
  // The host's moves come first: each names its answer.
  if (c.dying !== null) return `The cell is dying: ${Math.ceil(c.dying)}s. Release, or cut a relay`;
  const urgent = threats(c, io);
  if (urgent.includes("lysosome")) return "Autophagy: take the lysosome";
  if (urgent.includes("ribosomes")) return "Factory slowed: take the ribosomes";
  if (c.holds[0] === "host") return "Take the Golgi";
  if (c.holds[0] === "taking") return "Agent on its way";
  if (c.virions < escapeGoal) return `${escapeGoal - c.virions} more offspring`;
  return "Release, or build more";
}

export function createHud(): Hud {
  return { update(w, paused, drawing, sinceStage): void {
    const c = w.colony;
    const cell = w.phase === "cell";
    const sp = w.phase === "tissue" ? w.spread : null;
    $("phase").textContent = w.phase === "entry" ? "01 / ENTRY" : cell ? "02 / ECLIPSE" : sp ? "03 / ESTABLISHMENT" : "RELEASE";
    const cell0 = w.phase === "entry" ? targetCell(w) : undefined;
    $("objective").textContent = w.phase === "tissue" ? spreadStep(w) : w.phase === "entry"
      ? cell0 ? `Bind to a blue cell, ${compass(swarmCentre(w), cell0.c)}` : "Bind to a receptor"
      : cell ? cellStep(w)
      : `Lead ${escapeGoal} offspring to the airway, ${compass(swarmCentre(w), w.map.exit)}`;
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
    // In the cell the alarm bar carries three marks: where the host makes its next move.
    $("innate").parentElement!.classList.toggle("steps", cell && c.docked);
    $("hint").textContent = drawing ? "PLANNING · release to commit · Esc cancels" : paused ? "PAUSED · Space to resume"
      : sp && sp.control === "pull" ? "Click: pull · B: surge · over a factory: click, Z, X, C"
      : sp ? "Drag from a factory · drag a box to pick virions"
      : cell ? "Click to choose · scroll to zoom"
      : "Drag a route · scroll to zoom";
    $("pause").textContent = paused ? "Resume" : "Pause";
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
      $("stock").textContent = `${sel.quiet ? "lying low · " : ""}cell ${Math.ceil(sel.life / lifeFor(w.family) * 100)}% · interferon ${Math.round(Math.min(1, sel.ifn) * 100)}%`;
      const each = spreadMakeSeconds(w) * (sel.product === "decoys" ? 0.7 : 1);
      $("production").style.width = `${sel.product === "suppressor" ? 100 : Math.min(100, sel.progress / each * 100)}%`;
      $("make-virions").querySelector("small")!.innerHTML = `1 virion · ${+spreadMakeSeconds(w).toFixed(1)}s`;
      $("make-decoys").querySelector("small")!.innerHTML = "";
      $("make-suppressor").querySelector("small")!.innerHTML = "Quiets interferon";
      for (const p of ["virions", "decoys", "suppressor"] as const) $(`make-${p}`).setAttribute("aria-pressed", String(sel.product === p));
      $("stop-order").hidden = sel.stream < 0;
      $("lie-low").hidden = false;
      $("lie-low").setAttribute("aria-pressed", String(sel.quiet));
    }
    if (!sp) {
      // Act 1 teaches act 2's pace first: the same button, the same rule.
      $("lie-low").hidden = !(cell && c.docked);
      $("lie-low").setAttribute("aria-pressed", String(c.quiet));
      $("lie-low").querySelector("small")!.innerHTML = "Slow and quiet";
      $("release").querySelector("small")!.innerHTML = c.virions < escapeGoal
        ? `Needs ${escapeGoal} offspring`
        : `Host ${Math.round(hostLifeAfter(w) / lifeFor(w.family) * 100)}% left`;
    }
    $("make-decoys").hidden = !!sp;
    if (!sp) {
    const waiting = c.pieces.filter((p) => p.route.length === 0).length;
    $("stock").textContent = `${c.virions} offspring · ${c.decoys} decoys · ${c.pieces.length - waiting} on the way`;
    $("production").style.width = `${Math.max(0, Math.min(100, c.progress / makeSeconds(w, c.product) * 100))}%`;
    const secs = (p: "virions" | "decoys" | "suppressor") => `${+makeSeconds(w, p).toFixed(1)}s`;
    $("make-virions").querySelector("small")!.innerHTML = (c.holds[0] === "taken" ? "Genome + envelope" : "Genomes only: no Golgi") + ` · ${secs("virions")}`;
    $("make-decoys").querySelector("small")!.innerHTML = (c.holds[0] === "taken" ? "Envelopes only" : "Needs the Golgi") + ` · ${secs("decoys")}`;
    // An agent costs a cycle: the bar is empty while the factory pays for it.
    $("make-suppressor").querySelector("small")!.innerHTML = `−14 alarm · ${secs("suppressor")}`;
    for (const p of ["virions", "decoys", "suppressor"] as const) {
      $(`make-${p}`).setAttribute("aria-pressed", String(c.product === p));
    }
    $("stop-order").hidden = true;
    }
    ($("release") as HTMLButtonElement).disabled = c.virions < 3;
    const terminal = w.status !== "running";
    $("banner").classList.toggle("hidden", !terminal);
    $("banner").classList.toggle("win", w.status === "won");
    $("banner").classList.toggle("lose", w.status === "lost");
    $("banner-title").textContent = w.status === "won" ? (sp ? "viraemia" : "a lineage begins") : "cleared";
    $("banner-text").textContent = w.status === "won"
      ? sp ? `${w.escaped} virions reached the blood` : `${w.escaped} offspring escaped` : w.lostReason;
    $("seed").textContent = `${families[w.family].name.toUpperCase()} · HOST ${w.seed}`;
    // The host’s condition: a card at the start of each stage, then a small label.
    const condition = sp ? sp.wave.name : cell ? w.interior?.condition.name ?? "" : w.env.condition;
    $("condition").textContent = condition;
    $("condition-card-text").textContent = condition;
    const fresh = sinceStage < (sp ? 6 : 3.5) && !(cell && c.docked);
    $("condition-card").classList.toggle("hidden", !fresh || w.status !== "running");
  } };
}
