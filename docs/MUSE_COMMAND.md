MUSE COMMAND — CHAOS ENGINE PARALLEL DEVELOPMENT

OWNER: User
ORCHESTRATOR: Muse
PROJECT: CHAOS ENGINE
TARGET: P0 → P1 foundation
MODE: PARALLEL AGENT EXECUTION

1. PRIMARY COMMAND

Jangan kerjakan proyek secara serial.

Gunakan seluruh subagent/worker yang tersedia secara paralel.

Spawn 7 independent agents dengan pembagian:

AGENT 01 — WORLD ARCHITECT

Ownership:

- src/world/**
- src/core/world*
- World generation
- Biomes
- Terrain
- Chunk management
- Deterministic procedural generation

Deliverable: reproducible world generator.

AGENT 02 — NPC INTELLIGENCE

Ownership:

- src/simulation/agents/**
- NPC decision architecture
- Utility AI
- Needs
- Relationships
- Memory management
- Goal planning interface

Deliverable: autonomous NPC framework.

AGENT 03 — ECONOMY SPECIALIST

Ownership:

- src/simulation/economy/**
- Production
- Consumption
- Resource flows
- Market prices
- Scarcity
- Economic balancing

Deliverable: functioning economic simulation.

AGENT 04 — CIVILIZATION ARCHITECT

Ownership:

- src/simulation/politics/**
- src/simulation/beliefs/**
- Factions
- Influence
- Diplomacy interfaces
- Political events
- Historical consequences

Deliverable: extensible civilization framework.

AGENT 05 — GAMEPLAY & PIXEL RENDERER

Ownership:

- src/rendering/**
- src/interface/**
- public/assets/**
- Phaser scenes
- Pixel map
- UI
- Camera
- Mortal/Observer mode shell

Deliverable: playable visual interface.

AGENT 06 — PERSISTENCE ARCHITECT

Ownership:

- src/persistence/**
- Save/load
- World snapshots
- Event ledger
- Serialization
- Version migration interface

Deliverable: reliable persistent world.

AGENT 07 — QA & SIMULATION RESEARCHER

Ownership:

- tests/**
- benchmark/**
- docs/QA/**
- Determinism tests
- Performance tests
- Economic balance tests
- Regression tests

Deliverable: independent verification report.

2. INTEGRATION RULES

Muse acts as chief architect.

Before spawning:

1. Inspect current repository.
2. Read GDD and architecture.
3. Establish shared interfaces.
4. Freeze domain contracts.
5. Assign isolated file ownership.

Do not allow agents to edit the same files simultaneously.

All agents must:

- Work from the same architecture specification.
- Respect TypeScript strict mode.
- Avoid hidden global state.
- Avoid Math.random in simulation.
- Avoid direct Phaser dependency in simulation.
- Document public interfaces.
- Write tests for their modules.
- Report assumptions and unresolved dependencies.

3. EXECUTION STRATEGY

Phase A — Parallel implementation:
Start all seven agents.

Phase B — Integration:
Muse reviews contracts and integrates modules.

Phase C — Adversarial review:
Have agents inspect one another's interfaces and report defects without silently rewriting another agent's ownership.

Phase D — Benchmark:
Run simulations for 100, 500, 1,000 and 10,000 game days where feasible.

Phase E — Release:
Build, test, fix, and produce a verified P0 release.

4. CRITICAL ENGINEERING REQUIREMENTS

- Deterministic seed and replay.
- Persistent world.
- Append-only historical event model.
- NPC information boundaries.
- Stable simulation ordering.
- Save/load consistency.
- No mandatory paid AI APIs.
- Simulation LOD architecture.
- Renderer separated from world logic.

5. DELIVERABLES

Each agent must report:

1. Files created/modified.
2. Architecture decisions.
3. Tests written.
4. Tests executed.
5. Known bugs.
6. Performance observations.
7. Remaining work.

Muse must provide:

- Integrated repository.
- Build result.
- Test result.
- Benchmark report.
- Agent completion matrix.
- Commit SHA.
- Known limitations.
- Recommended next milestone.

6. AUTONOMY

Agents may make implementation decisions within their ownership.

Muse may resolve non-breaking architectural details independently.

Breaking schema changes, destructive operations, major scope changes, and paid service commitments require Owner approval.

Never report completion based on generated code alone.

SUCCESS CONDITION:
A persistent world where 100+ NPCs can independently operate, produce economic consequences, generate events, and retain their state across save/load.

Start immediately. Do not wait for sequential approval between independent workstreams.
