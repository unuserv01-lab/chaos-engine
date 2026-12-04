/**
 * Title screen / main menu (Tahap E, Agent E4).
 *
 * Pure HTML builder + a thin mount that wires button clicks to callbacks.
 * The menu never creates or loads a world itself — main.ts owns those
 * paths (doNewWorld / doLoad) and the callbacks just invoke them.
 */

export interface MainMenuCallbacks {
  /** Start a new world (main.ts existing reset path). */
  onNewWorld: () => void;
  /** Continue the existing save (main.ts existing load path). */
  onContinue: () => void;
  /** Open the How to Play tutorial overlay. */
  onHowToPlay: () => void;
  /** Open the Settings panel. */
  onSettings: () => void;
  /** Close the menu and keep playing the world behind it. */
  onClose: () => void;
}

/** Title-screen markup. Continue is disabled when no save exists. */
export function mainMenuHtml(hasSave: boolean): string {
  return [
    '<div class="panel ce-menu" id="main-menu-panel">',
    "<h3>CHAOS ENGINE</h3>",
    '<div class="panel-line ce-tagline">THE WORLD DOESN\'T WAIT FOR YOU.</div>',
    '<div class="panel-line">A deterministic living world: 100 inhabitants, two villages, three factions. Live in it as a Mortal — or watch it as an Observer.</div>',
    '<button data-action="menu-new-world" id="btn-menu-new-world">New World</button>',
    `<button data-action="menu-continue" id="btn-menu-continue"${hasSave ? "" : " disabled"}>Continue</button>`,
    '<button data-action="menu-how-to-play" id="btn-menu-how-to-play">How to Play</button>',
    '<button data-action="menu-settings" id="btn-menu-settings">Settings</button>',
    '<button data-action="menu-close" id="btn-menu-close">Back to world</button>',
    hasSave
      ? ""
      : '<div class="panel-line">No save found yet — start a New World.</div>',
    "</div>",
  ].join("");
}

/**
 * Render the menu into `root` and wire its buttons. Returns a function
 * that removes the overlay. Re-mounting replaces any previous overlay.
 */
export function mountMainMenu(root: HTMLElement, hasSave: boolean, cb: MainMenuCallbacks): () => void {
  root.innerHTML = `<div class="ce-overlay" id="main-menu-overlay">${mainMenuHtml(hasSave)}</div>`;
  const overlay = root.querySelector<HTMLElement>("#main-menu-overlay");
  const close = (): void => {
    root.innerHTML = "";
  };
  const wire = (id: string, fn: () => void): void => {
    const btn = root.querySelector<HTMLButtonElement>(id);
    if (btn) {
      btn.addEventListener("click", () => {
        fn();
      });
    }
  };
  wire("#btn-menu-new-world", () => {
    cb.onNewWorld();
  });
  wire("#btn-menu-continue", () => {
    cb.onContinue();
  });
  wire("#btn-menu-how-to-play", () => {
    cb.onHowToPlay();
  });
  wire("#btn-menu-settings", () => {
    cb.onSettings();
  });
  wire("#btn-menu-close", () => {
    close();
    cb.onClose();
  });
  // Clicking the dimmed backdrop (not the card) also closes the menu.
  overlay?.addEventListener("click", (e: MouseEvent) => {
    if (e.target === overlay) {
      close();
      cb.onClose();
    }
  });
  return close;
}
