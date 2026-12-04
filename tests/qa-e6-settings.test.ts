/**
 * E6 independent QA — adversarial settings tests (Tahap E, E4 surface).
 *
 * Hand-written by the QA agent. Probes mergeSettings / loadSettings /
 * saveSettings / settingsPanelHtml / readSettingsForm / applyReduceMotion
 * with hostile inputs the E4 suite does not cover: NaN, Infinity,
 * wrong-typed values, fractional autosave, huge autosave, unknown fields,
 * JSON blobs that parse to non-objects, throwing storage, and partial DOM
 * forms. A failing test here is a finding, not a test bug: the assertions
 * state the contract the code claims in its docstrings.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  DEFAULT_SETTINGS,
  SETTINGS_KEY,
  ALLOWED_SPEEDS,
  ALLOWED_AUTOSAVE_DAYS,
  loadSettings,
  saveSettings,
  mergeSettings,
  settingsPanelHtml,
  readSettingsForm,
  applyReduceMotion,
  type GameSettings,
} from "../src/interface/settings";

function installStorageStub(store = new Map<string, string>()): Map<string, string> {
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

function installThrowingStorage(): void {
  const stub: Storage = {
    get length(): number {
      return 0;
    },
    key(): string | null {
      return null;
    },
    getItem(): string | null {
      throw new Error("denied");
    },
    setItem(): void {
      throw new Error("QuotaExceededError");
    },
    removeItem(): void {
      throw new Error("denied");
    },
    clear(): void {
      throw new Error("denied");
    },
  };
  vi.stubGlobal("localStorage", stub);
}

describe("qa-e6 settings — hostile merge inputs", () => {
  it("NaN / Infinity volume falls back to the default instead of leaking NaN", () => {
    expect(mergeSettings({ volume: Number.NaN }).volume).toBe(DEFAULT_SETTINGS.volume);
    expect(mergeSettings({ volume: Number.POSITIVE_INFINITY }).volume).toBe(
      DEFAULT_SETTINGS.volume,
    );
    expect(mergeSettings({ volume: Number.NEGATIVE_INFINITY }).volume).toBe(
      DEFAULT_SETTINGS.volume,
    );
  });

  it("wrong-typed values fall back per field instead of being coerced", () => {
    const merged = mergeSettings({
      volume: "0.9",
      speed: "2",
      autosaveDays: "10",
      audioEnabled: 1,
      showTutorial: "yes",
      reduceMotion: 0,
    });
    expect(merged).toEqual(DEFAULT_SETTINGS);
  });

  it("null / undefined fields fall back to the default", () => {
    const merged = mergeSettings({
      volume: null,
      speed: undefined,
      autosaveDays: null,
      audioEnabled: null,
    });
    expect(merged).toEqual(DEFAULT_SETTINGS);
  });

  it("fractional autosaveDays floors; 0 and negatives fall back", () => {
    expect(mergeSettings({ autosaveDays: 5.9 }).autosaveDays).toBe(5);
    expect(mergeSettings({ autosaveDays: 1.2 }).autosaveDays).toBe(1);
    expect(mergeSettings({ autosaveDays: 0 }).autosaveDays).toBe(DEFAULT_SETTINGS.autosaveDays);
    expect(mergeSettings({ autosaveDays: -100 }).autosaveDays).toBe(
      DEFAULT_SETTINGS.autosaveDays,
    );
  });

  it("non-integer speeds fall back even when between allowed values", () => {
    expect(mergeSettings({ speed: 1.5 }).speed).toBe(DEFAULT_SETTINGS.speed);
    expect(mergeSettings({ speed: 3 }).speed).toBe(DEFAULT_SETTINGS.speed);
    expect(mergeSettings({ speed: 0 }).speed).toBe(DEFAULT_SETTINGS.speed);
  });

  it("unknown extra fields are dropped, known fields survive", () => {
    const merged = mergeSettings({ volume: 0.3, hacked: true, speed: 99 } as never);
    expect(merged.volume).toBe(0.3);
    expect(merged.speed).toBe(DEFAULT_SETTINGS.speed);
    expect("hacked" in merged).toBe(false);
  });

  it("boolean fields accept only real booleans", () => {
    expect(mergeSettings({ audioEnabled: "false" }).audioEnabled).toBe(true);
    expect(mergeSettings({ audioEnabled: false }).audioEnabled).toBe(false);
    expect(mergeSettings({ reduceMotion: 1 }).reduceMotion).toBe(false);
  });

  it("a valid full blob round-trips exactly, including boundary values", () => {
    const full: GameSettings = {
      audioEnabled: false,
      volume: 0,
      speed: 4,
      autosaveDays: 30,
      showTutorial: false,
      reduceMotion: true,
    };
    expect(mergeSettings(full)).toEqual(full);
    expect(mergeSettings({ ...full, volume: 1 })).toEqual({ ...full, volume: 1 });
  });
});

describe("qa-e6 settings — stored-blob edge cases", () => {
  beforeEach(() => {
    installStorageStub();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("JSON blobs that parse to non-objects fall back to defaults", () => {
    for (const raw of ['"hello"', "42", "true", "[]", "null"]) {
      localStorage.setItem(SETTINGS_KEY, raw);
      expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    }
  });

  it("empty object blob loads pure defaults", () => {
    localStorage.setItem(SETTINGS_KEY, "{}");
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it("whitespace-only and empty-string blobs fall back to defaults", () => {
    localStorage.setItem(SETTINGS_KEY, "");
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    localStorage.setItem(SETTINGS_KEY, "   ");
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it("a blob with only invalid fields still loads defaults, not a partial crash", () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ volume: "loud", speed: 99, autosaveDays: -5 }),
    );
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it("saveSettings with throwing (quota-full) storage does not throw", () => {
    installThrowingStorage();
    expect(() => saveSettings(DEFAULT_SETTINGS)).not.toThrow();
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it("loadSettings with throwing storage falls back to defaults", () => {
    installThrowingStorage();
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it("the versioned key is stable and the allowed lists match the panel", () => {
    expect(SETTINGS_KEY).toBe("chaos-engine-settings-v1");
    expect([...ALLOWED_SPEEDS]).toEqual([1, 2, 4]);
    expect([...ALLOWED_AUTOSAVE_DAYS]).toEqual([5, 10, 20, 30]);
  });
});

describe("qa-e6 settings — panel HTML", () => {
  it("renders every control with the ids main.ts wires", () => {
    const html = settingsPanelHtml(DEFAULT_SETTINGS);
    for (const id of [
      "settings-panel",
      "settings-audio",
      "settings-volume",
      "settings-speed",
      "settings-autosave",
      "settings-show-tutorial",
      "settings-reduce-motion",
      "btn-replay-tutorial",
      "btn-close-settings",
      "settings-msg",
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain("1×");
    expect(html).toContain("Every 10 days");
  });

  it("marks the current speed and autosave options selected", () => {
    const html = settingsPanelHtml({ ...DEFAULT_SETTINGS, speed: 4, autosaveDays: 20 });
    expect(html).toContain('<option value="4" selected>4×</option>');
    expect(html).toContain('<option value="20" selected>Every 20 days</option>');
    expect(html).not.toContain('<option value="1" selected>');
  });

  it("an out-of-range speed selects nothing rather than a wrong option", () => {
    const html = settingsPanelHtml({ ...DEFAULT_SETTINGS, speed: 7 });
    expect(html).not.toContain('selected>1×</option>');
    expect(html).not.toContain('selected>2×</option>');
    expect(html).not.toContain('selected>4×</option>');
  });

  it("an out-of-range autosaveDays selects nothing rather than a wrong option", () => {
    const html = settingsPanelHtml({ ...DEFAULT_SETTINGS, autosaveDays: 999 });
    expect(html).not.toContain("selected>Every ");
  });
});

describe("qa-e6 settings — readSettingsForm with a fake DOM root", () => {
  /** Minimal querySelector stand-in: only the ids readSettingsForm asks for. */
  function fakeRoot(inputs: Record<string, { checked?: boolean; value?: string }>): HTMLElement {
    return {
      querySelector: (sel: string) => {
        const found = inputs[sel];
        return (found ?? null) as never;
      },
    } as unknown as HTMLElement;
  }

  it("reads all six fields from a complete form", () => {
    const root = fakeRoot({
      "#settings-audio": { checked: false },
      "#settings-volume": { value: "0.75" },
      "#settings-speed": { value: "2" },
      "#settings-autosave": { value: "30" },
      "#settings-show-tutorial": { checked: false },
      "#settings-reduce-motion": { checked: true },
    });
    expect(readSettingsForm(root, DEFAULT_SETTINGS)).toEqual({
      audioEnabled: false,
      volume: 0.75,
      speed: 2,
      autosaveDays: 30,
      showTutorial: false,
      reduceMotion: true,
    });
  });

  it("missing inputs keep the current values (partial panel never wipes a setting)", () => {
    const root = fakeRoot({ "#settings-volume": { value: "0.9" } });
    const current: GameSettings = { ...DEFAULT_SETTINGS, speed: 4, reduceMotion: true };
    expect(readSettingsForm(root, current)).toEqual({ ...current, volume: 0.9 });
  });

  it("an empty form keeps every current value", () => {
    const current: GameSettings = {
      audioEnabled: false,
      volume: 0.2,
      speed: 2,
      autosaveDays: 5,
      showTutorial: false,
      reduceMotion: true,
    };
    expect(readSettingsForm(fakeRoot({}), current)).toEqual(current);
  });

  it("garbage form values fall back instead of leaking NaN into settings", () => {
    const root = fakeRoot({
      "#settings-volume": { value: "loud" },
      "#settings-speed": { value: "fast" },
      "#settings-autosave": { value: "soon" },
    });
    const out = readSettingsForm(root, DEFAULT_SETTINGS);
    expect(Number.isFinite(out.volume)).toBe(true);
    expect(out.volume).toBe(DEFAULT_SETTINGS.volume);
    expect(out.speed).toBe(DEFAULT_SETTINGS.speed);
    expect(out.autosaveDays).toBe(DEFAULT_SETTINGS.autosaveDays);
  });

  it("volume from the range slider clamps at the edges", () => {
    const root = fakeRoot({
      "#settings-volume": { value: "1.5" },
      "#settings-speed": { value: "2" },
      "#settings-autosave": { value: "5.9" },
    });
    const out = readSettingsForm(root, DEFAULT_SETTINGS);
    expect(out.volume).toBe(1);
    expect(out.autosaveDays).toBe(5);
  });
});

describe("qa-e6 settings — applyReduceMotion", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is a no-op (no throw) when there is no document (node env)", () => {
    expect(() => applyReduceMotion(DEFAULT_SETTINGS)).not.toThrow();
    expect(() => applyReduceMotion({ ...DEFAULT_SETTINGS, reduceMotion: true })).not.toThrow();
  });

  it("toggles the reduce-motion class on the document root when a document exists", () => {
    const toggled: Array<[string, boolean]> = [];
    const classList = {
      toggle: (name: string, force?: boolean): boolean => {
        toggled.push([name, force ?? false]);
        return force ?? false;
      },
    };
    vi.stubGlobal("document", { documentElement: { classList } });
    applyReduceMotion({ ...DEFAULT_SETTINGS, reduceMotion: true });
    applyReduceMotion({ ...DEFAULT_SETTINGS, reduceMotion: false });
    expect(toggled).toEqual([
      ["reduce-motion", true],
      ["reduce-motion", false],
    ]);
  });
});
