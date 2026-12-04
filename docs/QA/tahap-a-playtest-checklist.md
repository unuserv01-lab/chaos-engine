# CHAOS ENGINE — Tahap A Manual Playtest Checklist

**For:** Muse (final verification on integrated code — run in a real desktop
browser, not in a test runner).
**Covers:** Tahap A acceptance criteria §11.3 (FROZEN_CONTRACTS.md §11).
**Automated coverage already exists:** `tests/tahap-a-qa.test.ts` (49 tests:
full mortal-day flow, scripted-action determinism, adversarial rejections,
player death/reselect, dead-world stepping, command validation, save/load
round-trip + corruption + v1 migration). Do NOT re-verify those by hand —
this checklist covers only what automation cannot see: the running game in
a browser (rendering, camera, panels, buttons, console errors).

**Setup**
- `cd ~/workspace/chaos-engine-p0/chaos-engine-p0 && npm run dev`
- Open the dev-server URL in a desktop browser (NOT a phone).
- Open DevTools console FIRST and keep it visible the whole session.
- Start from a fresh world: press **New World** once, then reload the page
  and confirm a fresh day-1 world (this also proves the reset path).

**Wiring status at time of writing (2 Dec ~22:50 WIB):** `main.ts` IS wired
to the Tahap A modules — `loadPlayerApi()` on boot, `SceneHooks`
(getPlayerNpc / tryMovePlayer / onTalkRequest / isMortal) passed to
`WorldScene`, Save/Load use the v2 envelope (`api.saveGame` /
`api.loadGame`), panels render into `#inventory-wrap`, `#dialogue-wrap`,
`#observer-wrap`, `#menu-wrap`. If any step below fails, re-check that the
wiring is still in place before blaming the feature (the tree moves fast
during Tahap A — several files were still being edited while this list was
written).

**How to record:** tick ☐ when a step passes; write the observed value
(day, gold, stock, relation) next to it. Any console error = FAIL the whole
run, note the message verbatim, stop, and report it.

---

## 1. Open + HUD (criteria 6)

- [ ] **1.1 Game opens, no console errors.**
  Do: load the page. Observe: Phaser canvas renders terrain + NPC dots;
  sidebar shows WORLD INTELLIGENCE, NPC INSPECTOR, RECENT HISTORY.
  Pass: zero errors/warnings in the console (red text = fail).
- [ ] **1.2 HUD shows the player state.**
  Do: read the HUD bar / metrics panel. Observe: current day, player
  food/water/gold, population alive, mode (Mortal). Pass: numbers are
  present and sane (day 1, gold 0, population 100).
- [ ] **1.3 Mode buttons reflect the current mode.**
  Do: note which of **Mortal** / **Observer** is highlighted.
  Pass: Mortal is active on a fresh world.

## 2. Mortal movement (criterion 1)

- [ ] **2.1 WASD moves the player one tile per keypress.**
  Do: press `D` once. Observe: the highlighted player NPC moves one tile
  right; the HUD/camera does not jump. Repeat with `W`/`A`/`S`.
  Pass: each key moves exactly one orthogonal tile; arrow keys do the same.
- [ ] **2.2 Click-to-move walks the player to the clicked tile.**
  Do: click a plains tile 4–5 tiles away. Observe: the player walks there
  step by step (not a teleport). Pass: arrives on the clicked tile.
- [ ] **2.3 Water blocks movement.**
  Do: walk/click toward a blue (water) tile. Observe: the player stops at
  the shore and never enters the water. Pass: position unchanged after
  attempting to step into water.
- [ ] **2.4 Camera follows the player in Mortal mode.**
  Do: walk 10+ tiles in one direction. Observe: the camera scrolls so the
  player stays in view. Pass: player never walks off-screen.
- [ ] **2.5 Diagonal keys do nothing.**
  Do: press `W`+`D` together (or Q/E if bound). Observe: no diagonal step.
  Pass: position unchanged (orthogonal-only movement).

## 3. Talk / dialogue (criterion 2)

- [ ] **3.1 Clicking an adjacent NPC opens the dialogue panel.**
  Do: walk next to an NPC (1 tile away) and click them. Observe: the
  dialogue panel shows lines with topics (greet / how-are-you / village /
  faction). Pass: 8 lines, speaker is that NPC, text mentions the NPC's
  village/faction.
- [ ] **3.2 Relation rises by exactly +2 after the first talk.**
  Do: open the NPC inspector BEFORE talking (note relation, likely 0),
  talk, then re-open the inspector. Observe: relation toward the player
  is +2. Pass: exactly +2, not +4 or +0.
- [ ] **3.3 Talking again the same day gives dialogue but no more +2.**
  Do: talk to the same NPC a second time the same day, check the
  inspector again. Observe: lines still show, relation unchanged.
  Pass: relation stays at +2 (cooldown works).
- [ ] **3.4 Distant NPCs cannot be talked to.**
  Do: click an NPC 3+ tiles away. Observe: no dialogue panel (or a
  "too far" message). Pass: no lines, no relation change.
- [ ] **3.5 Dialogue reflects the world (spot-check).**
  Do: talk to an NPC from Ashford, then one from Mossreach. Observe: the
  village lines name the correct village. Pass: no Ashford line from a
  Mossreach NPC.

## 4. Work / take / give / eat (criterion 3)

- [ ] **4.1 Work at the village grants gold and adds stock.**
  Do: stand inside Ashford (within 3 tiles of its centre) and use Work.
  Observe: player gold +5; village food stock +5 (farmer). Pass: both
  numbers move by exactly 5. (Merchant body: village gold +5 instead.)
- [ ] **4.2 Second work the same day is rejected.**
  Do: press Work again the same day. Observe: gold unchanged, a
  rejection message (or disabled button). Pass: gold stays.
- [ ] **4.3 Take moves food from village stock to inventory.**
  Do: take 5 food. Observe: inventory shows food 5; village stock −5;
  a PLAYER_TAKE entry appears in RECENT HISTORY. Pass: all three.
- [ ] **4.4 Take is capped at 5/day/village.**
  Do: try to take 1 more food the same day (or 6 in one go). Observe:
  rejected, inventory and stock unchanged. Pass: no change.
- [ ] **4.5 Give raises the recipient's relation by +5.**
  Do: give 2 food to the adjacent NPC; check the inspector. Observe:
  inventory −2; that NPC's relation toward the player +5.
  Pass: exactly +5 (from +2 after talk → +7 total).
- [ ] **4.6 Eat/drink from inventory relieves needs.**
  Do: note hunger/thirst in the inspector (or HUD), eat 1 food, drink 1
  water. Observe: hunger −25, thirst −25; inventory −1 each.
  Pass: both needs drop; eating with empty inventory is rejected.

## 5. Observer mode (criterion 4)

- [ ] **5.1 Switching to Observer changes the camera and the panels.**
  Do: click **Observer**. Observe: Mortal highlight moves to Observer;
  camera no longer follows the player; the observer panel (command list)
  appears. Pass: free camera, command list visible.
- [ ] **5.2 Free pan + zoom work in Observer.**
  Do: drag the map to pan; scroll to zoom. Observe: view moves/zooms
  freely. Pass: can reach both villages and the map edges.
- [ ] **5.3 Inspector still works in Observer.**
  Do: click any NPC. Observe: inspector shows needs, relations,
  memories. Pass: same detail as in Mortal.
- [ ] **5.4 GRANT_FOOD works and is recorded in history.**
  Do: run GRANT_FOOD on Ashford, amount 50. Observe: Ashford food +50;
  RECENT HISTORY shows an OBSERVER_INTERVENTION entry with the amount.
  Pass: stock moves and the event is listed.
- [ ] **5.5 BLESS twice in a row is rejected.**
  Do: BLESS Ashford, then BLESS it again immediately. Observe: first
  accepted (food/water +20), second rejected with a cooldown message.
  Pass: second changes nothing.
- [ ] **5.6 An invalid command is rejected with a reason.**
  Do: try an unknown command type, or GRANT_FOOD amount 0 / 101.
  Observe: a rejection message; no stock or history change.
  Pass: nothing changes.
- [ ] **5.7 Observer cannot move the player.**
  Do: press `WASD` in Observer mode. Observe: the player NPC does not
  move. Pass: position unchanged.
- [ ] **5.8 Switching back to Mortal restores follow + control.**
  Do: click **Mortal**. Observe: camera returns to the player; WASD
  moves again. Pass: control restored.

## 6. Save / load after reload (criterion 5)

- [ ] **6.1 Save, reload the browser, load — state is restored.**
  Do: play (move, talk, work, take) so gold/inventory/relations are
  non-zero. Note day, gold, inventory, position. Press **Save**. Reload
  the page (F5). Press **Load**. Observe: day, gold, inventory, player
  position, and relations match the noted values. Pass: all match.
- [ ] **6.2 A fresh boot auto-loads the save.**
  Do: after 6.1, reload the page WITHOUT pressing Load. Observe: the
  game starts from the saved day/state, not a new day-1 world.
  Pass: state matches the save.
- [ ] **6.3 Autosave every 10 days (verify wiring).**
  Do: advance 10+ days with +1 Day / speed, WITHOUT pressing Save, then
  reload and Load. Observe: state is from ~day 11, not day 1.
  Pass: day ≥ 10 restored. NOTE: `maybeAutosave` exists in
  `src/persistence/gameSave.ts` — if this step fails, check whether
  `main.ts` actually calls it in the tick loop; that wiring was NOT
  confirmed at the time this list was written.
- [ ] **6.4 New World really starts a new world.**
  Do: press **New World**. Observe: day 1, fresh seed, gold 0, empty
  inventory. Pass: nothing from the old world survives.

## 7. Pause / speed / day stepping (criterion 6)

- [ ] **7.1 Pause freezes the simulation.**
  Do: press **Pause** (or set speed 0). Observe: the day counter stops;
  NPCs stop acting. Press again to resume. Pass: day frozen while paused.
- [ ] **7.2 Speed buttons change the tick rate.**
  Do: set 2×, then 4×. Observe: days advance noticeably faster than 1×.
  Pass: 4× visibly faster than 1×.
- [ ] **7.3 +1 Day steps exactly one day.**
  Do: note the day, press **+1 Day**. Observe: day +1, one round of NPC
  actions/economy applied. Pass: exactly +1.

## 8. Player death (criterion: death does not reset the world)

Automated tests cover reselect + dead-world stepping
(`tests/tahap-a-qa.test.ts`). Manual check is optional and slow — only do
it if time permits:

- [ ] **8.1 (Optional) The world continues after the player body dies.**
  Do: play until the player NPC dies (long session), or ask Muse for a
  debug hook. Observe: play continues from another NPC's body;
  inventory/gold/reputation carry over; the world (day, villages,
  history) is NOT reset. Pass: same world, new body.

## 9. Console + stability (criterion 6)

- [ ] **9.1 No console errors during the whole session.**
  Observe: the console stayed clean through sections 1–8.
  Pass: zero errors. (One error = fail the run, paste it verbatim.)
- [ ] **9.2 No visible glitch: panels, canvas, and buttons all render.**
  Observe: no overlapping/broken panels, no blank canvas, no button
  that does nothing when clicked. Pass: everything reachable works.

---

## Sign-off

- Date/time of run: _______________
- Browser + version: _______________
- Dev server URL: _______________
- Result: ☐ PASS (all boxes ticked, console clean) / ☐ FAIL (list below)
- Failures (step number + what was observed + console text):
  1.
  2.
- Notes / surprises:
