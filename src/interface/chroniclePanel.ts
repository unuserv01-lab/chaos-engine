/**
 * Chronicle panel — HTML builder for the readable history (Tahap B, agent B7,
 * FROZEN_CONTRACTS §12.3).
 *
 * PURE STRING BUILDER: no Phaser, no browser APIs, no DOM access inside the
 * HTML function, so it is unit-testable in node (string contains day + text).
 * The integrator mounts it in main.ts — see `mountChroniclePanel` below and
 * the B7 handoff report for the exact Observer/Mortal wiring.
 *
 * Rendering: newest-first, `visibleLimit` lines (default 20). All text is
 * HTML-escaped (chronicle text comes from event data, which can carry
 * arbitrary strings such as a `cause`).
 */
import type { WorldState } from "../core/types";
import { CHRONICLE_MAX_ENTRIES, chronicleEntries } from "../simulation/history/chronicle";
import { escapeHtml } from "./panels";

/** Default number of chronicle lines shown in the panel (~20, §12.3). */
export const CHRONICLE_VISIBLE_DEFAULT = 20;

/** Minimal container shape `mountChroniclePanel` writes into — a real DOM
 * element in the browser, or a plain `{ innerHTML: "" }` stub in tests. */
export interface HtmlContainer {
  innerHTML: string;
}

/** Capitalize the first letter ("winter" -> "Winter"). */
function cap(value: string): string {
  return value.length === 0 ? value : value[0].toUpperCase() + value.slice(1);
}

/**
 * Build the chronicle panel HTML for a world: newest-first, at most
 * `visibleLimit` lines, with a count line ("Showing X of Y recorded events").
 * Empty chronicle renders an honest empty state instead of a blank panel.
 */
export function chroniclePanelHtml(world: WorldState, visibleLimit: number = CHRONICLE_VISIBLE_DEFAULT): string {
  const entries = chronicleEntries(world);
  const limit = Math.max(0, Math.floor(visibleLimit));
  const visible = entries.slice(-limit).reverse();
  const parts: string[] = [];
  parts.push('<section class="panel chronicle-panel" id="chronicle-panel">');
  parts.push("<h3>Chronicle</h3>");
  if (entries.length === 0) {
    parts.push(
      '<p class="chronicle-empty">No major events recorded yet — the chronicle fills as births, deaths, migrations, rebellions, treaties, famines, droughts and season changes happen.</p>',
    );
  } else {
    const shown = visible.length;
    parts.push(
      `<p class="chronicle-count">Showing ${escapeHtml(String(shown))} of ${escapeHtml(String(entries.length))} recorded events (max ${escapeHtml(String(CHRONICLE_MAX_ENTRIES))} kept).</p>`,
    );
    parts.push('<ol class="chronicle-list">');
    for (const entry of visible) {
      parts.push(
        `<li><span class="chronicle-day">Day ${escapeHtml(String(entry.day))} · Year ${escapeHtml(String(entry.year))} · ${escapeHtml(cap(entry.season))}</span> <span class="chronicle-text">${escapeHtml(entry.text)}</span></li>`,
      );
    }
    parts.push("</ol>");
  }
  parts.push("</section>");
  return parts.join("");
}

/**
 * Mount the chronicle panel into a container: sets `container.innerHTML`.
 * In the browser pass a real element, e.g.
 * `mountChroniclePanel(world, document.querySelector("#chronicle-wrap"))`.
 * The integrator re-calls this on every `renderPanels()` pass, like the
 * other panels in main.ts.
 */
export function mountChroniclePanel(
  world: WorldState,
  container: HtmlContainer | null,
  visibleLimit: number = CHRONICLE_VISIBLE_DEFAULT,
): void {
  if (container === null) return;
  container.innerHTML = chroniclePanelHtml(world, visibleLimit);
}
