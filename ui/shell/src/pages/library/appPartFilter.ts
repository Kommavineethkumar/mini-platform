// "Change it by pointing" (docs/design/mini-vision/settings.html#point): "instead of the whole Settings window, only that part's
// settings open", for a part inside an app frame. Its panel (frame/layoutEdit/PointOverlay.tsx) opens the app's own settings page
// (Library › the app) and names the part in the route (`partName`, `partRows`, frame/layoutEdit/point.ts `openAppSettings`). The page
// then shows only the rows that part names, until the person asks for all of them. Pure: it reads the route and the manifest, and
// opens or changes nothing.
import type { SettingDef } from "@mini/types";
import { parsePointPartDef, pointPartRows } from "@mini/types/pointParts";

/** The part an app's settings page was opened from: what the panel called it and the settings keys it names, in its order. */
export interface AppPartFilter {
  name: string;
  rows: string[];
  /** When the panel opened it, so the same part opened again shows only its rows again. */
  at: number;
}

/**
 * The filter a Library route asks for, or null. Only the app's own settings section can be filtered; the name and rows are checked
 * as an app's part is (a label of 1 to 60 plain characters, at most five valid keys, no repeats), so a route that came from anywhere
 * but a checked part still gives nothing odd.
 */
export function appPartFilterFrom(params: Record<string, unknown> | undefined): AppPartFilter | null {
  if (params?.section !== "settings" || !Array.isArray(params.partRows)) return null;
  const def = parsePointPartDef({ label: params.partName, section: "settings", rows: params.partRows });
  if (!def) return null;
  const rows = pointPartRows(def);
  if (!rows.length) return null;
  const at = typeof params.at === "number" && Number.isFinite(params.at) ? params.at : 0;
  return { name: def.label, rows, at };
}

/** The app's settings the part names, in the part's order, leaving out any key the manifest does not declare. */
export function appPartDefs(f: AppPartFilter, defs: readonly SettingDef[]): SettingDef[] {
  return f.rows.map((k) => defs.find((d) => d.key === k)).filter((d): d is SettingDef => !!d);
}

/** How many settings style the part, as its heading says it. */
export const appPartCount = (n: number): string => (n === 1 ? "1 setting styles this part" : `${n} settings style this part`);

/** What the page says, once, as it appears. */
export function appPartSays(name: string, n: number, app: string): string {
  return `Showing only the ${n === 1 ? "setting" : `${n} settings`} for ${name} in ${app} settings.`;
}

/**
 * What the page says, once, when Show all settings brings the whole page back with the part's rows marked on it. The line on the
 * page itself is Settings' own (pages/settings/partMarks.ts `partMarksSay`).
 */
export function appPartMarksStatus(name: string, titles: readonly string[]): string {
  if (!titles.length) return "Showing all settings.";
  const list = titles.length === 1 ? titles[0] : `${titles.slice(0, -1).join(", ")} and ${titles.at(-1)}`;
  return `Showing all settings. ${titles.length === 1 ? "The setting" : `The ${titles.length} settings`} for ${name} ${titles.length === 1 ? "is" : "are"} marked: ${list}.`;
}
