/**
 * Game settings (Tahap E, Agent E4).
 *
 * Plain data + persistence via the key/value store in src/persistence
 * (the quality gate confines browser storage access to that layer). No
 * simulation imports, no DOM imports: this module never touches browser
 * storage directly, so it also loads in a node test environment (where it
 * behaves as "no stored settings"). The panel HTML builder lives here
 * too so the settings UI and the stored shape cannot drift apart;
 * main.ts owns the mounting and the wiring to audio / speed / autosave.
 */
import { kvGet, kvSet } from "../persistence/kv";

/** Everything the player can tune from the Settings panel. */
export interface GameSettings {
  /** Master audio switch (E3 audio module). */
  audioEnabled: boolean;
  /** Master volume, 0..1. */
  volume: number;
  /** Default simulation speed: 1, 2 or 4. */
  speed: number;
  /** Autosave interval in simulation days. */
  autosaveDays: number;
  /** Show the first-run tutorial overlay. */
  showTutorial: boolean;
  /** Disable non-essential motion (panel transitions, D-pad feedback). */
  reduceMotion: boolean;
}

export const DEFAULT_SETTINGS: GameSettings = {
  audioEnabled: true,
  volume: 0.5,
  speed: 1,
  autosaveDays: 10,
  showTutorial: true,
  reduceMotion: false,
};

/** Key for the settings envelope. Versioned: bump on shape change. */
export const SETTINGS_KEY = "chaos-engine-settings-v1";

/** Allowed simulation speeds. Anything else falls back to the default. */
export const ALLOWED_SPEEDS: readonly number[] = [1, 2, 4];

/** Allowed autosave intervals (days) offered by the panel. */
export const ALLOWED_AUTOSAVE_DAYS: readonly number[] = [5, 10, 20, 30];

/** Load settings from the key/value store, merged over the defaults. Corrupt JSON -> defaults. */
export function loadSettings(): GameSettings {
  const raw = kvGet(SETTINGS_KEY);
  if (raw === null) return { ...DEFAULT_SETTINGS };
  try {
    return mergeSettings(JSON.parse(raw) as unknown);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

/** Persist settings to the key/value store. A storage failure is swallowed: settings are best-effort. */
export function saveSettings(s: GameSettings): void {
  kvSet(SETTINGS_KEY, JSON.stringify(s));
}

function clampVolume(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_SETTINGS.volume;
  return Math.min(1, Math.max(0, value));
}

function validSpeed(value: unknown): number {
  return typeof value === "number" && ALLOWED_SPEEDS.includes(value)
    ? value
    : DEFAULT_SETTINGS.speed;
}

function validAutosaveDays(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_SETTINGS.autosaveDays;
  const days = Math.floor(value);
  if (days < 1) return DEFAULT_SETTINGS.autosaveDays;
  // Cap the interval: a hand-edited blob (e.g. 1e9) must not be able to
  // silently disable autosave. The panel only offers 5/10/20/30.
  return Math.min(days, 365);
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/**
 * Merge one stored value over the defaults. Unknown / out-of-range fields
 * fall back to the default instead of throwing — a hand-edited or
 * older-version blob must never break startup.
 */
export function mergeSettings(stored: unknown): GameSettings {
  if (stored === null || typeof stored !== "object" || Array.isArray(stored)) {
    return { ...DEFAULT_SETTINGS };
  }
  const s = stored as Partial<GameSettings>;
  return {
    audioEnabled: asBoolean(s.audioEnabled, DEFAULT_SETTINGS.audioEnabled),
    volume: clampVolume(s.volume),
    speed: validSpeed(s.speed),
    autosaveDays: validAutosaveDays(s.autosaveDays),
    showTutorial: asBoolean(s.showTutorial, DEFAULT_SETTINGS.showTutorial),
    reduceMotion: asBoolean(s.reduceMotion, DEFAULT_SETTINGS.reduceMotion),
  };
}

/** Apply the reduce-motion flag to the document root (CSS does the rest). */
export function applyReduceMotion(s: GameSettings): void {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle("reduce-motion", s.reduceMotion);
}

/** Settings panel markup. main.ts mounts it and wires the inputs. */
export function settingsPanelHtml(s: GameSettings): string {
  const speedOptions = ALLOWED_SPEEDS.map(
    (v) => `<option value="${v}"${s.speed === v ? " selected" : ""}>${v}×</option>`,
  ).join("");
  const autosaveOptions = ALLOWED_AUTOSAVE_DAYS.map(
    (v) => `<option value="${v}"${s.autosaveDays === v ? " selected" : ""}>Every ${v} days</option>`,
  ).join("");
  return [
    '<div class="panel" id="settings-panel">',
    "<h3>SETTINGS</h3>",
    `<label class="settings-row"><span>Sound</span><input type="checkbox" id="settings-audio"${s.audioEnabled ? " checked" : ""}></label>`,
    `<label class="settings-row"><span>Volume</span><input type="range" id="settings-volume" min="0" max="1" step="0.05" value="${s.volume}"></label>`,
    `<label class="settings-row"><span>Default speed</span><select id="settings-speed">${speedOptions}</select></label>`,
    `<label class="settings-row"><span>Autosave</span><select id="settings-autosave">${autosaveOptions}</select></label>`,
    `<label class="settings-row"><span>Show tutorial on start</span><input type="checkbox" id="settings-show-tutorial"${s.showTutorial ? " checked" : ""}></label>`,
    `<label class="settings-row"><span>Reduce motion</span><input type="checkbox" id="settings-reduce-motion"${s.reduceMotion ? " checked" : ""}></label>`,
    '<button data-action="replay-tutorial" id="btn-replay-tutorial">Show tutorial again</button>',
    '<button data-action="close-settings" id="btn-close-settings">Close</button>',
    '<div class="panel-msg" id="settings-msg"></div>',
    "</div>",
  ].join("");
}

/**
 * Read the current values out of a mounted settings panel. Missing inputs
 * keep the value from `current` — a partial panel never wipes a setting.
 */
export function readSettingsForm(root: HTMLElement, current: GameSettings): GameSettings {
  const audio = root.querySelector<HTMLInputElement>("#settings-audio");
  const volume = root.querySelector<HTMLInputElement>("#settings-volume");
  const speed = root.querySelector<HTMLSelectElement>("#settings-speed");
  const autosave = root.querySelector<HTMLSelectElement>("#settings-autosave");
  const showTutorial = root.querySelector<HTMLInputElement>("#settings-show-tutorial");
  const reduceMotion = root.querySelector<HTMLInputElement>("#settings-reduce-motion");
  return {
    audioEnabled: audio ? audio.checked : current.audioEnabled,
    volume: volume ? clampVolume(Number(volume.value)) : current.volume,
    speed: speed ? validSpeed(Number(speed.value)) : current.speed,
    autosaveDays: autosave ? validAutosaveDays(Number(autosave.value)) : current.autosaveDays,
    showTutorial: showTutorial ? showTutorial.checked : current.showTutorial,
    reduceMotion: reduceMotion ? reduceMotion.checked : current.reduceMotion,
  };
}
