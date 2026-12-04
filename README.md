# CHAOS ENGINE

**The world doesn't wait for you.**

A deterministic, persistent pixel-world simulation game. One hundred
inhabitants live, work, trade, befriend, fight, and die across two
villages and three factions — with or without you. Play as one of them
(Mortal) or watch and intervene from above (Observer).

## What the game is

- **A living world, not a script.** NPCs run a daily loop driven by
  needs (hunger, thirst, energy, social), professions, relationships,
  and faction politics. Seasons change production, food shortages cause
  famine and migration, treaties and rebellions move villages between
  factions, and a chronicle records the big events permanently.
- **Deterministic.** The same seed plus the same steps produces the
  identical world. Your actions are inputs, not randomness: replays of a
  world without player input stay bit-identical.
- **Persistent.** Saves, three manual slots, autosave, snapshots, and
  JSON export/import survive a browser reload.

## Features

- **Two modes.** *Mortal*: you are one inhabitant — move, talk, work,
  take, give, eat, drink, fight, and craft; if you die, you inherit
  another inhabitant and the world goes on. *Observer*: free camera,
  inspect anyone, read the chronicle, and intervene with validated
  world commands (grant food/gold, bless/curse a village, spawn
  resources) — every intervention is recorded in history.
- **10 interacting systems.** Needs and production, economy and
  inter-village trade, politics and rebellion, beliefs, seasons and
  weather, lifecycle (birth, ageing, death), migration, relationships
  (friendship, help, enmity, decay), combat, crafting, quests,
  progression (skills and equipment), and legacy/inheritance.
- **Dialogue.** Deterministic, state-driven conversations: greetings,
  needs, village stock, and faction talk. Talking builds relationships;
  enemies refuse to talk.
- **Persistence.** Game-save envelope v2 (world + player), 3 save slots
  plus an auto slot, a 3-deep snapshot ring, autosave on a configurable
  interval, quota-safe saves, and export/import as JSON files.
- **Phone-friendly.** Landscape layout with a collapsible bottom-sheet
  panel, a portrait rotate nudge you can dismiss, and a virtual D-pad
  on touch devices.
- **Title screen, tutorial, settings.** A main menu (New World /
  Continue / How to Play / Settings), a 6-step first-run tutorial, and
  a settings panel (sound, volume, default speed, autosave interval,
  tutorial, reduce motion).
- **No external assets.** Pixel-art sprites are generated in code and
  all audio is synthesized procedurally with the WebAudio API — no
  image or sound files to download.

## Controls

| Action | Keyboard / mouse | Touch |
| --- | --- | --- |
| Move | WASD / arrow keys, or click a tile to walk there | Virtual D-pad (Mortal mode) |
| Talk | Click an inhabitant next to you | Tap an inhabitant next to you |
| Pan (Observer) | Drag | Drag |
| Zoom | Scroll wheel / Zoom buttons | Pinch (browser) / Zoom buttons |
| Advance a day | `+1 Day` button | `+1 Day` button |
| Pause / speed | Pause, 1× / 2× / 4× buttons | Same buttons |
| Menu / save / load | Header and Menu panel buttons | Same buttons |

## Run it

Requirements: Node.js 20+, npm.

```bash
npm install
npm run dev      # open the Vite URL it prints (default http://localhost:5173)
```

## Test and build

```bash
npm test         # vitest, full suite
npm run build    # tsc + vite build
```

## Saves and slots

- **Save / Load** (header or menu): the auto slot, written on every
  autosave and on manual save.
- **Slots 1–3** (Save & Snapshots panel): manual slots you can save to,
  load, or delete.
- **Snapshots**: the last 3 autosaves are kept as a ring you can restore
  from — restoring rebirths you as a new character in that world.
- **Export / Import**: download a save as JSON, or import one from a
  file. Old P1 saves (world only) still load; the player is rebuilt.

Saves live in the browser's localStorage under the `chaos-engine-*`
keys. Clearing browser storage deletes them — export anything you care
about.

## Settings

Open **Settings** from the title screen or the header button. Settings
are stored in localStorage (`chaos-engine-settings-v1`).

- **Sound** on/off and **Volume** (procedural effects + ambient wind).
- **Default speed** (1× / 2× / 4×) applied at startup.
- **Autosave** interval in simulation days (5 / 10 / 20 / 30).
- **Show tutorial on start** — untick to skip the first-run tutorial;
  **Show tutorial again** replays it immediately.
- **Reduce motion** — disables panel transitions, NPC glide, water shimmer, and the selection pulse.

## Notes and limitations

- The simulation is deterministic; the renderer never mutates world
  state. Player actions go through validated functions, never raw
  state edits.
- The world runs on a daily tick; movement is real-time, everything
  else advances one day at a time.
- Event history is capped (5000 entries, archived beyond that); the
  chronicle keeps only major events, capped at 200 entries.
- Audio starts on your first click or keypress (browser autoplay
  rules); it is silent until then.

See `docs/` for the GDD, architecture, frozen contracts, and acceptance
criteria.
