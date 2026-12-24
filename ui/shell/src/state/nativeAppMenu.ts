// Dynamic native macOS `<App>` menu synchronization and command dispatch (Item 12).
import { computed } from "@preact/signals";
import { isApplePlatform } from "@mini/kit";
import type { ActionInfo } from "@mini/types";
import { api, type ShellApp } from "../api/client";
import type { ViewItem } from "./layout";
import { appById, closeView, focused, paletteOpen, paletteSeed, tearOff, failToast, toast } from "./store";
import { launcherOpen } from "./launcher";
import { syncNativeAppMenu, type NativeAppMenuItem } from "./desktopBridge";
import { notifyView } from "../frame/appCommand";
import { focusFrontView } from "../frame/focusReturn";
import { noteKeyInPage } from "../frame/pressFocus";

const MAX_APP_ACTIONS = 8;
// crates/mini-desktop/src/ipc.rs parse_app_menu_items rejects the entire menu above this limit, including separators.
const MAX_MENU_ITEMS = 32;

/**
 * The installed apps' actions as `GET /actions` lists them (each enabled app's, in manifest order), read from the slim
 * app rows the shell already holds: the menu needs only `id`, `title` and `input.required`, so it never downloads every
 * action's schemas. One row per app id (`appById`, the row the menu is titled from), so an older host's extra per-scope
 * rows never list an action twice. MCP tools are left out: no app row carries them and the menu lists only the focused
 * app's actions.
 */
export const shellAppActions = computed<ActionInfo[]>(() =>
  [...appById.value.values()].flatMap((a) => (a.enabled ? (a.manifest.actions ?? []).map((d) => ({ ...d, appId: a.id, appName: a.manifest.name })) : [])),
);

const BROWSER_MENU_ITEMS: NativeAppMenuItem[] = [
  { id: "browser.newTab", label: "New Tab", shortcut: "t" },
  // ⌥⌘T: a Mac chord only (Ctrl+Alt+T is the Linux terminal and AltGr+T on Windows layouts), and the menu is a Mac menu.
  { id: "browser.newTabInGroup", label: "New Tab in Group", shortcut: "Alt+t" },
  { id: "browser.newPrivateTab", label: "New Private Tab", shortcut: "Shift+n" },
  { id: "browser.reopenClosedTab", label: "Reopen Closed Tab", shortcut: "Shift+t" },
  { id: "browser.reopenWindow", label: "Reopen Closed Window", shortcut: "Alt+Shift+t" },
  { id: "browser.pinTab", label: "Pin or Unpin Tab", shortcut: "Shift+p" },
  { separator: true },
  { id: "browser.focusAddress", label: "Open Location…", shortcut: "l" },
  { id: "browser.find", label: "Find in Page…", shortcut: "f" },
  { id: "browser.findInTabs", label: "Find in All Tabs…", shortcut: "Alt+f" },
  { id: "browser.reload", label: "Reload Page", shortcut: "r" },
  { id: "browser.reader", label: "Toggle Reader", shortcut: "Shift+r" },
  { id: "browser.bookmark", label: "Bookmark Page", shortcut: "d" },
  { id: "browser.copyMarkdownLink", label: "Copy Page Link as Markdown", shortcut: "Alt+Shift+c" },
  { id: "browser.readLater", label: "Read Page Later", shortcut: "Shift+b" },
  { id: "browser.history", label: "Show History", shortcut: "y" },
  { id: "browser.downloads", label: "Show Downloads", shortcut: "Shift+j" },
  { separator: true },
  { id: "browser.back", label: "Back", shortcut: "[" },
  { id: "browser.forward", label: "Forward", shortcut: "]" },
  { id: "browser.prevTab", label: "Previous Tab", shortcut: "Shift+[" },
  { id: "browser.nextTab", label: "Next Tab", shortcut: "Shift+]" },
  // No line here: the desktop takes 32 items, lines included, and this menu is full.
  { id: "browser.zoomIn", label: "Zoom In", shortcut: "=" },
  { id: "browser.zoomOut", label: "Zoom Out", shortcut: "-" },
  { id: "browser.zoomReset", label: "Actual Size", shortcut: "0" },
  // No line here: the menu holds `MAX_MENU_ITEMS`, lines included, and Read Page Later took the last place.
  { id: "browser.inspect", label: "Developer Tools", shortcut: "Shift+i" },
  { id: "browser.inspectPick", label: "Inspect Element", shortcut: "Shift+c" },
  { id: "browser.agentStorage", label: "Agent Storage", shortcut: "Alt+k" },
];

const BROWSER_MENU_DUPLICATES = new Set(["browser.page.copyMarkdownLink.v1", "browser.page.readLater.v1"]);

export function buildNativeAppMenu(
  f: ViewItem | null | undefined,
  app: ShellApp | undefined,
  actions: readonly ActionInfo[],
): { title: string; items: NativeAppMenuItem[] } {
  // With no app focused there is no app menu: an empty list hides it (macos.rs `update_app_menu`). Command Palette… and
  // All Apps… already sit in File and Settings… in the Mini menu, so a second "Mini" menu would only repeat ⌘K and ⌘,.
  if (!f || f.appId === "core" || !app) return { title: "Mini", items: [] };
  const items: NativeAppMenuItem[] = f.appId === "dev.mini.browser" ? [...BROWSER_MENU_ITEMS] : [];
  const viewItems = [
    { id: "view.detach", label: "Move to New Window" },
    { id: "view.reload", label: "Reload View" },
    { id: "view.close", label: "Close View" },
  ];
  const separators = items.length ? 2 : 1;
  const room = MAX_MENU_ITEMS - items.length - viewItems.length - separators;
  // The Browser's own rows already offer what these actions do, so the menu does not list them twice.
  const appActions = actions.filter((a) => a.appId === f.appId && !(f.appId === "dev.mini.browser" && BROWSER_MENU_DUPLICATES.has(a.id))).slice(0, Math.max(0, Math.min(MAX_APP_ACTIONS, room)));
  if (items.length && appActions.length) items.push({ separator: true });
  // An action that needs input opens the palette to ask for it, so its item ends in an ellipsis; the id stays bare.
  for (const a of appActions) items.push({ id: `action:${a.id}`, label: requiresInput(a) ? `${a.title}…` : a.title });
  if (items.length) items.push({ separator: true });
  items.push(...viewItems);
  return { title: app.manifest.name || "App", items };
}

export function pushFocusedAppMenu(
  f: ViewItem | null | undefined,
  app: ShellApp | undefined,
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
  // ⇧⌘P is also the palette's Pin key: while the palette or launcher is open it belongs to them, as in the frame's own key handler.
  if (commandId === "browser.pinTab" && (paletteOpen.value || launcherOpen.value)) return;
  if (commandId.startsWith("browser.")) {
    if (f?.appId !== "dev.mini.browser") return;
    // These open a field of the Browser's own. The desktop has just given the shell the keyboard; it goes on into the view.
    if (commandId === "browser.find" || commandId === "browser.findInTabs") {
      // With no native menu the key can only have come from the page itself, which gets the keyboard back when the panel closes.
      if (commandId === "browser.findInTabs" && !isApplePlatform()) noteKeyInPage(f.id);
      focusFrontView();
    }
    await notifyView(f.id, commandId);
    return;
  }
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
        toast(`${action.title} is waiting for approval.`, { private: true, icon: "shield" });
      } else {
        toast(r.error?.message ?? "That action was denied.", { icon: "warn" });
      }
    } catch (e) {
      failToast(e);
    }
  }
}
