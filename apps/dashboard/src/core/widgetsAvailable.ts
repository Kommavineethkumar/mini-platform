// `dashboard.widgets.available.v1`: what can be put on the Dashboard with `dashboard.tile.add.v1`, for the Agent. The same widgets as the
// catalog in edit mode (ui/Catalog.tsx) offers, but not the Library's, which have to be installed first. The view answers it, since only
// a view may ask the host which widgets the apps have. Pure: main.tsx reads.
import { cut } from "./cut";
import { builtinsFor } from "./builtins";
import { refKey } from "./doc";
import { DASHBOARD_APP } from "./inbox";
import type { Instance, Size, WidgetDecl, WidgetRef } from "./types";

export const AVAILABLE_ACTION = "dashboard.widgets.available.v1";
export interface AvailableInput { query?: string; limit?: number }
export interface AvailableWidget {
  app: string; widget: string; title: string; appName: string; shows: string; sizes: Size[]; size: Size;
  /** The ids of the tiles that show it already, to change or take off. */
  onDashboard: string[];
  /** It says nothing until the person has set it up on the Dashboard. */
  setUp?: true;
}
export interface Available { widgets: AvailableWidget[]; total: number; locked?: true; note?: string }

export const USUAL = 40;
export const MOST = 100;
const SHOWS_MAX = 160;
const short = (s: string) => (s.length > SHOWS_MAX ? `${cut(s, SHOWS_MAX - 1).trimEnd()}…` : s);
const refuse = (message: string) => Object.assign(new Error(message), { code: "invalid_input" });

/** Every word of `query` is looked for in a widget's title, what it shows and its app. The ones that are not on the Dashboard come first. */
export function availableWidgets(input: unknown, o: { decls: readonly WidgetDecl[]; items: readonly Instance[]; team: boolean; locked: boolean }): Available {
  const { query, limit } = (typeof input === "object" && input !== null ? input : {}) as { query?: unknown; limit?: unknown };
  if (query !== undefined && typeof query !== "string") throw refuse("query is a few words to look for.");
  if (limit !== undefined && !(typeof limit === "number" && Number.isInteger(limit) && limit >= 1)) throw refuse(`limit is a whole number from 1 to ${MOST}.`);
  const on = (ref: WidgetRef) => o.items.filter((i) => refKey(i.ref) === refKey(ref)).map((i) => i.id);
  const all: AvailableWidget[] = [
    ...builtinsFor(o.team).map((b): AvailableWidget => ({ app: DASHBOARD_APP, widget: b.id, title: b.title, appName: "Dashboard", shows: short(b.description), sizes: b.sizes, size: b.defaultSize, onDashboard: on({ t: "builtin", id: b.id }), ...(b.own ? { setUp: true as const } : {}) })),
    ...o.decls.filter((w) => !w.placements || w.placements.includes("dashboard")).map((w): AvailableWidget => ({ app: w.appId, widget: w.id, title: w.title, appName: w.appName, shows: short(w.description ?? ""), sizes: w.sizes, size: w.defaultSize, onDashboard: on({ t: "app", app: w.appId, widget: w.id }) })),
  ];
  const words = (query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const fit = all.filter((w) => { const text = `${w.title} ${w.shows} ${w.appName} ${w.app}`.toLowerCase(); return words.every((x) => text.includes(x)); });
  const widgets = [...fit.filter((w) => !w.onDashboard.length), ...fit.filter((w) => w.onDashboard.length)].slice(0, Math.min(limit ?? USUAL, MOST));
  const note = [
    o.locked ? "The organisation sets this Dashboard, so widgets can't be added, changed or taken off here." : "",
    !fit.length && words.length ? "No installed app has a widget like that. Ask without query to see them all." : fit.length > widgets.length ? `${fit.length - widgets.length} more fit. Say what it should show in query.` : "",
  ].filter(Boolean).join(" ");
  return { widgets, total: fit.length, ...(o.locked ? { locked: true } : {}), ...(note ? { note } : {}) };
}
