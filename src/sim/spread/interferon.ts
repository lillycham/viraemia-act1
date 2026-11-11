// Interferon: the warning that passes from cell to cell and turns healthy
// cells antiviral.

import type { Family, World } from "../types";
import { warningOf } from "../pace";
import { type SpreadCell, type Wave, type Spread, spreadRules } from "./model";

/**
 * Interferon each cell gains per second, as things stand. Infected cells
 * signal their neighbours; antiviral cells pass it on. Cells making
 * suppressor stay quiet and soak it up around them.
 */
export function interferonRates(
  cells: readonly SpreadCell[], neighbours: Spread["neighbours"], wave: Wave, fam: Family,
): number[] {
  const incoming = cells.map(() => 0);
  const relays = cells.map(() => 0);
  const soak = cells.map(() => 0);
  cells.forEach((c, i) => {
    // A factory warns its neighbours as hard as it works.
    // A suppressor factory gives no warning once it has cooled.
    const out = c.state !== "infected" ? 0 : wave.emit * warningOf(c, fam);
    for (const n of neighbours[i]) {
      incoming[n] += out;
      if (c.state === "antiviral") relays[n] += 1;
      if (c.state === "infected" && c.product === "suppressor") soak[n] += spreadRules.suppress;
    }
    if (c.state === "infected" && c.product === "suppressor") soak[i] += spreadRules.suppress;
  });
  return cells.map((_, i) => incoming[i] + wave.relay * Math.min(2, relays[i]) - soak[i] - wave.fade);
}

/**
 * Seconds until each cell turns antiviral if nothing changes: Infinity for a
 * cell that is not healthy, or is not gaining. A straight-line forecast, so
 * it is right for the next few seconds and a guide beyond that.
 */
export function interferonForecast(w: World): number[] {
  const sp = w.spread;
  if (!sp) return [];
  const boost = 1 + sp.inflammation / 100;
  const wave = { ...sp.wave, emit: sp.wave.emit * boost, relay: sp.wave.relay * boost };
  const rates = interferonRates(sp.cells, sp.neighbours, wave, w.family);
  return sp.cells.map((c, i) => c.state === "healthy" && rates[i] > 0 ? Math.max(0, 1 - c.ifn) / rates[i] : Infinity);
}
