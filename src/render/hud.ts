import type { World } from "../sim/types";
import { escapeGoal, families, makeSeconds } from "../sim/colony";
import { compass, targetCell } from "./camera";
import { swarmCentre } from "../sim/step";

export interface Hud { update(world: World, paused: boolean, drawing: boolean, sinceStage: number): void; }
const $ = (id: string): HTMLElement => document.getElementById(id)!;

/** The factory, one step at a time: what to do next. */
function factoryStep(w: World): string {
  const c = w.colony;
  const atFactory = c.pieces.filter((p) => p.route.length === 0).length;
  if (c.virions >= escapeGoal) return `${c.virions} offspring budded. Bud more, or press Release brood to leave the cell.`;
  if (c.standing && c.virions < escapeGoal) return `Standing order: new pieces follow your route. ${escapeGoal - c.virions} more offspring to bud. Draw from the factory to change it; X stops it.`;
  if (atFactory > 0) return w.family === "dna"
    ? "Drag from the pieces in the nucleus, out through a pore, to the budding site on the east membrane. Rails are fast."
    : "Drag from the pieces at the factory to the budding site on the east membrane. Rails are fast.";
  if (c.pieces.length > 0) return `Pieces on the way. ${escapeGoal - c.virions} more offspring must bud before you can leave. Watch for proteasomes.`;
  return "Factory established. Pick what to make in the panel (F hides it). Pieces appear here at the factory.";
}

export function createHud(): Hud {
  return { update(w, paused, drawing, sinceStage): void {
    const c = w.colony;
    const cell = w.phase === "cell";
    $("phase").textContent = w.phase === "entry" ? "01 / ENTRY" : cell ? "02 / ECLIPSE" : "03 / RELEASE";
    const cell0 = w.phase === "entry" ? targetCell(w) : undefined;
    $("objective").textContent = w.phase === "entry"
      ? cell0 ? `A cell with your receptor lies ${compass(swarmCentre(w), cell0.c)}. Bind to one of its receptors.` : "Bind to a receptor."
      : cell ? c.docked ? factoryStep(w) : w.family === "dna"
        ? "Slip through the ER to a nuclear pore and into the nucleus. cGAS senses DNA in the cytoplasm; inside the nucleus you are safe."
        : "Slip through the ER to a factory site on the rough ER by the nucleus. Sensors that see your genome raise the alarm."
      : `Bud out and lead ${escapeGoal} offspring back to the airway ${compass(swarmCentre(w), w.map.exit)}.`;
    $("virions").textContent = String(cell ? c.virions : w.virions.filter(v => v.alive && !v.decoy).length);
    // Integrity only matters on the way in: hide it once the factory is running.
    $("entries-stat").hidden = cell && c.docked;
    $("entries-label").textContent = cell ? "integrity" : w.phase === "escape" ? "escaped" : "entered";
    $("entries").textContent = cell ? `${Math.ceil(c.integrity)}%` : w.phase === "escape" ? `${w.escaped} / 3` : `${w.entries} / 1`;
    $("innate").style.width = `${cell ? c.alarm : Math.min(100, w.time / w.env.escalationAt * 100)}%`;
    $("alarm-label").textContent = cell ? `alarm ${Math.floor(c.alarm)}%` : "innate response";
    $("clock").style.width = `${cell ? 100 - c.alarm : Math.max(0, 100 - w.time / w.env.timeLimit * 100)}%`;
    $("hint").textContent = drawing ? "PLANNING · release to commit · Esc cancels" : paused ? "PAUSED · Space to resume"
      : cell && c.docked ? "Drag from the factory to set a standing order · drag from moving pieces to redirect them · F hides the panel"
      : "Drag a route through the gaps · scroll to zoom · time pauses while drawing · Space pauses · R retries";
    $("pause").textContent = paused ? "Resume" : "Pause";
    $("factory").hidden = !cell || !c.docked || w.status !== "running";
    const waiting = c.pieces.filter((p) => p.route.length === 0).length;
    $("stock").textContent = `${waiting} waiting · ${c.pieces.length - waiting} on the way · budded ${c.virions} offspring, ${c.decoys} decoys · ${c.alarm >= 65 ? "3" : "2"} escape patrols`;
    $("production").style.width = `${Math.min(100, c.progress / makeSeconds(w, c.product) * 100)}%`;
    const secs = (p: "virions" | "decoys" | "suppressor") => `${+makeSeconds(w, p).toFixed(1)}s`;
    $("make-virions").querySelector("small")!.innerHTML = `2 genome copies / ${secs("virions")}<br>Bud them as offspring`;
    $("make-decoys").querySelector("small")!.innerHTML = `2 empty envelopes / ${secs("decoys")}<br>Bud them as decoys`;
    $("make-suppressor").querySelector("small")!.innerHTML = `−14 alarm / ${secs("suppressor")}<br>Buy time, delay offspring`;
    for (const p of ["virions", "decoys", "suppressor"] as const) {
      $(`make-${p}`).setAttribute("aria-pressed", String(c.product === p));
    }
    $("stop-order").hidden = !c.standing;
    ($("release") as HTMLButtonElement).disabled = c.virions < 3;
    const terminal = w.status !== "running";
    $("banner").classList.toggle("hidden", !terminal);
    $("banner").classList.toggle("win", w.status === "won");
    $("banner").classList.toggle("lose", w.status === "lost");
    $("banner-title").textContent = w.status === "won" ? "a lineage begins" : "cleared";
    $("banner-text").textContent = w.status === "won"
      ? `${w.escaped} offspring escaped. You completed this first-act slice.` : w.lostReason;
    $("seed").textContent = `${families[w.family].name.toUpperCase()} · HOST ${w.seed}`;
    // The host’s condition: a card at the start of each stage, then a small label.
    const condition = cell ? w.interior?.condition.name ?? "" : w.env.condition;
    $("condition").textContent = condition;
    $("condition-card-text").textContent = condition;
    const fresh = sinceStage < 3.5 && !(cell && c.docked);
    $("condition-card").classList.toggle("hidden", !fresh || w.status !== "running");
  } };
}
