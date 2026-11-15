// Wiring for `layout.mode` (X8): read it from core settings at start and on `settings.changed`, save it from
// Settings › General and the palette, and bring the mode's surface forward when it changes.
import { effect } from "@preact/signals";
import { formatShortcut } from "@mini/kit";
import type { MiniEvent } from "@mini/types";
import { api } from "../api/client";
import { apps, boot, eventTaps, focusView, layout, openView, readSetting, toast } from "./store";
import { LAYOUT_MODE_KEY, layoutMode, modeInfo, parseLayoutMode, surfaceAppFor, type LayoutMode } from "./layoutModeModel";

export { layoutMode, LAYOUT_MODES, modeInfo, type LayoutMode } from "./layoutModeModel";

/** Show the mode's app: focus a pane that has it, or open it. Says so when the app is missing. */
export function focusSurface(mode: LayoutMode = layoutMode.value): boolean {
  if (mode === "shell") return false;
  const app = surfaceAppFor(mode, apps.value);
  if (!app) { toast(`Install the ${modeInfo(mode).surface} app to use this mode. ${formatShortcut("Mod+K")} still opens everything.`, { icon: "warn" }); return false; }
  const open = layout.value.items.find((i) => i.appId === app.id && i.slot === "pane");
  if (open) focusView(open.id);
  else openView({ appId: app.id, placement: "beside" }); // beside: nothing the person had open is closed for it (when a column is free)
  return true;
}

function apply(next: LayoutMode) {
  const changed = layoutMode.value !== next;
  layoutMode.value = next;
  if (changed) focusSurface(next);
}

/** Switch modes now and keep the choice in core settings (other windows follow on `settings.changed`). */
export function setLayoutMode(mode: LayoutMode) {
  apply(mode);
  if (mode !== "shell") toast(`${modeInfo(mode).label} mode. Press ${formatShortcut("Mod+K")} for anything else.`, { icon: modeInfo(mode).icon, action: "Show workspace", onAction: () => setLayoutMode("shell") });
  void api.saveCoreSettings({ [LAYOUT_MODE_KEY]: mode }).catch((e) => console.warn("[mini] could not save layout.mode", e));
}

async function read() {
  try {
    const s = await api.coreSettings();
    apply(parseLayoutMode(readSetting<unknown>(s as Record<string, unknown>, LAYOUT_MODE_KEY, "shell")));
  } catch { /* offline: keep the current mode */ }
}

let wired = false;
/** Start following the setting (called once by the Frame). */
export function wireLayoutMode() {
  if (wired) return;
  wired = true;
  eventTaps.add((ev: MiniEvent) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.includes(LAYOUT_MODE_KEY) || keys.includes("layout")) void read();
  });
  let once = false;
  effect(() => {
    if (boot.value.state !== "ready" || once) return;
    once = true;
    void read();
  });
}
