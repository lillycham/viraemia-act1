// The look: fluorescence microscopy. Black field, DAPI nuclei, cyan labels.

export const rgb = (r: number, g: number, b: number): [number, number, number] => [
  r / 255,
  g / 255,
  b / 255,
];

export const colours = {
  mint: rgb(96, 245, 210),
  mintHot: rgb(205, 255, 240),
  mintDim: "rgba(96, 245, 210, 0.35)",
  amber: rgb(255, 170, 70),
  nucleus: "#5f8cff",
  nucleusCore: "#b9ccff",
  cellFillTop: "#0a1f2d",
  cellFillBottom: "#06131e",
  cellStroke: "#163a4d",
  receptorOther: "rgba(154, 118, 205, 0.55)",
  good: "#7dffd2",
  bad: "#ff7a7a",
  info: "#c8d8e2",
};

/** rgba() for a packed 0xrrggbb colour. */
export function rgba(hex: number, a: number): string {
  const r = (hex >> 16) & 255;
  const g = (hex >> 8) & 255;
  const b = hex & 255;
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}
