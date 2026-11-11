// Act 2: establishment. The same tissue, seen as a front. Every infected cell
// is a factory with a stream: a drawn route its virions follow, out of the
// cell and on to the next. Interferon spreads from cell to cell and turns
// healthy cells antiviral. Reach the blood before the front closes.
//
// How the wave behaves is a property of the run, not a fixed rule: an RNA
// virus races a fast wave that never fades; a DNA virus holds out against a
// slow one that fades, and can take back what it lost.

export * from "./spread/model";
export * from "./spread/ground";
export * from "./spread/start";
export * from "./spread/orders";
export * from "./spread/interferon";
export * from "./spread/step";
