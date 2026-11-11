// Serve the prototype and rebuild the bundle on change: pnpm dev
import { context } from "esbuild";

const bundle = await context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  format: "esm",
  target: "es2022",
  sourcemap: true,
  outfile: "public/main.js",
  logLevel: "info",
});
await bundle.watch();
await import("./server.mjs");
