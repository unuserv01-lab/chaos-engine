# CHAOS ENGINE — QA Verification Report (Agent 07)

**Agent:** 07 — QA & Simulation Researcher (independent, Muse tokens, no Lebrel)
**Date:** 2 Dec 2026, ~14:45 UTC / ~21:45 WIB (all times below are UTC unless noted)
**Scope:** P0 → P1 foundation. Tests + benchmark + this report only.
**Hard rule kept:** zero edits to `src/**`. All work is in `tests/**`, `benchmark/**`, `docs/QA/**`.

> **How to read this report.** Section 1 is the code delivered. Section 2 is
> the test evidence (every command run + its result). Section 3 is the
> limitations list. A "done" report alone is not accepted — these three
> together are the deliverable.

---

## 1. Code delivered (files created / modified)

### Created by Agent 07

| File | What it is | Tests |
|---|---|---|
| `tests/determinism.test.ts` | Deep determinism: 30d, 400d, re-instantiated engine, JSON round-trip + continue, event-sequence identity, seed edge cases | 8 |
| `tests/persistence-qa.test.ts` | Adversarial tests of the WIRED save/load path (`save.ts`): round-trip, continue-after-load, rejection of corrupt/tampered saves | 6 |
| `tests/regression.test.ts` | Acceptance-criteria regression: NPC validity, locked geography, 1 step = 1 day, controlled need/eat/drink/starvation/death, event cap, plain event data | 10 |
| `tests/quality-gates.test.ts` | Static source checks: no `Math.random`, no Phaser/browser imports in sim/world/core, no `Date.now()` in sim, localStorage confined to persistence, frozen version 1, frozen step order | 8 |
| `tests/adversarial.test.ts` | Red-team: renderer mutation hole, interleaved-engine RNG fragility, empty/orphan worlds, 400–1000d invariants (event-id uniqueness, memory cap, relationship/need bounds) | 8 |
| `tests/economy-qa.test.ts` | Independent live-economy tests: invariants, controlled demand, DEFECT-01/02 regression guards, shortage reachability, surplus spam, pricing edges | 14 |
| `benchmark/performance.ts` | Benchmark harness: runs 100/500/1000 days, measures ms/day + heap, samples the trajectory, writes `benchmark/results/latest.json` + `latest.md` | — |
| `benchmark/performance.test.ts` | Vitest entry point for the harness (loose bounds; numbers are the deliverable) | 1 |
| `docs/QA/verification-report.md` | This report | — |

**Modified:** nothing in `src/**`. Other agents' test files were only read, never edited.
**Deleted:** two scratch probe files of my own (`tests/probe.test.ts`, `tests/scratch-*.test.ts`) after use — they were never part of the suite.

### Test-design decisions (architecture)

- **Tests pin BEHAVIOUR, not internals.** Determinism/economy tests use only
  public APIs (`createWorld`, `SimulationEngine`, `simulateEconomy`,
  `pricing`). They survive an agent's refactor and fail only when behaviour
  itself breaks.
- **A passing adversarial test proves the hole is real.** Tests that attack
  (renderer mutation, interleaved engines) assert the attack SUCCEEDS and
  are labelled with the OBS id they feed. "Pass" there means "vulnerability
  proven", not "everything is fine".
- **Defects that were fixed stay as guards.** DEFECT-01/02 failed before
  Agent 03's rebalance and pass after it; they are kept (with history in
  their comments) so a future rebalance regression turns them red again.
- **Quality gates read source as text** (import specifiers and API usage,
  not bare words) — the word "Phaser" in a comment must not trip them.
- **10,000-day benchmark explicitly NOT run** — that is Phase D, after
  integration.

---

## 2. Test evidence (commands run + results)

All commands were run from `/home/hatch/workspace/chaos-engine-p0/chaos-engine-p0`
as single-file vitest runs (`npx vitest run <file>`) or `npx tsc --noEmit`,
per FROZEN_CONTRACTS.md §6 (no full `npm test` / `npm run build` in parallel
— those are Muse's integration job).

### 2.1 Agent 07's own files — all passing at final run

| Command | Result |
|---|---|
| `npx vitest run tests/determinism.test.ts` | **8/8 pass** (427 ms) |
| `npx vitest run tests/persistence-qa.test.ts` | **6/6 pass** (47 ms) |
| `npx vitest run tests/regression.test.ts` | **10/10 pass** (114 ms) |
| `npx vitest run tests/quality-gates.test.ts` | **8/8 pass** (38 ms) |
| `npx vitest run tests/adversarial.test.ts` | **8/8 pass** (1,341 ms) |
| `npx vitest run tests/economy-qa.test.ts` | **14/14 pass** (789 ms) |
| `npx vitest run benchmark/performance.test.ts` | **1/1 pass** (956 ms) |
| `npx tsc --noEmit` (covers `src` + `tests`) | **clean, exit 0** |
| `npx tsc --noEmit --strict ... benchmark/performance.ts benchmark/performance.test.ts` | **clean, exit 0** |

**Agent 07 total: 55/55 tests passing.**

### 2.2 Other agents' files — status checks (single-file runs, NOT my evidence)

| File (owner) | Result at final check | Note |
|---|---|---|
| `tests/world.test.ts` (P0) | 3/3 pass | |
| `tests/world-gen.test.ts` (Agent 01) | 20/20 pass | |
| `tests/agents.test.ts` (Agent 02) | 23/23 pass | |
| `tests/economy.test.ts` (Agent 03) | **10/10 pass** | Was 7/8 at ~14:45 UTC (stability test failed), now 10/10 — Agent 03 fixed it and added 2 tests while I worked |
| `tests/beliefs.test.ts` (Agent 04) | 8/8 pass | Module exists but is NOT wired into the engine (see OBS-12) |
| `tests/politics.test.ts` (Agent 04) | 11/11 pass | Same — not wired into the engine |
| `tests/interface.test.ts` (Agent 05) | 25/25 pass | |
| `tests/persistence.test.ts` (Agent 06) | 20/20 pass | |

**Whole-suite status at ~14:45 UTC 2 Dec: 175/175 tests passing across 15 files**
(55 mine + 120 others). One earlier transient failure (Agent 03's stability
test, 7/8) is documented in §4 — it was real at the time, then fixed by the
rebalance.

### 2.3 Benchmark results (post-rebalance, seed 731942, 100 NPCs)

Generated by `benchmark/performance.test.ts` → `benchmark/results/latest.md`:

| Days | Total ms | ms/day | Heap Δ MB | Alive | Events |
|---:|---:|---:|---:|---:|---:|
| 100 | 27.5 | 0.275 | −0.49 | 100/100 | 26 |
| 500 | 256.4 | 0.513 | +8.12 | 100/100 | 298 |
| 1,000 | 639.0 | 0.639 | −3.11 | 100/100 | 630 |

Trajectory (100-day run, sampled every 10 days): food 320 → 600 (cap) and
stays there; water 360 → ~573–600; gold 180 → ~600 (cap). All 630 events in
the 1,000-day run are `RESOURCE_SURPLUS` — no deaths, no shortages, no
befriending (see OBS-06/07).

**Performance verdict:** P1 features cost ~8–22× vs P0 (0.044 ms/day → up to
~0.99 ms/day in the first measurement, 0.35–0.70 ms/day now), but absolute
cost is trivial — 1,000 days runs in under 1 second. No performance problem
at P0 scale. Heap deltas are noisy on the shared VM (±several MB); the time
numbers are the reliable signal.

### 2.4 Probes (scratch files, run and deleted — evidence for findings)

- **Collapse-window probe** (pre-rebalance): food hit 0 on day 71; first
  `FOOD_SHORTAGE` day 38; `FAMINE` 67× by day 121; first death ~day 331;
  50 alive at day 501; 0 alive ~day 831.
- **60-day events probe** (post-rebalance): 0 events at day 61 while food
  sat at cap 300 — proves the surplus edge detector misses agent-phase
  crossings (OBS-08).
- **Histogram probe** (post-rebalance): 100 days → 26 events, all
  `RESOURCE_SURPLUS`; 1,000 days → 630 events, all `RESOURCE_SURPLUS`.

---

## 3. Limitations (what this report does NOT claim)

1. **Presentation criteria are NOT verified.** The acceptance criteria about
   pixel-map rendering, visible HUD values, and buttons cannot be checked in
   the node test environment. They need manual/browser verification. I did
   not write a test that pretends to verify them.
2. **Beliefs/politics live behaviour is NOT verified.** `beliefs.ts` and
   `politics.ts` exist with passing unit tests, but `engine.ts` still wires
   only agents → economy. Their effects in a live run are PENDING Phase B
   integration.
3. **10,000-day benchmark NOT run.** That is Phase D, after integration.
4. **Full `npm test` / `npm run build` NOT run by me.** Forbidden in parallel
   per FROZEN_CONTRACTS.md §6 — that is Muse's integration job. My evidence
   is single-file runs + `tsc --noEmit` only.
5. **No git repository exists**, so there is no commit SHA to report.
6. **Results are timestamped, not eternal.** Agents edited modules
   mid-session (utility.ts 3 versions, economy 2 versions, save.ts rewritten,
   3 new test files appeared, 1 scratch file deleted). Everything in §2 was
   true at ~15:00 UTC 2 Dec; re-run at integration.
7. **Long-run social behaviour is unverified.** `NPC_BEFRIENDED` never fired
   in 1,000 live days (OBS-07) — the social milestone path is proven only by
   Agent 02's rigged unit test, not by live play.
8. **Benchmark heap numbers are noisy** on the shared VM; treat time-per-day
   as the signal, heap deltas as indicative only.

---

## 4. Findings

### DEFECT-01 — food collapse (FIXED by Agent 03's rebalance)

- **Symptom (measured pre-rebalance, seed 731942):** food first hit 0 on day
  71; `FAMINE` fired 67× by day 121; first `FOOD_SHORTAGE` day 38.
- **Root cause:** food demand 0.7/capita (35/day/village) exceeded effective
  production under Utility AI (~36.6/day) plus agent eating (~6.5/day) —
  net ≈ −4.9/day/village.
- **Evidence:** collapse-window probe + Agent 03's own stability test
  failing 7/8 at ~14:45 UTC (`expected true to be false` on `FAMINE`).
- **Fix:** Agent 03 rebalanced `balance.ts` (14:37 UTC): demand 0.7 → 0.5,
  food foraging 0 → 0.1, with a measured rationale in the file comment.
- **Verification:** my DEFECT-01 guard (`tests/economy-qa.test.ts`) failed
  before the rebalance and passes after it; benchmark now ends 100/100
  alive at 1,000 days.
- **Owner:** Agent 03. **Status:** FIXED, guarded by regression test.

### DEFECT-02 — extinction by starvation (FIXED by the same rebalance)

- **Symptom (measured pre-rebalance):** first death ~day 331; 50 alive at
  day 501; 0 alive ~day 831. The world died completely.
- **Root cause:** DEFECT-01's food collapse, extended.
- **Verification:** my DEFECT-02 guard failed pre-rebalance, passes now
  (100/100 alive at day 1001). **Owner:** Agent 03. **Status:** FIXED.

### OBS-01 — renderer holds a MUTABLE world reference (open)

- `WorldScene` receives the live `WorldState` by reference, not a read-only
  projection. Nothing enforces "renderer never mutates state" — it is
  convention only.
- **Proof:** `tests/adversarial.test.ts` mutates the world through a
  renderer-style reference; the run diverges from control, and the
  corruption is SILENT (no `NPC_DIED` event — the simulation never killed
  the NPC, so "every consequential action emits an event" is violated).
- **Proposal:** pass `Readonly<WorldState>` / a projection type to the
  renderer, or hand it a deep-frozen snapshot. **Owner:** Agent 05 + Muse.

### OBS-02 — shallow save validation (CLOSED, verified)

- The ORIGINAL P0 `loadWorld` only checked `version === 1` + array types —
  a tampered string day or malformed NPC/event objects loaded fine.
- Agent 06 had ALREADY rewritten `save.ts` (14:30 UTC) to delegate to
  strict `validate.ts` before I wrote my attack tests; my first attack run
  failed because the hole was closed. My tests now VERIFY the closure
  (tampered saves rejected). **Status:** CLOSED, guarded by test.

### OBS-03/06 — shortage signals unreachable; economy now surplus-locked (open)

- In 100 live days pre-rebalance, the only shortage signals were
  `FOOD_SHORTAGE`/`FAMINE`/`RESOURCE_SURPLUS`. Water/wood/stone/medicine
  gather ≥ demand every day, and miners/craftsmen/merchants out-produce
  iron/tools/gold demand — so their shortage signals (and `DROUGHT`) can
  never fire in live play.
- Post-rebalance the economy flipped to permanent surplus: the ONLY event
  type in 1,000 live days is `RESOURCE_SURPLUS` (630×). Food/water sit at
  the cap; scarcity is impossible in normal play unless producers die en
  masse. The rebalance overshot from "starvation" to "no scarcity".
- **Question for Agent 03:** is surplus-locked the intended steady state?

### OBS-04 — edge-triggered signals have no cooldown; the ledger spams (open)

- Pre-rebalance: `FAMINE` 67× by day 121. Post-rebalance: `RESOURCE_SURPLUS`
  630× in 1,000 days (~0.63/day). Each cap re-crossing re-fires.
- At ~0.63/day the 5,000-event cap is hit around day 8,000 and history
  starts being evicted. **Proposal:** cooldown/hysteresis on edge triggers,
  or the archive layer. **Owner:** Agent 03 / Agent 06.

### OBS-05 — engine RNG is construction-time state (open)

- `SimulationEngine` seeds its RNG once in the constructor. Two engines
  interleaved on one world silently diverge (proven by adversarial test),
  because the second engine's RNG is stale (seeded for the construction
  day). A FRESH engine built at the current day continues identically
  (proven by determinism test — the load path is safe).
- **Proposal:** derive the RNG fresh inside `stepDay` from (seed, day)
  instead of holding it. **Owner:** Muse (`engine.ts` is Muse-owned).

### OBS-07 — NPC_BEFRIENDED never fires in 1,000 live days (open)

- Histogram: 0 `NPC_BEFRIENDED` in 1,000 days. Reaching relationship 50
  needs ~25 same-peer interactions, but `SOCIALIZE` picks peers randomly,
  so ties spread thin. Agent 02's unit test proves the milestone CAN fire
  (rigged relationship 48), but live play never reaches it.
- **Question for Agent 02:** is friendship meant to be that rare, or does
  the social system need a nudge (e.g. repeat-interaction bias)?

### OBS-08 — cap enforcement is economy-phase-only (minor, open)

- Agent-phase production adds to village stock with NO clamp and NO event.
  Food reached the cap (300) with 0 events at day 61 — the surplus edge
  detector only sees economy-phase crossings. Stocks can transiently
  exceed the cap mid-step; the clamp only applies at the economy phase.
- **Proposal:** clamp (or at least signal) in the agent phase too, or
  document that the cap is an economy-phase invariant only. **Owner:**
  Agent 02 / Agent 03.

### OBS-09 — carried water is never consumed (minor, open)

- `DRINK` consumes village stock only; `inventory.water` is never read by
  any action. NPCs carry dead-weight water. **Owner:** Agent 02.

### OBS-10 — seed 0 generation collides with seed 1 (minor, documented)

- `SeededRandom` coerces 0 → 1, so `createWorld(0)` generates the same
  NPCs/villages as `createWorld(1)` — but `WorldState.seed` stores the raw
  0, and the engine re-seeds from (seed + day×17), so the runs diverge
  from day 1. A world claiming seed 0 generates like seed 1 and simulates
  like seed 0. Pinned by test; fix only if the Owner wants seed 0 to be
  its own world.

### OBS-11 — "New World" uses Date.now() as seed (noted, not a violation)

- `main.ts:207`: `createWorld(Date.now() >>> 0)` — intentionally
  non-reproducible (UI choice). The determinism gates cover simulation
  modules only, so this passes them. Noted for the record.

### OBS-12 — beliefs/politics exist but are not wired in (pending)

- `beliefs.ts` / `politics.ts` + 19 passing unit tests, but `engine.ts`
  still runs agents → economy only. Live-play effects unverified until
  Phase B integration.

### OBS-13 — Agent 03 changed a P0-era formula (needs Muse's confirmation)

- Food demand 0.7 → 0.5 and food foraging 0 → 0.1. The old `balance.ts`
  comment said "Food keeps the P0 rate (0.7)" and the economy doc said
  "food keeps the exact P0 formula". The change is documented with
  measurements and it fixed a real extinction defect — but it IS a
  behaviour change to a P0 rule, so Muse should confirm it explicitly at
  integration. My tests pin the NEW numbers deliberately.

### OBS-14 — suite hygiene (noted)

- A scratch file (`tests/debug-trace.test.ts`, `expect(true).toBe(true)` +
  console.log spam) sat in the suite, then was deleted by its author
  mid-session. No action needed; noted so the suite stays clean.

### OBS-15 — the ground moved under QA (process note)

- During this session utility.ts changed 3×, the economy 2×, save.ts was
  rewritten, 3 test files appeared and 1 scratch file vanished. Several of
  my tests first failed against stale assumptions and had to be re-grounded
  against the current code — each re-grounding is documented in the test
  comments. Recommendation: freeze module APIs at integration and re-run
  the whole suite at Phase B; do not treat any single timestamped result
  as final while agents are still editing.

---

## 5. Remaining work (Agent 07)

1. **Re-run everything at Phase B integration** (after Muse wires
   beliefs/politics and freezes APIs) — especially determinism + economy +
   quality gates, which are the most sensitive to other agents' edits.
2. **10,000-day benchmark** — Phase D, after integration (explicitly not
   run now).
3. **Presentation verification** — needs a browser/manual pass (not a node
   test); suggest Muse or Agent 05 drives it.
4. **Follow up OBS-01/05/07 with owners** (Agent 05, Muse, Agent 02) —
   these need design decisions, not just code.
5. **Watch the event-ledger growth** (OBS-04): at ~0.63 surplus events/day
   the 5,000 cap is hit ~day 8,000; the archive layer (or a cooldown)
   should land before long worlds are played.
6. **Re-check Agent 03's economy test count** — it grew 8 → 10 tests during
   the session; confirm the 2 new tests at integration.

## 6. Assumptions

- Default seed 731942, 100 NPCs, 2 villages, 3 factions (frozen facts).
- "Live play" means `createWorld(731942)` stepped with `SimulationEngine`,
  no player commands (no `WorldCommand` path is wired yet).
- Event counts and days cited are for seed 731942; other seeds will differ
  in exact days but the structural findings (surplus-lock, dead signals,
  renderer mutability, stale-RNG fragility) are code-level, not seed-level.
- Prices are derived, not stored (types.ts frozen); pricing tests use the
  public `priceOf`/`dailyDemand` API.
