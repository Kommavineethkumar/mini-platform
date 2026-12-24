// "Copy as text" in a widget's own menu, wherever the widget stands (sidebar, top bar, Home, kept on screen): what it shows now goes on
// the clipboard as plain text. Not there while the widget has nothing to show, could not be read, lost an area it needs, is marked
// secret by its app, or shows less than all of itself (locked, Presenting, someone beside you): only what is there in full may be copied.
import { MenuItem } from "@mini/kit";
import type { WidgetData } from "@mini/types";
import { appById, toast } from "../state/store";
import { audienceFilter } from "../state/widgetAudience";
import { widgetStates } from "../state/widgets";
import { instanceKey, type SidebarWidget } from "../state/widgetsModel";
import { widgetTakenBy } from "../state/widgetsTaken";
import { widgetText } from "../state/widgetText";

type Placed = Pick<SidebarWidget, "id" | "app" | "widget" | "input">;

/** The text to copy right now, or "" when there is none to offer. */
export function copyableText(w: Placed, title: string): string {
  const st = widgetStates.value[instanceKey(w.app, w.widget, w.input)];
  const def = appById.value.get(w.app)?.manifest.widgets?.find((x) => x.id === w.widget);
  if (!st?.data || !def || def.privacy === "secret" || widgetTakenBy(w)) return "";
  const f = audienceFilter(st.data, def.privacy, "sidebar");
  return f.level === "full" && f.interactive && f.data ? widgetText({ status: st.status, updatedAt: st.updatedAt, data: f.data as unknown as WidgetData }, title) : "";
}

export function CopyWidgetText({ w, title, onDone }: { w: Placed; title: string; onDone: () => void }) {
  if (!copyableText(w, title)) return null;
  const copy = async () => {
    // Read again at the press: the menu may have been open while Mini was covered.
    const text = copyableText(w, title);
    onDone();
    if (!text) return;
    try { await navigator.clipboard.writeText(text); toast("Copied", { icon: "check" }); } catch { toast("Mini could not copy that.", { icon: "warn" }); }
  };
  return <MenuItem icon="copy" onClick={() => void copy()}>Copy as text</MenuItem>;
}
