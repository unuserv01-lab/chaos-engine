# Architecture

## Dependency direction
Presentation -> Application/Orchestrator -> Domain systems -> World state.
Domain systems must not import Phaser or DOM APIs.

## Module contracts
- WorldGenerator.create(seed): WorldState
- SimulationEngine.stepDay(): void
- AgentSystem.simulate(world, rng, emit): void
- EconomySystem.simulate(world, emit): void
- EventBus.on(type, listener): unsubscribe
- Persistence.save(world): void
- Persistence.load(): WorldState | null
- Renderer receives WorldState and renders a read-only projection.

## Determinism
All random values must come from SeededRandom. Do not call Math.random inside simulation modules. Simulation ordering must be stable and explicit.

## Persistence
P0 uses browser localStorage as a temporary adapter. The persistence interface is deliberately replaceable by SQLite/IndexedDB later. Event history is append-only at the domain level; P0 bounds memory with a temporary cap pending archive/snapshot implementation.

## Performance
P0 targets 100 NPCs. Later scale through simulation LOD: detailed nearby agents, aggregate distant populations, stable deterministic schedules.
