# P0 Acceptance Criteria

## World generation
- [ ] Seed generates a 64x64 world.
- [ ] Exactly 100 NPCs, 2 villages, and 3 factions exist at start.
- [ ] Every NPC has a valid village, faction, profession, needs, and inventory.
- [ ] Same seed generates identical initial state.

## Simulation
- [ ] One simulation step advances exactly one game day.
- [ ] NPC hunger and thirst increase according to rules.
- [ ] NPCs consume available food/water.
- [ ] Professions produce their configured resources.
- [ ] Village food demand is applied once per day.
- [ ] Starvation/dehydration can reduce health and eventually cause death.
- [ ] Consequential events are recorded with day and actor/location references.
- [ ] Same seed + same number of steps produces identical state.

## Persistence
- [ ] Save serializes the complete P0 world state.
- [ ] Load restores day, population, resources, and event history.
- [ ] Invalid or incompatible save data is rejected safely.

## Presentation
- [ ] Pixel map renders villages and living NPCs.
- [ ] Day, population, resources, and event count are visible.
- [ ] User can advance one day and change simulation speed.
- [ ] User can save, load, and start a new seeded world.

## Quality gates
- [ ] `npm run build` succeeds.
- [ ] `npm test` succeeds.
- [ ] No simulation module imports Phaser or browser APIs.
- [ ] No simulation module uses Math.random.
