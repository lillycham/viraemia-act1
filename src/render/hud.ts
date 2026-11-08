import type { World } from "../sim/types";
import { productionSeconds, escapeGoal } from "../sim/colony";
import { compass, targetCell } from "./camera";
import { swarmCentre } from "../sim/step";

export interface Hud { update(world: World, paused: boolean, drawing: boolean): void; }
const $ = (id: string): HTMLElement => document.getElementById(id)!;

export function createHud(): Hud {
  return { update(w, paused, drawing): void {
    const c = w.colony;
    const cell = w.phase === "cell";
    $("phase").textContent = w.phase === "entry" ? "01 / ENTRY" : cell ? "02 / ECLIPSE" : "03 / RELEASE";
    const cell0 = w.phase === "entry" ? targetCell(w) : undefined;
    $("objective").textContent = w.phase === "entry"
      ? cell0 ? `A cell with your receptor lies ${compass(swarmCentre(w), cell0.c)}. Bind to one of its receptors.` : "Bind to a receptor."
      : cell ? c.docked ? "Build your brood. Release before the host shuts you down." : "Slip through the ER to a factory site on the rough ER by the nucleus. Sensors that see your genome raise the alarm."
      : `Bud out and lead ${escapeGoal} offspring back to the airway ${compass(swarmCentre(w), w.map.exit)}.`;
    $("virions").textContent = String(cell ? c.virions : w.virions.filter(v => v.alive && !v.decoy).length);
    $("entries-label").textContent = cell ? "integrity" : w.phase === "escape" ? "escaped" : "entered";
    $("entries").textContent = cell ? `${Math.ceil(c.integrity)}%` : w.phase === "escape" ? `${w.escaped} / 3` : `${w.entries} / 1`;
    $("innate").style.width = `${cell ? c.alarm : Math.min(100, w.time / w.env.escalationAt * 100)}%`;
    $("alarm-label").textContent = cell ? `alarm ${Math.floor(c.alarm)}%` : "innate response";
    $("clock").style.width = `${cell ? 100 - c.alarm : Math.max(0, 100 - w.time / w.env.timeLimit * 100)}%`;
    $("hint").textContent = drawing ? "PLANNING · release to commit · Esc cancels" : paused ? "PAUSED · Space to resume"
      : cell && c.docked ? "Production continues until release · switching discards partial work"
      : "Drag a route through the gaps · scroll to zoom · time pauses while drawing · Space pauses · R retries";
    $("pause").textContent = paused ? "Resume" : "Pause";
    $("factory").hidden = !cell || !c.docked || w.status !== "running";
    $("stock").textContent = `${c.virions} offspring · ${c.decoys} decoys · ${c.alarm >= 65 ? "3 escape patrols" : "2 escape patrols"}`;
    $("production").style.width = `${Math.min(100, c.progress / productionSeconds[c.product] * 100)}%`;
    for (const p of ["virions", "decoys", "suppressor"] as const) {
      $(`make-${p}`).setAttribute("aria-pressed", String(c.product === p));
    }
    ($("release") as HTMLButtonElement).disabled = c.virions < 3;
    const terminal = w.status !== "running";
    $("banner").classList.toggle("hidden", !terminal);
    $("banner").classList.toggle("win", w.status === "won");
    $("banner").classList.toggle("lose", w.status === "lost");
    $("banner-title").textContent = w.status === "won" ? "a lineage begins" : "cleared";
    $("banner-text").textContent = w.status === "won"
      ? `${w.escaped} offspring escaped. You completed this first-act slice.` : w.lostReason;
    $("seed").textContent = `HOST ${w.seed}`;
  } };
}
