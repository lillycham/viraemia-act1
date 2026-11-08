// DOM HUD: numbers, bars and the end-of-run banner. Kept out of the canvas so
// the text stays crisp and does not cost a draw call.

import type { World } from "../sim/types";

export interface Hud {
  update(world: World): void;
}

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing element #${id}`);
  return el as T;
};

export function createHud(): Hud {
  const virions = $("virions");
  const entries = $("entries");
  const innate = $("innate");
  const clock = $("clock");
  const hint = $("hint");
  const banner = $("banner");
  const title = $("banner-title");
  const text = $("banner-text");

  let lastStatus = "";

  return {
    update(world: World): void {
      const alive = world.virions.filter((v) => v.alive).length;
      const vText = String(alive);
      if (virions.textContent !== vText) virions.textContent = vText;

      const eText = `${world.entries} / ${world.env.entriesToWin}`;
      if (entries.textContent !== eText) entries.textContent = eText;

      const inn = Math.min(1, world.time / world.env.escalationAt);
      innate.style.width = `${(inn * 100).toFixed(1)}%`;

      const rest = Math.max(0, 1 - world.time / world.env.timeLimit);
      clock.style.width = `${(rest * 100).toFixed(1)}%`;

      if (world.started) {
        hint.textContent = "drag again to redirect · r to restart";
        hint.classList.add("faded");
      } else {
        hint.textContent = "drag from the swarm to draw a route · the host waits";
        hint.classList.remove("faded");
      }

      if (world.status !== lastStatus) {
        lastStatus = world.status;
        if (world.status === "running") {
          banner.classList.add("hidden");
          banner.classList.remove("win", "lose");
        } else {
          const win = world.status === "won";
          banner.classList.remove("hidden");
          banner.classList.toggle("win", win);
          banner.classList.toggle("lose", !win);
          title.textContent = win ? "you're in" : "cleared";
          text.textContent = win
            ? "three cells taken. the eclipse phase starts.  [r] another host"
            : `${world.lostReason}.  [r] another host`;
        }
      }
    },
  };
}
