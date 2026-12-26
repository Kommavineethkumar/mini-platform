// A page that renders the shell's widget surfaces without a host: the sidebar's widget block, the Widget Gallery page and a top-bar
// chip, with every widget of apps/*/manifest.json and its static preview. For screenshots only; not part of the shipped bundle.
// Query: ?dark=1 ; ?empty=1 a sidebar nobody has filled (the sets come first) ; ?missing=bills,chores apps that are not installed ;
// ?off=focus an app that is switched off ; ?bare=1 only the page, for a narrow window ;
// ?one=1 the sidebar shows one widget at a time ; ?glance=1 Widgets at a glance, over the page ; ?rtl=1
import { render } from "preact";
import "@mini/kit";
import "../../src/styles.css";
import "../../src/sidebar.css";
import { api } from "../../src/api/client";
import * as store from "../../src/state/store";
import { sidebarStack, sidebarWidgets, topbarWidgets, widgetStates } from "../../src/state/widgets";
import { instanceKey } from "../../src/state/widgetsModel";
import { SidebarWidgets } from "../../src/frame/sidebar/Widgets";
import { TopbarWidgets } from "../../src/frame/TopbarWidgets";
import { WidgetsPage } from "../../src/pages/widgets";
import { WidgetGlance } from "../../src/frame/WidgetGlance";

const q = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", q.get("dark") === "1");
if (q.get("rtl") === "1") document.documentElement.dir = "rtl";
sidebarStack.value = q.get("one") === "1";
const manifests = import.meta.glob("../../../../apps/*/manifest.json", { eager: true, import: "default" }) as Record<string, any>;
const ms = Object.values(manifests).filter((m) => m.widgets?.length);
const named = (key: string) => (q.get(key) ?? "").split(",").filter(Boolean).map((x) => `dev.mini.${x}`);
const missing = new Set(["dev.mini.capital", ...named("missing")]), off = new Set(named("off"));
const installed = ms.filter((m) => !missing.has(m.id));
store.apps.value = installed.map((m) => ({ id: m.id, enabled: !off.has(m.id), scope: { kind: "local" }, manifest: m })) as never;
const listed = installed.filter((m) => !off.has(m.id)).flatMap((m) => m.widgets.map((w: any) => ({ key: `${m.id}/${w.id}`, appId: m.id, appName: m.name, icon: "", description: w.description ?? "", id: w.id, title: w.title, action: w.action ?? "", sizes: w.sizes ?? ["m"], defaultSize: w.defaultSize ?? "m", refreshSec: 60, placements: w.placements ?? ["dashboard"], preview: w.preview, privacy: w.privacy })));
const catalog = ms.filter((m) => missing.has(m.id)).map((cap) => ({ packageId: cap.id, id: cap.id, name: cap.name, description: cap.description ?? "", version: "1.0.0", category: "tool", source: { kind: "local" }, widgets: cap.widgets.map((w: any) => ({ ...w, description: w.description ?? "", placements: w.placements ?? ["dashboard"] })) }));
const now = Date.now();
(api as any).widgets = async () => listed;
(api as any).catalog = async () => catalog;
(api as any).widgetWatch = async () => ({ watching: 1 });
(api as any).widgetRead = async (app: string, widget: string) => { const w = listed.find((x) => x.appId === app && x.id === widget); return { key: `${app}/${widget}`, appId: app, widget, status: "ok", data: w?.preview ?? null, updatedAt: now - 60_000, refreshSec: 60, effectiveRefreshSec: 60, throttled: false, visible: true }; };
(api as any).iconUrl = (id: string) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" rx="8" fill="hsl(${[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % 360} 70% 55%)"/></svg>`)}`;
(api as any).saveCoreSettings = async () => ({});
(api as any).coreSettings = async () => ({});
const side = q.get("empty") === "1" ? [{ id: "sysmon-summary", app: "dev.mini.sysmon", widget: "summary", size: "m" }] as never[] : [
  { id: "a", app: "dev.mini.agent", widget: "runs", size: "m" },
  { id: "b", app: "dev.mini.sysmon", widget: "summary", size: "m", style: { preset: "glass", mode: q.get("dark") === "1" ? "light" : "dark", split: true } },
  { id: "c", app: "dev.mini.vault", widget: "status", size: "s" },
] as never[];
sidebarWidgets.value = side;
topbarWidgets.value = [{ id: "t", app: "dev.mini.sysmon", widget: "summary" }] as never;
const states: Record<string, unknown> = {};
for (const w of [...side, { app: "dev.mini.sysmon", widget: "summary" }] as any[]) { const l = listed.find((x) => x.appId === w.app && x.id === w.widget); states[instanceKey(w.app, w.widget, undefined)] = { key: "k", appId: w.app, widget: w.widget, status: "ok", data: { ...l?.preview, glance: { text: "CPU 4%", icon: "cpu" } }, updatedAt: now - 60_000, refreshSec: 60, effectiveRefreshSec: 60, throttled: false, visible: true }; }
widgetStates.value = states as never;
function Lab() {
  return (
    <div style={{ display: "flex", height: "100vh", background: "var(--desk)" }}>
      {q.get("bare") !== "1" && <aside class="lab-side" style={{ width: "260px", flex: "none", display: "flex", flexDirection: "column", gap: "8px", padding: "12px 0", background: "var(--side)" }}>
        <div style={{ padding: "0 14px", display: "flex", alignItems: "center", gap: "8px" }}><b>Top bar</b><TopbarWidgets visible /></div>
        <SidebarWidgets />
      </aside>}
      <main style={{ flex: 1, minWidth: 0, overflow: "auto", background: "var(--ground)" }}><WidgetsPage navigate={() => {}} openApp={() => {}} toast={() => {}} /></main>
      {q.get("glance") === "1" && <WidgetGlance />}
    </div>
  );
}
render(<Lab />, document.getElementById("root")!);
setTimeout(() => { (window as any).__ready = true; }, 1200);
