// The tissue at virion scale: a dark, grainy extracellular space and whole
// cells around it, each with its nucleus, ER, Golgi and mitochondria. Plain
// cells are grey walls; permissive cells glow blue and wear your receptor.
// Shapes come from the simulation; organelles are decoration, seeded per cell.

export { channel, type View } from "./tissue/base";
export { drawSightArea } from "./tissue/actors";
export { drawScene, drawVignette, grainPattern } from "./tissue/scene";
