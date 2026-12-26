// How one sidebar widget looks, as menu rows: how many rows it shows and its theme. Behind "Look…" in the widget's own menu, and in the
// menu of its row in the Widget Gallery, so the two always offer the same.
import { MenuItem, MenuSep } from "@mini/kit";
import { normalizeWidgetStyle, type WidgetStyleMode } from "@mini/types";
import { resizeInSidebar, styleInSidebar } from "../../state/widgets";
import type { SidebarWidget } from "../../state/widgetsModel";

const THEMES: { mode: WidgetStyleMode; icon: string; label: string }[] = [
  { mode: "auto", icon: "sunmoon", label: "Theme: Auto" }, { mode: "light", icon: "sun", label: "Theme: Light" }, { mode: "dark", icon: "moon", label: "Theme: Dark" },
];

export function WidgetLookRows({ w, onDone }: { w: SidebarWidget; onDone: () => void }) {
  const size = w.size ?? "s", { mode } = normalizeWidgetStyle(w.style);
  return (
    <>
      <MenuItem icon="list" check={size === "s"} onClick={() => { onDone(); resizeInSidebar(w.id, "s"); }}>Compact</MenuItem>
      <MenuItem icon="layers" check={size === "m"} onClick={() => { onDone(); resizeInSidebar(w.id, "m"); }}>Taller</MenuItem>
      <MenuSep />
      {THEMES.map((t) => <MenuItem key={t.mode} icon={t.icon} check={mode === t.mode} onClick={() => { onDone(); styleInSidebar(w.id, { mode: t.mode }); }}>{t.label}</MenuItem>)}
    </>
  );
}
