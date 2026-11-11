// The tissue at virion scale: whole cells packed together, with the
// extracellular space between them as a maze of channels. A cell is a
// star-shaped blob (a radius for each of N angles around its centre), cut from
// a jittered Voronoi diagram and rounded, so the gaps always connect.
//
// Everything here is pure and seeded. The renderer reads the same shapes.

export * from "./tissue/shape";
export * from "./tissue/gates";
export * from "./tissue/nav";
export * from "./tissue/generate";
