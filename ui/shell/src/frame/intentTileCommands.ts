// Intent tiling in the palette (labs.intenttile; state/intentTileStore.ts). Type what you are about to do and, when the
// words read as an arrangement (two views, or a verb or layout word), an "Arrange for …" row offers it with its because
// line as the second line, so the reason shows before you press. "Undo arrangement" stays for 10 minutes afterwards, and
// "Arrange for what you're doing…" opens the field in the band's Arrange menu. commands.ts hands the `intenttile:` prefix to
// `runIntentTileCommand`. With the lab off there are no rows and the names do nothing.
import { MAX_TEXT, TILE_FIELD_ID } from "../state/intentTile";
import { arrangeIntent, previewIntent, undoIntent, undoOffered } from "../state/intentTileStore";
import { labIntentTile } from "../state/labs";
import { words } from "../state/mise";
import type { PaletteItem } from "../state/rank";
import { openOnStage } from "../state/stageMode";
import { paletteOpen, toast } from "../state/store";

export const TILE_PREFIX = "intenttile:";
export const TILE_UNDO = "intenttile.undo";
export const TILE_OPEN = "intenttile.open";

/** The palette's "Arrange for …" row for `query`, when the words read as an arrangement that would change the screen. */
export function intentTilePaletteItems(query: string): PaletteItem[] {
  const text = query.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
  if (!labIntentTile.value || !text) return [];
  const p = previewIntent(text);
  if (!p || !p.result.ok || !p.result.plan.strong || p.same) return [];
  return [{
    id: `command:${TILE_PREFIX}${text}`,
    kind: "view",
    title: `Arrange for “${text}”`,
    sub: `${p.result.plan.because} Read on this device; nothing is closed.`,
    keywords: ["arrange", "tile", "panes", "layout", "intent", ...words(text)],
    icon: "columns",
    data: { command: `${TILE_PREFIX}${text}` },
  }];
}

type Row = { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean };

/** The fixed rows: open the field, and Undo arrangement while it is offered. */
export function intentTilePaletteCommands(): Row[] {
  if (!labIntentTile.value) return [];
  const rows: Row[] = [{
    name: TILE_OPEN, title: "Arrange for what you're doing…", sub: "Say what you are about to do; the panes arrange themselves and say why",
    keywords: ["arrange", "intent tiling", "describe a layout", "tile", "panes", "layout", "labs"], icon: "columns", available: () => labIntentTile.value,
  }];
  if (undoOffered()) rows.push({ name: TILE_UNDO, title: "Undo arrangement", sub: "Put the panes back as they were before you arranged them", keywords: ["undo", "arrangement", "put back", "panes", "intent tiling"], icon: "refresh", available: undoOffered });
  return rows;
}

/** Open the band's Arrange menu and put the cursor in the field. */
function openField(): void {
  const btn = document.querySelector<HTMLButtonElement>('.tb-layouts [aria-label="Arrange and saved layouts"]');
  // No Arrange button in view (the sidebar alone, a narrow or focused window): say where the same words work.
  if (!btn || btn.offsetParent === null) {
    toast("The Arrange menu is not in view here. Type what you're about to do in the command bar instead, like “write while reading”.", { icon: "info" });
    return;
  }
  if (btn.getAttribute("aria-expanded") !== "true") btn.click();
  // The field loads with the menu the first time, so look for it a few times.
  let tries = 0;
  const focus = () => { const f = document.getElementById(TILE_FIELD_ID); if (f) f.focus(); else if (++tries < 20) setTimeout(focus, 50); };
  setTimeout(focus, 0);
}

/** Run `intenttile:<words>`, `intenttile.undo` or `intenttile.open`. False for a name that is not one (or with the lab off). */
export function runIntentTileCommand(name: string): boolean {
  if (!labIntentTile.peek()) return false;
  if (name === TILE_UNDO) { paletteOpen.value = false; undoIntent(); return true; }
  if (name === TILE_OPEN) { paletteOpen.value = false; setTimeout(openField, 0); return true; }
  if (!name.startsWith(TILE_PREFIX)) return false;
  const p = previewIntent(name.slice(TILE_PREFIX.length));
  if (!p || !p.result.ok) return false;
  const plan = p.result.plan;
  paletteOpen.value = false;
  openOnStage(() => { arrangeIntent(plan); });
  return true;
}
