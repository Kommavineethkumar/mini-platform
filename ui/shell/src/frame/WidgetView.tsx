// WidgetData drawn by the shell itself (AK19: no app frame, no iframe), with the kit's shared widget system (`@mini/kit` widgets.tsx),
// the same one the Dashboard uses. The caller passes data that has already been through the audience filter (state/widgetAudience.ts),
// so this file only adapts the shell's props.
//
// Copy as call (labs.copycall, callView.tsx): with `app` given, holding ⌥ over a widget's action button shows the `mini call` line
// of the action it runs, from the action catalog (the app's declared actions) with placeholders from its input schema, never the
// values the widget put in the button. ⌥C or ⌥ with a click copies the line; nothing runs. A button whose action its app does
// not declare shows nothing (it would not run either: runWidgetButton).
import "./widgetView.css";
import { useId } from "preact/hooks";
import { RedactedBody, WidgetBody, plainLines, sparkPath, type WgData, type WgSize, type WgUnfold } from "@mini/kit";
import type { WidgetData, WidgetItem } from "@mini/types";
import { lockLines } from "../state/lockWidgets";
import { schemaToFields } from "../state/schema";
import { appById } from "../state/store";
import { CallScope, type ScopedCall } from "./callView";
import { callLine } from "./palette/call";

export { plainLines, sparkPath };

export interface WidgetViewProps {
  data: WidgetData;
  /** Most rows of a list, table or timeline. */
  rows?: number;
  /** The card size, for the compact small form. */
  size?: WgSize;
  /** Buttons and links are drawn as plain text when false (the gallery's previews are never interactive). */
  interactive?: boolean;
  onOpen?: (open: NonNullable<WidgetItem["open"]>) => void;
  onAction?: (action: NonNullable<WidgetItem["action"]>) => unknown;
  /** Several at once, for a list pasted into the widget's box (`runWidgetMany`). */
  onMany?: (actions: NonNullable<WidgetItem["action"]>[]) => Promise<(string | null)[]>;
  /** The widget's app id: its buttons then show their `mini call` line while ⌥ is held (Copy as call). */
  app?: string;
  /** Rows held back are a button ("Show 3 more") that shows them. */
  unfold?: WgUnfold;
}

/** The `mini call` line of a widget button's action, from the catalog of `appId` (placeholders only), or null when its app does not declare it. */
export function widgetCallLine(appId: string, actionId: string): ScopedCall | null {
  const def = appById.value.get(appId)?.manifest.actions?.find((x) => x.id === actionId);
  return def ? { line: callLine(def, schemaToFields(def.input)), title: def.title } : null;
}

export function WidgetView(p: WidgetViewProps) {
  const id = `wg-call-${useId()}`;
  const act = p.interactive ? { open: p.onOpen as ((t: unknown) => void) | undefined, run: p.onAction as ((a: unknown) => unknown) | undefined, runMany: p.onMany } : undefined;
  const body = <WidgetBody data={p.data as unknown as WgData} rows={p.rows ?? 3} size={p.size} act={act} unfold={act && p.unfold} />;
  const app = p.app;
  if (!act?.run || !app) return body;
  const callFor = (el: HTMLElement) => (el.dataset.wact ? widgetCallLine(app, el.dataset.wact) : null);
  return <CallScope selector="button.wv-act[data-wact]" callFor={callFor} id={id} app={app}>{body}</CallScope>;
}

/**
 * A widget at the `redacted` level (Presenting, a locked or shared screen): the lines the app did not mark private, a bar where something
 * private was, and one sentence saying why. The data is the output of the shared redaction function; nothing here is a button.
 */
export function RedactedView({ data, limitedBy, rows = 3 }: { data: Record<string, unknown>; limitedBy?: string; rows?: number }) {
  const lines = lockLines(data).slice(0, rows);
  const count = typeof data.count === "number" ? data.count : undefined;
  const why = limitedBy === "locked" ? "locked" : limitedBy === "team" ? "on a team display" : "presenting";
  return <RedactedBody lines={lines.map((l) => (l.text !== undefined ? { text: l.text } : {}))} rows={rows} note={count !== undefined ? `${count} ${count === 1 ? "item" : "items"}, hidden while ${why}` : `Hidden while ${why}`} />;
}
