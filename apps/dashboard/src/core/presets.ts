// Layout presets: whole dashboards a person can switch to in one click, and the one-click "add Today and Bots".
// Pure: each returns a document; the store decides whether it may be applied (a fixed team dashboard never changes).
import type { Doc, Instance, Size, WidgetDecl } from "./types";
import { addInstance, defaultDoc, uid } from "./doc";
import { DEFAULT_LINKS } from "./builtins";
import { AGENT_APP, FOCUS_APP, RECIPES_APP, TEAMBOARD_APP } from "./briefing";

export type PresetId = "default" | "today" | "minimal";
export interface Preset { id: PresetId; title: string; description: string; icon: string }

export const PRESETS: Preset[] = [
  { id: "default", title: "Default", description: "Greeting, Needs you, Recent activity, Quick links and your apps' main widgets.", icon: "grid" },
  { id: "today", title: "Today", description: "Your day in one place, with Needs you, your bots, agent runs, Focus, due tasks and next routines.", icon: "layers" },
  { id: "minimal", title: "Minimal", description: "Just the greeting, Needs you and a clock.", icon: "clock" },
];
export const presetOf = (id: string): Preset | undefined => PRESETS.find((p) => p.id === id);

/** One widget of a ready-made layout: a built-in one, or an app's, with the name to say when it is missing. */
export type Want = { builtin: string; size: Size; input?: Record<string, unknown> } | { app: string; widget: string; size: Size; name: string };

const LAYOUTS: Record<Exclude<PresetId, "default">, Want[]> = {
  today: [
    { builtin: "today", size: "xl" },
    { builtin: "needs-you", size: "l" },
    { app: AGENT_APP, widget: "bots", size: "m", name: "Bots" },
    { app: AGENT_APP, widget: "runs", size: "m", name: "Agent runs" },
    { app: FOCUS_APP, widget: "active", size: "s", name: "Focus" },
    { app: TEAMBOARD_APP, widget: "due-soon", size: "m", name: "Due soon" },
    { app: RECIPES_APP, widget: "next-routines", size: "m", name: "Next routines" },
    { builtin: "links", size: "m", input: { links: DEFAULT_LINKS } },
  ],
  minimal: [
    { builtin: "greeting", size: "xl" },
    { builtin: "needs-you", size: "l" },
    { builtin: "clock", size: "s" },
  ],
};

/** An app's widget, when it is installed and may be placed on a dashboard. */
export function dashboardWidget(available: WidgetDecl[], app: string, widget: string): WidgetDecl | undefined {
  return available.find((w) => w.appId === app && w.id === widget && (!w.placements || w.placements.includes("dashboard")));
}
const sizeFor = (w: WidgetDecl, size: Size): Size => (w.sizes.includes(size) ? size : w.sizes.includes(w.defaultSize) ? w.defaultSize : w.sizes[0] ?? "m");
const appInstance = (w: WidgetDecl, size: Size): Instance => ({ id: uid(), ref: { t: "app", app: w.appId, widget: w.id }, size: sizeFor(w, size) });

/**
 * The dashboard a preset makes from what is installed. Widgets of apps that are not installed are left out and named in
 * `missing`, so the person hears why a card is absent instead of getting a broken one.
 */
export function presetDoc(id: PresetId, available: WidgetDecl[]): { doc: Doc; missing: string[] } {
  return id === "default" ? { doc: defaultDoc(available), missing: [] } : docOf(LAYOUTS[id], available);
}
export function docOf(wants: readonly Want[], available: WidgetDecl[]): { doc: Doc; missing: string[] } {
  const items: Instance[] = [], missing: string[] = [];
  for (const w of wants) {
    if ("builtin" in w) { items.push({ id: uid(), ref: { t: "builtin", id: w.builtin }, size: w.size, ...(w.input ? { input: w.input } : {}) }); continue; }
    const d = dashboardWidget(available, w.app, w.widget);
    if (d) items.push(appInstance(d, w.size)); else missing.push(w.name);
  }
  return { doc: { v: 1, items, customs: {}, edited: true, seeded: [] }, missing };
}

const hasBuiltin = (d: Doc, id: string) => d.items.some((i) => i.ref.t === "builtin" && i.ref.id === id);
const hasApp = (d: Doc, app: string, widget: string) => d.items.some((i) => i.ref.t === "app" && i.ref.app === app && i.ref.widget === widget);

/**
 * Add the Today briefing (first) and Bots (right after it) to a dashboard that keeps everything else.
 * Cards already there are not added twice; returns the same doc when there is nothing to add.
 */
export function addCommandCenter(doc: Doc, available: WidgetDecl[]): { doc: Doc; added: string[]; missing: string[] } {
  const added: string[] = [], missing: string[] = [];
  let next = doc;
  if (!hasBuiltin(next, "today")) {
    const after = addInstance(next, { id: uid(), ref: { t: "builtin", id: "today" }, size: "xl" }, 0);
    if (after !== next) { next = after; added.push("Today"); }
  }
  const bots = dashboardWidget(available, AGENT_APP, "bots");
  if (!bots) missing.push("Bots");
  else if (!hasApp(next, AGENT_APP, "bots")) {
    const at = next.items.findIndex((i) => i.ref.t === "builtin" && i.ref.id === "today");
    const after = addInstance(next, appInstance(bots, "m"), at < 0 ? 0 : at + 1);
    if (after !== next) { next = after; added.push("Bots"); }
  }
  return { doc: next, added, missing };
}
