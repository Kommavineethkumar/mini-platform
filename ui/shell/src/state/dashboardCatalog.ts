// The Dashboard's widget catalog, the shell's half (docs/design/liquid-glass-and-widget-themes.md § 3). The Dashboard is an app: it
// cannot read the Library's catalogue (`GET /api/v1/catalog` is the shell's) nor write the sidebar list (a core setting). So the shell
// sends it the Library's widgets (`widgets.library {widgets}`: names, sizes, placements and the static `preview`, never data) and
// takes its `widget.place {target, app, widget, size}`: "sidebar" adds an installed app's widget to the sidebar (the same rules as the
// Widget Gallery: its placements, at most six), "gallery" opens the Widget Gallery so the person can install the app first.
import type { CatalogEntry } from "@mini/types";
import { api } from "../api/client";
import { broadcast } from "../frame/bridge";
import { afterFirstScreen } from "./firstScreen";
import { apps as appsSignal, openCore, failToast, toast } from "./store";
import { placeAndTell } from "./widgetPlaced";
import { DASHBOARD_APP } from "./widgets";
import { galleryWidgets, type GalleryWidget } from "./widgetsModel";

/** What the Dashboard gets for one Library widget: the declaration fields its catalog draws, nothing else. */
export function libraryPayload(all: GalleryWidget[]): Record<string, unknown>[] {
  return all.filter((w) => w.availability === "catalog").slice(0, 200).map((w) => ({
    appId: w.appId, appName: w.appName, id: w.widget, title: w.title, description: w.description, sizes: w.sizes, defaultSize: w.defaultSize,
    placements: w.placements, sourceKind: "library", ...(w.preview ? { preview: w.preview } : {}),
  }));
}

let cache: { at: number; widgets: Record<string, unknown>[] } | null = null;

let reading: Promise<void> | null = null;

/** Send the Library's widgets to the Dashboard's frame (cached for a minute; a failed read sends nothing). A frame that opens asks
 *  twice, and one read answers both. It is the whole catalogue, for the list of widgets to add, so the first screen goes before it. */
export function postLibraryToDashboard(force = false): Promise<void> {
  if (!force && cache && Date.now() - cache.at < 60_000) { broadcast({ type: "widgets.library", widgets: cache.widgets }, (c) => c.appId === DASHBOARD_APP); return Promise.resolve(); }
  if (reading && !force) return reading;
  const mine = new Promise<void>((done) => { afterFirstScreen(() => readLibrary().then(done)); }).finally(() => { if (reading === mine) reading = null; });
  reading = mine;
  return mine;
}

async function readLibrary(): Promise<void> {
  try {
    const [listed, catalog] = await Promise.all([api.widgets().catch(() => []), api.catalog().catch(() => [] as CatalogEntry[])]);
    cache = { at: Date.now(), widgets: libraryPayload(galleryWidgets(appsSignal.peek() ?? [], listed, catalog)) };
    broadcast({ type: "widgets.library", widgets: cache.widgets }, (c) => c.appId === DASHBOARD_APP);
  } catch { /* offline: the catalog shows the installed widgets only */ }
}

/** The Dashboard asked to place a widget outside itself. */
export async function placeFromDashboard(m: { target: "sidebar" | "gallery"; app: string; widget: string; size: "s" | "m" | "l" | "xl" }): Promise<void> {
  if (m.target === "gallery") { openCore("widgets"); return; }
  try {
    const listed = await api.widgets();
    const w = galleryWidgets(appsSignal.peek() ?? [], listed, []).find((x) => x.appId === m.app && x.widget === m.widget && x.availability === "installed");
    if (!w) { toast("That widget is not available any more."); return; }
    await placeAndTell({ widget: w, target: "sidebar", size: m.size === "s" ? "s" : "m" });
  } catch (e) { failToast(e); }
}
