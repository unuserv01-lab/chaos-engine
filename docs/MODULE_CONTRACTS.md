# Module Contracts

All simulation modules follow the `WorldSystem` contract in `src/simulation/contracts.ts`.

## WorldGenerator
- Input: numeric seed and generation configuration.
- Output: complete initial `WorldState`.
- Must produce identical initial state for identical seed/configuration.

## AgentSystem
- Input: world state, deterministic RNG, event emitter.
- Responsibility: NPC needs, work actions, inventory and agent-level outcomes.
- Must not render or access browser APIs.

## EconomySystem
- Input: world state and event emitter.
- Responsibility: resource production/consumption accounting, stock constraints, shortage/surplus signals.
- Must not make NPC dialogue or visual decisions.

## PoliticsSystem (future)
- Responsibility: faction influence, legitimacy, laws, alliances, succession and rebellion triggers.
- Reads events and world facts; emits political events. No direct UI dependency.

## ConflictSystem (future)
- Responsibility: hostility, combat resolution, injuries, morale and territorial conflict.
- Mortal and Observer commands enter through validated `WorldCommand` objects.

## HistorySystem (future)
- Responsibility: append-only event archive, summaries, rumor propagation and imperfect historical records.
- NPC knowledge must be derived from witnessed events, communication or documented sources.

## ObserverSystem (future)
- Responsibility: inspect world projections and validate bounded interventions.
- Must never silently mutate domain state; accepted interventions become events.

## PersistenceAdapter
- Contract: `save(WorldState): Promise<void>` and `load(): Promise<WorldState | null>` in the production abstraction.
- P0 uses synchronous localStorage as a temporary browser adapter. SQLite/IndexedDB is a later adapter, not a simulation dependency.

## Renderer
- Receives read-only world projections.
- Cannot change NPC needs, inventory, faction state or world time.
