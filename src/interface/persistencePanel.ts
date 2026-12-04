/**
 * Persistence panel — pure string builder, no DOM.
 *
 * The coordinator mounts this panel in main.ts and wires the data-action
 * buttons (load-slot, delete-slot, restore-snapshot). Import/export buttons
 * live in a separate panel (Agent D4) and are intentionally not built here.
 */

import { escapeHtml } from "./panels";
import type { SlotMeta } from "../persistence/slots";
import type { SnapshotMeta } from "../persistence/snapshotStore";

/** Minimal container shape the panel can be mounted into. */
export interface HtmlContainer {
  innerHTML: string;
}

/**
 * Human-readable label for a save slot id.
 */
export function slotLabel(slot: SlotMeta["slot"]): string {
  switch (slot) {
    case "auto":
      return "Autosave";
    case "slot-1":
      return "Slot 1";
    case "slot-2":
      return "Slot 2";
    case "slot-3":
      return "Slot 3";
  }
}

/**
 * Render the save-slots panel section.
 */
export function slotsPanelHtml(slots: SlotMeta[]): string {
  const parts: string[] = [];
  parts.push(
    '<section class="panel persistence-slots-panel" id="persistence-slots-panel">',
  );
  parts.push("<h3>Save Slots</h3>");

  if (slots.length === 0) {
    parts.push(
      '<p class="slots-empty">No saves yet — play a while and the game autosaves every 10 days, or save manually to a slot.</p>',
    );
  } else {
    parts.push('<ul class="slots-list">');
    for (const slot of slots) {
      const id = escapeHtml(String(slot.slot));
      const label = escapeHtml(slotLabel(slot.slot));
      const day = escapeHtml(String(slot.savedDay));
      const alive = escapeHtml(String(slot.alive));
      const seed = escapeHtml(String(slot.seed));
      const size = escapeHtml((slot.sizeBytes / 1024).toFixed(1));

      parts.push("<li>");
      parts.push(`<span class="slot-label">${label}</span>`);
      parts.push(`<span class="slot-day">Day ${day}</span>`);
      parts.push(`<span class="slot-alive">${alive} alive</span>`);
      parts.push(`<span class="slot-seed">Seed ${seed}</span>`);
      parts.push(`<span class="slot-size">${size} KiB</span>`);
      parts.push(
        `<button type="button" data-action="load-slot" data-slot="${id}">Load</button>`,
      );
      parts.push(
        `<button type="button" data-action="delete-slot" data-slot="${id}">Delete</button>`,
      );
      parts.push("</li>");
    }
    parts.push("</ul>");
  }

  parts.push("</section>");
  return parts.join("");
}

/**
 * Render the snapshots panel section.
 */
export function snapshotsPanelHtml(snapshots: SnapshotMeta[]): string {
  const parts: string[] = [];
  parts.push(
    '<section class="panel persistence-snapshots-panel" id="persistence-snapshots-panel">',
  );
  parts.push("<h3>Snapshots</h3>");

  if (snapshots.length === 0) {
    parts.push(
      '<p class="snapshots-empty">No snapshots yet — a snapshot is recorded automatically at every autosave (the 3 most recent are kept).</p>',
    );
  } else {
    parts.push('<ul class="snapshots-list">');
    for (let index = 0; index < snapshots.length; index++) {
      const snap = snapshots[index];
      const day = escapeHtml(String(snap.day));
      const alive = escapeHtml(String(snap.alive));
      const seed = escapeHtml(String(snap.seed));
      const size = escapeHtml((snap.sizeBytes / 1024).toFixed(1));
      const idx = escapeHtml(String(index));

      parts.push("<li>");
      parts.push(`<span class="snapshot-day">Day ${day}</span>`);
      parts.push(`<span class="snapshot-alive">${alive} alive</span>`);
      parts.push(`<span class="snapshot-seed">Seed ${seed}</span>`);
      parts.push(`<span class="snapshot-size">${size} KiB</span>`);
      parts.push(
        `<button type="button" data-action="restore-snapshot" data-index="${idx}">Restore</button>`,
      );
      parts.push("</li>");
    }
    parts.push("</ul>");
  }

  parts.push("</section>");
  return parts.join("");
}

/**
 * Render the full persistence panel wrapping both sections.
 */
export function persistencePanelHtml(
  slots: SlotMeta[],
  snapshots: SnapshotMeta[],
): string {
  return (
    '<section class="panel persistence-panel" id="persistence-panel">' +
    "<h2>Save &amp; Snapshots</h2>" +
    slotsPanelHtml(slots) +
    snapshotsPanelHtml(snapshots) +
    "</section>"
  );
}

/**
 * Mount the persistence panel into a container, if one is provided.
 */
export function mountPersistencePanel(
  slots: SlotMeta[],
  snapshots: SnapshotMeta[],
  container: HtmlContainer | null,
): void {
  if (container === null) {
    return;
  }
  container.innerHTML = persistencePanelHtml(slots, snapshots);
}
