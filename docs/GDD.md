# CHAOS ENGINE — Game Design Document v1.0

## High concept
A persistent procedural civilization simulator in which autonomous inhabitants generate their own economy, politics, relationships, conflicts, and history. The player is not the center of the world.

## Locked decisions
- Player role: Hybrid Mortal / Observer.
- Combat: Hybrid real-time action with tactical pause.
- World: Persistent; player death does not reset the world.
- Art: Dark fantasy pixel art.
- Initial engine: Phaser 3 + TypeScript + Vite.
- Simulation: deterministic, seed-driven, renderer-independent.
- Initial world: 64x64 tiles, 100 NPCs, 2 villages, 3 factions.
- Initial resources: food, wood, stone, iron, water, gold, tools, medicine.

## Player modes
### Mortal
A controllable inhabitant with location, needs, inventory, health, reputation, and relationships. Death ends the current character, not the world.

### Observer
A world-level view for inspection and bounded interventions. Every intervention must be represented as a world event and have simulation consequences.

## Core systems
1. World generation
2. NPC needs and jobs
3. Economy and resource flows
4. Relationships and memory
5. Factions and politics
6. Conflict and combat
7. Ecology and seasons
8. Beliefs and culture
9. Technology and evolution
10. History and event propagation
11. Observer adaptation

## P0 scope
- Deterministic 64x64 starting map.
- 100 generated NPCs, 2 villages, 3 factions.
- Six professions and eight resources.
- Daily needs and production.
- Daily economy consumption.
- Event ledger.
- Save/load.
- Basic pixel map rendering and time controls.
- Automated tests for generation, simulation progression, and determinism.

## Explicitly out of scope for P0
Combat, AI-generated dialogue, full pathfinding, migration, birth/death lifecycle beyond basic needs failure, politics, religion, advanced ecology, multiplayer, cloud saves, SQLite migration.

## Design principles
- Simulation rules, not random spectacle, create chaos.
- NPCs may only act on information they possess.
- Renderer never owns simulation state.
- Every consequential action emits an event.
- Same seed and same action sequence should reproduce the same world.
- Player death never deletes the world.
