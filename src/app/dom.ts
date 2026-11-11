// The page: the elements the app talks to, looked up once.

export const $ = (id: string): HTMLElement => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`the page has no #${id}`);
  return el;
};

export const stage = $("stage") as HTMLDivElement;
export const canvas = $("tissue") as HTMLCanvasElement;
const ctx2d = canvas.getContext("2d");
if (!ctx2d) throw new Error("canvas 2d is not available");
export const ctx: CanvasRenderingContext2D = ctx2d;

/** The family picker. While it shows, the host waits. */
export const familyPick = $("family-pick");
