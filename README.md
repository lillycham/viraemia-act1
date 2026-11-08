# viraemia — act 1, entry

A browser prototype of the first act from
`ideas/Virus roguelike — from one virion to a whole body.md`: a handful of
virions at a point of entry, a route you draw by hand, and an epithelium that
is not on your side.

Five virions in the airway lumen. Drag from the swarm to draw a route; they
crawl it at 66 px/s. Get **three** of them through a cell membrane whose
receptor fits yours. The cilia push you towards the throat, macrophages eat
anything they touch, and after seventy seconds the innate response brings
another one.

- **Drag** anywhere to draw a route. It is editable at any time; the route
  starts at the swarm, so you always steer from where they are.
- **R** starts another host (a new seed).
- Cyan studs and the faint columns above them mark cells your spike fits.
  Purple studs do not fit; a taken cell has no studs.

The look ports the h-raylib metaball shader to WebGL2: a pure simulation on the
CPU, the per-pixel field on the GPU.

## Run it

```sh
nix develop
./dev.sh          # http://localhost:8123, rebuilds on change
```

```sh
./check.sh        # typecheck + one bundle
./balance.sh 200  # headless policy sweep over 200 seeds
```

## Layout

```
src/sim/          pure simulation, no DOM
  types.ts        World, Env and entities; every tunable is in Env
  world.ts        initialWorld(seed)
  step.ts         stepWorld(dt, world) -> World
  path.ts         the drawn route: arc length, projection
  rng.ts          deterministic mulberry32
src/render/       reads the world only
  tissue.ts       lumen, epithelium, cilia, receptors, route, feedback
  gl.ts           metaball shader (particles)
  hud.ts          DOM HUD
  palette.ts
src/main.ts       resize, pointer input, fixed timestep
src/balance.ts    headless policies
```

`stepWorld` is pure and takes all of its numbers from `Env`, so a balance run
is one seed and one `Env`. Input only calls `setRoute`; the renderer only reads.
