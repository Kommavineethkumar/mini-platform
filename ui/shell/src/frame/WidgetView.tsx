// WidgetData drawn by the shell itself (AK19: no app frame, no iframe), with the kit's shared widget system (`@mini/kit` widgets.tsx),
// the same one the Dashboard uses. The caller passes data that has already been through the audience filter (state/widgetAudience.ts),
// so this file only adapts the shell's props.
import "./widgetView.css";
import { RedactedBody, WidgetBody, plainLines, sparkPath, type WgData, type WgSize } from "@mini/kit";
import type { WidgetData, WidgetItem } from "@mini/types";
import { lockLines } from "../state/lockWidgets";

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
  onAction?: (action: NonNullable<WidgetItem["action"]>) => void;
}

export function WidgetView(p: WidgetViewProps) {
  const act = p.interactive ? { open: p.onOpen as ((t: unknown) => void) | undefined, run: p.onAction as ((a: unknown) => void) | undefined } : undefined;
  return <WidgetBody data={p.data as unknown as WgData} rows={p.rows ?? 3} size={p.size} act={act} />;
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
