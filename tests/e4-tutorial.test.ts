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

function installLocalStorageStub(): void {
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
}

describe("tutorial steps", () => {
  it("has 5-6 steps in a fixed order covering the core verbs", () => {
    expect(tutorialStepCount()).toBeGreaterThanOrEqual(5);
    expect(tutorialStepCount()).toBeLessThanOrEqual(6);
    expect(TUTORIAL_STEPS.map((s) => s.id)).toEqual([
      "move",
      "talk",
      "work",
      "combat-craft",
      "save",
      "observer",
    ]);
  });

  it("step ids are unique and every step has a title and body", () => {
    const ids = TUTORIAL_STEPS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const step of TUTORIAL_STEPS) {
      expect(step.title.length).toBeGreaterThan(0);
      expect(step.body.length).toBeGreaterThan(20);
    }
  });
});

describe("tutorial progress", () => {
  it("starts at step 0, unfinished", () => {
    expect(createTutorialProgress()).toEqual({ stepIndex: 0, finished: false });
  });

  it("advances step by step and finishes after the last step", () => {
    let p = createTutorialProgress();
    for (let i = 0; i < tutorialStepCount() - 1; i++) {
      p = advanceTutorial(p);
      expect(p.finished).toBe(false);
      expect(p.stepIndex).toBe(i + 1);
    }
    p = advanceTutorial(p);
    expect(p.finished).toBe(true);
  });

  it("advancing a finished tutorial is a no-op", () => {
    const done = skipTutorial(createTutorialProgress());
    expect(advanceTutorial(done)).toEqual(done);
  });

  it("skip finishes immediately from any step", () => {
    const mid = advanceTutorial(advanceTutorial(createTutorialProgress()));
    expect(mid.stepIndex).toBe(2);
    expect(skipTutorial(mid).finished).toBe(true);
  });

  it("overlay HTML shows the current step and the step counter", () => {
    const html = tutorialOverlayHtml(createTutorialProgress());
    expect(html).toContain("1 / 6");
    expect(html).toContain("Move around");
    const last = tutorialOverlayHtml({ stepIndex: 5, finished: false });
    expect(last).toContain("Start playing");
    expect(last).toContain("Observer mode");
  });
});

describe("tutorial done flag", () => {
  beforeEach(() => {
    installLocalStorageStub();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("is not done by default; the first-run gate shows the tutorial", () => {
    expect(isTutorialDone()).toBe(false);
    expect(shouldShowTutorial(true)).toBe(true);
  });

  it("the gate respects the showTutorial setting", () => {
    expect(shouldShowTutorial(false)).toBe(false);
  });

  it("markTutorialDone sets the flag and closes the gate", () => {
    markTutorialDone();
    expect(isTutorialDone()).toBe(true);
    expect(localStorage.getItem(TUTORIAL_DONE_KEY)).toBe("1");
    expect(shouldShowTutorial(true)).toBe(false);
  });

  it("clearTutorialDone reopens the gate", () => {
    markTutorialDone();
    clearTutorialDone();
    expect(isTutorialDone()).toBe(false);
    expect(shouldShowTutorial(true)).toBe(true);
  });
});
