# Viraemia — a lineage begins

A short browser game about one infection cycle. Guide a virion into a cell,
establish an RNA factory, and escort at least three offspring to the exit.
The simulation uses abstract biology. This slice does not include the tissue
strategy, body map, mutations, or lineage progression from the larger game idea.

## Play

```sh
nix develop
./dev.sh              # http://localhost:8123
```

Use `PORT=8124 ./dev.sh` if another preview uses the default port.

1. Draw a route to a cyan receptor. One successful entry opens the cell stage.
2. Guide the exposed genome to the ER. Amber vesicles damage the genome on contact.
3. Choose factory output. Replication makes offspring. Decoys distract patrols during escape.
   Suppression reduces alarm, but consumes production time. The host response grows stronger with time.
4. Release the brood before alarm reaches 100%. Guide three real offspring to the green exit.

Draw with the mouse or a touch gesture. Time pauses during the stroke.
Release to commit the route. A click also sets a destination.
Press Escape to cancel a stroke. Routes remain editable after commitment.

- **Space** or **Pause** pauses the game.
- **R** retries the same host and seed.
- **Shift+R** starts a new host.
- The **Retry host** and **New host** buttons provide the same controls.
- The game pauses when its tab becomes hidden.

Factory production starts with replication. A change of product discards partial work.
The brood can hold 24 offspring and 12 decoys. Release needs at least three offspring.
Decoys cannot satisfy the escape goal. Release ends factory access.
Alarm makes escape patrols faster. Release at 65% alarm or more adds a third patrol.

## Checks

```sh
./check.sh            # typecheck, bundle, simulation regression checks
./balance.sh 12       # short full-cycle policy sweep
```

The policies use the same route and production functions as player input.
They test reachability and termination. Their win rates do not measure player experience.

## Structure

- `src/sim/step.ts`: pure entry and escape simulation.
- `src/sim/colony.ts`: pure intracellular movement, production, and phase transitions.
- `src/sim/check.ts`: regression checks for conservation, failure, determinism, and state isolation.
- `src/render/tissue.ts`: tissue, particles, receptors, and patrols.
- `src/render/colony.ts`: cell interior, factory, hazards, and exit marker.
- `src/render/gl.ts`: WebGL particle glow.
- `src/render/hud.ts`: objectives, production controls, and result text.
- `src/main.ts`: input and fixed-step loop.

Entry and escape parameters live in `defaultEnv`. Intracellular parameters currently
live in `colony.ts`. The renderer reads state; it does not advance the simulation.

## Prototype limits

The cell route uses one RNA-factory layout with seed-dependent hazard phases.
The escape scene is an abstract transmission challenge. There is no endocytosis stage,
family selection, sound, or saved progression. The factory and escape need player balance tests.

## Scale and navigation

The camera follows the particles at close range. Most of a cell extends beyond the view.
A direction marker identifies a matching receptor, the ER, or the escape point.
Draw short routes as new terrain enters the view. The camera stops during each stroke.

The cell interior covers 2560 × 1440 world units. The nuclear envelope blocks movement;
route around its upper edge to reach the ER. Background filaments, ribosomes, large mitochondria,
and membrane folds provide distinct scales. The camera widens as the factory produces offspring.
A brief transition connects entry to the interior. This remains an abstract cell layout, not a physical scale model.
