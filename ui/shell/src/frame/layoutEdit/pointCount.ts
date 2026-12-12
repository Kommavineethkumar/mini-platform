// "Change it by pointing" (docs/design/mini-vision/settings.html#point): the count. The hub's part names its settings out of all of
// Mini's ("Sidebar · 5 of 143 settings"), and the layer says how much there is while pointing ("Pointing: 143 settings, 5 targets"),
// so the person sees the row they wanted come out of the whole Settings window. Round seventy-three left "the 3 of 143 settings
// count" unbuilt.
//
// Here the total is counted, never written down: every row Settings search opens and lights (pages/settings/search.ts ROW_IDS),
// once each, in the sections the Settings list shows by default. Labs (experiments, not settings), About (facts about this copy of
// Mini) and a section listed only while its own lab is on are left out. Only words: nothing is changed or opened. Behind `labs.point`
// like the rest of pointing; with the lab off each line falls back to the words it had before.
import { labPoint } from "../../state/labSignals";
import { ROW_IDS } from "../../pages/settings/search";
import { SETTINGS_NAV } from "../../pages/settings/nav";

/** Sections whose rows are not settings of Mini: its experiments, and the facts about this build. */
const NOT_SETTINGS: ReadonlySet<string> = new Set(["labs", "about"]);

/** The sections the Settings list shows by default: every nav tab that no lab of its own hides. */
function shownSections(): Set<string> {
  return new Set(SETTINGS_NAV.flatMap((item) => item.tabs.filter((t) => !t.lab).map((t) => t.section)));
}

/** How many settings Mini's own Settings window holds: each row search can open, once, in the sections it shows by default. */
export function settingsTotal(rows: Readonly<Record<string, Readonly<Record<string, string>>>> = ROW_IDS): number {
  const shown = shownSections();
  let n = 0;
  for (const [section, ids] of Object.entries(rows)) {
    if (NOT_SETTINGS.has(section) || !shown.has(section)) continue;
    n += new Set(Object.values(ids)).size;
  }
  return n;
}

/** The total, counted once (ROW_IDS is fixed for a build). */
export const SETTINGS_TOTAL = settingsTotal();

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** A part's settings, out of Mini's: "3 of 167 settings". With the lab off: "3 settings", as before. */
export function partOfTotal(n: number): string {
  if (!labPoint.peek() || SETTINGS_TOTAL < n) return plural(n, "setting", "settings");
  return `${n} of ${SETTINGS_TOTAL} settings`;
}

/** The panel's line under its name: "3 of Mini's 167 settings style this part". With the lab off: "3 settings style this part". */
export function partStyleWords(n: number): string {
  if (!labPoint.peek() || SETTINGS_TOTAL < n) return `${plural(n, "setting", "settings")} style this part`;
  return `${n} of Mini's ${SETTINGS_TOTAL} settings style this part`;
}

/** What the layer says while pointing, before a part is picked: "Pointing: 167 settings, 14 parts". Empty with the lab off. */
export function pointingWords(parts: number): string {
  if (!labPoint.peek() || parts < 1) return "";
  return `Pointing: ${plural(SETTINGS_TOTAL, "setting", "settings")}, ${plural(parts, "part", "parts")}`;
}
