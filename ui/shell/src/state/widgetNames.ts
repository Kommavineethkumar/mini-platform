// What the widgets a person placed are called, kept on this device: once an app is removed nothing else here knows the name of its
// widget, and the row that takes it off has to say which one it is. Only the titles from the apps' own manifests, never what a widget shows.
import type { ShellApp } from "../api/client";

const KEY = "mini.widgetNames";
type Ref = { app: string; widget: string };
export interface WidgetName { title: string; app: string }

function read(): Record<string, WidgetName> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, WidgetName> : {};
  } catch { return {}; }
}
/** Keep the names of the placed widgets whose app is here, and those already kept of the ones that wait for theirs. */
export function rememberNames(placed: readonly Ref[], apps: ReadonlyMap<string, ShellApp>): void {
  if (!placed.length || !apps.size) return;
  const was = read(), next: Record<string, WidgetName> = {};
  for (const w of placed) {
    const key = `${w.app}/${w.widget}`, m = apps.get(w.app)?.manifest, title = m?.widgets?.find((x) => x.id === w.widget)?.title;
    const name = m && title ? { title, app: m.name } : was[key];
    if (name) next[key] = name;
  }
  try { if (JSON.stringify(next) !== JSON.stringify(was)) localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode: the row says "A widget" */ }
}
export function rememberedName(w: Ref): WidgetName | undefined {
  const n = read()[`${w.app}/${w.widget}`];
  return n && typeof n.title === "string" && typeof n.app === "string" ? n : undefined;
}
