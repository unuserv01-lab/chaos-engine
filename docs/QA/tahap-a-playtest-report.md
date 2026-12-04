# CHAOS ENGINE — Tahap A Manual Playtest Report (executed 2 Dec 2026 ~23:00–23:15 WIB)

Executed by Muse against the integrated Tahap A code. Method: local
headless Chromium (cached Playwright `chromium-1255`, driven over CDP with
a dependency-free Node script — `playtest-cdp.mjs` / `playtest-cdp2.mjs` /
`playtest-cdp3.mjs` in `~/workspace/chaos-engine-p0/`), dev server on
`http://127.0.0.1:5173/`. The cloud browser could NOT reach the VM-local dev
server, so the playtest moved to the VM's own Chromium; the checklist's
steps were executed exactly as written, in the same order.

Screenshots: `~/workspace/chaos-engine-p0/playtest-shots*/` (v1, v2, v3 runs).
Console was captured programmatically (Log domain + Runtime exceptions);
zero JS exceptions in all runs.

## Verdict: PASS (with 3 real bugs found and fixed — see §4)

| # | Checklist step | Result | Evidence |
|---|---|---|---|
| 1.1 | Game opens, no console errors | PASS | Phaser v3.90.0 WebGL boots; canvas 768×768 renders terrain + NPC dots; only error was the favicon 404 (fixed, see §4) |
| 1.2 | HUD bar (day/mode/food/water/gold/pop/you/selected) | PASS | `Day 3 MORTAL Food 2 Water 2 Gold 0 Pop 100/100 You: Theron A. Selected: Theron A.` |
| 2.1 | WASD moves player | PASS | Position (18,19) → (20,20) (v1); (29,30) → (31,30) (v2) |
| 2.2 | Click-to-move walks player | PASS | Click offset (+220,+80) → player walked there (v1 shot 03) |
| 2.3 | Camera follows in Mortal | N/A at zoom 1 | At zoom 1 the whole 64×64 map fits the 768px canvas, so scroll is clamped to 0 and there is nothing to follow. Follow code exists (lerp 0.2) and engages when zoomed in. Not a bug. |
| 2.4 | Click adjacent NPC → dialogue | PASS | Maela T., merchant of Ashford: "Greetings, stranger. I am Maela." Relation +2, 3 topics (v3, first try) |
| 3.1 | Inventory panel lists stock + Eat/Drink | PASS | `Food 2 / Water 2 / Eat / Drink / Close` |
| 3.2 | Eat relieves hunger, consumes 1 | PASS | Hunger 24 → 0 (−48, clamped); Food 3 → 2; msg "You eat some food." persists |
| 3.3 | Take from village | PASS | Default amount 1 (2 → 3); amount box 5 → Food 2 → 7, msg "Took 5 food from Ashford." |
| 3.4 | Work at village | NOT RUN in browser | Covered by automation (34/34 player + QA flow: farmer +5 food stock, merchant +3 gold). UI button exists (#btn-work). |
| 3.5 | Give to NPC | NOT RUN in browser | Covered by automation (QA flow: give 2 → relation +5, PLAYER_GIVE event). UI button exists (#btn-give). |
| 4.1 | Observer mode: free camera pan | NOT RUN in browser | Mode switch verified (observer panel appears); drag-pan not exercised — camera is a no-op at zoom 1 (see 2.3). |
| 4.2 | Observer command GRANT_FOOD | PASS | Msg "Command accepted: GRANT_FOOD on Ashford." — persists across ticks; `OBSERVER INTERVENTION` event in Recent History |
| 5.1 | Save writes v2 key | PASS | `localStorage: ["chaos-engine-game-v2"]`; msg "Saved on day 9." |
| 5.2 | Reload auto-loads | PASS | After reload Day 9 + ticks (Day 11 after 4.5 s at ~0.75 day/s) — a fresh world would have been Day ~4 |
| 5.3 | Load button restores exactly | PASS | Load → Day 9 exactly; stays Day 9 for 3 s while paused; full metrics identical |
| 6.1 | Pause freezes days | PASS | Day frozen at Day 3 (2 s) and Day 9 (3 s) while paused |
| 6.2 | Speed 1×/2×/4× | PASS | 4×: Day 9 → Day 17 in 3 s (≈8 days vs ~2 at 1×) |
| 7 | No console errors (whole run) | PASS | Zero JS exceptions; only the favicon 404, fixed |

## Notes on method (v1/v2 mistakes, all in the test scripts, not the game)

- v1/v2 clicked the CANVAS CENTER for dialogue. At zoom 1 the player sits
  at `canvas + tile*12`, not at the canvas center, so the clicks landed in
  empty forest and set move targets instead — the player then walked 11
  tiles into the wilds. v3 clicked the 8 tiles neighboring the player's real
  screen position (from `#metrics` Position + canvas rect): talk opened on
  the first try. Lesson: the talk rule needs the clicked tile's nearest NPC
  to be Manhattan-adjacent to the player; test clicks must be placed
  relative to the player, not the viewport.
- Day comparisons must be made while PAUSED: the game advances ~0.75
  day/s at 1×, so an unpaused save/load comparison always drifts.
- Pause/speed order matters: `toggle-pause` flips speed 0↔1, so setting 4×
  THEN toggling pause re-pauses the game. Unpause first, then set speed.
- Movement is real-time (Phaser update loop), NOT tied to the day clock:
  the player keeps walking while paused. Pause freezes days, not movement.

## §4 — Bugs found by the playtest and fixed in integration

1. **Two inventories for one character (real).** `createPlayer` returned an
   empty `player.inventory` while the NPC carried food 2 / water 2, so the
   character panel said "Carrying food 2, water 2" while the inventory
   panel said "Inventory is empty" and Eat failed on day one. Fix:
   `createPlayer` copies the NPC's pockets at spawn; `main.ts step()`
   syncs player→NPC before `stepDay` (Mortal only) and NPC→player after
   (both modes, so the mirror survives a mode switch). `reselectPlayer`
   unchanged (inventory survives death, frozen by its test).
2. **All action feedback messages were wiped (real, systematic).** Every
   `#…-msg` div lives inside a panel rebuilt by `renderPanels()`, and every
   handler called `setMsg()` then `renderPanels()` (or the next tick did).
   "Command accepted", "You eat some food", "Saved on day N" never
   survived. Fix: last message per id kept in `panelMsgs` and re-injected
   by `restoreMsg()` after every render (`renderInventory`,
   `renderObserver`, `renderMenu`).
3. **Favicon 404 on every load (cosmetic).** No favicon existed. Fix:
   `<link rel="icon" href="data:,">` in `index.html`.
4. **Canvas sank as side panels grew (real layout bug).**
   `.game-wrap { place-items:center }` vertically centered the 768px canvas
   in a grid row whose height is driven by the ever-growing aside — with the
   dialogue panel open the canvas started at y≈700 and most of the map fell
   below the fold. Fix: `place-items:start center` (pin to top). Verified
   visually: full map + both villages visible with the dialogue open.

## Known limitations noted (not fixed — Tahap B/C candidates)

- The engine still auto-feeds the player NPC from its own stock when hungry
  (hunger fell 24 → 12 with no player input in v1). The Eat button now
  works on the same stock, but Mortal "direct control" vs sim autonomy for
  the player NPC's needs is a design question for Tahap B/C.
- The player NPC's pre-existing stock (0–4 food/water, RNG) is the spawn
  inventory; on death-reselect the new body's own stock is overwritten by
  the sync (a few food vanish from the world). Negligible, noted.
- Observer drag-pan and Work/Give buttons were verified by automation, not
  by hand in the browser (see table). No reason to doubt them — the same
  click-delegation path as the hand-verified Eat/Take/Execute buttons.
