import Phaser from "phaser";
import { createWorld } from "./world/generator/createWorld";
import { SimulationEngine } from "./simulation/engine";
import { WorldScene } from "./rendering/WorldScene";
import type { SceneHooks } from "./rendering/WorldScene";
import { loadPlayerApi, syncNpcToPlayer, syncPlayerToNpc } from "./rendering/playerApi";
import type { PlayerApi } from "./rendering/playerApi";
import { LocalStorageAdapter } from "./persistence/adapter";
import { listSlots, saveToSlot, loadFromSlot, deleteSlot } from "./persistence/slots";
import type { SaveSlotId } from "./persistence/slots";
import { listSnapshots, recordSnapshot, restoreSnapshotFromRing } from "./persistence/snapshotStore";
import { exportSave, importSave, saveWithQuotaCheck } from "./persistence/export";
import { mountPersistencePanel } from "./interface/persistencePanel";
import type { WorldState, PlayerState, Resource, Village, WorldEvent } from "./core/types";
import { npcName, villageName, factionName, formatEventLine, formatNeeds, deriveGoal, relationshipLabel, formatMemory, formatInventory } from "./interface/format";
import { playerStatusLines } from "./interface/playerCharacter";
import { deriveHud } from "./rendering/hud";
import { seasonOf, weatherOf, yearOf } from "./simulation/ecology/seasons";
import { hudBarHtml, inventoryPanelHtml, dialoguePanelHtml, observerPanelHtml, menuPanelHtml } from "./interface/panels";
import { mountChroniclePanel } from "./interface/chroniclePanel";
import { buildChronicle, recordChronicle } from "./simulation/history/chronicle";
import { checkQuestProgress } from "./simulation/quests/quests";
import { acceptQuest } from "./simulation/quests/quests";
import { resolveLegacy } from "./simulation/legacy/legacy";
import { playerAttack } from "./simulation/combat/combat";
import { craftPlayerItem } from "./simulation/crafting/crafting";
import { gainPlayerSkillXp } from "./simulation/progression/progression";
import {
  combatPanelHtml,
  craftingPanelHtml,
  questLogPanelHtml,
  progressionPanelHtml,
  legacyPanelHtml,
  isAttackable,
} from "./interface/tahapCPanels";
// Tahap E (E4): title menu, first-run tutorial, settings, procedural audio.
import { loadSettings, saveSettings, applyReduceMotion, settingsPanelHtml, readSettingsForm } from "./interface/settings";
import type { GameSettings } from "./interface/settings";
import {
  createTutorialProgress,
  advanceTutorial,
  skipTutorial,
  markTutorialDone,
  clearTutorialDone,
  shouldShowTutorial,
  tutorialOverlayHtml,
} from "./interface/tutorial";
import type { TutorialProgress } from "./interface/tutorial";
import { mountMainMenu } from "./interface/mainMenu";
import { ensureAudio, playSfx, setAudioEnabled, setAudioVolume, startAmbient } from "./rendering/audio";
import type { SfxName } from "./rendering/audio";
import { SAVE_KEY } from "./persistence/adapter";
import "./style.css";

let world: WorldState;
let player: PlayerState;
let api: PlayerApi;
let engine: SimulationEngine;
let game: Phaser.Game | undefined;
let scene: WorldScene | undefined;
let speed = 1;
let selectedNpcId = "npc_0001";
let lastAutosaveDay = -1;
// Tahap D: the browser-storage-full warning is shown once per session,
// not on every autosave tick.
let quotaWarned = false;
// Tahap D (OBS-D6-03): a failed snapshot recording warns once per
// session instead of failing silently — the saves themselves are unaffected.
let snapshotWarned = false;
// Tahap C (C5, death/legacy UI): the most recent inheritance, shown as a
// death overlay until dismissed (or a new world / load clears it).
let lastLegacy: { deadName: string; heirName: string; inheritedGold: number; day: number } | null = null;
// Tahap E (E4): player settings, first-run tutorial state, title-menu
// lifetime, and audio start-up. None of these touch simulation state.
let settings: GameSettings = loadSettings();
let loadedFromSave = false;
let audioStarted = false;
let tutorialProgress: TutorialProgress = createTutorialProgress();
let closeMainMenu: (() => void) | null = null;
// Last feedback message per panel-msg id (see setMsg).
const panelMsgs: Record<string, string> = {};

const adapter = new LocalStorageAdapter();
const app = document.querySelector<HTMLDivElement>("#app")!;

app.innerHTML = `
<header>
  <div><strong>CHAOS ENGINE</strong><small>THE WORLD DOESN'T WAIT FOR YOU.</small></div>
  <nav>
    <button id="mode-mortal">Mortal</button>
    <button id="mode-observer">Observer</button>
    <button id="pause">Pause</button>
    <button data-speed="1">1×</button>
    <button data-speed="2">2×</button>
    <button data-speed="4">4×</button>
    <button id="day">+1 Day</button>
    <button id="zoom-in">Zoom +</button>
    <button id="zoom-out">Zoom −</button>
    <button id="zoom-reset">Reset Cam</button>
    <button id="save">Save</button>
    <button id="load">Load</button>
    <button id="reset">New World</button>
    <button id="settings-btn">Settings</button>
    <button id="panel-toggle">Panels</button>
  </nav>
</header>
<div id="hud-bar-wrap"></div>
<main>
  <section class="game-wrap"><div id="game"></div>
    <div id="dpad" aria-label="Movement pad">
      <button class="dpad-up" data-dpad-dx="0" data-dpad-dy="-1" aria-label="Move up">▲</button>
      <button class="dpad-left" data-dpad-dx="-1" data-dpad-dy="0" aria-label="Move left">◀</button>
      <button class="dpad-right" data-dpad-dx="1" data-dpad-dy="0" aria-label="Move right">▶</button>
      <button class="dpad-down" data-dpad-dx="0" data-dpad-dy="1" aria-label="Move down">▼</button>
    </div>
  </section>
  <aside>
    <h2 id="panel-title">WORLD INTELLIGENCE</h2>
    <div id="metrics"></div>
    <div id="inventory-wrap"></div>
    <div id="dialogue-wrap"></div>
    <div id="observer-wrap"></div>
    <div id="menu-wrap"></div>
    <div id="chronicle-wrap"></div>
    <div id="persistence-wrap"></div>
    <div id="combat-wrap"></div>
    <div id="crafting-wrap"></div>
    <div id="quest-wrap"></div>
    <div id="progression-wrap"></div>
    <div id="legacy-wrap"></div>
    <h2>NPC INSPECTOR</h2>
    <div id="inspector"></div>
    <h2>RECENT HISTORY</h2>
    <ol id="events"></ol>
    <p class="hint">Move: WASD / arrows · Click a tile to walk there · Click an inhabitant next to you to talk · Observer: drag to pan, scroll to zoom.</p>
  </aside>
</main>
<div id="menu-overlay-root"></div>
<div id="tutorial-overlay-root"></div>
<div id="settings-overlay-root"></div>
<div id="rotate-overlay">
  <div class="panel ce-rotate-card">
    <h3>ROTATE YOUR PHONE</h3>
    <div class="panel-line">Chaos Engine plays best in landscape: the world on the left, your panels below. Rotate your phone sideways for the full view.</div>
    <button data-action="dismiss-rotate" id="btn-dismiss-rotate">Continue in portrait</button>
  </div>
</div>
`;

const hooks: SceneHooks = {
  getPlayerNpc: () => api.getPlayerNpc(world, player),
  tryMovePlayer: (dx, dy) => {
    const ok = api.movePlayer(world, player, dx, dy);
    if (ok) renderPanels();
    return ok;
  },
  onTalkRequest: (npcId) => {
    openDialogue(npcId);
  },
  isMortal: () => world.mode === "mortal",
};

function mount(): void {
  game?.destroy(true);
  scene = new WorldScene(world, hooks, (id) => {
    selectedNpcId = id;
    renderInspector(id);
    renderPanels();
  });
  game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: "game",
    width: 768,
    height: 768,
    pixelArt: true,
    backgroundColor: "#111713",
    scene: [scene],
    scale: {
      mode: Phaser.Scale.FIT,
      autoCenter: Phaser.Scale.CENTER_BOTH,
    },
  });
}

function syncModeButtons(): void {
  const mortal = document.querySelector<HTMLButtonElement>("#mode-mortal");
  const observer = document.querySelector<HTMLButtonElement>("#mode-observer");
  if (mortal) mortal.classList.toggle("active", world.mode === "mortal");
  if (observer) observer.classList.toggle("active", world.mode === "observer");
}

function renderHud(): void {
  const wrap = document.querySelector<HTMLDivElement>("#hud-bar-wrap");
  if (wrap) wrap.innerHTML = hudBarHtml(deriveHud(world, player, selectedNpcId));
}

function renderMetrics(): void {
  const title = document.querySelector<HTMLElement>("#panel-title");
  const metrics = document.querySelector<HTMLDivElement>("#metrics");
  if (!title || !metrics) return;
  if (world.mode === "mortal") {
    title.textContent = "YOUR CHARACTER";
    // The player NPC is player.npcId — NOT the P1 placeholder "first living
    // NPC" (getPlayerCharacter). After a death + reselect the two coincide,
    // but only player.npcId is correct during the transient window.
    const npc = api.getPlayerNpc(world, player);
    if (!npc || !npc.alive) {
      const alive = world.npcs.filter(n => n.alive).length;
      metrics.innerHTML =
        `<div class="metric"><span>You are dead</span><b>The world goes on.</b></div>` +
        `<div class="metric"><span>World day</span><b>${world.day}</b></div>` +
        `<div class="metric"><span>Population</span><b>${alive}</b></div>`;
    } else {
      metrics.innerHTML = playerStatusLines(npc, world).map(line => {
        const idx = line.indexOf(": ");
        if (idx < 0) return `<div class="metric"><span>${line}</span></div>`;
        return `<div class="metric"><span>${line.slice(0, idx)}</span><b>${line.slice(idx + 2)}</b></div>`;
      }).join("");
    }
  } else {
    title.textContent = "WORLD INTELLIGENCE";
    const alive = world.npcs.filter(n => n.alive).length;
    const food = world.villages.reduce((sum, v) => sum + v.stock.food, 0);
    const water = world.villages.reduce((sum, v) => sum + v.stock.water, 0);
    const avgHunger = Math.round(world.npcs.filter(n => n.alive).reduce((s, n) => s + n.needs.hunger, 0) / Math.max(1, alive));
    const factionRows = world.factions
      .map(f => `<div class="metric"><span>${factionName(world, f.id)}</span><b>influence ${f.influence}</b></div>`)
      .join("");
    metrics.innerHTML = `
      <div class="metric"><span>World day</span><b>${world.day}</b></div>
      <div class="metric"><span>Population</span><b>${alive}</b></div>
      <div class="metric"><span>Food stock</span><b>${food}</b></div>
      <div class="metric"><span>Water stock</span><b>${water}</b></div>
      <div class="metric"><span>Average hunger</span><b>${avgHunger}</b></div>
      <div class="metric"><span>Recorded events</span><b>${world.events.length}</b></div>
    ` + factionRows;
  }
  // Tahap B integration (Muse): season + weather are pure functions of
  // (seed, day) — one row in every mode so the season is always visible.
  const season = seasonOf(world.day);
  const weather = weatherOf(world.seed, world.day);
  const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
  metrics.innerHTML += `<div class="metric"><span>Season</span><b>${cap(season)}, Year ${yearOf(world.day)} · ${cap(weather)}</b></div>`;
  syncModeButtons();
  const invWrap = document.querySelector<HTMLDivElement>("#inventory-wrap");
  if (invWrap) invWrap.style.display = world.mode === "mortal" ? "block" : "none";
  const obsWrap = document.querySelector<HTMLDivElement>("#observer-wrap");
  if (obsWrap) obsWrap.style.display = world.mode === "observer" ? "block" : "none";
}

function renderInspector(npcId: string): void {
  const el = document.querySelector<HTMLDivElement>("#inspector");
  if (!el) return;
  const npc = world.npcs.find(n => n.id === npcId);
  if (!npc) {
    el.innerHTML = `<div class="metric"><span>No inhabitant selected.</span></div>`;
    return;
  }
  const rels = Object.entries(npc.relationships)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .slice(0, 3);
  const relHtml = rels.length
    ? rels.map(([id, value]) =>
        `<div class="metric"><span>${npcName(world, id)} (${relationshipLabel(value)})</span><b>${value}</b></div>`
      ).join("")
    : `<div class="metric"><span>Relationships</span><b>None yet</b></div>`;
  const mems = npc.memories.slice(-5).reverse();
  const memHtml = mems.length
    ? mems.map(m => `<div class="inspector-line">${formatMemory(m)}</div>`).join("")
    : `<div class="inspector-line">No memories yet.</div>`;
  // Tahap C (C5, combat): the inspector IS the target selection — an
  // Attack button appears here when the selected NPC is a hostile
  // in-range target for the player (same rule as the combat panel).
  let attackHtml = "";
  if (world.mode === "mortal") {
    const playerNpc = api.getPlayerNpc(world, player);
    if (playerNpc && playerNpc.alive && isAttackable(playerNpc, npc)) {
      attackHtml = `<button data-action="attack" data-target="${npc.id}" id="btn-attack-inspector">Attack ${npc.name}</button>`;
    }
  }
  el.innerHTML = `
    <div class="metric"><span>Name</span><b>${npc.name}</b></div>
    <div class="metric"><span>Age</span><b>${npc.age}</b></div>
    <div class="metric"><span>Profession</span><b>${npc.profession}</b></div>
    <div class="metric"><span>Village</span><b>${villageName(world, npc.villageId)}</b></div>
    <div class="metric"><span>Faction</span><b>${factionName(world, npc.factionId)}</b></div>
    <div class="inspector-line">${formatNeeds(npc)}</div>
    <div class="metric"><span>Current goal</span><b>${deriveGoal(npc)}</b></div>
    <div class="metric"><span>Carrying</span><b>${formatInventory(npc)}</b></div>
    <div class="metric"><span>Status</span><b>${npc.alive ? "Alive" : "Dead"}</b></div>
    ${attackHtml}
    ${relHtml}
    ${memHtml}
  `;
}

function renderInventory(): void {
  const el = document.querySelector<HTMLDivElement>("#inventory-wrap");
  if (el) el.innerHTML = inventoryPanelHtml(player);
  restoreMsg("inventory-msg");
}

function renderObserver(): void {
  const el = document.querySelector<HTMLDivElement>("#observer-wrap");
  if (el) el.innerHTML = observerPanelHtml(world, player, selectedNpcId);
  restoreMsg("command-msg");
}

// Wave 2 integration (Muse, 3 Des 2026): one shared chronicle panel,
// visible in BOTH modes (B7's brief asks for Observer panel + Mortal
// menu — a single wrap after #menu-wrap covers both with one code path
// instead of two mounts of the same content). Re-mounted on every
// renderPanels() pass like the other panels.
function renderChronicle(): void {
  const el = document.querySelector<HTMLDivElement>("#chronicle-wrap");
  mountChroniclePanel(world, el);
}

// Tahap C (C5): the five new player-facing panels. Combat, crafting,
// quests and progression are Mortal-only (they act through the player
// character); the legacy overlay shows in either mode until dismissed.
function renderCombat(): void {
  const el = document.querySelector<HTMLDivElement>("#combat-wrap");
  if (!el) return;
  el.style.display = world.mode === "mortal" ? "block" : "none";
  if (world.mode === "mortal") {
    el.innerHTML = combatPanelHtml(world, player);
    restoreMsg("combat-msg");
  }
}

function renderCrafting(): void {
  const el = document.querySelector<HTMLDivElement>("#crafting-wrap");
  if (!el) return;
  el.style.display = world.mode === "mortal" ? "block" : "none";
  if (world.mode === "mortal") {
    el.innerHTML = craftingPanelHtml(player);
    restoreMsg("crafting-msg");
  }
}

function renderQuests(): void {
  const el = document.querySelector<HTMLDivElement>("#quest-wrap");
  if (!el) return;
  el.style.display = world.mode === "mortal" ? "block" : "none";
  if (world.mode === "mortal") {
    el.innerHTML = questLogPanelHtml(world, player);
    restoreMsg("quest-msg");
  }
}

function renderProgression(): void {
  const el = document.querySelector<HTMLDivElement>("#progression-wrap");
  if (!el) return;
  el.style.display = world.mode === "mortal" ? "block" : "none";
  if (world.mode === "mortal") {
    const npc = api.getPlayerNpc(world, player);
    el.innerHTML = npc
      ? progressionPanelHtml(player, npc.profession)
      : `<div class="panel" id="progression-panel"><h3>SKILLS &amp; EQUIPMENT</h3><div class="panel-line">You have no living character.</div></div>`;
  }
}

function renderLegacy(): void {
  const el = document.querySelector<HTMLDivElement>("#legacy-wrap");
  if (!el) return;
  el.innerHTML = legacyPanelHtml(lastLegacy);
}

function renderMenu(): void {
  const el = document.querySelector<HTMLDivElement>("#menu-wrap");
  if (!el) return;
  el.innerHTML = menuPanelHtml();
  const pauseBtn = el.querySelector<HTMLButtonElement>('[data-action="toggle-pause"]');
  if (pauseBtn) pauseBtn.textContent = speed === 0 ? "Resume" : "Pause";
  el.querySelectorAll<HTMLButtonElement>("[data-speed]").forEach((b) => {
    b.classList.toggle("active", b.dataset.speed === String(speed));
  });
  restoreMsg("player-action-msg");
  restoreMsg("menu-msg");
}

/**
 * Tahap D: the Save & Snapshots panel (slots + snapshot ring). Async by
 * nature (storage reads) — fire-and-forget; a late resolve only
 * re-renders this panel, never the game state.
 */
function renderPersistence(): void {
  const el = document.querySelector<HTMLDivElement>("#persistence-wrap");
  if (!el) return;
  Promise.all([listSlots(adapter), listSnapshots(adapter)])
    .then(([slots, snapshots]) => mountPersistencePanel(slots, snapshots, el))
    .catch(() => {});
}

function renderPanels(): void {
  // Tahap E (E4): the D-pad is Mortal-only — CSS hides it otherwise.
  document.body.classList.toggle("mode-mortal", world.mode === "mortal");
  renderHud();
  renderMetrics();
  renderInventory();
  renderObserver();
  renderMenu();
  renderChronicle();
  renderPersistence();
  renderCombat();
  renderCrafting();
  renderQuests();
  renderProgression();
  renderLegacy();
  const events = document.querySelector<HTMLOListElement>("#events");
  if (events) {
    events.innerHTML = world.events
      .slice(-12)
      .reverse()
      .map((e) => `<li>${formatEventLine(e, world)}</li>`)
      .join("");
  }
}

function openDialogue(npcId: string): void {
  const wrap = document.querySelector<HTMLDivElement>("#dialogue-wrap");
  if (!wrap) return;
  const target = world.npcs.find((n) => n.id === npcId);
  if (!target || !target.alive) {
    wrap.innerHTML = `<div class="panel" id="dialogue-panel"><h3>—</h3><div class="panel-msg">They are gone.</div><button data-action="close-dialogue" id="btn-close-dialogue">Close</button></div>`;
    return;
  }
  const before = target.relationships[player.npcId] ?? 0;
  const playerNpc = api.getPlayerNpc(world, player);
  if (!playerNpc) {
    wrap.innerHTML = dialoguePanelHtml(target, villageName(world, target.villageId), [], null, "You have no living character.");
    return;
  }
  const lines = api.talkTo(world, player, npcId);
  if (lines === null) {
    // B6: talkTo returns null for "too far" AND for an enemy refusal.
    // Tell them apart so an enemy gets the refusal message, not the
    // distance one. Rule mirrors dialogue.ts applyTalkEffects (NPC's view
    // of the player ≤ -50 refuses) + the talk distance (Manhattan ≤ 1).
    const rel = target.relationships[player.npcId] ?? 0;
    const adjacent =
      Math.abs(playerNpc.x - target.x) + Math.abs(playerNpc.y - target.y) <= 1;
    const msg =
      rel <= -50 && adjacent
        ? "They refuse to talk to you."
        : "Too far away — move next to them first.";
    sfx("error");
    wrap.innerHTML = dialoguePanelHtml(target, villageName(world, target.villageId), [], null, msg);
    return;
  }
  const after = target.relationships[player.npcId] ?? 0;
  sfx("talk");
  wrap.innerHTML = dialoguePanelHtml(target, villageName(world, target.villageId), lines, after - before);
  renderPanels();
}

function closeDialogue(): void {
  const wrap = document.querySelector<HTMLDivElement>("#dialogue-wrap");
  if (wrap) wrap.innerHTML = "";
}

function findPlayerVillage(): Village | undefined {
  const npc = api.getPlayerNpc(world, player);
  if (!npc) return undefined;
  return world.villages.find(
    (v) => Math.max(Math.abs(v.x - npc.x), Math.abs(v.y - npc.y)) <= 3
  );
}

function setMsg(id: string, text: string): void {
  // Feedback messages survive panel re-renders: renderPanels() rebuilds
  // each panel's innerHTML, which wipes #inventory-msg / #command-msg /
  // #menu-msg / #player-action-msg. The last message per id is kept here
  // and re-injected after every render (restoreMsg). Without this, action
  // feedback ("Command accepted", "You eat some food", "Saved on day N")
  // never survives a tick — the playtest showed #command-msg empty after
  // a successful GRANT_FOOD even though the event was created.
  panelMsgs[id] = text;
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

function restoreMsg(id: string): void {
  const text = panelMsgs[id];
  if (!text) return;
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

// ---- Tahap E (E4): audio, settings, title menu, tutorial ----

/** Play one sound effect. Audio is best-effort: it must never break play. */
function sfx(name: SfxName): void {
  try {
    playSfx(name);
  } catch {
    // No audio context yet, or audio unavailable — ignore.
  }
}

/** Apply settings to the live game (speed, audio, motion) and persist them. */
function applySettings(next: GameSettings): void {
  settings = next;
  saveSettings(next);
  // Don't yank the player out of Pause: the setting is the DEFAULT speed.
  if (speed !== 0) speed = next.speed;
  try {
    setAudioEnabled(next.audioEnabled);
    setAudioVolume(next.volume);
  } catch {
    // Audio unavailable — settings still apply to everything else.
  }
  applyReduceMotion(next);
}

function openSettingsPanel(): void {
  const root = document.querySelector<HTMLDivElement>("#settings-overlay-root");
  if (!root) return;
  root.innerHTML = `<div class="ce-overlay" id="settings-overlay">${settingsPanelHtml(settings)}</div>`;
  const panel = root.querySelector<HTMLElement>("#settings-panel");
  if (!panel) return;
  // Any control change applies + persists immediately.
  panel.addEventListener("change", () => {
    applySettings(readSettingsForm(panel, settings));
    renderMenu();
  });
  // The volume slider applies live while dragging.
  panel.addEventListener("input", (e: Event) => {
    const target = e.target as HTMLElement | null;
    if (target && target.id === "settings-volume") {
      applySettings(readSettingsForm(panel, settings));
    }
  });
}

function closeSettingsPanel(): void {
  const root = document.querySelector<HTMLDivElement>("#settings-overlay-root");
  if (root) root.innerHTML = "";
}

function renderTutorialOverlay(): void {
  const root = document.querySelector<HTMLDivElement>("#tutorial-overlay-root");
  if (!root) return;
  root.innerHTML = `<div class="ce-overlay" id="tutorial-overlay">${tutorialOverlayHtml(tutorialProgress)}</div>`;
}

function openTutorial(): void {
  tutorialProgress = createTutorialProgress();
  renderTutorialOverlay();
}

function closeTutorial(): void {
  const root = document.querySelector<HTMLDivElement>("#tutorial-overlay-root");
  if (root) root.innerHTML = "";
  markTutorialDone();
}

/** First-run gate: show the tutorial once the title menu is out of the way. */
function maybeShowFirstRunTutorial(): void {
  if (shouldShowTutorial(settings.showTutorial)) openTutorial();
}

async function showMainMenu(): Promise<void> {
  const root = document.querySelector<HTMLDivElement>("#menu-overlay-root");
  if (!root) return;
  // Continue is offered when any save exists: the auto slot, a manual
  // slot, or a legacy P1 world-only save (all of which loadGame reads).
  let hasSave = loadedFromSave;
  try {
    const slots = await listSlots(adapter);
    const legacy = await adapter.loadRaw(SAVE_KEY);
    hasSave = hasSave || slots.length > 0 || legacy !== null;
  } catch {
    // Storage unreadable — the menu still opens, Continue stays hidden.
  }
  closeMainMenu = mountMainMenu(root, hasSave, {
    onNewWorld: () => {
      hideMainMenu();
      doNewWorld();
    },
    onContinue: () => {
      hideMainMenu();
      // init() already auto-loaded the save behind the menu; only load
      // when the world on screen did not come from a save.
      if (!loadedFromSave) doLoad();
    },
    onHowToPlay: () => {
      openTutorial();
    },
    onSettings: () => {
      openSettingsPanel();
    },
    onClose: () => {
      closeMainMenu = null;
      maybeShowFirstRunTutorial();
    },
  });
}

function hideMainMenu(): void {
  if (closeMainMenu) {
    closeMainMenu();
    closeMainMenu = null;
  }
}

/** AudioContext needs a user gesture (autoplay rules): start on the first one. */
function armFirstGestureAudio(): void {
  const start = (): void => {
    if (audioStarted) return;
    audioStarted = true;
    try {
      ensureAudio();
      if (settings.audioEnabled) startAmbient();
    } catch {
      // Audio unavailable — the game plays silent.
    }
  };
  document.addEventListener("pointerdown", start, { once: true });
  document.addEventListener("keydown", start, { once: true });
}

function doSave(): void {
  // Tahap D: saveWithQuotaCheck so a full browser storage reports a clear
  // message instead of a generic failure; the previous save stays intact.
  saveWithQuotaCheck(adapter, world, player)
    .then((r) => {
      if (r.ok) {
        sfx("save");
        setMsg("menu-msg", `Saved on day ${world.day}.`);
      } else if (r.reason === "quota") {
        setMsg(
          "menu-msg",
          "Storage full — save kept the last good version. Export your save to back it up, then delete old saves.",
        );
      } else if (r.reason === "invalid") {
        setMsg("menu-msg", "Save failed: invalid game state.");
      } else {
        setMsg("menu-msg", "Save failed, try again.");
      }
    })
    .catch((err: unknown) =>
      setMsg("menu-msg", `Save failed: ${err instanceof Error ? err.message : String(err)}`)
    );
}

/**
 * Shared reload sequence for every load path (Load button, load-slot,
 * restore-snapshot, import): swap the world + player, backfill the
 * chronicle for pre-B7 saves, reset the autosave clock, and rebuild the
 * engine + panels. Tahap D.
 */
function applyLoadedWorld(newWorld: WorldState, newPlayer: PlayerState, msg: string): void {
  world = newWorld;
  player = newPlayer;
  lastLegacy = null;
  // Wave 2 (B7): backfill the chronicle for saves made before it
  // existed — ONLY when the field is missing. Never rebuild
  // unconditionally: the event ledger is capped at 5000, so a rebuild
  // would lose pre-cap history the stored chronicle still holds.
  if (world.chronicle === undefined) buildChronicle(world);
  lastAutosaveDay = world.day;
  engine = new SimulationEngine(world);
  mount();
  renderPanels();
  renderInspector(selectedNpcId);
  setMsg("menu-msg", msg);
}

function doLoad(): void {
  api
    .loadGame(adapter)
    .then((loaded) => {
      if (!loaded) {
        sfx("error");
        setMsg("menu-msg", "No save found.");
        return;
      }
      applyLoadedWorld(loaded.world, loaded.player, `Loaded save from day ${loaded.world.day}.`);
    })
    .catch((err: unknown) =>
      setMsg("menu-msg", `Load failed: ${err instanceof Error ? err.message : String(err)}`)
    );
}

function doNewWorld(): void {
  if (!window.confirm("Start a new world? The current world will be lost.")) return;
  world = createWorld(Date.now() >>> 0);
  player = api.createPlayer(world);
  lastLegacy = null;
  lastAutosaveDay = world.day;
  engine = new SimulationEngine(world);
  mount();
  renderPanels();
  renderInspector(selectedNpcId);
  setMsg("menu-msg", "A new world begins.");
}

function step(days = 1): void {
  for (let i = 0; i < days; i++) {
    // In Mortal mode the player NPC's position is player-controlled, so the
    // engine must exclude it from wandering; in Observer mode it lives its
    // own life like any other NPC.
    engine.excludeNpcId = world.mode === "mortal" ? player.npcId : undefined;
    // One inventory for one character (FROZEN_CONTRACTS §11.2, Tahap D/D5):
    // the pre/post-step sync lives in playerApi.ts now (syncPlayerToNpc /
    // syncNpcToPlayer) so the round-trip is unit-testable. Player -> NPC
    // before the step (Mortal only: in Observer the NPC lives its own life
    // and its stock must not be overwritten with a stale mirror), NPC ->
    // player after the step (both modes, so the panel mirrors the body's
    // real stock and survives a mode switch). Tahap C: the same
    // one-character rule covers equipment and skills.
    if (world.mode === "mortal") {
      syncPlayerToNpc(world, player);
    }
    engine.stepDay();
    // Tahap C: quest progress needs the player, who lives outside
    // WorldState. Completed quests are checked once per day here; their
    // events are pushed straight to the ledger like player/actions.ts
    // does (QUEST_COMPLETED is not a B7 chronicle event).
    const questEvents: WorldEvent[] = [];
    checkQuestProgress(world, player, (e) => questEvents.push(e));
    for (const e of questEvents) {
      world.events.push(e);
      // Tahap C (C5, quests): surface QUEST_COMPLETED rewards in the
      // quest panel's message area, not just the event feed.
      if (e.type === "QUEST_COMPLETED") {
        const quest = (world.quests ?? []).find((q) => q.id === e.data["questId"]);
        if (quest) {
          const rewardParts: string[] = [];
          if (quest.reward.gold !== undefined) rewardParts.push(`+${quest.reward.gold} gold`);
          if (quest.reward.reputation !== undefined) {
            rewardParts.push(
              `+${quest.reward.reputation.amount} reputation with ${factionName(world, quest.reward.reputation.factionId)}`,
            );
          }
          setMsg(
            "quest-msg",
            `Quest completed: ${quest.title} — ${rewardParts.length ? rewardParts.join(", ") : "no reward"}.`,
          );
        }
      }
    }
    // Tahap E (E4): autosave interval comes from settings, not the frozen
    // 10-day constant in gameSave.ts — the save itself still goes through
    // the existing saveGame path (same envelope, same validation).
    if (world.day - lastAutosaveDay >= settings.autosaveDays) {
      api
        .saveGame(adapter, world, player)
        .then(() => {
          recordSnapshot(adapter, world).catch(() => {
            if (!snapshotWarned) {
              snapshotWarned = true;
              setMsg("menu-msg", "Could not record a snapshot — your saves are unaffected.");
            }
          });
          lastAutosaveDay = world.day;
        })
        .catch((err: unknown) => {
          if (!quotaWarned && err instanceof Error && /quota/i.test(err.message)) {
            quotaWarned = true;
            setMsg(
              "menu-msg",
              "Storage full — autosave paused. Export your save to back it up.",
            );
          }
        });
    }
    const npc = api.getPlayerNpc(world, player);
    // Tahap D (D5): the post-step mirror is syncNpcToPlayer (playerApi.ts).
    // It copies from the corpse exactly like the old inline block did, so
    // the legacy step below inherits the corpse's POST-step pockets
    // (Tahap C no-duplication, C6-04). Coordinator decision, Tahap D.
    syncNpcToPlayer(world, player);
    if (!npc || !npc.alive) {
      if (npc && !npc.alive && world.mode === "mortal") {
        // Tahap C (legacy): the player NPC died. The heir is the living
        // NPC who valued them most (or the first living NPC); the
        // player's gold, inventory, equipment, reputation and skills move
        // with them. The body's pockets are NOT settled to the village —
        // they are the player's pockets (see legacy.ts).
        const dead = npc;
        const legacy = resolveLegacy(world, dead.id, player);
        player = { ...player, npcId: legacy.newPlayerNpcId };
        const legacyEvent: WorldEvent = {
          id: `event_${String(world.nextEventNumber++).padStart(6, "0")}`,
          day: world.day,
          type: "LEGACY",
          actorId: dead.id,
          targetId: legacy.newPlayerNpcId,
          data: { from: dead.id, to: legacy.newPlayerNpcId, gold: legacy.inheritedGold },
          consequences: [],
        };
        world.events.push(legacyEvent);
        // Amendment 4 Dec 2026 (owner-approved): LEGACY is a chronicle
        // event now. It is pushed to the ledger directly here (not via
        // the engine), so record it live — buildChronicle on load would
        // only backfill it for saves whose chronicle is still undefined.
        recordChronicle(world, legacyEvent);
        const next = api.getPlayerNpc(world, player);
        if (next && next.alive) {
          // Tahap C (C5, death/legacy UI): the LEGACY event above carries
          // the inheritance; show the summary in the message area AND as
          // a dismissible death overlay until the player continues.
          lastLegacy = {
            deadName: dead.name,
            heirName: next.name,
            inheritedGold: legacy.inheritedGold,
            day: world.day,
          };
          sfx("death");
          setMsg(
            "menu-msg",
            `Your character ${dead.name} died. You are now ${next.name} — inherited ${legacy.inheritedGold} gold.`,
          );
        }
      } else {
        player = api.reselectPlayer(world, player);
        const next = api.getPlayerNpc(world, player);
        // Re-sync from the new body immediately so the panels don't show
        // the dead body's pockets until the next step.
        if (next && next.alive) {
          player.inventory = { ...next.inventory };
          player.equipment = next.equipment ? { ...next.equipment } : undefined;
          player.skills = next.skills ? { ...next.skills } : undefined;
          setMsg("menu-msg", `Your character died. You are now ${next.name}.`);
        }
      }
    }
  }
  renderPanels();
  renderInspector(selectedNpcId);
}

function startLoop(): void {
  let last = 0;
  let accumulator = 0;
  function loop(now: number): void {
    if (last === 0) last = now;
    const delta = Math.min(1000, now - last);
    last = now;
    if (speed > 0) {
      accumulator += delta * speed;
      while (accumulator >= 1500) {
        step(1);
        accumulator -= 1500;
      }
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
}

async function init(): Promise<void> {
  api = await loadPlayerApi();
  const loaded = await api.loadGame(adapter).catch(() => null);
  loadedFromSave = loaded !== null;
  if (loaded) {
    world = loaded.world;
    player = loaded.player;
    // Wave 2 (B7): backfill the chronicle for saves made before it
    // existed — only when the field is missing (see doLoad).
    if (world.chronicle === undefined) buildChronicle(world);
  } else {
    world = createWorld();
    try {
      player = api.createPlayer(world);
    } catch {
      player = { npcId: "", inventory: {}, gold: 0, reputation: {} };
    }
  }
  lastAutosaveDay = world.day;
  // Tahap E (E4): apply stored settings before the first frame — default
  // speed, audio switch/volume, reduce-motion class.
  speed = settings.speed;
  try {
    setAudioEnabled(settings.audioEnabled);
    setAudioVolume(settings.volume);
  } catch {
    // Audio unavailable — the game plays silent.
  }
  applyReduceMotion(settings);
  engine = new SimulationEngine(world);
  mount();
  renderPanels();
  renderInspector(selectedNpcId);

  document.addEventListener("click", (e: MouseEvent) => {
    const t = (e.target as HTMLElement).closest("[data-action]") as HTMLElement | null;
    if (!t) return;
    const action = t.dataset.action;
    switch (action) {
      case "eat": {
        const r = api.eatFromInventory(world, player);
        setMsg("inventory-msg", r.ok ? "You eat some food." : (r.reason ?? "Cannot eat."));
        renderPanels();
        break;
      }
      case "drink": {
        const r = api.drinkFromInventory(world, player);
        setMsg("inventory-msg", r.ok ? "You drink some water." : (r.reason ?? "Cannot drink."));
        renderPanels();
        break;
      }
      case "close-inventory": {
        const w = document.querySelector<HTMLDivElement>("#inventory-wrap");
        if (w) w.style.display = "none";
        break;
      }
      case "close-dialogue": {
        closeDialogue();
        break;
      }
      case "work": {
        const v = findPlayerVillage();
        if (!v) {
          sfx("error");
          setMsg("player-action-msg", "You must be inside a village to work.");
          break;
        }
        const r = api.workAtVillage(world, player, v.id);
        if (!r.ok) sfx("error");
        setMsg(
          "player-action-msg",
          r.ok ? `You worked at ${v.name} and earned ${r.goldEarned ?? 0} gold.` : (r.reason ?? "Cannot work.")
        );
        renderPanels();
        break;
      }
      case "take": {
        const v = findPlayerVillage();
        if (!v) {
          sfx("error");
          setMsg("player-action-msg", "You must be inside a village to take.");
          break;
        }
        const resource = ((document.querySelector("#take-resource") as HTMLSelectElement | null)?.value ?? "food") as Resource;
        const amount = Math.min(5, Math.max(1, parseInt((document.querySelector("#take-amount") as HTMLInputElement | null)?.value ?? "1", 10) || 1));
        const r = api.takeFromVillage(world, player, v.id, resource, amount);
        if (!r.ok) sfx("error");
        setMsg(
          "player-action-msg",
          r.ok ? `Took ${amount} ${resource} from ${v.name}.` : (r.reason ?? "Cannot take."),
        );
        renderPanels();
        break;
      }
      case "give": {
        const npc = world.npcs.find((n) => n.id === selectedNpcId);
        if (!npc || !npc.alive) {
          sfx("error");
          setMsg("player-action-msg", "Select a living NPC first.");
          break;
        }
        const resource = ((document.querySelector("#give-resource") as HTMLSelectElement | null)?.value ?? "food") as Resource;
        const amount = Math.min(5, Math.max(1, parseInt((document.querySelector("#give-amount") as HTMLInputElement | null)?.value ?? "1", 10) || 1));
        const r = api.giveToNpc(world, player, selectedNpcId, resource, amount);
        if (!r.ok) sfx("error");
        setMsg(
          "player-action-msg",
          r.ok ? `Gave ${amount} ${resource} to ${npc.name}.` : (r.reason ?? "Cannot give."),
        );
        renderPanels();
        break;
      }
      case "attack": {
        // Tahap C (C5, combat): the caller passes an emit that pushes the
        // event straight to the ledger — COMBAT is a B7 chronicle event,
        // so it must be recorded, not swallowed.
        const targetId = t.dataset.target ?? "";
        const target = world.npcs.find((n) => n.id === targetId);
        const r = playerAttack(world, player.npcId, targetId, (e) => world.events.push(e));
        if (r.ok) {
          sfx("attack");
          const name = target ? target.name : targetId;
          const outcome = (r.damage ?? 0) > 0
            ? `You hit ${name} for ${r.damage} damage${r.targetDied ? " — they died." : "."}`
            : `You missed ${name}.`;
          setMsg("combat-msg", outcome);
        } else {
          sfx("error");
          setMsg("combat-msg", r.reason ?? "Cannot attack.");
        }
        renderPanels();
        renderInspector(selectedNpcId);
        break;
      }
      case "craft": {
        // Tahap C (C5, crafting): the engine only auto-grants XP to NPC
        // craftsmen — the player needs this explicit grant. 2 XP per
        // successful craft mirrors the equipped-craftsman daily rate in
        // simulateProgression (1 base + 1 equipped bonus).
        const recipeId = t.dataset.recipe ?? "";
        const r = craftPlayerItem(player, recipeId);
        if (r.ok) {
          sfx("craft");
          gainPlayerSkillXp(player, "craftsman", 2);
          // Keep the player NPC's mirror in step: equipment/inventory
          // live on the body too, and the next step() sync is Mortal-only
          // before the step — sync now so combat/progression read the
          // freshly crafted gear immediately.
          const body = api.getPlayerNpc(world, player);
          if (body) {
            body.inventory = { ...player.inventory };
            body.equipment = player.equipment ? { ...player.equipment } : undefined;
          }
          setMsg("crafting-msg", `Crafted ${recipeId} (+2 craftsman XP).`);
        } else {
          sfx("error");
          setMsg("crafting-msg", r.reason ?? "Cannot craft.");
        }
        renderPanels();
        break;
      }
      case "accept-quest": {
        const questId = t.dataset.quest ?? "";
        const r = acceptQuest(world, questId, player.npcId);
        if (!r.ok) sfx("error");
        else sfx("quest");
        const quest = (world.quests ?? []).find((q) => q.id === questId);
        setMsg(
          "quest-msg",
          r.ok
            ? `Quest accepted: ${quest ? quest.title : questId}.`
            : (r.reason ?? "Cannot accept quest."),
        );
        renderPanels();
        break;
      }
      case "close-legacy": {
        lastLegacy = null;
        renderPanels();
        break;
      }
      case "execute-command": {
        const type = (document.querySelector("#cmd-type") as HTMLSelectElement | null)?.value ?? "GRANT_FOOD";
        const villageId = (document.querySelector("#cmd-village") as HTMLSelectElement | null)?.value ?? "";
        const amount = Math.min(100, Math.max(1, parseInt((document.querySelector("#cmd-amount") as HTMLInputElement | null)?.value ?? "10", 10) || 10));
        const resource = (document.querySelector("#cmd-resource") as HTMLSelectElement | null)?.value ?? "food";
        const command = { type, actorId: player.npcId, payload: { targetId: villageId, amount, resource } };
        const r = api.executeCommand(world, command);
        if (r.accepted) {
          // executeCommand ALREADY pushed result.events into world.events —
          // do NOT push again (that duplicated every intervention event).
          setMsg("command-msg", `Command accepted: ${type} on ${villageName(world, villageId)}.`);
        } else {
          sfx("error");
          setMsg("command-msg", r.reason ?? "Command rejected.");
        }
        renderPanels();
        break;
      }
      case "toggle-pause": {
        speed = speed === 0 ? 1 : 0;
        renderMenu();
        renderHud();
        break;
      }
      case "set-speed": {
        speed = Number(t.dataset.speed ?? "1") || 1;
        renderMenu();
        renderHud();
        break;
      }
      case "save-game": {
        doSave();
        break;
      }
      case "load-game": {
        doLoad();
        break;
      }
      case "new-world": {
        doNewWorld();
        break;
      }
      // Tahap D: save slots, snapshot restore, export/import.
      case "save-slot": {
        const slot = (t.dataset.slot ?? "") as SaveSlotId;
        if (slot !== "slot-1" && slot !== "slot-2" && slot !== "slot-3") {
          setMsg("menu-msg", "Unknown save slot.");
          break;
        }
        saveToSlot(adapter, slot, world, player)
          .then(() => {
            sfx("save");
            setMsg("menu-msg", `Saved to ${slot} on day ${world.day}.`);
            renderPanels();
          })
          .catch((err: unknown) => {
            const msg = err instanceof Error ? err.message : String(err);
            setMsg(
              "menu-msg",
              /quota/i.test(msg)
                ? "Storage full — slot kept the last good version. Export your save to back it up."
                : `Save to ${slot} failed: ${msg}`,
            );
          });
        break;
      }
      case "load-slot": {
        const slot = (t.dataset.slot ?? "") as SaveSlotId;
        if (slot !== "auto" && slot !== "slot-1" && slot !== "slot-2" && slot !== "slot-3") {
          setMsg("menu-msg", "Unknown save slot.");
          break;
        }
        loadFromSlot(adapter, slot)
          .then((loaded) => {
            if (!loaded) {
              setMsg("menu-msg", `No save in ${slot}.`);
              return;
            }
            applyLoadedWorld(loaded.world, loaded.player, `Loaded ${slot} from day ${loaded.world.day}.`);
          })
          .catch((err: unknown) =>
            setMsg("menu-msg", `Load failed: ${err instanceof Error ? err.message : String(err)}`)
          );
        break;
      }
      case "delete-slot": {
        const slot = (t.dataset.slot ?? "") as SaveSlotId;
        if (slot !== "slot-1" && slot !== "slot-2" && slot !== "slot-3") {
          setMsg("menu-msg", "Only manual slots can be deleted.");
          break;
        }
        deleteSlot(adapter, slot)
          .then(() => {
            setMsg("menu-msg", `Deleted ${slot}.`);
            renderPanels();
          })
          .catch((err: unknown) =>
            setMsg("menu-msg", `Delete failed: ${err instanceof Error ? err.message : String(err)}`)
          );
        break;
      }
      case "restore-snapshot": {
        const index = Number(t.dataset.index ?? "-1");
        restoreSnapshotFromRing(adapter, index)
          .then((restored) => {
            if (!restored.ok) {
              setMsg("menu-msg", `Snapshot restore failed: ${restored.error}`);
              return;
            }
            // A snapshot stores the world only: the player is reborn as
            // the first living NPC with a default state (gold/inventory
            // from the snapshot timeline do not carry over — the body's
            // pockets sync back on the next step).
            const freshPlayer = api.createPlayer(restored.world);
            const name = api.getPlayerNpc(restored.world, freshPlayer)?.name ?? "a new character";
            applyLoadedWorld(
              restored.world,
              freshPlayer,
              `Restored snapshot from day ${restored.world.day}. You are now ${name}.`,
            );
          })
          .catch((err: unknown) =>
            setMsg("menu-msg", `Snapshot restore failed: ${err instanceof Error ? err.message : String(err)}`)
          );
        break;
      }
      case "export-save": {
        try {
          const json = exportSave(world, player);
          const blob = new Blob([json], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `chaos-engine-save-day-${world.day}.json`;
          a.click();
          URL.revokeObjectURL(url);
          setMsg("menu-msg", `Exported save from day ${world.day}.`);
        } catch (err: unknown) {
          setMsg("menu-msg", `Export failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        break;
      }
      case "import-save": {
        document.querySelector<HTMLInputElement>("#import-file")?.click();
        break;
      }
      // Tahap E (E4): tutorial, settings, portrait-rotate overlay.
      case "tutorial-next": {
        sfx("click");
        tutorialProgress = advanceTutorial(tutorialProgress);
        if (tutorialProgress.finished) {
          closeTutorial();
        } else {
          renderTutorialOverlay();
        }
        break;
      }
      case "tutorial-skip": {
        tutorialProgress = skipTutorial(tutorialProgress);
        closeTutorial();
        break;
      }
      case "tutorial-dont-show": {
        settings = { ...settings, showTutorial: false };
        saveSettings(settings);
        closeTutorial();
        break;
      }
      case "open-settings": {
        openSettingsPanel();
        break;
      }
      case "close-settings": {
        closeSettingsPanel();
        break;
      }
      case "replay-tutorial": {
        clearTutorialDone();
        openTutorial();
        break;
      }
      case "dismiss-rotate": {
        document.querySelector("#rotate-overlay")?.classList.add("dismissed");
        break;
      }
    }
  });

  // Tahap D: file import uses event delegation (the menu panel — and its
  // hidden file input — is rebuilt on every renderPanels), so the
  // listener lives on document, not on the input itself.
  document.addEventListener("change", (e: Event) => {
    const input = e.target as HTMLInputElement | null;
    if (!input || input.id !== "import-file" || !input.files || input.files.length === 0) return;
    const file = input.files[0];
    // Reset so the same file can be picked again after a failed import.
    input.value = "";
    file
      .text()
      .then((text) => {
        const result = importSave(text);
        if (!result.ok) {
          setMsg("menu-msg", `Import failed: ${result.error}`);
          return;
        }
        applyLoadedWorld(result.world, result.player, `Imported save from day ${result.world.day}.`);
      })
      .catch((err: unknown) =>
        setMsg("menu-msg", `Import failed: ${err instanceof Error ? err.message : String(err)}`)
      );
  });

  document.querySelector("#mode-mortal")!.addEventListener("click", () => {
    world.mode = "mortal";
    scene?.centerOnPlayer();
    renderPanels();
  });
  document.querySelector("#mode-observer")!.addEventListener("click", () => {
    world.mode = "observer";
    renderPanels();
  });
  document.querySelector("#day")!.addEventListener("click", () => {
    sfx("day");
    step();
  });
  document.querySelector("#pause")!.addEventListener("click", (e) => {
    const button = e.currentTarget as HTMLButtonElement;
    speed = speed === 0 ? 1 : 0;
    button.textContent = speed === 0 ? "Resume" : "Pause";
    renderMenu();
  });
  document.querySelectorAll<HTMLButtonElement>("[data-speed]").forEach((button) => {
    button.addEventListener("click", () => {
      speed = Number(button.dataset.speed);
    });
  });
  document.querySelector("#zoom-in")!.addEventListener("click", () => scene?.zoomIn());
  document.querySelector("#zoom-out")!.addEventListener("click", () => scene?.zoomOut());
  document.querySelector("#zoom-reset")!.addEventListener("click", () => scene?.resetCamera());
  document.querySelector("#save")!.addEventListener("click", () => doSave());
  document.querySelector("#load")!.addEventListener("click", () => doLoad());
  document.querySelector("#reset")!.addEventListener("click", () => doNewWorld());
  // Tahap E (E4): header Settings button + landscape panel toggle.
  document.querySelector("#settings-btn")!.addEventListener("click", () => openSettingsPanel());
  document.querySelector("#panel-toggle")!.addEventListener("click", () => {
    document.body.classList.toggle("panels-collapsed");
  });

  // Tahap E (E4): virtual D-pad — pointer events, Mortal only, reusing the
  // existing tryMovePlayer path (no new movement code). CSS hides the pad
  // on fine-pointer devices; the body class hides it in Observer mode.
  document.addEventListener("pointerdown", (e: PointerEvent) => {
    const btn = (e.target as HTMLElement).closest("[data-dpad-dx]") as HTMLElement | null;
    if (!btn) return;
    e.preventDefault();
    if (world.mode !== "mortal") return;
    const dx = Number(btn.dataset.dpadDx ?? "0");
    const dy = Number(btn.dataset.dpadDy ?? "0");
    if (hooks.tryMovePlayer(dx, dy)) sfx("move");
  });

  armFirstGestureAudio();
  void showMainMenu();

  startLoop();
}

void init();