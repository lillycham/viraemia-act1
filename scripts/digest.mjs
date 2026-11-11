// Print the behaviour digests of the headless runs: pnpm digest [seeds]
// Run it before and after a refactor. The same lines mean the same behaviour.
import { execFileSync } from "node:child_process";

const seeds = process.argv[2] ?? "6";
for (const family of ["rna", "dna"]) {
  for (const style of ["loud", "quiet", "pull"]) {
    const out = execFileSync("node", ["dist/balance.mjs", seeds, family, "-", style], { encoding: "utf8" });
    const digests = out.split("\n").filter((l) => l.includes("digest")).map((l) => l.trim());
    console.log(`${family} ${style}: ${digests.join("  ")}`);
  }
}
