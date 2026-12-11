// Copy as call on the Dashboard's own tiles (Labs: core setting `labs.copycall`, design hub frontier.html#copy-as-call,
// LABS-BUILT.md "Copy as call"). The shell's chips cannot reach controls drawn inside this frame, so the Dashboard writes the
// `mini call` line of its own controls, from the action catalog it already reads (`/api/v1/actions`). Pure: no DOM, no store.
//
// - A pinned action tile sends exactly the input it was pinned with, so its line is that input (a value that reads as a secret,
//   by its key or its shape, as a placeholder), plus a placeholder for each required key it leaves out.
// - A widget's action button sends what the widget's app put in it, which is the app's data and not the person's to share: its
//   line takes placeholders from the action's schema only, as the shell's sidebar widgets do.
// A control whose action the catalog does not have shows nothing: a line is never made up.
import { sameInput, schemaCallLine, schemaControlLine } from "@mini/types/callLine";
import type { ActionDef, ActionTile, Instance } from "./types";

/** What a control runs: its line, and the action's title for the chip's label. */
export interface DashCall { line: string; title: string }

/** The catalog's entry for `actionId`: the one of `app` when an app is named, else the only one with that id. */
export function findDef(defs: readonly ActionDef[], actionId: string, app?: string): ActionDef | undefined {
  const same = defs.filter((d) => d.id === actionId);
  if (app) return same.find((d) => !d.appId || d.appId === app);
  return same.length === 1 ? same[0] : undefined;
}

/** A pinned action tile's line: the input it sends, secrets as placeholders. Matched as the tile's own press matches it. */
export function tileCall(defs: readonly ActionDef[], tile: Pick<ActionTile, "app" | "action" | "input" | "label">): DashCall | null {
  const def = defs.find((a) => a.id === tile.action && (!a.appId || a.appId === tile.app));
  return def ? { line: schemaControlLine(def.id, def.input, tile.input ?? {}), title: tile.label || def.title } : null;
}

/** A widget button's line: placeholders from the action's schema, never the values the widget put in the button. */
export function buttonCall(defs: readonly ActionDef[], actionId: string, app?: string): DashCall | null {
  const def = findDef(defs, actionId, app);
  return def ? { line: schemaCallLine(def.id, def.input), title: def.title } : null;
}

/** A pinned tile that runs a pasted line's action: its id, its label, and whether it sends exactly that input. */
export interface TileMatch { id: string; label: string; exact: boolean }

/**
 * The pinned action tiles that run `action` of `app`, best first: one that sends exactly `input` (so Mini's hand may press it for
 * a pasted line) before one that runs the same action with its own values. A preview is not a tile on the Dashboard.
 */
export function matchTiles(items: readonly Instance[], app: string, action: string, input: unknown): TileMatch[] {
  const out: TileMatch[] = [];
  for (const i of items) {
    if (i.id === "preview" || i.ref.t !== "action" || i.ref.app !== app || i.ref.action !== action) continue;
    out.push({ id: i.id, label: i.ref.label, exact: sameInput(i.ref.input ?? {}, input ?? {}) });
  }
  return out.sort((a, b) => Number(b.exact) - Number(a.exact));
}

type KeyLike = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey"> & { repeat?: boolean };

/** The shell's show-calls chord, read from the physical key: ⇧⌘. on a Mac, Ctrl+Shift+. elsewhere (palette/callToggle.ts). */
export function isShowCallsKey(e: KeyLike, mac: boolean): boolean {
  if (e.repeat || e.altKey || !e.shiftKey || e.code !== "Period") return false;
  return mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}

/**
 * Is this press "copy the focused control's line"? ⌥C on a Mac (read from the code, since ⌥C types "ç"), and the platform's copy
 * key while the calls are shown and no text is selected. Off a Mac Alt+C can pick a native menu by its letter, so it never counts.
 */
export function isCopyCallKey(e: KeyLike, mac: boolean, shown: boolean, textSelected: boolean): boolean {
  if (e.code !== "KeyC" || e.shiftKey) return false;
  if (mac && e.altKey && !e.metaKey && !e.ctrlKey) return true;
  if (!shown || textSelected || e.altKey) return false;
  return mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
}
