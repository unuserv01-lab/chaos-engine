/**
 * First-run tutorial (Tahap E, Agent E4).
 *
 * The step list and the progress machine are pure and unit-tested; the
 * overlay HTML + mounting are thin DOM wrappers on top. Progress is kept
 * as an immutable value (each step returns a new object) so the UI can
 * re-render from it without hidden state.
 */

export interface TutorialStep {
  id: string;
  title: string;
  body: string;
}

/** Six short steps: move, talk, work/take/give, combat/craft, save, Observer. */
export const TUTORIAL_STEPS: readonly TutorialStep[] = [
  {
    id: "move",
    title: "Move around",
    body: "You are one inhabitant of a living world. Move with WASD or the arrow keys, or click a tile to walk there. Water tiles cannot be crossed. On a phone, use the on-screen D-pad.",
  },
  {
    id: "talk",
    title: "Talk to people",
    body: "Walk next to an inhabitant and click them to talk. Talking raises your relationship a little (once a day per person). Ask about their needs, their village, and their faction.",
  },
  {
    id: "work",
    title: "Work, take, give",
    body: "Inside a village you can Work to earn gold, Take up to 5 resources a day from the village stock, and Give resources to a selected inhabitant to befriend them. Eat and drink from your inventory to survive.",
  },
  {
    id: "combat-craft",
    title: "Fight and craft",
    body: "Some inhabitants are hostile: select one in range and Attack from the inspector or the combat panel. Craft tools and gear from what you carry — crafting earns craftsman XP.",
  },
  {
    id: "save",
    title: "Save your world",
    body: "Save from the menu or the Save button. There are 3 manual slots plus autosave, and you can export a save file to back it up. If your character dies, you inherit another inhabitant — the world goes on.",
  },
  {
    id: "observer",
    title: "Observer mode",
    body: "Switch to Observer to watch the world freely: pan with drag, zoom with scroll, inspect anyone, read the chronicle, and intervene with commands like granting food. The world never waits for you.",
  },
];

import { kvGet, kvSet, kvRemove } from "../persistence/kv";

/** Key/value flag set once the player dismisses the tutorial. */
export const TUTORIAL_DONE_KEY = "chaos-engine-tutorial-done";

/** Immutable tutorial progress: which step is showing, and whether it is over. */
export interface TutorialProgress {
  stepIndex: number;
  finished: boolean;
}

export function createTutorialProgress(): TutorialProgress {
  return { stepIndex: 0, finished: false };
}

export function tutorialStepCount(): number {
  return TUTORIAL_STEPS.length;
}

/** Advance one step; finishing the last step marks the tutorial finished. */
export function advanceTutorial(p: TutorialProgress): TutorialProgress {
  if (p.finished) return p;
  const next = p.stepIndex + 1;
  return next >= TUTORIAL_STEPS.length
    ? { stepIndex: p.stepIndex, finished: true }
    : { stepIndex: next, finished: false };
}

/** Skip the rest of the tutorial. */
export function skipTutorial(p: TutorialProgress): TutorialProgress {
  return { ...p, finished: true };
}

/** True once the player has dismissed the tutorial at least once. */
export function isTutorialDone(): boolean {
  try {
    return kvGet(TUTORIAL_DONE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Record that the tutorial was dismissed (Next-through, Skip, or "Don't show again"). */
export function markTutorialDone(): void {
  try {
    kvSet(TUTORIAL_DONE_KEY, "1");
  } catch {
    // Best-effort: a missing/full storage must not block play.
  }
}

/** Clear the done flag so the tutorial shows again (Settings: "Show tutorial again"). */
export function clearTutorialDone(): void {
  try {
    kvRemove(TUTORIAL_DONE_KEY);
  } catch {
    // Best-effort.
  }
}

/**
 * First-run gate: show the tutorial only when the setting allows it and
 * the player has never dismissed it.
 */
export function shouldShowTutorial(showTutorialSetting: boolean): boolean {
  return showTutorialSetting && !isTutorialDone();
}

/** Overlay markup for one step. main.ts mounts it and wires the buttons. */
export function tutorialOverlayHtml(p: TutorialProgress): string {
  // Defensive clamp both ways: a step index outside [0, len) can only
  // come from a corrupt caller, never from create/advance/skip — but it
  // must render a sane step instead of throwing (OBS-E6-01/02).
  const idx = Math.min(Math.max(0, p.stepIndex), TUTORIAL_STEPS.length - 1);
  const step = TUTORIAL_STEPS[idx];
  const isLast = idx >= TUTORIAL_STEPS.length - 1;
  return [
    '<div class="panel ce-tutorial" id="tutorial-panel">',
    `<h3>HOW TO PLAY — ${idx + 1} / ${TUTORIAL_STEPS.length}</h3>`,
    `<h4>${step.title}</h4>`,
    `<div class="panel-line">${step.body}</div>`,
    `<button data-action="tutorial-next" id="btn-tutorial-next">${isLast ? "Start playing" : "Next"}</button>`,
    '<button data-action="tutorial-skip" id="btn-tutorial-skip">Skip</button>',
    '<button data-action="tutorial-dont-show" id="btn-tutorial-dont-show">Don\'t show again</button>',
    "</div>",
  ].join("");
}
