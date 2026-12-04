import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  DEFAULT_SETTINGS,
  SETTINGS_KEY,
  loadSettings,
  saveSettings,
  mergeSettings,
  type GameSettings,
} from "../src/interface/settings";

/** Minimal in-memory Storage stand-in for the node test env. */
function installLocalStorageStub(): Map<string, string> {
  const store = new Map<string, string>();
  const stub: Storage = {
    get length(): number {
      return store.size;
    },
    key(index: number): string | null {
      return [...store.keys()][index] ?? null;
    },
    getItem(key: string): string | null {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      store.set(key, String(value));
    },
    removeItem(key: string): void {
      store.delete(key);
    },
    clear(): void {
      store.clear();
    },
  };
  vi.stubGlobal("localStorage", stub);
  return store;
}

describe("settings", () => {
  beforeEach(() => {
    installLocalStorageStub();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("loads the defaults when nothing is stored", () => {
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it("merges a partial stored blob over the defaults", () => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ volume: 0.9, speed: 2 }));
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, volume: 0.9, speed: 2 });
  });

  it("falls back to defaults on corrupt JSON", () => {
    localStorage.setItem(SETTINGS_KEY, "{not json");
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it("falls back to defaults on out-of-range values", () => {
    const merged = mergeSettings({ volume: 5, speed: 7, autosaveDays: -3 });
    // Volume clamps (5 -> 1); discrete fields fall back to the default.
    expect(merged.volume).toBe(1);
    expect(merged.speed).toBe(DEFAULT_SETTINGS.speed);
    expect(merged.autosaveDays).toBe(DEFAULT_SETTINGS.autosaveDays);
  });

  it("clamps volume into 0..1 instead of rejecting the blob", () => {
    expect(mergeSettings({ volume: -0.5 }).volume).toBe(0);
    expect(mergeSettings({ volume: 0.25 }).volume).toBe(0.25);
  });

  it("ignores non-object blobs", () => {
    expect(mergeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(mergeSettings([1, 2])).toEqual(DEFAULT_SETTINGS);
    expect(mergeSettings("hello")).toEqual(DEFAULT_SETTINGS);
  });

  it("save/load round-trips", () => {
    const custom: GameSettings = {
      audioEnabled: false,
      volume: 0.25,
      speed: 4,
      autosaveDays: 20,
      showTutorial: false,
      reduceMotion: true,
    };
    saveSettings(custom);
    expect(loadSettings()).toEqual(custom);
    // The stored value is real JSON under the versioned key.
    const raw = localStorage.getItem(SETTINGS_KEY);
    expect(raw).not.toBeNull();
    expect((JSON.parse(raw as string) as GameSettings).speed).toBe(4);
  });

  it("loadSettings returns defaults when localStorage is absent", () => {
    vi.unstubAllGlobals();
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    saveSettings(DEFAULT_SETTINGS); // must not throw without storage
  });
});
