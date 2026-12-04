# CHAOS ENGINE — Tahap C Verification Report (Agent C6, independent QA)

**Agent:** C6 — QA (independent; Muse tokens, no Lebrel — no codegen was needed)
**Milestone:** Tahap C (Wave 1 integration + XP pacing), tag `tahap-c-wave1` (`0e194d4`)
**Date:** 4 Dec 2026 (matrix completed 22:31 UTC on its third launch; report finalised 22:40 UTC)
**Scope:** independent adversarial integration tests, headless Mortal playtest,
stability-matrix re-run vs the B8 baseline, determinism spot-check.
**Hard rule kept:** zero edits to `src/**`. All work is in `tests/**`,
`benchmark/results/**`, `docs/QA/**`.

> **How to read this report.** §1 is the code delivered. §2 is the test
> evidence (every command + result). §3 is the matrix result vs the B8
> baseline. §4 is the additional findings (new in this session). §5 is the
> limitations list. §6 evaluates the Tahap C gate with evidence and a
> verdict. A "done" report alone is not accepted — these together are the
> deliverable.

---

## 1. Code delivered (files created / modified)

| File | What it is |
|---|---|
| `tests/tahap-c-qa.test.ts` | 17 adversarial integration tests (C6-01..C6-11): engine step order, legacy no-duplication, quest double-invocation guard, raid/combat power parity, skillMultiplier production, playerAttack stamina + emit, Mortal sync (engine half), chronicle panel vs the four Tahap C event types, determinism spot-check |
| `tests/tahap-c-playtest.test.ts` | Headless Mortal playtest, ~200 days: attack -> craft -> quest accept+complete -> death+inherit -> day 200 |
| `benchmark/results/p22-tahap-c-check.json` + `.md` | Post-tuning matrix output (30 runs, run on `0e194d4` in a worktree) |
| `benchmark/results/latest.json` + `.md` | Fresh post-tuning perf baseline (100/500/1000 days, main repo, after C5 landed) |
| `docs/QA/tahap-c-verification-report.md` | This report |

**Nothing in `src/**`.** No Wave 1 test file was touched. The pre-existing
uncommitted modifications to `benchmark/results/p21-stability.json` + `.md`
(from before this session — last committed at `fcbe403`, Tahap B Wave 1)
were left untouched and are NOT presented as the post-tuning result; the
pre-tuning 20/30 matrix they hold is stale after the tuning, as the brief
states.

### 1.1 Method notes (decisions + why)

- **Matrix isolation.** The matrix ran in a `git worktree` at `0e194d4`
  because C5 was editing `src/` in parallel in the main repo. The first
  launch (nohup + `&` inside an exec that hit the output-drain timeout)
  was silently reaped: by 21:33 UTC no vitest process remained, the log
  held only the `RUN` header, and no results file existed. The second
  launch (tracked background session `proc_bb6ed162d579`, worktree
  `/tmp/chaos-matrix-c6`, started 21:34 UTC) ran ~16 minutes and was
  then killed by a **runtime restart**: `/tmp` was wiped (worktree,
  log, and node_modules gone; the session's exec-log is 0 bytes and no
  results file existed — the harness writes only at the end). The
  third launch (tracked session `proc_dea2f3e33fd6`, started 21:51 UTC)
  uses a worktree at `~/workspace/chaos-matrix-c6` and a log at
  `~/workspace/chaos-matrix-c6.log`, both persistent across restarts.
  Lesson for future QA runs: never launch a 40-minute run as an
  orphaned nohup child of a short exec, and never put a long run's
  worktree in `/tmp` — use a tracked background session and a
  persistent path. If this run is killed again, the fallback is a
  chunked driver over the exported `runStabilityScenario` (one
  scenario+seed at a time, incremental writes).
- **The benchmark reports, it never tunes (FROZEN_CONTRACTS §10.7).**
  The matrix harness asserts structural sanity only; the gate in §6 is
  evaluated here, from the numbers, not in the harness.
- **Gate (brief):** PASS = survivors >= 20 AND no B8 survivor newly
  extinct AND determinism holds. The B8 baseline is
  `benchmark/results/p22-b8-check.json`: 20 survivors; extinct set = all
  5 low-productivity (days 83–98) + all 5 food-disruption (days 1035–1036);
  survivors = peaceful 5/5, small-population 5/5, tiny-population 5/5,
  recovery-after-crisis 5/5.
- **Seed sweeps instead of single seeds.** Old-age death is probabilistic
  (hazard capped at 0.10/day), so the lifecycle/combat-order and legacy
  tests sweep 300 engine seeds and assert the property on every seed
  where the event occurs, plus a non-vacuity bound (the event must occur
  at least N times, and the positive case must occur at least once).
- **Twin runs for the legacy settlement.** The non-player settlement
  assertion compares two runs identical except for the corpse's stone:
  every other stock flow (economy gathering, trade, decay) is then
  identical, so the twin diff isolates the settlement exactly.

---

## 2. Test evidence (commands + results)

All commands run from `~/workspace/chaos-engine-p0/chaos-engine-p0`
unless stated otherwise.

### 2.1 New C6 tests — 18/18 green

```
npx vitest run tests/tahap-c-qa.test.ts
  Test Files  1 passed (1)
      Tests  17 passed (17)

npx vitest run tests/tahap-c-playtest.test.ts
  Test Files  1 passed (1)
      Tests  1 passed (1)
```

What each id pins (full detail in the test comments):

- **C6-01 crafting before progression.** Craftsman (wood 3 + tools 1,
  unarmed, village tools stock 1, everybody healthy, day 10) ends the
  step with `wooden sword` equipped and `skills.craftsman == 2` — 1 base
  XP + 1 equipped-craftsman XP. Reversed order would give 1.
- **C6-02 combat after lifecycle.** 300-seed sweep: on every seed where
  the 120-year-old NPC dies of old age that step, no COMBAT event
  involves them; the hostile pair does fight on survival seeds
  (non-vacuity bounds met).
- **C6-03 quests last.** Hostile pair + famine (both villages' food 0,
  all guards) on day 10: COMBAT precedes QUEST_OFFERED in
  `world.events`, exactly one QUEST_OFFERED, quest `createdDay == 10`,
  kind `deliver`.
- **C6-04 legacy no-duplication.** 300-seed twin sweep: when the player
  NPC (excludeNpcId) dies of old age, its inventory stays `{wood: 5,
  gold: 10}` and village wood/gold stock is twin-identical (nothing
  leaked); when the non-player NPC dies, its inventory is `{}` and
  village stone is exactly twin + 4. **C6-04b:** `resolveLegacy` hands
  the heir the full pockets (gold 42 + inventory verbatim).
- **C6-05 quest double-invocation, engine level.** One stepDay on a
  generation day offers exactly one quest; a second `simulateQuests`
  call the same day emits nothing (createdDay guard).
- **C6-06 raidPower == combatPower.** Equal across farmer/guard/hunter/
  merchant x 5 gear sets (incl. steel sword + iron armor) x wounds
  0/1/3/7. **C6-06b documents the one divergence:** `raidPower`
  normalises the weapon name (trim + lowercase) while `combatPower`
  matches exact names — `'Iron Sword'` gives raid 14 vs combat 10.
  Crafted gear is always canonical lowercase (RECIPES), so this cannot
  trigger from play; pinned so a future non-canonical equipment source
  cannot silently make raids stronger than duels.
- **C6-07 skillMultiplier production.** Level-5 farmer (XP 100, mult
  1.4) produces `floor(6 x 1.4) = 8` food per WORK vs 6 at level 1,
  through `simulateAgents` (SeededRandom(42), first draw ~0.252 < 0.9
  WORK gate).
- **C6-08 playerAttack stamina + emit.** Attacker pays
  `PLAYER_ATTACK_STAMINA_COST` (10, stamina 100 -> 90); defender pays
  `FIGHT_STAMINA_COST` (20, 100 -> 80); COMBAT emitted with emit;
  without emit the state still mutates and nothing is emitted.
  **Correction to the brief:** the brief's "playerAttack stamina 20" is
  the DEFENDER's cost; the attacker's is 10 (combat.ts, verified
  against the named constants and the existing success-path test).
- **C6-09 Mortal sync, engine half.** Player NPC equipment survives a
  step, skills gain XP (farmer 10 -> 11 on even day 10), and the
  equipped weapon counts in a fight after the step (combatPower 14).
  See §4 OBS-C6-02 for what this test does NOT cover.
- **C6-10 chronicle panel.** (a) `formatEventLine` renders COMBAT /
  QUEST_OFFERED / LEGACY with resolved names; (b) **FINDING** — the four
  Tahap C types are NOT chronicle events (see §4 OBS-C6-01); (c) the
  panel does render recorded major entries (BIRTH) newest-first,
  HTML-escaped, via `mountChroniclePanel`; (d) **FINDING** — a RAID
  event's actor is a faction id, so the line reads "Unknown"
  (see §4 OBS-C6-03).
- **C6-11 determinism spot-check.** food-disruption/42 twice,
  deep-equal excluding timing — PASSED; extinct day 1036 both times,
  matching the matrix row (see §3.2).

### 2.2 Full suite (after C5 landed, incl. C6-11) — 710/710 green

```
npx vitest run tests/   (re-run 22:37 UTC, after C6-11 was added)
  Test Files  39 passed (39)
      Tests  710 passed (710)
  Duration  205.01s
```

692 pre-existing + 18 new C6 tests (17 in `tahap-c-qa.test.ts` incl.
the C6-11 determinism spot-check, 1 playtest). No failures, no skips.
An earlier run the same evening (before C6-11) was 709/709 in 380.71 s,
slowed by sharing 1.5 CPUs with the matrix run; the 205 s re-run above
is the final number on the final tree (`c2fdaf6` + this report).

### 2.3 Fresh perf baseline (main repo, after C5 landed) — committed

```
npx vitest run benchmark/performance.test.ts  (1 test, passed)
  100 days |  709.3 ms total | 7.093 ms/day | alive 108/100
  500 days | 3923.6 ms total | 7.847 ms/day | alive 140/100
 1000 days | 9613.0 ms total | 9.613 ms/day | alive 140/100
```

Committed as `benchmark/results/latest.json` + `.md` (`a260c48`).
For reference the pre-tuning matrix run measured 9.54 ms/day; the
1000-day perf figure (9.61 ms/day) is consistent with it.

### 2.4 Headless Mortal playtest (~200 days) — all five paths work

`tests/tahap-c-playtest.test.ts` drives `createWorld(731942)` in Mortal
mode through the shell's own functions (pre/post-step sync mirroring
`main.ts step()`, `checkQuestProgress`, `playerAttack`,
`craftPlayerItem`, `talkTo`, `resolveLegacy`). Milestones:

```
day 1:   attacked Nessa B. (npc_0002), damage 10, target died: false
day 2:   crafted wooden sword; still equipped after a step
day 6:   accepted quest quest_1 "Befriend Edrik C." (talk)
day 19:  completed talk quest after 13 daily talks with Edrik C.
day 22:  died as Theron A., inherited by Edrik C. (npc_0003)
day 200: reached day 200 with 134 NPCs alive
```

Notes: the talk quest needed 13 daily talks (CHAT is +4 symmetric per
day; threshold 50; 13 x 4 = 52). Death was forced honestly through the
sim (health 5, hunger/thirst 100, no food or water anywhere: REST +10
then -12 per day, 5 -> 3 -> 1 -> 0). The corpse still held `{wood: 4,
gold: 6}` after death and the heir received the same verbatim — the
no-duplication property holds end-to-end, not just in the unit sweep.
The heir happened to be the quest target (Edrik C.) — the highest
relationship, as designed. No errors across 200 days.

---

## 3. Matrix results vs B8 — 20/30, extinct set IDENTICAL to B8

**Run:** `P21_OUT_BASENAME=p22-tahap-c-check P21_CODE_LABEL="Tahap C (Wave 1
integration + XP pacing)" npx vitest run benchmark/stability.test.ts
--testTimeout=3600000`, worktree `~/workspace/chaos-matrix-c6` at `0e194d4`
(third launch; see §1.1). **2/2 tests passed, exit 0, wall 2681.65 s**
(matrix + the harness's own determinism re-run). Results committed as
`benchmark/results/p22-tahap-c-check.json` + `.md` (`c2fdaf6`).
Generated 2026-12-03T22:31:11Z. Overall 11.73 ms/day (sum of per-run
totalMs 2,412 s over 205,625 stepped days).

| Scenario | 731942 | 1234 | 99 | 42 | 7 | Survivors |
|---|---:|---:|---:|---:|---:|---:|
| peaceful | 140 | 140 | 140 | 140 | 140 | 5/5 |
| low-productivity | †91 | †85 | †98 | †88 | †83 | 0/5 |
| food-disruption | †1037 | †1036 | †1035 | †1036 | †1036 | 0/5 |
| small-population | 140 | 140 | 140 | 139 | 140 | 5/5 |
| tiny-population | 140 | 140 | 70 | 70 | 70 | 5/5 |
| recovery-after-crisis | 140 | 140 | 140 | 140 | 140 | 5/5 |
| **Total** | | | | | | **20/30** |

† = extinct day. Final-alive figures are day-10,000 populations for
survivors.

### 3.1 vs the B8 baseline (`p22-b8-check.json`, 20 survivors)

- **No B8 survivor newly extinct.** All 20 B8 survivor pairs survive
  again. The extinct set is the SAME 10 scenario+seed pairs:
  low-productivity 5/5 + food-disruption 5/5.
- **Low-productivity extinct days are byte-identical per seed:**
  91/85/98/88/83 in B8, in the pre-tuning run, and in this run. The
  starvation trajectory there is untouched by the new systems — the
  worlds die (days 83–98) before skills, combat, or quests can matter.
- **Food-disruption:** 1035–1037 (B8: 1035–1036). The one shifted day
  (seed 731942, 1035 -> 1037) already appeared in the PRE-tuning run,
  so it is a Wave 1 integration effect, not a tuning effect — and it is
  a 2-day delay of an unsurvivable-by-construction outage, not a
  rescue.
- **Final populations among survivors moved, but none flipped.**
  Recovery is now 140 on all 5 seeds (B8: 140/70/70/70/140).
  Tiny-population is 140/140/70/70/70 (B8: 70/140/70/70/29; pre-tuning:
  140/140/139/139/140) — the XP-pacing tuning moved tiny-pop back
  toward the B8 shape: slower skill ramp, less late production buffer,
  fewer NPCs alive at day 10,000, still survivors. Small-population
  seed 42 ends at 139 instead of 140 (one fewer NPC; still a survivor).
  Per the brief, numbers were expected to differ — they do, in
  population, not in survival.
- **Cost.** Overall 11.73 ms/day vs 12.46 ms/day for the stale
  pre-tuning run computed the same way (sum totalMs / stepped days) —
  the tuning did not slow the sim. Vs Tahap B's 6.97 ms/day the new
  passes roughly add ~70% per-day cost (combat, crafting, progression,
  quests, conflict, legacy all run every step now); the 1000-day perf
  baseline (§2.3, 9.61 ms/day) is consistent.

### 3.2 Determinism

- **Harness check (in the matrix run):** peaceful/731942 twice,
  deep-equal excluding timing — PASSED (part of the 2/2).
- **Spot-check (C6-11, committed test):** food-disruption/42 twice,
  deep-equal excluding timing — PASSED; extinct day 1036 both times,
  matching the matrix row. The spot-check deliberately covers the
  extinct path (early-stop branch), which the harness's peaceful check
  does not.

---

## 4. Additional findings (new, from this session)

### OBS-C6-01 — the chronicle panel NEVER shows COMBAT / RAID / QUEST_OFFERED / LEGACY (open, needs a contract decision)

`CHRONICLE_MAJOR_EVENT_TYPES` (chronicle.ts, frozen §12.3 list + the
documented DEATH_OLD_AGE deviation) contains none of the four Tahap C
types, so `recordChronicle` returns false for them and
`chroniclePanelHtml` — which renders `world.chronicle` only — cannot
display them. The task brief's "verify the panel renders the new
entries" premise is therefore false for the chronicle as built. This is
pinned by test C6-10b (which PASSES — it pins the current behaviour,
it does not bless it). The LEGACY case is doubly invisible: `main.ts`
pushes LEGACY straight to `world.events` without calling
`recordChronicle` at all. **Coordinator decision needed:** either
extend the frozen list (contract amendment — COMBAT alone would flood
the 200-line cap at up to 5 fights/day, so a filtered subset such as
RAID / QUEST_OFFERED / LEGACY only, or a separate feed, would be saner
than all four), or confirm the panel is intentionally major-events-only
and the new entries surface only in the event ledger. Not a Tahap C
gate blocker — no contract says the chronicle must show them — but the
check as briefed cannot pass as written.

### OBS-C6-02 — main.ts step() is untestable by import (open, testability)

`src/main.ts` exports nothing and runs `void init()` at module load,
which touches `document` — importing it in node (vitest environment)
crashes. The Mortal pre-step equipment/skills sync round-trip therefore
cannot be tested as written; C6-09 covers only the engine half
(equipment preserved, XP written onto the NPC). The live-browser check
would exercise the real shell (see §5). **Recommendation:** extract the
sync block of `step()` into an exported pure helper (e.g. in
`src/rendering/playerApi.ts`, which already owns `getPlayerNpc`) so the
round-trip becomes a unit test. Coordinator call; not a gate blocker.

### OBS-C6-03 — RAID event lines read "Unknown" (minor display wart, open)

`factionConflict.ts` emits RAID with `actorId: attackerFaction.id`
(a faction id), but `formatEventLine` resolves `actorId` through
`npcName` only — so every raid line in the ledger reads
"Day D · RAID — Unknown at <village>" (pinned by C6-10d). The raid
data (attackerFactionId, deaths, loot) is present; the formatter just
never looks at it. Small fix in `format.ts` (fall back to
`factionName` when the id is a faction) — a C5/C6 follow-up, not a
gate blocker.

### OBS-C6-04 — raidPower/combatPower casing divergence (pinned, not a bug today)

See C6-06b: `raidPower` lowercases the weapon name, `combatPower`
does not. All crafted weapons are canonical lowercase, so the two
agree on every reachable input. Pinned as a regression guard.

### OBS-C6-05 — brief correction: playerAttack stamina is 10, not 20

The brief's "playerAttack stamina 20" matches the DEFENDER's cost
(`FIGHT_STAMINA_COST = 20`); the attacker pays 10
(`PLAYER_ATTACK_STAMINA_COST`). Verified against the constants and
the existing success-path test (90/80). The C6-08 test pins both
numbers by constant name so a future retune fails loudly.

---

## 5. Limitations (what this report does NOT claim)

1. **Matrix complete.** §3 is final (20/30, same extinct set as B8).
   The only remaining matrix-related caveat is the launch history
   (§1.1): two failed launches preceded the successful third run, but
   the committed results file is from the completed run (exit 0, 2/2).
2. **Live-browser render check NOT done.** The chronicle-panel check in
   §2.1 is a headless string/DOM-stub check (`chroniclePanelHtml` +
   `mountChroniclePanel` into a `{innerHTML: ""}` stub). Whether the
   panel mounts and renders in the real game shell needs the parent
   agent's live-browser pass — flagged, not claimed.
3. **Playtest != the DOM shell.** The headless playtest drives the
   engine + player-action functions with a main.ts-mirroring sync, not
   `main.ts` itself (see OBS-C6-02). A real click-through (attack button,
   craft button, quest UI, death screen) is still a live-browser item.
4. **Full-suite time is contention-inflated.** The 380 s suite run
   shared 1.5 CPUs with the matrix; the number is not a perf claim.
   The perf baseline (§2.3) was run separately.
5. **No Lebrel used.** No codegen was needed; all tests were written
   by hand. No Lebrel calls were logged, and none were needed.

---

## 6. Gate evaluation — FINAL VERDICT

| # | Criterion | Verdict | Evidence |
|---|---|---|---|
| 1 | Survivors >= 20 of 30 | **PASS** | 20/30 (§3 table) |
| 2 | No B8 survivor newly extinct | **PASS** | All 20 B8 survivor pairs survive again; extinct set identical (low-prod 5/5 + disruption 5/5) (§3.1) |
| 3 | Determinism holds | **PASS** | Harness check peaceful/731942 twice identical (in-matrix, part of 2/2) + spot-check C6-11 food-disruption/42 twice identical, extinct day 1036 (§3.2) |
| 4 | All regression + adversarial tests pass | **PASS** | 710/710, single run (§2.2), incl. 18 new C6 |
| 5 | Headless playtest: all five paths work | **PASS** | §2.4 milestones (attack d1, craft d2, quest done d19, death+inherit d22, day 200 with 134 alive) |

**OVERALL VERDICT: TAHAP C PASSES.** 20/30 survivors with the extinct
set identical to B8 (both extinct scenarios are unsurvivable
by-construction, judged so already in the B8 report); no survivor
regressed; determinism holds on two scenario+seed pairs including the
extinct path; all tests green; the headless Mortal playtest walks
attack, craft, quest, death+inherit to day 200 without errors. Open
items (OBS-C6-01..05) are contract/testability/display questions, not
gate blockers.

---

## 7. Remaining work (C6)

1. **DONE — matrix (§3) + gate (§6).** Results committed (`c2fdaf6`),
   report finalised here. The worktree `~/workspace/chaos-matrix-c6`
   can be removed with `git worktree remove --force
   ~/workspace/chaos-matrix-c6` once the coordinator has the results
   file (kept for now in case a re-check is wanted).
2. **Parent agent (not C6):** live-browser chronicle-panel render check
   (§5.2) + a click-through of the five playtest paths in the real shell
   (§5.3).
3. **Coordinator decisions (not blockers):** OBS-C6-01 (chronicle list
   vs the four Tahap C types), OBS-C6-02 (extract the step() sync),
   OBS-C6-03 (RAID "Unknown" line).

---

## 8. Assumptions

- Default seed 731942; 100 NPCs; 2 villages; 3 factions; cap event
  5000; food cap 300/village (frozen facts, P1 baseline).
- "Live play" for the headless playtest = `createWorld(731942)`
  stepped with `SimulationEngine` in Mortal mode, player actions via
  the exported player-action functions, sync mirroring `main.ts`.
- The B8 baseline is `benchmark/results/p22-b8-check.json` (30 runs,
  20 survivors, 10 extinct — the same 10 scenario+seed pairs extinct
  in every run).
