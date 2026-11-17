// Dynamic native macOS `<App>` menu synchronization and command dispatch (Item 12).
import type { ActionInfo, InstalledApp } from "@mini/types";
import { api, explain } from "../api/client";
import type { ViewItem } from "./layout";
import { closeView, focused, openCore, paletteOpen, paletteSeed, tearOff, toast } from "./store";
import { openLauncher } from "./launcher";
import { syncNativeAppMenu, type NativeAppMenuItem } from "./desktopBridge";

const MAX_APP_ACTIONS = 8;

export function buildNativeAppMenu(
  f: ViewItem | null | undefined,
  app: InstalledApp | undefined,
  actions: readonly ActionInfo[],
): { title: string; items: NativeAppMenuItem[] } {
  if (!f || f.appId === "core" || !app) {
    return {
      title: "Mini",
      items: [
        { id: "shell.openPalette", label: "Command Palette…", shortcut: "k" },
        { id: "shell.openLauncher", label: "All Apps…" },
        { separator: true },
        { id: "shell.openSettings", label: "Settings…", shortcut: "," },
      ],
    };
  }
  const appActions = actions.filter((a) => a.appId === f.appId).slice(0, MAX_APP_ACTIONS);
  const items: NativeAppMenuItem[] = [];
  for (const a of appActions) {
    items.push({ id: `action:${a.id}`, label: a.title });
  }
  if (items.length) items.push({ separator: true });
  items.push(
    { id: "view.detach", label: "Move to New Window" },
    { id: "view.reload", label: "Reload View" },
    { id: "view.close", label: "Close View" },
  );
  return { title: app.manifest.name || "App", items };
}

export function pushFocusedAppMenu(
  f: ViewItem | null | undefined,
  app: InstalledApp | undefined,
  actions: readonly ActionInfo[],
) {
  const { title, items } = buildNativeAppMenu(f, app, actions);
  syncNativeAppMenu(title, items);
}

function requiresInput(a: ActionInfo): boolean {
  const s = a.input as { required?: unknown } | undefined;
  return Array.isArray(s?.required) && s.required.length > 0;
}

export async function runNativeAppMenuCommand(commandId: string, actions: readonly ActionInfo[]) {
  if (commandId === "shell.openPalette") { paletteOpen.value = true; return; }
  if (commandId === "shell.openLauncher") { openLauncher(); return; }
  if (commandId === "shell.openSettings") { openCore("settings"); return; }
  const f = focused.value;
  if (commandId === "view.detach") { if (f) tearOff([f.id]); return; }
  if (commandId === "view.reload") {
    if (f) {
      const iframe = document.querySelector<HTMLIFrameElement>(`iframe[data-item="${CSS.escape(f.id)}"]`);
      if (iframe) iframe.src = iframe.src;
    }
    return;
  }
  if (commandId === "view.close") { if (f) closeView(f.id); return; }
  if (commandId.startsWith("action:")) {
    const actionId = commandId.slice("action:".length);
    const action = actions.find((a) => a.id === actionId);
    if (!action || requiresInput(action)) {
      paletteSeed.value = action?.title ?? actionId;
      paletteOpen.value = true;
      return;
    }
    try {
      const r = await api.invoke({ action: action.id, input: {} });
      if (r.status === "ok") {
        const msg = r.output && typeof r.output === "object" && typeof (r.output as { message?: unknown }).message === "string"
          ? (r.output as { message: string }).message
          : `${action.title} done.`;
        toast(msg, { icon: "check" });
      } else if (r.status === "pending") {
        toast(`${action.title} is waiting for approval.`, { icon: "shield" });
      } else {
        toast(r.error?.message ?? "That action was denied.", { icon: "warn" });
      }
    } catch (e) {
      toast(explain(e), { icon: "warn" });
    }
  }
}
