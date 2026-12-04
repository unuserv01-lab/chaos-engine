# CHAOS ENGINE — Tahap D Verification Report (Agent D6, independent QA)

**Agent:** D6 — QA (independent; Muse tokens, no Lebrel — no codegen was needed)
**Milestone:** Tahap D (D1–D5 + coordinator integration), HEAD `e46c0af`
**Date:** 4 Dec 2026 (matrix assembled 00:52:37 UTC; full suite 00:55:15 UTC)
**Scope:** independent adversarial tests, headless Mortal reload playtest
with a full persistence cycle, stability-matrix re-run vs the B8 baseline,
determinism spot-check.
**Hard rule kept:** zero edits to `src/**`. All work is in `tests/**`,
`benchmark/results/**`, `docs/QA/**`. Nothing committed (the coordinator
commits after verification).

> **How to read this report.** §1 is the code delivered. §2 is the test
> evidence (every command + result). §3 is the matrix result vs the B8
> baseline. §4 is the additional findings (new in this session). §5 is the
> limitations list. §6 evaluates the Tahap D gate with evidence and a
> verdict. A "done" report alone is not accepted — these together are the
> deliverable.

---

## 1. Code delivered (files created / modified)

| File | What it is |
|---|---|
| `tests/d6-qa.test.ts` | 36 adversarial tests (D6-01..D6-21): repeated archive overflow to the cap, checksum tampering, full-archive round-trips, archive trajectory neutrality, merge order, validation corruptions D1 never tried, slots/snapshot attacks D2 never tried, export/import branches D4 never hit, the sync regression guard, determinism spot-check |
| `tests/d6-reload-playtest.test.ts` | Headless Mortal reload playtest, ~200 days with a full persistence cycle: slot-1 save at day 50, continue, load slot-1, continue, snapshot restore, export/import, continue to day 200 |
| `benchmark/results/p23-tahap-d-check.json` + `.md` | Matrix output (30 runs, worktree `~/workspace/chaos-matrix-d6` at `e46c0af`) |
| `benchmark/results/latest.json` + `.md` | Fresh perf baseline (100/500/1000 days, main repo) |
| `docs/QA/tahap-d-verification-report.md` | This report |
| `~/workspace/lebrel-burn/out/chaos-engine/agent-D6-calls.md` | Lebrel log: **0 calls, $0.00** |

**Nothing in `src/**`.** No D1–D5 test file was touched. The pre-existing
uncommitted modification to `docs/ROADMAP_PLAYABLE.md` (the coordinator's
Tahap D log line) was left untouched.

### 1.1 Method notes (decisions + why)

- **No Lebrel used.** All 37 D6 tests were written by hand with reasoning
  against the source (the same pattern as QA Tahap B/C: 0 Lebrel calls).
  Lebrel was never contacted, so its trial status (alive or dead) is
  irrelevant to this session; no provider switch occurred.
- **Every D6 case differs from the D-suite case it resembles.** The
  header comment of `d6-qa.test.ts` lists, per group, exactly which
  mutations D1/D2/D3/D4/D5/d-integration already tried, and each D6 test
  attacks a variant they did not: missing (not mistyped) fields, new enum
  values, boundary values (chronicle exactly 200, `lastInteractionDay`
  day 0), new code paths (quota code 22 without the name, a non-Error
  throw, a bare v1 world through `importSave`), a FULL 20000-event
  archive (D3/D4/integration used 2–5 events), repeated overflow
  (D3 overflowed once), the AUTO slot (D2 corrupted only manual slots),
  and corruption of the ring ENVELOPE itself (D2 corrupted one entry).
- **The sync guard test is built to fail if the guard returns.** D6-20
  first asserts the player still holds the PRE-step pockets (food 5)
  before `syncNpcToPlayer`, then asserts food 4 after it. With a
  restored `if (!npc.alive) return;` the sync would be a no-op and the
  post-sync assertion (food 4) would fail on the observed pre-sync
  value (food 5). The death itself is produced honestly through the
  engine: hunger 93 → 100 and thirst 91 → 100 after the +7/+9
  increments, so EAT scores 100 while DRINK scores 0 (village water
  is 0); the corpse eats exactly one unit of its OWN food (village
  food is 0), then dies of dehydration the same step (thirst 100 ≥ 98,
  health 5 − 12 → 0). Bonds toward the corpse are zeroed on every NPC
  first, so no FRIEND_HELP can add food before the agents phase.
- **Matrix isolation, and the kill.** The matrix first launched as one
  full run in a worktree at `~/workspace/chaos-matrix-d6` (persistent
  path, tracked background session `proc_ce4c2ba91b80`, log
  `~/workspace/chaos-matrix-d6.log`) — the C6 lesson applied. It was
  killed by SIGTERM after ~7 minutes (runtime restart suspected); the
  harness writes only at the end, so no results existed. Per the brief's
  fallback, the matrix was re-driven CHUNKED: one scenario+seed per
  vitest invocation with incremental writes to
  `benchmark/results/p23-chunks/<scenario>-<seed>.json`, via the
  worktree-only driver `benchmark/matrix-chunk.test.ts` +
  `run-matrix-chunks.sh` (neither is committed to the main repo). A
  killed chunk loses at most one run. The assemble step re-runs
  peaceful/731942 and compares it to the stored chunk (excluding
  timing) — the same determinism check the full harness runs.
- **The benchmark reports, it never tunes (FROZEN_CONTRACTS §10.7).**
  The gate in §6 is evaluated here, from the numbers, not in the harness.
- **Gate (brief):** PASS = survivors >= 20 AND no B8 survivor newly
  extinct AND determinism holds. The B8 baseline is
  `benchmark/results/p22-b8-check.json`: 20 survivors; extinct set = all
  5 low-productivity (days 83–98) + all 5 food-disruption (days
  1035–1036); survivors = peaceful 5/5, small-population 5/5,
  tiny-population 5/5, recovery-after-crisis 5/5.

---

## 2. Test evidence (commands + results)

All commands run from `~/workspace/chaos-engine-p0/chaos-engine-p0`
unless stated otherwise.

### 2.1 New D6 tests — 37/37 green

```
npx vitest run tests/d6-qa.test.ts tests/d6-reload-playtest.test.ts
  Test Files  2 passed (2)
      Tests  37 passed (37)
```

What each id pins (full detail in the test comments):

- **D6-01 repeated archive overflow.** 25 × 6000 live events (1000
  overflow each) into one archive: `droppedCount` never decreases,
  ends at exactly 5000 (25000 moved − 20000 kept), the oldest
  surviving event is moved event #5001, inputs unmutated.
- **D6-02 checksum tampering.** Changing `droppedCount` alone, removing
  one event, REORDERING two events, or editing one event's data all
  change `archiveChecksum` (D3 only changed one event's day).
- **D6-03 full-archive round-trip.** A world with a 20000-event archive
  (`droppedCount` 123) survives GameSave + snapshot deep-equal,
  checksum identical.
- **D6-04 archive trajectory neutrality.** Twin over-cap worlds (5000
  pre-filled events), one keeping the archive and one stripped after
  every step, stay deep-equal except `eventArchive`; the oldest event
  (`event_000001`) survives in the archive and the live ledger stays
  capped at 5000.
- **D6-05 merge order + guards.** On equal days, archive events come
  before live events in `allEventsInRange`; non-integer bounds return
  `[]` instead of throwing or filtering wrongly.
- **D6-06 chronicle validation.** Entry with NO text (D1: empty /
  non-string text only), missing year, string year, numeric season,
  string day, non-object entry — all rejected; exactly 200 entries
  accepted (the cap boundary; D1 only proved 201 fails).
- **D6-07 quest validation.** Status `"in-progress"` and `"ACTIVE"`
  (D1: `"done"`), missing status / objective / `objective.kind` /
  reward, non-object quest entry, empty `giverId`, string
  `deadlineDay` — all rejected.
- **D6-08 NPC/player fields.** Skills as an array, empty-string skill
  key, null skill value; null weapon, numeric armor, string stamina /
  wounds / `lastInteractionDay` value — all rejected; `lastInteractionDay`
  day 0 accepted (the documented ≥ 0 boundary). `loadGame` returns
  null for a raw-written player with an unknown skill profession, a
  case-mismatched weapon (`"Bronze Sword"`), or a null skill value.
- **D6-09 archive validation via `validateWorld`.** `droppedCount` 1.5
  / `"0"`, archive as an array, archive `null`, event with a
  nested-object data value, non-string consequence, missing `data`,
  day 0, empty `actorId` — all rejected; `droppedCount` 999999 accepted.
- **D6-10 corrupt AUTO slot.** Auto key garbage + valid slot-1/slot-2:
  listing shows only the manuals, both load; `loadGame` is null.
  (D2 corrupted only manual slots.)
- **D6-11 overwrite.** Saving day-20 over a day-10 slot-1 yields day 20
  on load; slot-2 still holds day 10.
- **D6-12 delete isolation.** Deleting slot-1 leaves slot-2 listing
  and loading intact.
- **D6-13 rejected write preserves the good save.** `saveToSlot` with
  an invalid world throws `PersistenceError` and the slot's previous
  raw bytes are byte-identical afterwards.
- **D6-14 ring envelope corruption.** Garbage string, version-2
  envelope, non-array `snapshots` → empty listing, restore `ok: false`,
  never throws. Mixed entries `[valid, 42, null, "garbage"]`: the valid
  snapshot still lists and restores; the garbage string entry fails
  cleanly at its index.
- **D6-15 snapshot ring + full archive.** A 20000-event-archive world
  records and restores from the ring deep-equal, checksum identical.
- **D6-16 bare v1 world.** `importSave(JSON.stringify(world))` is
  rejected — while `restoreSnapshot` of the same string still accepts
  it as a world (the rejection is specific to the v2 importer).
- **D6-17 savedDay shape.** `savedDay` as a string, negative, and
  valid JSON with trailing garbage — all rejected.
- **D6-18 full-archive export + the stale docstring.** 20000 archived
  events + `droppedCount` 777 round-trip through export/import
  verbatim; and `importSave` REJECTS a corrupt archive inside the
  world — which pins OBS-D6-02 (the `export.ts` docstring still claims
  the archive passes through verbatim).
- **D6-19 quota branches D4 never hit.** A non-Error throw (`throw
  "disk exploded"`) is `"unknown"` with the old save intact; an error
  with code 22 but WITHOUT the `"QuotaExceeded"` name is still
  `"quota"` with the old save intact.
- **D6-20 sync regression guard.** On a real engine death step the
  corpse eats exactly 1 food (5 → 4, wood untouched, inventory NOT
  cleared — so the engine did not settle the player corpse), the
  pre-sync player still holds 5, `syncNpcToPlayer` moves it to 4, and
  `resolveLegacy` hands the heir `{ food: 4, wood: 2 }` + gold 7. The
  eaten unit is gone, not duplicated. See §1.1 for why this fails if
  the `!npc.alive` guard returns.
- **D6-21 determinism spot-check.** low-productivity/7 twice,
  deep-equal excluding timing — PASSED; extinct day 83 both times,
  matching the B8 row. The pair is outside both the harness's
  peaceful/731942 and C6-11's food-disruption/42, and it covers the
  low-productivity early-stop branch.

Two D6 tests failed on their FIRST run and were fixed as TEST bugs, not
source bugs (both documented in the test comments): D6-04 pre-filled
4995 events, but a fresh world emits only a few events per day, so 5
steps never crossed the 5000 cap — pre-fill is now exactly 5000. D6-20
asserted village food stays 0 after the death step, but the economy
phase of the same step legitimately produces food from other NPCs'
work — the no-settlement proof is the corpse's inventory itself
(still holding its post-step pockets, not cleared to `{}`).

### 2.2 Headless Mortal reload playtest (~200 days, persistence cycle) — passed

`tests/d6-reload-playtest.test.ts` drives `createWorld(731942)` in Mortal
mode through its own `main.ts`-mirroring harness (pre/post-step sync,
quest progress check, legacy on player death). Milestones:

```
day 50:  saved slot-1 + snapshot + export (quests active, alive > 0)
day 80:  continued playing (world genuinely moved on)
day 50:  LOAD slot-1 -> deep-equal to the saved state (world + player)
day 100: continued from the loaded world
day 50:  RESTORE snapshot 0 -> deep-equal to the saved state again
day 100: EXPORT -> IMPORT -> deep-equal, continued
day 200: reached day 200 with 139 NPCs alive, 893 events, 45 chronicle
         entries, 5 quests, QUEST_OFFERED seen, player npc_0001 gold 995
```

Slot-1 still loads as day 50 after all later play, and the day-50
export string still imports to the same state. No errors across 200 days.

### 2.3 Fresh perf baseline — committed as `benchmark/results/latest.*`

```
npx vitest run benchmark/performance.test.ts  (1 test, passed)
  100 days |  765.3 ms total | 7.653 ms/day | alive 108/100
  500 days | 3792.5 ms total | 7.585 ms/day | alive 140/100
 1000 days | 9724.8 ms total | 9.725 ms/day | alive 140/100
```

For reference, C6's post-tuning baseline was 7.093 / 7.847 / 9.613
ms/day with the same alive counts (108 / 140 / 140) — consistent; the
archive hook adds no measurable per-day cost at these scales. NOTE: this
first run shared 1.5 CPUs with the matrix worker, so it was re-run
clean after the matrix finished (no other job running):

```
npx vitest run benchmark/performance.test.ts  (clean re-run, 1 test, passed)
  100 days |  424.9 ms total | 4.249 ms/day | alive 108/100
  500 days | 2499.7 ms total | 4.999 ms/day | alive 140/100
 1000 days | 6484.5 ms total | 6.484 ms/day | alive 140/100
```

The trajectory is identical across both runs (same alive counts,
same event totals 237/613/1366, same stocks) — only wall-clock time
differs, which is shared-VM noise. The committed `latest.json` + `.md`
hold the CLEAN re-run numbers (4.249 / 4.999 / 6.484 ms/day).

### 2.4 Full suite — 881/881 green

```
npx vitest run tests/   (started 00:55:15 UTC, after the matrix finished)
  Test Files  48 passed (48)
      Tests  881 passed (881)
  Duration  233.23s
```

844 pre-existing + 37 new D6 tests (36 in `d6-qa.test.ts`, 1 playtest).
No failures, no skips. `npx tsc --noEmit` is clean. (844 = C6's 710 +
D1–D5's 126 + the coordinator's 8 integration tests — the arithmetic
checks out.)

---

## 3. Matrix results vs B8 — 20/30, extinct set IDENTICAL to B8

**Run:** chunked driver (`benchmark/matrix-chunk.test.ts` +
`run-matrix-chunks.sh`, worktree-only files), worktree
`~/workspace/chaos-matrix-d6` at `e46c0af`. 30/30 chunks present, no
chunk failed; assemble step exit 0 (1 passed | 1 skipped, 136.75 s
including the determinism re-run). Results committed as
`benchmark/results/p23-tahap-d-check.json` + `.md` (generated
2026-12-04T00:52:37Z, md5-verified identical between worktree and main
repo). Overall 11.45 ms/day (sum of per-run totalMs 2,355 s over
205,625 stepped days).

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
  91/85/98/88/83 in B8, in the Tahap C check, and in this run. The
  starvation trajectory there is untouched by the new systems — the
  worlds die (days 83–98) before persistence can matter.
- **Food-disruption extinct days are byte-identical to the Tahap C
  check:** 1037/1036/1035/1036/1036 in both `p22-tahap-c-check.json`
  and this run. The shift vs B8 (1035 → 1036/1037 on three seeds) is a
  Tahap C Wave 1 integration effect, already documented by C6 — Tahap D
  moved nothing there. It is a 1–2-day delay of an unsurvivable-by-
  construction outage, not a rescue.
- **Final populations among survivors moved vs B8, but are
  byte-identical to Tahap C.** Recovery is 140 on all 5 seeds (B8:
  140/70/70/70/140). Tiny-population is 140/140/70/70/70 (B8:
  70/140/70/70/29). Peaceful seed 7 is 140 (B8: 70) and
  small-population seed 7 is 140 (B8: 70) — including
  small-population seed 42 at 139, exactly as in the Tahap C check.
  Every survivor's final population in this run EQUALS its Tahap C
  value, all 20 of them. Per the brief, numbers were expected to
  differ — against Tahap C they do not at all, which is the strongest
  evidence Tahap D (persistence-only, no sim changes except the
  archive hook) left the trajectory alone.
- **Cost.** Overall 11.45 ms/day vs 11.73 ms/day for the Tahap C check
  computed the same way (sum totalMs / stepped days) — the archive
  hook did not slow the sim; the difference is run-to-run noise on a
  shared VM. The clean 1000-day perf baseline (§2.3, 6.484 ms/day) is
  consistent with the short-run figure being lower than the 10,000-day
  average (late runs carry 140 NPCs and fuller ledgers).

### 3.2 Determinism

- **Harness check (in the assemble step):** peaceful/731942 re-run vs
  the stored chunk, deep-equal excluding timing — PASSED (part of the
  assemble run, exit 0).
- **Spot-check (D6-21, committed test):** low-productivity/7 twice,
  deep-equal excluding timing — PASSED; extinct day 83 both times,
  matching the matrix row. The spot-check deliberately covers the
  low-productivity early-stop branch, which the harness's peaceful
  check does not.

---

## 4. Additional findings (new, from this session)

### OBS-D6-01 — the chronicle question is still open (carryover of OBS-C6-01, needs a contract decision)

`CHRONICLE_MAJOR_EVENT_TYPES` (chronicle.ts) still contains none of
COMBAT / RAID / QUEST_OFFERED / LEGACY, and `main.ts` still pushes
LEGACY straight to `world.events` without calling `recordChronicle`
at all (grep for `recordChronicle` in `main.ts`: no hits; only
`engine.ts` calls it, for engine-emitted events). So nothing Tahap D
changed here: the four Tahap C types remain invisible in the chronicle
panel, exactly as C6 reported. Still a coordinator decision, still not
a gate blocker — no contract says the chronicle must show them — but
the brief's "verify the panel renders the new entries" premise remains
false for the chronicle as built. The Tahap D work does not touch this.

### OBS-D6-02 — `export.ts` docstring is stale about the archive (minor, doc drift)

`importSave`'s docstring still says the archive inside `world` "was
validated as an unknown extra field, i.e. passed through verbatim —
deep validation of the archive is the archive module's job, not this
importer's". That was true before the 56cbead integration wired
`validateArchive` into `validateWorld`; it is false now: `importSave`
deep-validates the archive through `validateGameSave` → `validateWorld`
→ `validateArchive`, and rejects a corrupt one. Pinned by the second
D6-18 test (which PASSES — it pins the real behaviour, it does not
bless the comment). One-line comment fix by the coordinator; not a
gate blocker, and the code is the correct side of the disagreement
(strict validation is the safer behaviour).

### OBS-D6-03 — snapshot failures on autosave fail silently (minor, robustness)

In `main.ts` step(), the snapshot recorded after a successful autosave
is fire-and-forget with an empty catch: `recordSnapshot(adapter,
world).catch(() => {})`. A persistently failing snapshot ring (e.g. a
world that stopped validating mid-run) would therefore never surface
to the player — unlike quota failures, which warn once per session.
Same for non-quota autosave errors, which the surrounding catch
swallows without any message. Nothing observed failing in practice
(all D6 snapshot paths pass); a log line or a one-time warning would
make this visible. Coordinator call; not a gate blocker.

---

## 5. Limitations (what this report does NOT claim)

1. **Matrix complete.** §3 is final (20/30, same extinct set as B8).
   The only remaining matrix-related caveat is the launch history
   (§1.1): one full-matrix launch was killed by SIGTERM, and the
   committed results file is from the chunked re-drive (30/30 chunks
   present, assemble exit 0, determinism re-run identical). The
   assemble step itself initially "failed" on a driver bug of mine
   (the chunk test also ran during an assemble-only invocation and
   threw for missing env vars); the assemble test itself had passed,
   the driver was fixed to skip the chunk test when assembling, and
   the assemble was re-run clean (exit 0). The committed files are
   from the clean re-run (generated 2026-12-04T00:52:37Z).
2. **Live-browser render check NOT done.** The persistence-panel and
   chronicle-panel checks in §2 are headless (HTML-string / adapter
   level). Whether the Save & Snapshots panel mounts and works in the
   real game shell, and whether a real browser reload restores a save,
   needs the parent agent's live-browser pass — flagged, not claimed.
3. **Playtest != the DOM shell.** The headless playtest drives the
   engine + player-action functions with a `main.ts`-mirroring sync,
   not `main.ts` itself. D5's extraction (OBS-C6-02 partially
   resolved: the sync helpers are now exported pure functions and are
   unit-tested, incl. D6-20) narrows the untestable surface to the
   shell wiring itself — a real click-through (save-slot buttons,
   export/import file pickers, death overlay) is still a
   live-browser item.
4. **No player death in the 200-day playtest.** The run had 0 deaths
   (seed 731942, a well-fed player), so its LEGACY-count check
   (LEGACY events == deaths, 0 == 0) is vacuous in that run. Legacy
   itself is covered end-to-end by D6-20 (real engine death step +
   heir inheritance) and by D5's legacy reload test.
5. **No Lebrel used.** No codegen was needed; all tests were written
   by hand. No Lebrel calls were logged, and none were needed.
6. **Perf baseline: two runs, use the clean one.** The §2.3 table
   quotes both: the first run (7.653 / 7.585 / 9.725 ms/day) shared
   1.5 CPUs with the matrix worker and is contention-inflated; the
   committed `latest.json` + `.md` hold the clean re-run after the
   matrix finished (4.249 / 4.999 / 6.484 ms/day, trajectory
   identical). Wall-clock times on this shared VM vary run to run;
   treat the ms/day figures as indicative, not precise.

---

## 6. Gate evaluation — FINAL VERDICT

| # | Criterion | Verdict | Evidence |
|---|---|---|---|
| 1 | Survivors >= 20 of 30 | **PASS** | 20/30 (§3 table) |
| 2 | No B8 survivor newly extinct | **PASS** | All 20 B8 survivor pairs survive again; extinct set identical (low-prod 5/5 + disruption 5/5); extinct days byte-identical to Tahap C (§3.1) |
| 3 | Determinism holds | **PASS** | Harness check peaceful/731942 re-run identical (in-assemble, exit 0) + spot-check D6-21 low-productivity/7 twice identical, extinct day 83 (§3.2) |
| 4 | All regression + adversarial tests pass | **PASS** | 881/881, single run, 233.23 s (§2.4), incl. 37 new D6; tsc clean |
| 5 | Headless playtest: full persistence cycle works | **PASS** | §2.2 (slot save/load, snapshot restore, export/import, day 200 with 139 alive) |

**OVERALL VERDICT: TAHAP D PASSES.** 20/30 survivors with the extinct
set identical to B8 (both extinct scenarios are unsurvivable
by-construction, judged so already in the B8 report); survivor final
populations are byte-identical to the Tahap C check on all 20 pairs,
and extinct days are byte-identical too — the persistence work moved
nothing in the trajectory; determinism holds on two scenario+seed
pairs including the low-productivity early-stop branch; all tests
green; the headless Mortal playtest walks the full persistence cycle
(slot save → load, snapshot restore, export → import) to day 200
without errors. Open items (OBS-D6-01..03) are contract/doc/robustness
questions, not gate blockers.

---

## 7. Remaining work (D6)

1. **DONE — matrix (§3) + full suite (§2.4) + gate (§6).** Results
   copied into the main repo (`benchmark/results/p23-tahap-d-check.json`
   + `.md`, md5-verified); report finalised here. The worktree
   `~/workspace/chaos-matrix-d6` can be removed with `git worktree
   remove --force ~/workspace/chaos-matrix-d6` once the coordinator
   has the results file (kept for now in case a re-check is wanted;
   the chunk driver + 30 chunk files live inside it).
2. **Parent agent (not D6):** live-browser check of the Save &
   Snapshots panel + a real browser reload + a click-through of the
   persistence cycle in the real shell (§5.2, §5.3).
3. **Coordinator decisions (not blockers):** OBS-D6-01 (chronicle list
   vs the four Tahap C types), OBS-D6-02 (one-line docstring fix in
   `export.ts`), OBS-D6-03 (surface snapshot/autosave failures instead
   of swallowing them).

---

## 8. Assumptions

- Default seed 731942; 100 NPCs; 2 villages; 3 factions; cap event
  5000; archive cap 20000; food cap 300/village (frozen facts, P1 baseline).
- "Live play" for the headless playtest = `createWorld(731942)`
  stepped with `SimulationEngine` in Mortal mode, player actions via
  the exported player-action functions, sync mirroring `main.ts`.
- The B8 baseline is `benchmark/results/p22-b8-check.json` (30 runs,
  20 survivors, 10 extinct — the same 10 scenario+seed pairs extinct
  in every run).
- The coordinator's Tahap D decision stands: `syncNpcToPlayer` copies
  from a dead NPC too (IDENTICAL to the old inline block), and the
  archive lives inside `WorldState.eventArchive`, not on the GameSave
  envelope. D6-20 pins the first; D6-03/D6-15/D6-18 pin the second.
