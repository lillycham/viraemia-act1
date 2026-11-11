# Viraemia — a lineage begins

A short browser game about the first two acts of an infection. Guide a virion
into a cell, establish a factory, then spread through the tissue until enough
virions reach the blood. The simulation uses abstract biology. This slice does
not include the body map (act 3), mutations, or lineage progression from the
larger game idea.

## Play

```sh
nix develop
pnpm install          # once
pnpm dev              # http://localhost:8123
```

Use `PORT=8124 pnpm dev` if another preview uses the default port.
`nix develop` gives Node and pnpm. pnpm installs esbuild and TypeScript.

1. Draw a route through the gaps between cells to a blue permissive cell. Bind to one of its Y-shaped receptors.
2. Ride the microtubules in your capsid to a gap in the ER, marked in cyan. Uncoat (U) and guide the bare genome through.
   Lime sensors raise the alarm when they see the genome, and damage it when they catch it.
3. Lay two lines from the factory: one to the budding site for genome copies, one through the Golgi for envelopes.
   A genome and a mature envelope bud together as one offspring. Spare envelopes bud as decoys.
   Suppression reduces alarm, but consumes production time. **Lie low** works at a third of the pace and makes much less alarm.
4. Release the brood before alarm reaches 100%. The brood buds from your host cell into the tissue, and act 2 starts.
5. In act 2, draw streams from your factories to blue cells to take them. Each cell you take becomes a factory. Stream 40 virions into the blood.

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
pnpm check            # typecheck, bundle, simulation regression checks
pnpm balance 12       # short full-cycle policy sweep
pnpm digest           # behaviour digests, to compare before and after a refactor
```

The policies use the same route and production functions as player input.
They test reachability and termination. Their win rates do not measure player experience.

Each sweep prints a digest: a hash of what every run did. The simulation is deterministic,
so the same digests before and after a change mean the same behaviour.

## Structure

The simulation is pure. `stepWorld` takes a world and returns the next one. Orders from the
player are pure functions too. The renderers only read a world, and only `src/app` knows the page.

A `World` is a union of four stages: entry, cell, tissue (act 2) and escape. Only the cell stage
has an `interior`, and only act 2 has a `spread`. A check of `phase` tells the compiler which is there.

- `src/sim/types.ts`: the world and what is in it.
- `src/sim/world.ts`: `defaultEnv`, the tissue conditions, and a fresh run.
- `src/sim/step.ts`: one step. In the tissue, it runs the parts below on a frame.
- `src/sim/virions.ts`: virions in the tissue: routes, membranes, receptors.
- `src/sim/patrols.ts`: macrophages and the neutrophil swarm.
- `src/sim/colony.ts`: the cell stage: the genome, the factory, sensors, and the way out.
- `src/sim/spread/`: act 2. `model.ts` is the state and the numbers, `start.ts` the release,
  `orders.ts` the player's orders, `interferon.ts` the wave, `step.ts` the step, and `ground.ts`
  the doors and targets. `src/sim/spread.ts` exports them all.
- `src/sim/pull.ts`: act 2 pulls and the surge.
- `src/sim/pace.ts`: the pace rule that the act 1 factory and act 2 factories share.
- `src/sim/motion.ts`, `effects.ts`, `path.ts`, `geom.ts`, `rng.ts`: shared helpers.
- `src/sim/tissue/`: the tissue map. `shape.ts` is the cells as walls, `nav.ts` the pathfinding,
  `gates.ts` the breathing junctions, and `generate.ts` the level generation.
  `src/sim/tissue.ts` exports them all.
- `src/sim/interior.ts`: the inside of the host cell: its generation, walls and pathfinding.
- `src/sim/check.ts`: regression checks for conservation, failure, determinism, and state isolation.
- `src/render/tissue/`: the tissue scene. `scene.ts` draws it back to front from `cells.ts`,
  `stains.ts`, `front.ts` (act 2) and `actors.ts` (virions and patrols).
- `src/render/colony.ts`: cell interior, factory, hazards, and exit marker.
- `src/render/camera.ts`: what the view follows, and the edge marker.
- `src/render/hud.ts`: objectives, production controls, and result text.
- `src/app/state.ts`: what the app remembers between frames.
- `src/app/input.ts`: the pointer and the keys.
- `src/app/paint.ts`: one frame on the canvas.
- `src/app/debug.ts`: the debug panel and the test hook.
- `src/main.ts`: the buttons and the fixed-step loop.

Entry and escape parameters live in `defaultEnv`. Intracellular parameters currently
live in `colony.ts`. The renderer reads state; it does not advance the simulation.

## Prototype limits

There is no endocytosis stage, sound, or saved progression. Act 2 ends the run when
virions reach the blood: there is no act 3 yet. The airway escape now waits for the end
of the run, so only the debug panel reaches it. Act 2 needs player balance tests.

## Scale and navigation

Entry and escape happen in one seeded tissue map of 3800 × 2300 world units.
A virion is about 22 units long. A cell is about 400–450 units across, so the view shows two or three cells.

## Act 1 follows act 2's rules

Act 2 was designed first around a few ideas, and act 1 now keeps the same ones, so it teaches act 2 as it is played.

- **Pressure is a cost of noise, not a clock.**
  - *Entry.* The **innate response** starts at 0 (25 in an inflamed host). Once you move, it creeps up by 0.14 a second, which takes about twelve minutes to fill. It rises by 3 a second while a patrol sees a virion, and by 10 for each virion eaten. The swarm comes at 45%. At 100% the tissue clears you. There is no time limit.
  - *Cell.* A working factory makes alarm: 0.9 a second for RNA and 0.6 for DNA. Lying low keeps act 2's share of that noise, half for RNA and a fifth for DNA. Sightings add alarm as before. The alarm settles by 0.35 a second, but never below a floor that rises 0.15 a second from docking, about eleven minutes to 100.
- **Pace is a commitment.** Lie low, wake and suppressor follow act 2's rule. A change of pace takes 6 seconds. A factory that wakes is loud at once and reaches full output slowly.
- **Consequences carry forward.**
  - 30% of the entry's innate response is the cell's first alarm.
  - Each genome copy wears the host by 1, and each envelope by 0.5. The host starts act 2 as your first factory with that much less life, and never less than a quarter. The Release button shows what is left.
  - A factory lying low at release still lies low in act 2.
- **One look.** Every stage is the same fluorescence micrograph. A colour belongs to a label, not to an object:

  | Label | Colour | What it marks |
  | --- | --- | --- |
  | structure | lavender | ER, Golgi, mitochondria, microtubules, proteasomes, every membrane |
  | dna | blue | nuclei and chromatin |
  | receptor | cyan | a way in: receptors, the membrane you crossed, factory sites, nuclear pores |
  | viral | pink | you: virions, the genome, its copies, the factory, the brood |
  | antiviral | lime | the host's sensors in the cell, and interferon in act 2 |

  Walls keep a dark body inside a lit rim, so they still read as solid.

## The cell interior

The interior is a seeded map of 4200 × 2400 world units, arranged round the nucleus:

1. **The middle:** the nucleus, wrapped in three closed layers of rough ER. The gaps of the layers line up into four ways in,
   like spokes. Each is a short, nearly straight passage. The factory sites lie inside the innermost layer, between two ways in.
2. **All round:** the open cytoplasm. Microtubule rails run from the edge of the ER out towards the membrane.
   A rail leads to the mouth of each way in that has room for one.
3. **West:** the plasma membrane where the capsid comes in. **East:** the Golgi fan and the budding site.

Anything that moves along a rail goes 2.6 times faster. A rail grows from its inner end, so the part by the ER is always there
and the far end comes and goes. The rails are the way in to the ER, and the way out from it.
Loose fragments of smooth ER and mitochondria fill the space between regions. They keep clear of the rails.

### Two jobs

1. Get the genome to a factory site. You arrive in a capsid. The capsid hides the genome from sensors, and it rides the rails
   at full speed, but off them it drifts at 0.4 times the pace of a bare genome. It is too big for the ER, and it stops at the edge.
   Uncoat (the button, or U) to go on: the bare genome threads the gaps, and sensors can see it. There is no way back.
   A proteasome that touches the capsid strips it where it stands.
   The gaps are marked in cyan. Each ER layer has one sensor (like RIG-I), which walks its channel from one way in to the next.
   So each way in is watched some of the time and none is watched all of the time. Three more sensors roam the open cytoplasm.
   The view shows a wide part of the cell on the way in, and the wheel zooms out to all of it.
   A sensor sees within 230 units with a clear line, and it never hunts beyond what it could see from its beat.
   Being seen adds alarm. A sensor that catches the genome holds it for 2.5 seconds: the genome slows, takes damage, and cannot dock.
2. Run the factory. It is an assembly line across the cell, which you set up once and then defend.
   - **Replicate** makes two genome copies and two raw envelopes every cycle. **Decoys** makes envelopes only.
   - A raw envelope must pass through the **Golgi** to mature. Only a mature envelope can bud.
   - At the budding site, a genome copy and a mature envelope bud together as one offspring.
     A spare mature envelope buds empty, as a decoy, after 6 seconds. An envelope is spare when no genome copy is left for it.
     A genome copy with no envelope waits in the open, where sensors hunt it.
   - Drag from the factory to lay a **standing line**. A line through the Golgi is the envelope line. Any other line is the genome line.
     The stroke is a guide: the game finds the gaps and corridors along it, and every line ends at the budding site.
     A short drag towards a gap is enough. Pieces made later follow their line on their own.
     The factory stage shows the whole cell. Scroll to zoom in, and use the arrows or WASD to look around.
     Draw a new line to change one. Press X or Stop order to cancel both. Drag from moving pieces to send them another way once.
   - Sensors hunt genome copies and ignore envelopes. A sensor that catches a copy is busy with it for 8 seconds, and the rest of the convoy gets by.
     So the route of the genome line decides how much of it you lose, and how much alarm it costs.
   Release the brood once three offspring have budded. Pieces still in transit are lost.
   The factory panel folds away with its Hide button or F.

Inside the factory, the double-membrane vesicles hide genome copies from sensors, as real replication organelles hide viral RNA.
Outside it, sensors hunt genome copies but ignore envelopes. Proteasomes roam blind and chew any piece they touch.
The alarm is noise, as act 2's inflammation is (see "Act 1 follows act 2's rules" below).

## Level generation

The tissue starts solid. Each cell fills its Voronoi patch, and every contact between two cells is sealed, as by a tight junction.
The generator then carves corridors (gaps of 42–72 units) along some contacts:

1. A winding route from the landing pocket to each of the three blue permissive cells. Later routes can branch off earlier ones.
2. Eight short side branches. Most of them end blind.
3. Two links between routes. A link gives a longer way round a guard.
4. Two chokepoints on each route, at about 45% and 80% of the way. A chokepoint is 30 units wide.

A repair step reopens sealed contacts if a target is not reachable. The nav grid (12-unit cells) keeps only space that connects to the pocket.
Receptors appear only where a virion can reach them. A virion binds within 20 units of a receptor tip.
The landing pocket on the left is also the airway exit for escape.

## Patrols

Macrophages guard the chokepoints. Each one walks a beat of about 340 units through its chokepoint.
A patrol sees a virion only within 270 units and with a clear line of sight. Cells block sight.
When a patrol loses sight, it searches the last known position for 4.5 seconds. Then it walks back to its beat.
Each patrol shows its sight area: green on patrol, red while it hunts, amber while it searches.
A stroke shows red where it crosses a cell. The mouse wheel or a pinch zooms the view between 0.5× and 1.5×.

## Dynamics and conditions

The camera stays close: zoom 1.5 for entry, escape and the walk in, and 1.3 in the factory. The mouse wheel zooms between 0.6× and 1.4×.

In the tissue:

- Clearings are open spaces on the ways in. Each route to a permissive cell passes through one.
- Breathing junctions are shortcuts between corridors. A membrane plug opens each one for 45% of its cycle, which lasts 8–13 seconds. A shut plug blocks movement and sight.
- A neutrophil swarm (yellow-green) arrives when the innate response reaches 45% (40% in an inflamed host). It goes to the last place where a macrophage saw a virion.

In the cell:

- Microtubule rails grow, hold, collapse and regrow on their own cycles. A dashed ghost shows the full length of each rail.
- Vesicles ride the rails in both directions. They block sensor sight and push pieces aside.

Each host rolls a condition for the tissue and another for the cell. A card announces the condition at the start of each stage.

- Tissue conditions: Ordinary, Inflamed, Dense, Leaky and Open.
- Cell conditions: Ordinary, Busy cytoskeleton, Stressed and Quiet.

## Virus families

You pick a family before the first host. The **Family** button changes it, and the choice is kept in browser storage. The debug panel can switch it too.

- **Positive-sense RNA virus.** The genome docks at a factory site on the rough ER beside a solid nucleus. RIG-I sensors hunt genome copies anywhere outside the factory's vesicles.
- **DNA virus.** The nucleus is open. Its envelope is a wall with four pores. The genome docks once it is inside the nucleus. Sensors and proteasomes cannot enter the nucleus, so pieces in it are safe. Each piece must leave through a pore. cGAS sensors see 40 units further than RIG-I. The factory is 1.3 times slower, and the alarm rises more slowly.

The numbers are in `families` in `src/sim/colony.ts`. `pnpm balance 60 dna` runs the bots as a DNA virus.

## Act 2: establishment

Release starts act 2 on the same tissue map, seen from further back. The host cell is
the first factory, and the brood waits outside it.

- **Factories.** An infected cell makes one virion every 2.4 seconds (times the family's
  factory speed). A cell has a life budget (40% more for a DNA virus). Time drains it
  slowly, and every virion made spends a chunk, so a factory worked hard dies sooner.
  Interferon inside a cell slows its factory by up to half. Click a factory to open its panel.
  It can make virions, decoys, or suppressor, and it can **lie low**: a third of the pace,
  much less noise, and a long life. Lying low hides a DNA factory better than an RNA one,
  because RNA replication is noisy.
- **Streams.** Drag from a factory and release on a cell (or the blood) to set its stream.
  New virions follow it. They find the corridors themselves; the stroke only says which
  way round to go. A virion on a stream goes into the cell the stream was drawn to as soon
  as it touches it. The stream then stops, and new virions wait at the factory.
  X stops the selected factory's stream.
- **Picking virions.** Drag a box on open ground to pick virions, as in an RTS. Click or
  right-click a destination to send them; drag from the picked group to guide them a
  particular way. Esc clears the pick.
- **Reach.** A blue cell carries the receptor and opens onto a corridor. A cell sealed in
  by its neighbours shows grey: nothing can reach it.
- **Interferon.** Each factory warns the cells near it. At full warning, a cell turns
  antiviral (yellow-green) and cannot be taken. The run picks how the wave behaves:
  - *Racing wave* (RNA): antiviral cells pass the warning on, and it never fades. Take cells ahead of it.
  - *Siege* (DNA): the warning fades, so the wave stays near your factories. Antiviral
    cells can turn healthy again. Suppressor clears interferon near its factory.
  - An inflamed host speeds up either wave by 30%.
- **Inflammation.** Each factory, and each 10 free virions, raises the host's inflammation;
  it settles back slowly. One factory and its brood stay unnoticed. Every 20% recruits a
  macrophage (up to 8), which arrives out of sight and roams where your virions are
  thickest. Inflammation also turns up interferon: at 100% the wave runs twice as fast.
  A wide, idle stockpile is what a host notices first.
- **The blood.** The capillary is in open tissue, far from the host cell and clear of the
  airway. Stream 40 real virions into it to win. Patrols guard the way to it.
- **Pressure is a cost of noise, not a clock.** Antibodies build with inflammation. They take
  12 minutes in a host that has noticed nothing, and 2.5 minutes at full inflammation.
  The act is lost when no factory and no virion is left. In act 2 the
  neutrophil swarm comes at 30% inflammation, not at a set time. A virion that stands still
  for 30 seconds decays. Both a fast, loud run and a slow, quiet one can win.
- **Carried over from act 1.** The brood size, the decoys, the factory's product, and the
  alarm. A loud first act primes the host cell's neighbours with interferon. An alarm of 65% or more adds a third patrol.

### Two ways to steer act 2

The **Controls** button switches between them. The choice is kept in browser storage.

- **Pulls** (the default). There are no orders. Virions wander the corridors, and any virion
  that touches a blue cell goes in. Click to place a pull: virions within 1400 units along the
  corridors drift towards it, faster the closer they are. Up to three pulls are active, and each
  fades after 30 seconds. Click a pull to take it away, and click a factory to switch it between lying low and full work. With the pointer over a factory, Z makes
  virions and X makes suppressor. There is no factory panel in pull mode.
  A change of pace takes 6 seconds. A factory that wakes is loud at once and reaches full output slowly.
  A factory that goes quiet stops its output at once and stays loud while it cools.
  Act 2 factories do not make decoys. Pause hides the tissue and takes no orders.
- **Antibodies are a phase, not an end.** When the antibody bar fills, antibodies drift through every
  corridor. A virion in the open is coated and neutralised in 6 seconds. A virion that enters a cell is safe.
  The act is then lost only by attrition: no factory and no virion left.
- **Contact spread.** With the pointer over a factory, C makes it spread by contact. Its work goes straight
  into a touching cell that you can take, with nothing in the open. It costs three virions for each cell,
  and it aims at the touching cell nearest the blood. Two cells touch only where no corridor lies between them.
  A cell taken this way starts by releasing virions, so each step is your decision.
  After antibodies arrive, creep by contact towards the capillary and release from close range.
  A pull that gathers a crowd raises inflammation. Free virions decay after 45 seconds.
  **Surge to the blood** (the button, or B): for 20 seconds the blood draws every free virion,
  at any distance, along the corridors. Inflammation climbs fast while it runs, and the next
  surge must wait a minute. The blood is usually further away than a pull reaches, so the
  surge is how a run ends: build up quietly, then commit.
- **RTS.** Box-select, click to send, and factory streams, as described above.

Use the arrow keys or WASD to look around, C to centre on the front, and the wheel to zoom.
The numbers are in `spreadRules` and `waves` in `src/sim/spread/model.ts`.
`pnpm balance 16 rna trace` prints the bot's act 2 state every 20 seconds.
`pnpm balance 16 dna - quiet` plays act 2 the quiet way: every factory lies low but the one feeding the blood.
`pnpm balance 16 dna - pull` plays act 2 with pulls only.
