// "The bar knows the pane", app previews (Labs: `labs.bar`, design hub command.html#bar, LABS-BUILT.md). An app action may
// declare `preview: { kind: "text", template }` in its manifest (CONTRACT § 3 "Action previews"). The shell fills the
// template from what the person typed for that row (the palette's form, or the text typed in the bar for a quick verb)
// and draws it: in the selected row's detail, and as a ghost line over the pane when the bar is anchored to that app's
// pane. Nothing is run, asked or sent to the app to draw it. Pure here; the palette draws it.
import { actionPreviewOf, fillPreview, type ActionInfo, type FilledPreview } from "@mini/types";
import type { PaletteItem } from "../../state/rank";
import { BAR_PANE_INSET } from "./bar";

export interface AppPreview {
  /** The action the row runs, and its app (the ghost line is drawn only over that app's pane). */
  actionId: string;
  appId: string;
  appName: string;
  filled: FilledPreview;
}

/** The action a row runs and the input typed for it so far: an action row's form values, a verb row's typed input. */
export function rowAction(item: PaletteItem | undefined, formValues: Readonly<Record<string, unknown>>): { action: ActionInfo; values: Readonly<Record<string, unknown>> } | null {
  if (!item) return null;
  if (item.kind === "action") {
    const action = item.data as ActionInfo | undefined;
    return action ? { action, values: formValues } : null;
  }
  if (item.kind === "verb" || item.kind === "typed") {
    const d = item.data as { action?: ActionInfo; input?: Record<string, unknown> } | undefined;
    return d?.action ? { action: d.action, values: d.input ?? {} } : null;
  }
  return null;
}

/** The row's app preview, filled from what was typed; null when its action declares none (or an invalid one). */
export function rowAppPreview(item: PaletteItem | undefined, formValues: Readonly<Record<string, unknown>>): AppPreview | null {
  const r = rowAction(item, formValues);
  if (!r) return null;
  const preview = actionPreviewOf(r.action);
  if (!preview) return null;
  return { actionId: r.action.id, appId: r.action.appId, appName: r.action.appName, filled: fillPreview(preview, r.values) };
}

/** The ghost line's box over a pane: along its bottom edge, inset like the bar, so the bar over its top never hides it. */
export function ghostLineBox(pane: { left: number; top: number; width: number; height: number }): { left: number; top: number; width: number } {
  const inset = BAR_PANE_INSET;
  return { left: Math.round(pane.left + inset), top: Math.round(pane.top + pane.height - inset), width: Math.max(0, Math.round(pane.width - 2 * inset)) };
}
