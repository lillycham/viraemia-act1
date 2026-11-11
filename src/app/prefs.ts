// What the player chose last time, kept in browser storage when it allows.

import type { Control } from "../sim/spread";
import type { Family } from "../sim/types";

const read = (key: string): string | null => {
  try { return localStorage.getItem(key); } catch { return null; }
};
const write = (key: string, value: string): void => {
  try { localStorage.setItem(key, value); } catch { /* storage is optional */ }
};

/** The family picked on an earlier visit, or null on the first. */
export function savedFamily(): Family | null {
  const f = read("viraemia.family");
  return f === "rna" || f === "dna" ? f : null;
}
export const saveFamily = (f: Family): void => write("viraemia.family", f);

/** How act 2 is steered: pulls unless the player chose RTS. */
export const savedControl = (): Control => (read("viraemia.control") === "rts" ? "rts" : "pull");
export const saveControl = (c: Control): void => write("viraemia.control", c);
