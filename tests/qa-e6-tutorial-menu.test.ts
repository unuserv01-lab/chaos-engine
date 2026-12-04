/**
 * E6 independent QA — adversarial tutorial + main-menu tests (Tahap E, E4).
 *
 * Hand-written by the QA agent. Probes the tutorial progress machine and
 * overlay HTML at out-of-range inputs, the done-flag's exact stored value,
 * and mountMainMenu's wiring with a hand-rolled fake DOM (vitest env is
 * node — no jsdom available — so the fake records listeners and the tests
 * invoke them, exactly as a real click would).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  TUTORIAL_STEPS,
  TUTORIAL_DONE_KEY,
  createTutorialProgress,
  advanceTutorial,
  skipTutorial,
  tutorialStepCount,
  isTutorialDone,
  markTutorialDone,
  clearTutorialDone,
  shouldShowTutorial,
  tutorialOverlayHtml,
} from "../src/interface/tutorial";
import { mainMenuHtml, mountMainMenu, type MainMenuCallbacks } from "../src/interface/mainMenu";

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

describe("qa-e6 tutorial — progress machine edge cases", () => {
  it("advance on a finished tutorial returns the identical object (no-op)", () => {
    const done = skipTutorial(createTutorialProgress());
    expect(advanceTutorial(done)).toBe(done);
  });

  it("skip preserves the current step index and only flips finished", () => {
    const mid = advanceTutorial(advanceTutorial(createTutorialProgress()));
    const skipped = skipTutorial(mid);
    expect(skipped).toEqual({ stepIndex: 2, finished: true });
    expect(skipped).not.toBe(mid);
  });

  it("skip on an already-finished tutorial stays finished", () => {
    const done = skipTutorial(createTutorialProgress());
    expect(skipTutorial(done)).toEqual({ stepIndex: 0, finished: true });
  });

  it("advancing from the last step keeps the last index and finishes", () => {
    const last = { stepIndex: tutorialStepCount() - 1, finished: false };
    expect(advanceTutorial(last)).toEqual({
      stepIndex: tutorialStepCount() - 1,
      finished: true,
    });
  });

  it("progress objects are immutable values: advance/skip never mutate the input", () => {
    const start = createTutorialProgress();
    const snap = { ...start };
    advanceTutorial(start);
    skipTutorial(start);
    expect(start).toEqual(snap);
  });

  it("step count is exactly 6 and ids are in the documented order", () => {
    expect(tutorialStepCount()).toBe(6);
    expect(TUTORIAL_STEPS.map((s) => s.id)).toEqual([
      "move",
      "talk",
      "work",
      "combat-craft",
      "save",
      "observer",
    ]);
  });
});

describe("qa-e6 tutorial — overlay HTML edge cases", () => {
  it("every step renders its own title and a correct counter", () => {
    for (let i = 0; i < tutorialStepCount(); i++) {
      const html = tutorialOverlayHtml({ stepIndex: i, finished: false });
      expect(html).toContain(`${i + 1} / 6`);
      expect(html).toContain(TUTORIAL_STEPS[i].title);
    }
  });

  it("only the last step offers 'Start playing'; earlier steps offer 'Next'", () => {
    expect(tutorialOverlayHtml({ stepIndex: 0, finished: false })).toContain(">Next<");
    expect(tutorialOverlayHtml({ stepIndex: 4, finished: false })).toContain(">Next<");
    const last = tutorialOverlayHtml({ stepIndex: 5, finished: false });
    expect(last).toContain(">Start playing<");
    expect(last).not.toContain(">Next<");
  });

  it("the overlay always offers Skip and Don't show again", () => {
    const html = tutorialOverlayHtml(createTutorialProgress());
    expect(html).toContain('id="btn-tutorial-skip"');
    expect(html).toContain('id="btn-tutorial-dont-show"');
    expect(html).toContain('id="btn-tutorial-next"');
  });

  it("an out-of-range step index never shows a counter beyond the step count", () => {
    // Defensive: the counter is derived from stepIndex, the step lookup is
    // clamped — a corrupted progress value must not render "100 / 6".
    const html = tutorialOverlayHtml({ stepIndex: 99, finished: false });
    expect(html).not.toContain("100 / 6");
    expect(html).toContain("6 / 6");
    expect(html).toContain("Observer mode");
  });

  it("a negative step index does not throw", () => {
    expect(() => tutorialOverlayHtml({ stepIndex: -1, finished: false })).not.toThrow();
  });
});

describe("qa-e6 tutorial — done flag exactness", () => {
  beforeEach(() => {
    installStorageStub();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("only the exact value '1' counts as done", () => {
    for (const raw of ["0", "yes", "true", "done", ""]) {
      localStorage.setItem(TUTORIAL_DONE_KEY, raw);
      expect(isTutorialDone()).toBe(false);
    }
    localStorage.setItem(TUTORIAL_DONE_KEY, "1");
    expect(isTutorialDone()).toBe(true);
  });

  it("a hand-set flag still gates shouldShowTutorial", () => {
    localStorage.setItem(TUTORIAL_DONE_KEY, "1");
    expect(shouldShowTutorial(true)).toBe(false);
    expect(shouldShowTutorial(false)).toBe(false);
  });

  it("mark/clear round-trips and clear is a no-op when the flag was never set", () => {
    expect(() => clearTutorialDone()).not.toThrow();
    markTutorialDone();
    expect(localStorage.getItem(TUTORIAL_DONE_KEY)).toBe("1");
    clearTutorialDone();
    expect(localStorage.getItem(TUTORIAL_DONE_KEY)).toBeNull();
    expect(isTutorialDone()).toBe(false);
  });

  it("markTutorialDone does not throw when storage is unavailable", () => {
    vi.unstubAllGlobals();
    expect(() => markTutorialDone()).not.toThrow();
    expect(isTutorialDone()).toBe(false);
  });

  it("a throwing storage never breaks the gate or the mark", () => {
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
        throw new Error("full");
      },
      removeItem(): void {
        throw new Error("denied");
      },
      clear(): void {
        throw new Error("denied");
      },
    };
    vi.stubGlobal("localStorage", stub);
    expect(() => markTutorialDone()).not.toThrow();
    expect(isTutorialDone()).toBe(false);
    expect(shouldShowTutorial(true)).toBe(true);
    expect(() => clearTutorialDone()).not.toThrow();
  });
});

describe("qa-e6 main menu — HTML", () => {
  it("with a save, Continue is enabled and no 'no save' line appears", () => {
    const html = mainMenuHtml(true);
    expect(html).toContain('id="btn-menu-continue"');
    expect(html).not.toContain("disabled");
    expect(html).not.toContain("No save found");
  });

  it("without a save, Continue is disabled and the hint line appears", () => {
    const html = mainMenuHtml(false);
    expect(html).toContain('id="btn-menu-continue" disabled');
    expect(html).toContain("No save found yet");
  });

  it("always renders all five actions plus the tagline", () => {
    const html = mainMenuHtml(false);
    for (const id of [
      "btn-menu-new-world",
      "btn-menu-continue",
      "btn-menu-how-to-play",
      "btn-menu-settings",
      "btn-menu-close",
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain("THE WORLD DOESN'T WAIT FOR YOU.");
    expect(html).toContain("CHAOS ENGINE");
  });
});

/** Minimal fake DOM element: records listeners; tests fire them by hand. */
type FakeEl = {
  listeners: Record<string, Array<(e: never) => void>>;
  addEventListener: (type: string, fn: (e: never) => void) => void;
  fire: (type: string, event?: never) => void;
};
function makeFakeEl(): FakeEl {
  const el: FakeEl = {
    listeners: {},
    addEventListener(type, fn) {
      (el.listeners[type] ??= []).push(fn);
    },
    fire(type, event) {
      for (const fn of el.listeners[type] ?? []) fn(event as never);
    },
  };
  return el;
}

describe("qa-e6 main menu — mountMainMenu wiring (fake DOM)", () => {
  function mount(hasSave: boolean): {
    root: { innerHTML: string; querySelector: (sel: string) => unknown };
    calls: string[];
    els: Record<string, FakeEl>;
    overlay: FakeEl;
  } {
    const els: Record<string, FakeEl> = {};
    for (const id of [
      "#btn-menu-new-world",
      "#btn-menu-continue",
      "#btn-menu-how-to-play",
      "#btn-menu-settings",
      "#btn-menu-close",
    ]) {
      els[id] = makeFakeEl();
    }
    const overlay = makeFakeEl();
    const root = {
      innerHTML: "",
      querySelector: (sel: string): unknown => {
        if (sel === "#main-menu-overlay") return overlay;
        return els[sel] ?? null;
      },
    };
    const calls: string[] = [];
    const cb: MainMenuCallbacks = {
      onNewWorld: () => calls.push("new"),
      onContinue: () => calls.push("continue"),
      onHowToPlay: () => calls.push("howto"),
      onSettings: () => calls.push("settings"),
      onClose: () => calls.push("close"),
    };
    const close = mountMainMenu(root as unknown as HTMLElement, hasSave, cb);
    return { root, calls, els, overlay, close } as never;
  }

  it("each button fires exactly its own callback", () => {
    const m = mount(true);
    m.els["#btn-menu-new-world"].fire("click");
    m.els["#btn-menu-continue"].fire("click");
    m.els["#btn-menu-how-to-play"].fire("click");
    m.els["#btn-menu-settings"].fire("click");
    expect(m.calls).toEqual(["new", "continue", "howto", "settings"]);
  });

  it("the Close button clears the root and calls onClose", () => {
    const m = mount(true);
    m.els["#btn-menu-close"].fire("click");
    expect(m.root.innerHTML).toBe("");
    expect(m.calls).toEqual(["close"]);
  });

  it("clicking the backdrop closes the menu; clicking inside the card does not", () => {
    const m = mount(true);
    // Backdrop click: the event target IS the overlay.
    m.overlay.fire("click", { target: m.overlay } as never);
    expect(m.root.innerHTML).toBe("");
    expect(m.calls).toEqual(["close"]);

    const m2 = mount(true);
    m2.overlay.fire("click", { target: { id: "main-menu-panel" } } as never);
    expect(m2.calls).toEqual([]);
    expect(m2.root.innerHTML).not.toBe("");
  });

  it("the returned close function clears the root without calling onClose", () => {
    const m = mount(true);
    (m as unknown as { close: () => void }).close();
    expect(m.root.innerHTML).toBe("");
    expect(m.calls).toEqual([]);
  });

  it("mounting writes the menu markup into the root", () => {
    const m = mount(false);
    expect(m.root.innerHTML).toContain("main-menu-overlay");
    expect(m.root.innerHTML).toContain("CHAOS ENGINE");
  });
});
