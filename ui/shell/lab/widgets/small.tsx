// The shell's small widget surfaces without a host: the top bar chips with the card a chip opens, and the menu bar window with the
// one button of each widget row. For looking at them while changing them; not part of the shipped bundle.
// (?view=sidebar: the same widgets as sidebar cards, opened.)
// (?view=sidebar&width=190&old: a narrow sidebar, and widgets that could not be read again.)
// (?view=menubar: rows with more under them open in place and act; ?view=customize: the list in Settings › Menu bar.)
// Query: ?view=menubar|topbar|sidebar   ?dark=1   ?open=<n> opens the nth chip's card, or the nth row of the menu bar window
import { render } from "preact";
import "@mini/kit";
import "../../src/styles.css";
import "../../src/sidebar.css";
import type { InstalledApp, WidgetData, WidgetState } from "@mini/types";
import { api } from "../../src/api/client";
import { SidebarWidgets } from "../../src/frame/sidebar/Widgets";
import { TopbarWidgets } from "../../src/frame/TopbarWidgets";
import { MenubarCustomizeBody } from "../../src/frame/MenubarCustomize";
import { MenuBarPopover } from "../../src/pages/menubar/MenuBarPopover";
import { menubarSession } from "../../src/state/desktopBridge";
import type { GlanceModel } from "../../src/state/glanceModel";
import { canUnfold, unfoldOf } from "../../src/state/glanceUnfold";
import { glance, receiveGlanceResult } from "../../src/state/glancePresenter";
import { apps } from "../../src/state/store";
import { sidebarWidgets, topbarWidgets } from "../../src/state/widgets";

const q = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", q.get("dark") === "1");

const DATA: Record<string, WidgetData> = {
  "dev.mini.teamboard": {
    kind: "list", title: "My open tasks", subtitle: "3 open", glance: { text: "3 open, 1 overdue", icon: "kanban" },
    items: [
      { id: "a", title: "Send the invoice to Northwind", subtitle: "Due today", action: { id: "x.done", label: "Done", icon: "check", done: "Marked done", undo: { id: "x.open" } } },
      { id: "b", title: "Book the room for the offsite", action: { id: "x.done", label: "Done", icon: "check", done: "Marked done", undo: { id: "x.open" } } },
      { id: "p", title: "Salary letter", private: true },
      { id: "c", title: "Read the draft", subtitle: "Due Friday", action: { id: "x.done", label: "Done", icon: "check", done: "Marked done", undo: { id: "x.open" } } },
    ],
    actions: [{ id: "x.plan", label: "Plan my day", icon: "wand" }], add: { id: "x.add", label: "Add a task", field: "title", done: "Task added" },
    footer: { text: "All tasks", open: { app: "dev.mini.teamboard", view: "main" } },
  },
  "dev.mini.focus": { kind: "progress", title: "Focus", progress: { value: 13, max: 25, label: "minutes" }, glance: { text: "12 min left", icon: "clock" }, actions: [{ id: "x.pause", label: "Pause" }, { id: "x.more", label: "Add 5 minutes" }] },
  "dev.mini.vault": { kind: "metric", title: "Vault", value: "Unlocked", caption: "Locks in 4 min", glance: { text: "Unlocked", icon: "lock" }, actions: [{ id: "x.lock", label: "Lock now", icon: "lock" }] },
};
const NAMES: Record<string, string> = { "dev.mini.teamboard": "Team board", "dev.mini.focus": "Focus", "dev.mini.vault": "Vault" };
apps.value = Object.entries(DATA).map(([id, d]) => ({
  id, version: "1.0.0", enabled: true, scope: { kind: "user" },
  manifest: { id, name: NAMES[id], version: "1.0.0", views: [], capabilities: [], actions: ["done", "open", "plan", "add", "pause", "more", "lock"].map((a) => ({ id: `x.${a}`, title: a, sideEffect: "local", input: {} })), widgets: [{ id: "w", title: d.title, action: "x.w", placements: ["topbar", "menubar"] }] },
})) as unknown as InstalledApp[];
Object.assign(api, {
  widgetWatch: async () => ({ watching: 1 }), saveCoreSettings: async () => ({}), coreSettings: async () => ({}),
  invoke: async () => { await new Promise((r) => setTimeout(r, 300)); return { status: "ok", output: {} }; },
  widgetRead: async (app: string, widget: string) => ({ key: app, appId: app, widget, status: "ok", data: DATA[app], updatedAt: Date.now(), ...(q.has("old") ? { status: "error" as const, error: "The board did not answer.", updatedAt: Date.now() - 14 * 60_000 } : {}), refreshSec: 60, effectiveRefreshSec: 60, throttled: false, visible: true }) as WidgetState,
});
topbarWidgets.value = Object.keys(DATA).map((app) => ({ id: app, app, widget: "w" }));
sidebarWidgets.value = topbarWidgets.value.map((w) => ({ ...w, size: "m" as const }));
menubarSession.value = { ...menubarSession.peek(), shown: true, snapshot: { locked: false, services: 1, routines: 0, pendingApprovals: 0, pausedUntil: null, keepRunning: true } as never };
glance.value = {
  v: 1, audience: "open", requests: [], requestsMore: 0, activities: [], status: [], actions: [], counts: { requests: 0, urgent: 0, activities: 0 }, ask: ["agent", "builder", "notes"],
  widgets: [
    { appId: "dev.mini.schedule", widget: "next", title: "Up next", text: "Next in 25 min" },
    { appId: "dev.mini.focus", widget: "w", title: "Focus", text: "12 min left", button: { id: "x.pause", label: "Pause" } },
    { appId: "dev.mini.teamboard", widget: "w", title: "My open tasks", text: "Marked done", button: { id: "x.open", label: "Undo" } },
    { appId: "dev.mini.vault", widget: "w", title: "Vault", text: "Unlocked", button: { id: "x.lock", label: "Lock now" } },
  ],
} satisfies GlanceModel;

// The main shell's part, played here: it opens and folds a row, and says yes to every press.
const under = (appId: string) => unfoldOf({ appId, widget: "w", appName: NAMES[appId] ?? appId, data: DATA[appId] ?? { kind: "empty" }, allowed: () => true, now: Date.now() });
glance.value = { ...glance.peek() as GlanceModel, unfolds: Object.keys(DATA).filter((x) => canUnfold(under(x))).map((x) => `${x}/w`) };
(window as unknown as Record<string, unknown>).__MINI__ = { desktop: true };
(window as unknown as Record<string, unknown>).ipc = { postMessage: (raw: string) => {
  const m = JSON.parse(raw) as { type: string; id: string; act?: { kind: string; appId: string; on?: boolean } };
  if (m.type !== "glance.act" || !m.act) return;
  const { kind, appId, on } = m.act;
  setTimeout(() => {
    if (kind === "unfold") glance.value = { ...glance.peek() as GlanceModel, unfolded: on ? under(appId) : undefined };
    receiveGlanceResult({ id: m.id, ok: true });
  }, 30);
} };

const root = document.getElementById("root");
if (root) render(q.get("view") === "menubar"
  ? <div style={{ width: "360px", height: "560px", position: "relative" }}><MenuBarPopover /></div>
  : q.get("view") === "customize"
  ? <div class="mini" style={{ width: "520px", padding: "24px", background: "var(--raised)" }}><MenubarCustomizeBody /></div>
  : q.get("view") === "sidebar"
  ? <aside class="lab-side" style={{ width: `${q.get("width") ?? 248}px`, height: "100vh", padding: "8px 0", background: "var(--side)", display: "flex", flexDirection: "column" }}><SidebarWidgets /></aside>
  : <div class="mini" style={{ height: "100vh", background: "var(--ground)", display: "flex", justifyContent: "flex-end", alignItems: "flex-start", padding: "8px 24px" }}><TopbarWidgets visible /></div>, root);
if (q.get("open")) setTimeout(() => document.querySelectorAll<HTMLButtonElement>("[data-tbwg], .mb-wg .mini-lr-main, button.mb-wg")[Number(q.get("open")) - 1]?.click(), 800);
