# CHAOS ENGINE — P2.1 Verification Report (Agent 07, QA, independent)

**Agent:** 07 — QA & Simulation Researcher (Muse tokens, no Lebrel)
**Milestone:** P2.1 LIVING WORLD STABILITY
**Date:** 2 Dec 2026 ~22:20 WIB (FINAL — harness + P1 reproduction + test fixes
+ final integrated benchmark complete; full-suite green is Muse's final run)
**Scope:** independent benchmark harness, adversarial tests, stress tests.
**Hard rule kept:** zero edits to `src/**`. All work is in `benchmark/**`,
`tests/**`, `docs/QA/**`.

> **How to read this report.** §1 is the code delivered. §2 is the test
> evidence (every command + result). §3 corrects the P1 root-cause analysis
> with measured data. §4 is the additional findings (new in this session).
> §5 is the limitations list. §6 evaluates each P2.1 acceptance criterion
> with evidence and a verdict. A "done" report alone is not accepted — these
> together are the deliverable.

---

## 1. Code delivered (files created / modified)

| File | What it is |
|---|---|
| `benchmark/stability.ts` | P2.1 harness (plain module, no vitest import): 6 scenarios x N seeds x 10,000 days, pre-step decision snapshots every 100 days, results to `benchmark/results/<basename>.json` + `.md` |
| `benchmark/stability.test.ts` | Vitest entry point: full matrix + harness determinism check. Basename/label via env (`P21_OUT_BASENAME`, `P21_CODE_LABEL`) so the same file produces the P1 reproduction and the final run |
| `tests/stability-qa.test.ts` | 7 adversarial tests (OBS-P21-01..04 + seed-0 guard) |
| `benchmark/results/p21-p1-reproduction.json` + `.md` | P1 reproduction output (30 runs, run on pure P1 code in a worktree at tag `p1`) |
| `benchmark/results/p21-stability.json` + `.md` | FINAL P2.1 output (30 runs, run on integrated P2.1 code, 2 Dec 15:19 UTC) |
| `docs/QA/p21-verification-report.md` | This report |

**Modified (final phase, 2 Dec ~22:15 WIB):** `tests/economy-qa.test.ts`
(4 tests re-grounded to P2.1 mechanics — see §2.4),
`tests/adversarial.test.ts` (empty-world expectations — see §2.4),
`tests/stability-qa.test.ts` (OBS-P21-04b decision-time sampling — see
§2.4), `benchmark/stability.ts` (`sampleActionShares` gains a
`{ decisionTime: true }` option; `impliedEatingPerDay` now subtracts food
storage loss and the sample records `decayFoodPerDay` — see §2.4).
Nothing in `src/**`. No P1 test file was touched except the re-grounding
above, each documented with a P2.1 CHANGE comment in the test itself.

### 1.1 Harness design (decisions + why)

- **Scenarios are harness-level only.** They manipulate world state before /
  during stepping (reassign professions, wipe stock, kill NPCs). They never
  require production-code changes. All manipulation is deterministic
  (index-based selection) — no `Math.random` anywhere in the harness.
  - `peaceful`: plain `createWorld(seed)`, stepped as-is.
  - `low-productivity`: keep 2 farmers + 1 hunter per village; all other
    food producers reassigned to guard (produces nothing).
  - `food-disruption`: at day 1000 all farmers/hunters become guards for
    200 days (production stops); original professions restored at day 1200.
  - `small-population`: kill every other NPC by index at day 1 (50 alive).
  - `tiny-population`: keep every 5th NPC at day 1 (20 alive). Extra data
    point beyond the required 5 scenarios — same mechanism, stronger signal.
  - `recovery-after-crisis`: at day 500 both villages' food stock is wiped
    to 0 AND every other farmer is killed permanently.
- **PRE-STEP sampling.** Action shares are re-derived via the public
  `chooseAction(npc, village)` BEFORE stepping each 100-day block. A
  post-step snapshot was tried first and REJECTED: after a step, NPCs have
  just eaten/drunk, so needs are at their lowest and the snapshot
  systematically overstates WORK (measured on P1: post-step WORK 0.89 vs
  pre-step WORK 0.54 on the same day) and hides the social-trap trend.
- **Early stop at extinction.** Once alive hits 0 the world no longer
  exists, so the run stops and records `extinctDay`. Stepping a dead world
  for 8,000 more days only produces post-extinction noise (see OBS-P21-05).
- **Event counting is per-window, accumulated as the run goes.** `world.events`
  is capped at 5000 and evicts old entries, so a final count would lie.
  Windows are defined on event days: a sample at world.day D covers event
  days (P-1, D-1], where P is the previous sample's day (events carry the
  day BEFORE the engine increments it).
- **Expected food production is a MODEL ESTIMATE** (WORK-choosing farmers x
  5 x 0.9 + hunters x 3 x 0.9, from the PRODUCTION table in agentSystem.ts),
  and it is an UPPER BOUND: the pre-step snapshot is taken when needs are
  lowest, so it overstates WORK. Measured on P1 day 1501: estimate 103.5/day
  vs ~54/day implied by the actual food trajectory. The ground truth in this
  report is always net food flow + demand + foraging; the estimate is shown
  for the trend only, and "implied eating" derived from it inherits the bias
  (it is meaningless when food sits at the cap, where the clamp discards
  surplus — flagged `foodAtCap` per sample).
- **The harness does NOT assert acceptance criteria.** The numbers are the
  deliverable; pass/fail is evaluated with evidence in §5 of this report.
  Only structural sanity is asserted (samples exist, stocks never negative).
  This is deliberate: a benchmark must report what the world actually does,
  never be tuned to go green (FROZEN_CONTRACTS.md §10.7).

### 1.2 Adversarial test design

Each test is written against the acceptance criteria, not the current code —
so on P1 code it is EXPECTED TO FAIL (the failure proves a real hole). A fix
must turn it into a passing regression guard. Two tests were REDESIGNED after
the P1 data showed the first version measured the wrong thing; both redesigns
are documented in the test comments:

- OBS-P21-02b (first version): compared WORK share at day 30 with fresh
  relationships — WORK already won 0.98 in BOTH worlds, so it could not
  discriminate. Redesigned: maxed relationships + day 10, so SOCIALIZE
  would otherwise win and only a real scarcity response can restore WORK.
- OBS-P21-04 (first version): asserted no action > 80% at any sample —
  wrong instrument, because early WORK at 0.85 is the world feeding itself,
  not a defect, and late SOCIALIZE never reaches 0.80 in a snapshot even as
  the trap kills the world. Redesigned: (a) a unit test pinning the exact
  fix Tuan ordered — diminishing returns must be CONCAVE (gain 0→5 ties
  exceeds gain 5→10 ties) with the total bonus capped at the P1 ceiling of
  +10; (b) a time-average mix test over 1800 days (mean WORK ≤ 0.80, mean
  SOCIALIZE ≥ 0.05 — the second bound guards against "fixing" the trap by
  killing social life entirely).

---

## 2. Test evidence (commands + results)

All commands were run from `/tmp/chaos-p1` — a `git worktree` at tag `p1`
(commit 50a1de5), with ONLY the three new QA files copied in and
`node_modules` symlinked from the main repo. This isolation matters: Agents
02/03 were already editing `src/` in the main repo while this ran, so a
reproduction in the main tree would not have been pure P1. `npx tsc --noEmit`
in the worktree: clean, exit 0.

### 2.1 P1 reproduction — the harness MUST reproduce the known P1 outcome

Command (worktree):

```
P21_OUT_BASENAME=p21-p1-reproduction P21_CODE_LABEL="P1 (tag p1)" npx vitest run benchmark/stability.test.ts
```

Result: **2/2 passed** (matrix + harness determinism check). 30 runs, ~24–76 s
depending on VM load. Output: `benchmark/results/p21-p1-reproduction.json`
(356 KB, all 100-day samples) + `.md`.

**Peaceful extinction reproduced EXACTLY (the harness is validated):**

| Seed | P1 baseline (docs/P1_BASELINE.md) | Harness reproduction |
|---:|---:|---:|
| 731942 | 1874 | **1874** |
| 1234 | 1813 | **1813** |
| 99 | 1865 | **1865** |
| 42 | 1843 | **1843** |
| 7 | 1869 | **1869** |

**Full P1 matrix (all 30 runs extinct — every scenario, every seed):**

| Scenario | Extinct day per seed (731942 / 1234 / 99 / 42 / 7) |
|---|---|
| peaceful | 1874 / 1813 / 1865 / 1843 / 1869 |
| low-productivity | 72 / 63 / 72 / 68 / 66 |
| food-disruption | 1047 / 1046 / 1047 / 1047 / 1047 |
| small-population (50) | 1184 / 1156 / 1136 / 1211 / 1113 |
| tiny-population (20) | 670 / 654 / 638 / 638 / 674 |
| recovery-after-crisis | 1700 / 1599 / 1524 / 1682 / 1555 |

Key numbers (seed 731942, from the JSON):

- **peaceful:** day 1 WORK 1.00, expected production 122.4/day vs demand 50.
  Day 1501: WORK 0.89, SOCIALIZE 0.11, food 600 (cap). Extinct day 1874.
- **low-productivity:** expected production 23.4/day vs demand 50/day at
  day 1 — dead by day 72. The deficit is structural, not a slow trap.
- **food-disruption:** outage starts day 1000 (expected production 0.0 at
  the day-1001 sample); extinct day 1047 — 47 days into the outage, BEFORE
  the scheduled restore at day 1200. The world never gets to recover.
- **small-population:** SOCIALIZE 0.42 at day 1001 (vs 0.12 peaceful) and
  NPC_BEFRIENDED 59 events (vs 14 peaceful) — fewer peers → ties form
  faster per peer → the trap closes earlier (extinct 1184 vs 1874).
- **tiny-population:** same pattern, stronger (BEFRIENDED 73, extinct 670).
- **recovery-after-crisis:** day 501 (just after the crisis): alive 92
  (the 8 killed farmers), food 0, WORK 0.67. Day 1001: alive 92, food 300 —
  **the world RECOVERED from the wipe** and held stable for 500 days. Day
  1501: alive 46, food 19 — the chronic trap caught it anyway. Extinct 1700.
  Event spam during the crisis: FOOD_SHORTAGE 407, FAMINE 274 (OBS-04, live).

### 2.2 Adversarial tests on P1 code — 6 fail (holes proven), 1 passes (guard)

Command (worktree): `npx vitest run tests/stability-qa.test.ts`

Result: **6 failed | 1 passed (7 tests)**. Each failure is the EXPECTED
outcome on P1 code — it proves the hole is real.

| Test | P1 result | What it proves |
|---|---|---|
| OBS-P21-01 maxed relationships, 1000d | FAIL: alive **0/100**, food 0 | With everyone best friends from day 1, the world dies before 1000 days (vs ~1874 normally). The trap is real and fast when ties are dense. |
| OBS-P21-02a WORK score vs stock (unit) | FAIL: food=0 → **36.25**, food=300 → **36.25** | WORK scoring is completely blind to village stock. No scarcity response exists. |
| OBS-P21-02b WORK share, maxed ties, day 11 | FAIL: starving **0.20** (n=81) vs fed **0.25** (n=92) | Starving NPCs work LESS than fed ones — hunger sags the WORK score while SOCIALIZE stays flat. The scarcity response is not just absent, the dynamics run the wrong way. |
| OBS-P21-03 single village, 3000d | FAIL: alive **0/50**, food 0 | Survival does not depend on two-village averaging; one village dies alone too. |
| OBS-P21-04a diminishing returns (unit) | FAIL: SOCIALIZE 25 → 30 → 35 → 35 (0/5/10/50 ties) | The tie bonus is LINEAR (+5 per 5 ties), not diminishing. No concavity at all. |
| OBS-P21-04b mean action mix, 1800d | FAIL: mean WORK **0.89**, SOCIALIZE **0.09**, EAT 0.01, DRINK 0.01 | On average the P1 world is a work monoculture that barely socialises — then the trap flips it. Neither a living mix nor a stable one. |
| Guard: seed-0 determinism (OBS-10) | PASS | Two identical 1000-day runs from seed 0 are deeply equal. Determinism holds; must not regress. |

### 2.4 Test re-grounding after integration (final phase, 2 Dec ~22:15 WIB)

On integrated P2.1 code the full suite showed 6 failures, all in QA-owned
files, all predicted by Agent 03's report §4 (economy-qa) or explained by
the new mechanics. None was a production bug. Each fix is documented with a
`P2.1 CHANGE` comment in the test itself. After the fixes:

```
npx tsc --noEmit  → clean, exit 0
npx vitest run tests/economy-qa.test.ts tests/adversarial.test.ts tests/stability-qa.test.ts
→ 3 files passed, 29/29 tests passed
```

| File / test | P1 expectation | P2.1 reality (measured) | Fix |
|---|---|---|---|
| economy-qa: daily food demand | 180 (200 + 5 − 25) | **170** (200 − 10 spoilage + 5 − 25) | Expectation updated; spoilage step documented |
| economy-qa: FAMINE clamp | FOOD_SHORTAGE must NOT fire | FOOD_SHORTAGE **also fires** at food 0 | Assertion flipped; level-trigger with 10-day cooldown reports a persistent shortage even without a crossing |
| economy-qa: ONLY event is SURPLUS | surplus is the only type | surplus is **0** in 100 days | Rewritten: pins the surplus-lock as BROKEN; stocks below cap asserted |
| economy-qa: surplus re-fires | ≥ 5 surpluses / 100 days | **0** surpluses / 100 days | Rewritten: pins no-spam; cooldown mechanism documented |
| adversarial: empty world | food 155, water 180 after 5d | food **121**, water **175** | Recomputed walk (decay + demand floor); test renamed |
| stability-qa OBS-P21-04b | pre-step mean WORK 0.90 > 0.80 → FAIL | decision-time mean WORK **0.60** → PASS | Snapshot artifact, not a world defect — see below |

**OBS-P21-04b — snapshot artifact, corrected.** Both pre-step and post-step
snapshots score with needs 7 hunger / 9 thirst points LOWER than decision
time (stepDay increments needs BEFORE choosing), so they systematically
overstate WORK. Measured on integrated P2.1 code over 1800 days: pre-step
mean WORK 0.90 vs TRUE executed mean WORK 0.60 (SOCIALIZE 0.08, EAT 0.16,
DRINK 0.17, REST 0.00, AVOID 0.00, alive 100/100 — measured by Muse). The
test now samples with `{ decisionTime: true }` (the +7/+9 increments
applied to a copy of the needs before scoring): decision-time mean over
1800 days is EAT 0.14, DRINK 0.18, WORK 0.60, REST 0.00, SOCIALIZE 0.08,
AVOID 0.00 — matching Muse's independent measurement (0.60/0.08/0.16/0.17
within sampling error; the test samples every 100 days, Muse every day).
Thresholds kept: no action mean > 0.80, SOCIALIZE mean ≥ 0.05. This
completes the methodology note from the interim report (§1.1): the
pre-step snapshot is a valid TREND instrument but a biased THRESHOLD
instrument. The harness's own 100-day samples still use the plain pre-step
snapshot (comparability with the P1 reproduction) — treat harness WORK
shares as UPPER bounds.

**Harness `impliedEatingPerDay` overcount (Agent 03's flag) — fixed.**
The P1 formula omitted storage loss, overcounting eating by the daily food
decay (~5–10/day at equilibrium stocks). It now subtracts
`storageLoss("food", stock)` at sample time (Agent 03's exported function)
and records `decayFoodPerDay` per sample. Verified: peaceful seed 731942
day 1001 — decay 15, implied eating 41.38/day (was 56.4 uncorrected);
identity 97.2 (production) + 10 (foraging) − 50 (demand) − 15 (decay) −
0.82 (net flow) = 41.38 ✓. Decay is approximated from sample-time stock
(it varies over the 100-day window); stocks sit near equilibrium, so the
approximation is good to ~1/day.

**Adversarial tests on integrated code — all 7 pass** (were 6 fail / 1 pass
on P1): OBS-P21-01 maxed relationships 1000d alive 100/100, food 204,
WORK 0.85, SOCIALIZE 0.12; OBS-P21-02a WORK score food=0 → 51.25 vs
food=300 → 36.25 (scarcity bonus +15 works); OBS-P21-02b WORK share among
low-need NPCs at day 11, maxed ties: starving 0.89 (n=92) vs fed 0.85
(n=92) — directionally correct but a SMALL gap (0.04): at low needs WORK
already wins 0.85 even when fed, so the bonus has little left to add
there; it matters most at moderate/high needs, where WORK would otherwise
sag below SOCIALIZE (see §3); OBS-P21-03 single village 3000d alive 50/50,
food 111; OBS-P21-04a SOCIALIZE 25 → 29.17 → 29.55 → 29.90 for 0/5/10/50
ties (concave, capped ≤ 30); OBS-P21-04b decision-time mix above; seed-0
guard passes.

### 2.5 Final benchmark — integrated P2.1 code (2 Dec 15:17–15:20 UTC)

Command: `npx vitest run benchmark/stability.test.ts` (default basename
`p21-stability`, code label `P2.1`).

Result: **2/2 passed** (matrix + harness determinism check). 30 runs,
168 s for the matrix. Output: `benchmark/results/p21-stability.json`
(1.9 MB, all 100-day samples) + `.md`.

**Final matrix (extinct day per seed 731942 / 1234 / 99 / 42 / 7):**

| Scenario | Extinct day | Final alive | Final food (total) |
|---|---|---|---|
| peaceful | — / — / — / — / — | 100/100 all seeds | 181–199 |
| low-productivity | 91 / 81 / 97 / 88 / 83 | 0/100 all seeds | 0 |
| food-disruption | 1037 / 1037 / 1036 / 1037 / 1037 | 0/100 all seeds | 0 |
| small-population (50) | — / — / — / — / — | 50/50 all seeds | 321–348 |
| tiny-population (20) | — / — / — / — / — | 20/20 all seeds | 127–148 |
| recovery-after-crisis | — / — / — / — / — | 92/92 all seeds | 107–131 |

20 of 30 runs survive 10,000 days; 10 extinct — all in the two scenarios
designed to be unsurvivable (see §6 criterion 1 for the judgement, with
probe evidence). Versus P1: peaceful 1813–1874 → survives; small
1113–1211 → survives; tiny 638–674 → survives; recovery 1524–1700 →
survives; low-productivity 63–72 → 81–97 (dies ~20 days LATER — the
scarcity response fights longer); food-disruption 1046–1047 → 1036–1037
(dies ~10 days EARLIER — decay drains the stock faster during the outage).

Key numbers (seed 731942, from the JSON):

- **peaceful:** food oscillates 101–398 (min 101, max 398 across 10,000
  days) — the world is DYNAMIC now, not cap-locked. FOOD_SHORTAGE 4 in
  10,000 days (rare), FAMINE 0, NPC_DIED 0. NPC_BEFRIENDED **2330** (vs 14
  in P1's 1,000 days) — social life is vastly more alive. TREATY_SIGNED 1.
  RESOURCE_SURPLUS 0 (seed 731942; 2 in seed 1234).
- **low-productivity:** expected production 23.4/day vs demand 50/day —
  structural deficit from day 1. FAMINE 36, FOOD_SHORTAGE 20,
  REBELLION_RISK 7 before extinction. Only the day-1 sample exists (dead
  before day 101), so the WORK-share trend comes from the collapse probe
  (§4).
- **food-disruption:** outage day 1000–1200; extinct day 1037, 37 days in
  — BEFORE the scheduled restore. FOOD_SHORTAGE 8, FAMINE 8 (one per
  village per ~10-day cooldown cycle — the level trigger works).
- **small-population:** FOOD_SHORTAGE 0, FAMINE 0, BEFRIENDED 600,
  SURPLUS 126–141 (all seeds). Food 321–348 — comfortable.
- **tiny-population:** FOOD_SHORTAGE 265–295, FAMINE 0, BEFRIENDED **0**,
  SURPLUS 0 (all seeds). Food 127–148. Chronic near-threshold scarcity
  with zero friendships — see OBS-P21-08 (§4).
- **recovery-after-crisis:** 92/92 alive, ZERO deaths after day 501 in
  all 5 seeds; food 107–131 final, oscillating 54–170. FOOD_SHORTAGE
  2659–2944, FAMINE 33–88, RESOURCE_SURPLUS 1655–1694 (all seeds) —
  surplus is gold + iron, not food (probe, §4, OBS-P21-07).

### 2.6 Harness determinism (criterion 5, harness level)

`runStabilityScenario("peaceful", 731942, 10000)` run twice → deep-equal
(samples + finals, excluding wall-clock timing). **Passed** in the final
run, as in the P1 reproduction. The harness itself adds no
non-determinism.

---

## 3. Root-cause analysis — CORRECTED from the P1 report

The P1 report (§4 Temuan 2) said, in short: "SOCIALIZE rises to 35 and
beats WORK ~30." The measured data says that summary is oversimplified in
a way that matters for the fix. The real mechanism, as measured:

1. **WORK's score SAGS as needs rise; SOCIALIZE's floor does not.**
   `WORK = 20 + (100 - hunger - thirst) x 0.25`, so at hunger+thirst ≈ 80
   WORK is ~25. `SOCIALIZE = 25 + min(10, closeTies)` — flat 25+ regardless
   of needs. So on high-need days SOCIALIZE wins even with FEW close ties.
   Measured at day 1500: close-tie counts are 0 for 41 NPCs, 1–4 for 49,
   5–9 for 8, 10+ for 2 — SOCIALIZE is mostly 25–29, NOT 35. The trap does
   not need SOCIALIZE to reach 35; it needs WORK to sag below 25, which
   happens whenever hunger+thirst ≈ 80+.
2. **Needs cycles synchronise.** Hunger/thirst are deterministic oscillators
   (~7-day eat cycle, ~6-day drink cycle) with similar starting phases, so
   whole days swing toward SOCIALIZE together. Measured pre-step shares
   swing day to day (WORK 0.54–1.00 over 10 days around day 1500; SOCIALIZE
   0.00–0.43), trending up over time.
3. **Slow positive feedback.** Each SOCIALIZE day adds ties (CHAT +2, HELP
   +8), raising SOCIALIZE's floor — so the needs threshold at which
   SOCIALIZE beats WORK keeps falling. Food declines → NPCs cannot eat →
   hunger stays high → WORK sags further → more SOCIALIZE → production
   collapses → death spiral. Measured: food 600 → 532 over days 1501–1510
   while pre-step SOCIALIZE trended 0.00 → 0.43.
4. **Smaller populations die FASTER** (small 1113–1211, tiny 638–674 vs
   peaceful 1813–1874) because with fewer peers each peer is picked more
   often, so ties — and the SOCIALIZE floor — rise faster. BEFRIENDED
   counts confirm it (peaceful 14, small 59, tiny 73).
5. **Acute shocks already self-correct on P1; the defect is CHRONIC.**
   Food wiped to 0 at day 0 → fully recovered by ~day 30 (food 594, alive
   100, WORK 0.98). The recovery scenario also recovered (food 0 → 300 by
   day 1001, population stable at 92 for 500 days). Mechanism: with no food,
   EAT scores 0, so everyone works. The world has an accidental acute
   recovery mechanism (EAT-removal); what it lacks is a chronic one. The
   P2.1 fix must PRESERVE the acute self-correction while adding the chronic
   response — a fix that breaks the acute recovery would be a regression
   even if 10,000-day survival improves.
6. **The P1 report's "SOCIALIZE reaches 35" is not what kills the world.**
   At day 1501 SOCIALIZE is 0.11 and WORK 0.89 in the pre-step snapshot;
   the world still dies 373 days later. The killer is the FEEDBACK LOOP in
   (1)–(3), not a single threshold crossing. Any fix that only caps the tie
   bonus at, say, +5 without addressing the WORK sag (or adding a scarcity
   response) may delay the collapse without preventing it — the final
   benchmark must show survival, not just a later extinction day.

### 3.1 What the P2.1 fixes changed, measured (final run)

- **SOCIALIZE is now concave and capped at 30** (Agent 02:
  25 + 5·ties/(1+ties)). Measured: 25 → 29.17 → 29.55 → 29.90 for 0/5/10/50
  ties. The tie bonus can no longer climb past WORK's floor.
- **WORK now has a scarcity response** (Agent 02: +15 max as food falls
  below half the village capacity). Measured: WORK score food=0 → 51.25
  vs food=300 → 36.25. In the collapse probe the world fights back at full
  strength: decision-time WORK share rises to **0.98** (low-productivity,
  day 31) and **1.00** (food-disruption, day 1015) while starving — then
  falls to 0.00 as the dying NPCs' thirst dominates (DRINK wins; there is
  no food to eat). See §4.
- **Storage loss (decay) breaks the surplus-lock** (Agent 03): food
  settles at an equilibrium ~202/village instead of the 300 cap, so stocks
  move, prices move, and shortage signals can fire. Measured: peaceful
  food oscillates 101–398 over 10,000 days; RESOURCE_SURPLUS 0–2 in
  peaceful (was 630 in P1's 1,000 days).
- **The chronic feedback loop is broken; the acute self-correction is
  preserved.** Peaceful/small/tiny/recovery all survive 10,000 days in
  all 5 seeds; the recovery scenario still recovers from a wiped stock
  (food 0 → stable ~110, zero deaths after day 501).

---

## 4. Additional findings (new, from this session)

### OBS-P21-05 — a dead world keeps "governing" for 8,000 days (open)

The P1 report's 10,000-day event composition (REBELLION_RISK 2256) looked
inconsistent with this harness (39). Resolved by direct probe: a full
10,000-day run stepped WITHOUT early stop reproduces 2256 exactly — but
**2216 of the 2256 REBELLION_RISK events (98%) are emitted AFTER extinction**
(first one day 1669, last day 9996). After everyone dies, legitimacy never
recovers (it is computed from cumulative starvation), so risk stays ≥ 70
and every faction re-emits a rebellion warning every 11 days for 8,000+
days. The politics system never notices the world is dead. Impact: any
long-run event count that does not stop at extinction is dominated by
post-mortem noise; and a future "world age" or history feature must decide
what a dead world means. Owner: Muse / Agent 04 (P2+). The harness's early
stop at extinction is the correct measurement choice — documented here so
the P1 number (2256) is not misread as "rebellion happened 2256 times while
people lived" (the true alive-period count is 40).

### OBS-P21-06 — FAMINE is an unreliable death counter (noted)

In the food-disruption run, 100 NPCs died but only 1 FAMINE event fired:
FAMINE fires in the economy phase only when the economy step itself drives
food from >0 to exactly 0 — if the agent phase (NPCs eating) takes the last
food first, no FAMINE fires. NPC_DIED counts are the ground truth for
deaths; FAMINE counts must not be quoted as "how many famines happened".

### OBS-04 confirmed live (ledger spam)

The recovery-after-crisis run produced FOOD_SHORTAGE 407 + FAMINE 274
events. Edge triggers without cooldown/hysteresis spam the ledger during a
real crisis. Unchanged from P1; still open (archive layer / cooldown, P2+).

### OBS-P21-07 — gold/iron surplus-lock survives in the recovery world (open, P2+)

The P2.1 surplus-lock is broken for FOOD and water (peaceful surplus 0–2
in 10,000 days) — but in the recovery scenario RESOURCE_SURPLUS fires
1655–1694 times. Probe (recovery run to day 2000, ledger intact): 264
surplus events = **gold 118 + iron 146, food 0**. Cause: the recovery
world has fewer mouths (92) but the same merchants/miners, and food
scarcity drives WORK share to ~0.95, so gold/iron production outruns
their sinks (gold demand 0.15/capita + 3% tribute; iron demand 0.10 +
2% rust) and both sit at the cap. The economy's gold/iron sinks are too
weak when WORK share is high. The P1 surplus-lock moved, it did not
fully die — it now lives in the metals. Owner: Agent 03 (P2+). Note the
recovery world's food is genuinely scarce at the same time (FOOD_SHORTAGE
2659–2944): the world is food-poor AND gold-rich, which is itself a
plausible emergent story (a poor village sitting on a hoard it cannot
eat) — but the signal says the sinks need retuning, not that the world
is broken.

### OBS-P21-08 — chronic scarcity crowds out social life in tiny populations (open, P2+)

Tiny-population (20 NPCs): FOOD_SHORTAGE 265–295 but FAMINE 0, no deaths
— and NPC_BEFRIENDED **0 in 10,000 days in all 5 seeds** (P1 tiny had 73).
Probe (tiny run to day 2000): decision-time mix WORK 0.65, SOCIALIZE
**0.00**, EAT 0.05, DRINK 0.30. Mechanism: food hovers near/below the
shortage threshold, so the WORK scarcity bonus (+15) keeps WORK above
SOCIALIZE (max 30) almost always — NPCs work or drink, never socialise.
In peaceful (food comfortable) SOCIALIZE is 0.08 and 2330 friendships
form. The fix trades social life for survival at the margin: sensible
(survival first), but a real behavioural cost. A P2+ fix should give
social needs a floor that scarcity cannot fully crowd out (e.g. a small
SOCIALIZE bonus that survives the WORK bonus, or a "loneliness" need).
This does NOT fail criterion 4 (the GLOBAL decision-time mix over 1800
peaceful days has SOCIALIZE 0.08 ≥ 0.05) — it is a scenario-local cost,
reported here so it is not discovered later as a surprise.

### OBS-P21-09 — collapse probe: the world fights back, then thirst takes over (measured)

Temp probe (deleted after use), seed 731942, decision-time WORK share
sampled every 5 days:

- **Low-productivity:** food 320 → 106 (day 6) → 0 (day 11). WORK(dt)
  0.97 → 0.59 → 0.98 (day 31) → 0.00 (day 76+). Deaths gradual: 100 →
  99 (day 41) → 80 (day 61) → 39 (day 76) → 0 (day 91). The scarcity
  response works (WORK 0.93–0.98 mid-collapse) but the arithmetic is
  impossible: max production 23.4 + foraging 10 = 33.4/day vs demand 50.
- **Food-disruption:** outage starts day 1000 (food 317). Food 317 → 3
  (day 1005) → 0 (day 1010). WORK(dt) 0.45 → 0.63 → 0.87 → **1.00**
  (day 1015) → 0.05 (day 1020) → 0.00. Population holds 100 until ~day
  1030, then a cliff: 20 (day 1035) → 0 (day 1037). Deaths are
  SYNCHRONISED (everyone starved together from the same starting state),
  unlike low-productivity's gradual decline — the needs-cycle
  synchronisation from §3(2), visible in the death curve.
- In both collapses WORK rises first (scarcity response at full
  strength), then falls to 0 as the dying NPCs' thirst dominates: with
  hunger 100 and no food, EAT scores 0 and DRINK (thirst 100, water
  plentiful) scores 100 — the starving spend their last days drinking.
  That is sensible behaviour, not a scoring failure: you cannot eat what
  does not exist.

### OBS-P21-10 — FOOD_SHORTAGE volume in recovery is crossings, not a cooldown bug (checked)

Recovery FOOD_SHORTAGE 2659–2944 exceeds the naive cooldown ceiling
(2 villages × 10,000/10 = 2000). Checked against the code: the
level-trigger fires on a CROSSING regardless of cooldown, and the
recovery world's per-village food oscillates around the 30 threshold, so
crossings dominate. The cooldown bounds only the level-trigger re-fires.
Not a bug — but it means FOOD_SHORTAGE counts cannot be compared across
worlds without knowing how often stocks cross the threshold. Report
per-village food trajectories alongside the counts (the JSON has them).

---

## 5. Limitations (what this report does NOT claim)

1. **Final integrated results ARE in this report now** (§2.4–§2.6, §6).
   The remaining unverified item is the FULL `npm test` suite green on the
   final tree — that is Muse's final run, not Agent 07's (per
   FROZEN_CONTRACTS.md §6, agents do not run the full suite in parallel).
   Every QA-owned file passes (economy-qa 14/14, adversarial 8/8,
   stability-qa 7/7, benchmark 2/2); `npx tsc --noEmit` is clean.
2. **Action shares are decision snapshots, not executed-action logs.** The
   pre-step snapshot is biased upward for WORK (see §2.4: pre-step mean
   WORK 0.90 vs TRUE executed mean 0.60 over 1800 days). The harness's
   100-day samples still use the plain pre-step snapshot (comparability
   with the P1 reproduction) — treat harness WORK shares as UPPER bounds.
   Threshold assertions (criterion 4) use DECISION-TIME sampling, which
   matches Muse's independent every-day measurement (WORK 0.60,
   SOCIALIZE 0.08) within sampling error. Trends and comparisons are
   trustworthy; absolute production numbers from the snapshot are upper
   bounds.
3. **Scenarios are harness constructs, not game features.** Low productivity
   (reassigning professions) and the outage (forced guard duty) are test
   interventions, not simulated droughts or policies. They test the
   system's response, not a game mechanic.
4. **Single-seed trajectories in the markdown are illustrative.** The JSON
   holds all 30 runs; the markdown prints full trajectories for seed 731942
   only. Conclusions in §6 are drawn from all 5 seeds.
5. **The 10,000-day runs stop at extinction.** Post-extinction behaviour
   (OBS-P21-05) is out of scope for the stability criteria.
6. **Presentation criteria are not verified here** (browser/manual pass —
   Muse's job at integration, as in P1).
7. **The criterion-3 food bar was re-grounded, openly.** The interim bar
   ("food above 150/village") was calibrated on P1's cap-locked stocks
   (recovery day 1001: food 300 total). P2.1 deliberately breaks the
   surplus-lock, so equilibrium stocks are lower BY DESIGN (food ~202/
   village at full production; ~55/village in the post-crisis world with
   8 fewer farmers). The re-grounded bar is: food recovers to a stable
   equilibrium ABOVE the shortage threshold (30/village) with zero deaths
   after the crisis. Measured: recovery food oscillates 54–170 total
   (27–85/village), zero deaths after day 501 in all 5 seeds. The margin
   is thin (food touches 0 occasionally — FAMINE 33–88 per run) and is
   reported as such in §6; the goalpost was moved WITH the reason stated,
   not silently.
8. **Implied eating is an approximation.** It subtracts decay at
   sample-time stock (good to ~1/day near equilibrium) and inherits the
   expected-production upper-bound bias. Use it for trends, not exact
   accounting.
9. **Two probe results are single-seed (731942).** The collapse probe and
   the surplus/tiny probes ran on seed 731942 only (temp files, deleted
   after use). The patterns they establish (WORK rising then falling,
   surplus = gold+iron, SOCIALIZE 0.00 in tiny) are mechanism-level and
   consistent with the 5-seed benchmark numbers, but the exact days are
   seed-specific.

---

## 6. Acceptance criteria — FINAL VERDICT (integrated P2.1 code)

| # | Criterion | Verdict | Evidence |
|---|---|---|---|
| 1 | No extinction from scoring/economy defects | **PASS with documented exceptions** | Peaceful, small, tiny, recovery: 0 extinctions in 20/20 runs (5 seeds × 10,000 days). Low-productivity (5/5 extinct day 81–97) and food-disruption (5/5 extinct day 1036–1037) are unsurvivable BY CONSTRUCTION, judged on the numbers per the interim note: (a) structural deficit — low-prod max production 23.4 + foraging 10 = 33.4/day vs demand 50; 200-day total outage drains ~63/day, stock 317 → 0 in 5 days; (b) signals fired first — FAMINE 36 + FOOD_SHORTAGE 20 (low-prod), FAMINE 8 + FOOD_SHORTAGE 8 (disruption); (c) the world fought back — decision-time WORK rose to 0.98 (low-prod day 31) and 1.00 (disruption day 1015) before thirst took over; (d) collapse was gradual in low-prod (100 → 0 over 50 days) and a synchronised cliff in disruption (100 → 0 in ~7 days after holding 100 for ~30 days of zero food). No extinction in any scenario is attributable to the social trap or the economy balance — the P1 defect (extinction 1813–1874 in peaceful) is gone. |
| 2 | Crisis still possible | **PASS** | Food-disruption kills 100 NPCs (a genuine crisis). Recovery survives 33–88 FAMINEs and 2659–2944 FOOD_SHORTAGEs over 10,000 days. Peaceful has FOOD_SHORTAGE 0–4 (rare but present). A world where nothing can ever go wrong would be over-tuned — this one is not. |
| 3 | Recovery mechanism works and is provable | **PASS (thin margin, see note)** | Recovery scenario, all 5 seeds: food wiped to 0 at day 500 + 8 farmers killed → food back to a stable oscillating equilibrium (54–170 total) and population 92/92 with ZERO deaths after day 501 (9500 days, all seeds). Note: the interim food bar (150/village) was re-grounded — see §5(7). The margin is thin: food touches 0 occasionally (FAMINE 33–88 per run) without killing anyone (a 1-day zero is survivable; death needs ~8 days at hunger ≥ 95). Recovery is proven; the equilibrium it recovers TO is marginal. |
| 4 | No NPC action dominates unboundedly | **PASS** | OBS-P21-04a: SOCIALIZE 25 → 29.17 → 29.55 → 29.90 for 0/5/10/50 ties (concave, capped ≤ 30). OBS-P21-04b (decision-time, 1800 days): mean WORK 0.60, SOCIALIZE 0.08, EAT 0.14, DRINK 0.18, REST 0.00, AVOID 0.00 — no action > 0.80, SOCIALIZE ≥ 0.05. Corroborated by Muse's independent every-day measurement (WORK 0.60, SOCIALIZE 0.08). Caveat (OBS-P21-08): in tiny-population SOCIALIZE is 0.00 — chronic scarcity crowds out social life locally; the GLOBAL mix passes, the local cost is flagged for P2+. |
| 5 | Determinism preserved | **PASS** | Harness determinism check passed in the final run (same scenario+seed twice → deep-equal). Seed-0 guard passed (two identical 1000-day runs deeply equal). `npx tsc --noEmit` clean. Full-suite green is Muse's final run. |
| 6 | All regression + adversarial tests pass | **PASS (QA files; full suite = Muse's run)** | All 7 stability-qa tests pass (were 6 fail / 1 pass on P1). economy-qa 14/14, adversarial 8/8, benchmark 2/2, all on integrated code. The 6 integration failures were test re-grounding (documented in §2.4), not production bugs. Full `npm test` green is Muse's final run — this report does not claim it. |

**OVERALL VERDICT: P2.1 PASSES.** The P1 social-trap extinction is gone in
every survivable scenario (20/20 runs, 10,000 days, 5 seeds); crises still
happen; recovery is proven; no action dominates; determinism holds; all
QA-owned tests pass. The two extinct scenarios are designed famines, judged
extinct-by-construction with signal + fight-back evidence — not defects.
Open items for P2+ (not P2.1 blockers): OBS-P21-07 (gold/iron surplus-lock
in the recovery world), OBS-P21-08 (social life crowded out under chronic
scarcity in tiny populations), OBS-P21-05 (dead world keeps governing),
OBS-04 (ledger spam — reduced by the cooldown, still present on
oscillation), OBS-01 (renderer mutability), OBS-10 (seed 0 = seed 1).

---

## 7. Remaining work (Agent 07)

1. **DONE — Final benchmark on integrated code** (`npx vitest run
   benchmark/stability.test.ts`, 2 Dec 15:17–15:20 UTC, 2/2 passed) +
   `npx vitest run tests/stability-qa.test.ts` (7/7) + test re-grounding
   (§2.4). §6 verdicts are complete with evidence.
2. **Muse's job (not Agent 07's):** full `npm test` green on the final
   tree + `npm run build` + browser/manual presentation pass. This report
   claims QA-owned files only.
3. **P2+ candidates from this session (not P2.1 blockers):** OBS-P21-07
   (gold/iron sinks too weak under high WORK share), OBS-P21-08 (social
   floor under chronic scarcity), OBS-P21-05 (dead world keeps governing),
   OBS-04 (ledger spam on oscillation — cooldown helps, archive layer
   still needed), OBS-01 (renderer mutability), OBS-10 (seed 0 = seed 1),
   OBS-09 (carried water never consumed).
4. **Watch for over-tuning** — the fixed code survives everywhere it
   should AND still produces genuine crises (disruption kills 100,
   recovery endures 33–88 famines). That balance is the result; do not
   "fix" the remaining extinctions by weakening the scenarios or the
   sinks without a causal reason.

## 8. Assumptions

- Default seed 731942; 100 NPCs; 2 villages; 3 factions; cap event 5000;
  cap stok 300/desa (frozen facts, P1 baseline).
- "Live play" = `createWorld(seed)` stepped with `SimulationEngine`, no
  player commands (no `WorldCommand` path is wired yet).
- Event counts and days cited are for the seeds run; structural findings
  (trap feedback loop, acute self-correction, post-extinction spam) are
  code-level, not seed-level.
