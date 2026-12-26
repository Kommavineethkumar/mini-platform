// A page that runs the real Dashboard (store, grid, catalog) with no host, for screenshots of the widget look and the catalog's drag
// and drop: every widget of every app in apps/*/manifest.json is drawn from its static `preview`. Not part of the shipped bundle.
// Query: ?stacks=1 (widget stacks) ?dark=1 ?edit=1 ?pin=1 (one tile pinned to the other scheme) ?states=1 (stale, paused, failing tiles) ?pages=3 (as many dashboards beside the first) ?transparency=reduced
import "@mini/kit";
import { render } from "preact";
import { parseDecl, type HostApi } from "../src/client";
import { DOC_KEY } from "../src/core/doc";
import { PAGES_KEY, pageKey } from "../src/core/pages";
import { SETUP_DISMISSED_KEY } from "../src/core/setup";
import { STARTERS } from "../src/core/starters";
import { docOf } from "../src/core/presets";
import { BUILTINS } from "../src/core/builtins";
import type { Doc, Instance, WidgetDecl } from "../src/core/types";
import { Store } from "../src/store";
import { App } from "../src/ui/App";
import "../src/styles.css";

const q = new URLSearchParams(location.search);
const dark = q.get("dark") === "1";
document.documentElement.classList.add("mini");
document.documentElement.classList.toggle("dark", dark);
if (q.get("transparency")) document.documentElement.dataset.transparency = q.get("transparency")!;

const manifests = import.meta.glob("../../*/manifest.json", { eager: true, import: "default" }) as Record<string, any>;
const decls: WidgetDecl[] = [];
for (const m of Object.values(manifests)) for (const w of m.widgets ?? []) {
  const d = parseDecl({ ...w, appId: m.id, appName: m.name, action: w.action ?? "", sourceKind: w.source ? "source" : undefined });
  if (d) decls.push(d);
}
const now = Date.now();
const NOW_ITEMS = (d: WidgetDecl) => d.preview;
const library: WidgetDecl[] = [
  { appId: "dev.example.weather", appName: "Weather", id: "now", title: "Weather now", description: "The temperature outside.", action: "", sizes: ["s", "m"], defaultSize: "s", refreshSec: 600, placements: ["sidebar", "dashboard"], library: true, preview: { kind: "metric", value: 18, unit: "°C", caption: "Clear, wind 9 km/h" } },
];
const icon = (id: string) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" rx="8" fill="hsl(${[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % 360} 70% 55%)"/><text x="16" y="21" font-family="system-ui" font-size="14" font-weight="700" fill="white" text-anchor="middle">${id.split(".").pop()![0]!.toUpperCase()}</text></svg>`)}`;
const failing = new Set(q.get("states") ? ["dev.mini.portal/approvals"] : []);
const host: HostApi = {
  async widgets() { return { decls, source: "widgets" }; },
  async actions() { return []; },
  async invokeRead() { return {}; }, async invokePerson() { return {}; },
  async widgetRead(app, widget) {
    const d = decls.find((x) => x.appId === app && x.id === widget);
    if (q.get("states") && app === "dev.mini.files" && widget === "checkpoints") return new Promise(() => {}) as never; // loading forever
    if (failing.has(`${app}/${widget}`)) throw Object.assign(new Error("The portal did not answer."), { code: "unavailable" });
    const stale = q.get("states") && widget === "recent" && app === "dev.mini.notes";
    const paused = q.get("states") && app === "dev.mini.sysmon" && widget === "groups";
    return { key: `${app}/${widget}`, appId: app, widget, status: stale ? "stale" : paused ? "paused" : "ok", data: NOW_ITEMS(d!) ?? { kind: "empty", empty: { text: "Nothing yet." } }, updatedAt: stale ? now - 50 * 60_000 : now - 60_000, reason: paused ? "Paused: used too much" : undefined } as never;
  },
  async widgetWatch() {},
  async activity() { if (q.get("builtins")) return Array.from({ length: 14 }, (_, i) => ({ id: `a${i}`, at: now - i * 400_000, kind: "action", summary: `Event number ${i + 1} from an app`, result: i % 5 ? "ok" : "denied", actorKind: i % 2 ? "agent" : "user" })) as never; return [{ id: "a1", at: now - 120_000, kind: "action", summary: "Notes saved a page", result: "ok", actorKind: "user" }, { id: "a2", at: now - 600_000, kind: "action", summary: "Agent summarized the inbox", result: "ok", actorKind: "agent" }] as never; },
  async requests() { return { ok: true, requests: Array.from({ length: q.get("builtins") ? 9 : 1 }, (_, i) => ({ id: `r${i}`, kind: i % 3 ? "action" : "question", summary: ["Agent wants to send an email", "Agent wants to delete 3 files", "Research bot asks which source to trust"][i % 3]!, risk: i % 2 ? "high" : "low", createdAt: now - (i + 1) * 300_000 })) } as never; },
  async summary() { return { count: 0, apps: [], sessions: null, source: "actions" } as never; },
  appIconUrl: icon, openView() {}, async askAgent() { return "intent"; }, toast() {},
};
const mem = new Map<string, unknown>();
const items: Instance[] = [
  { id: "greeting", ref: { t: "builtin", id: "greeting" }, size: "xl" },
  ...decls.filter((d) => !d.placements || d.placements.includes("dashboard")).map((d, i) => ({ id: `t${i}`, ref: { t: "app" as const, app: d.appId, widget: d.id }, size: d.defaultSize })),
  ...decls.filter((d) => d.placements && !d.placements.includes("dashboard")).map((d, i) => ({ id: `u${i}`, ref: { t: "app" as const, app: d.appId, widget: d.id }, size: d.defaultSize })),
];
if (q.get("pin")) {
  const first = items.find((i) => i.ref.t === "app" && i.size !== "s");
  if (first) first.style = { preset: "glass", mode: dark ? "light" : "dark", split: true };
  const second = items.filter((i) => i.ref.t === "app" && i.size !== "s")[1];
  if (second) second.style = { preset: "glass", mode: "auto", split: true, tint: "accent" };
}
mem.set(SETUP_DISMISSED_KEY, true);
if (q.get("builtins")) items.splice(0, items.length, ...BUILTINS.map((b) => ({ id: `b-${b.id}`, ref: { t: "builtin" as const, id: b.id }, size: b.defaultSize })));
if (q.get("states")) {
  const pick = ["dev.mini.notes/recent", "dev.mini.sysmon/groups", "dev.mini.portal/approvals", "dev.mini.files/checkpoints", "dev.mini.sysmon/summary", "dev.mini.focus/active", "dev.mini.vault/status", "dev.mini.agent/runs"];
  const key = (i: Instance) => (i.ref.t === "app" ? `${i.ref.app}/${i.ref.widget}` : "");
  items.splice(0, items.length, ...pick.map((k) => items.find((i) => key(i) === k)!).filter(Boolean));
  items[7]!.size = "l"; items[4]!.size = "l";
}
// ?stacks=1: the first app widgets share spots, three in one and two in the next, the second with a pin.
if (q.get("stacks")) {
  const apps = items.filter((i) => i.ref.t === "app");
  apps.slice(0, 3).forEach((i) => { i.stack = "lab1"; i.size = "m"; });
  apps.slice(3, 5).forEach((i, n) => { i.stack = "lab2"; i.size = "l"; if (n === 1) i.stackPin = true; });
  apps.slice(5, 9).forEach((i) => { i.stack = "lab3"; i.size = "s"; });
}
mem.set(DOC_KEY, { v: 1, items: q.get("few") ? items.slice(0, Number(q.get("few"))) : items, customs: {}, edited: true, seeded: [] } satisfies Doc);
const beside = STARTERS.slice(0, Number(q.get("pages") ?? 0));
if (beside.length) {
  mem.set(PAGES_KEY, { v: 1, pages: [{ id: "main", name: "Overview", icon: "grid", tone: "orange" }, ...beside.map((s) => ({ id: s.id, name: s.title, icon: s.picture, tone: s.tone }))] });
  for (const s of beside) mem.set(pageKey(s.id), docOf(s.wants, decls).doc);
}
const kv = { async get(k: string) { return mem.get(k) ?? null; }, async set(k: string, v: unknown) { mem.set(k, v); }, async delete(k: string) { mem.delete(k); } };
const store = new Store({ host, kv });
store.library.value = library;
store.toShell = (m) => store.say(`(shell) ${m.target}: ${m.app}/${m.widget}`);
(window as any).__dash = store;
(window as any).__decls = decls;
render(<App store={store} />, document.getElementById("app")!);
store.load().then(() => { if (q.get("edit")) store.editing.value = true; (window as any).__ready = true; });
