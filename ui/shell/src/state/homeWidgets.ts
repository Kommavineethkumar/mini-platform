// Widgets on Home (labs.keptOnHome, docs/design/home.md), the pure part: the up to three a person keeps under "Kept on Home", a list for
// each workspace. No signals and no storage here (state/homeWidgetsStore.ts owns those). A widget is kept as the sidebar keeps one:
// which it is and what it was set to show, never what it says.
import type { ContextsTree, WidgetData } from "@mini/types";
import { keptGone } from "./homeKept";
import { addSidebarWidget, HOME_WIDGETS_MAX, instanceKey, parseSidebarWidgets, serializeSidebarWidgets, type SidebarWidget } from "./widgetsModel";

export type WidgetRef = Pick<SidebarWidget, "app" | "widget" | "input">;
export interface HomePlace { /** The account the workspace belongs to, so its list can go with it. */ account?: string; items: SidebarWidget[] }
/** By workspace. */
export type HomeLists = ReadonlyMap<string, HomePlace>;

/** The core setting, beside `sidebar.widgets`: `{ [workspace]: { account?, items } }`. */
export const HOME_WIDGETS_KEY = "home.widgets";

export const sameWidget = (a: WidgetRef, b: WidgetRef): boolean => instanceKey(a.app, a.widget, a.input) === instanceKey(b.app, b.widget, b.input);

/** Read the setting leniently, as the sidebar's: anything else is dropped. A card here has no size or look of its own. */
export function parseHomeWidgets(v: unknown): HomeLists {
  if (!v || typeof v !== "object" || Array.isArray(v)) return new Map();
  return new Map(Object.entries(v).flatMap(([ws, p]): [string, HomePlace][] => {
    const items = parseSidebarWidgets(p).slice(0, HOME_WIDGETS_MAX).map(({ size: _s, style: _t, ...w }) => w), account = (p as { account?: unknown } | null)?.account;
    return items.length ? [[ws, { ...(typeof account === "string" && account ? { account } : {}), items }]] : [];
  }));
}
export const serializeHomeWidgets = (lists: HomeLists) => Object.fromEntries([...lists].map(([ws, p]) => [ws, { ...(p.account ? { account: p.account } : {}), ...serializeSidebarWidgets(p.items) }]));

/** Add at the end. When it is full, one whose app is gone from here makes room: it is not on the page, so it could not be taken off. */
export function addHomeWidget(list: SidebarWidget[], w: WidgetRef, here: (w: SidebarWidget) => boolean): SidebarWidget[] {
  const room = list.length < HOME_WIDGETS_MAX ? list : list.filter(here);
  const next = addSidebarWidget(room, { app: w.app, widget: w.widget, ...(w.input ? { input: w.input } : {}) }, HOME_WIDGETS_MAX);
  return next === room ? list : next;
}
/** Undo of taking one off: back at its place, unless it was kept again meanwhile or there is no room now. */
export const putWidgetBack = (list: SidebarWidget[], w: SidebarWidget, at: number): SidebarWidget[] =>
  (list.length >= HOME_WIDGETS_MAX || list.some((x) => sameWidget(x, w)) ? list : [...list.slice(0, at), w, ...list.slice(at)]);

/** Without the lists of accounts that are gone or signed out, as with the rows kept on Home. The same map when none is. */
export function dropGone(lists: HomeLists, accounts: ContextsTree["accounts"]): HomeLists {
  const left = [...lists].filter(([ws, p]) => !keptGone(accounts, ws, p.account));
  return left.length === lists.size ? lists : new Map(left);
}

/**
 * The size a card draws its data at: small when the widget has one. A list, a box to type in or a second button does not fit in small, so
 * those are drawn as in the sidebar's open card (`undefined`), with a few rows.
 */
export function homeSize(d: Pick<WidgetData, "kind" | "actions" | "add">, sizes: readonly string[] | undefined): "s" | undefined {
  const rows = d.kind === "list" || d.kind === "timeline" || !!d.add || (d.actions?.length ?? 0) > 1;
  return rows || (sizes && !sizes.includes("s")) ? undefined : "s";
}
