// "Pick up again": with nothing typed, the last few things the person opened from the launcher (state/openedLately.ts), as
// rows that open like any search result. Pure.
import { hitOf, type Opened } from "../../state/openedLately";
import type { CrossHit } from "../../state/crossSearch";
import type { PaletteItem } from "../../state/rank";
import { OWN_GROUP_KEY, type PaletteGroup } from "./bar";
import { ANSWERS_GROUP_KEY } from "./barAnswers";
import { UNDO_GROUP_KEY } from "./barUndo";

export const PICK_UP_GROUP_KEY = "launcher:pickup";
export const PICK_UP_TITLE = "Pick up again";
export const PICK_UP_MAX = 4;
const PREFIX = "again:";

const hostOf = (url: string) => { try { return new URL(url).host.replace(/^www\./, ""); } catch { return ""; } };
/** The second line: the site, the folder, or the app it is in. Nothing of what is inside it is kept, so nothing is shown. */
const whereIs = (o: Opened, appName: string): string => {
  if (o.url) return hostOf(o.url) || appName;
  const path = o.kind === "file" || o.kind === "recent" || o.kind === "folder" ? o.ref ?? "" : "", cut = path.lastIndexOf("/");
  return cut > 0 ? path.slice(0, cut) : appName;
};

/** `opened` as rows, the last opened first. `appName`: null for an app that is not in Mini now, whose things wait for it. */
export function pickUpItems(opened: readonly Opened[], appName: (appId: string) => string | null, asRows: (hits: CrossHit[]) => PaletteItem[], max = PICK_UP_MAX): PaletteItem[] {
  return opened.flatMap((o) => {
    const app = appName(o.appId);
    return app ? asRows([{ ...hitOf(o), sub: whereIs(o, app) }]) : [];
  }).slice(0, max).map((it) => ({ ...it, id: `${PREFIX}${it.id}` }));
}
export const pickUpOf = (it: PaletteItem | undefined): CrossHit | null => (it?.id.startsWith(PREFIX) ? (it.data as CrossHit) : null);

/** The pane's own commands and what follows them. */
const OWN: ReadonlySet<string> = new Set([OWN_GROUP_KEY, ANSWERS_GROUP_KEY, UNDO_GROUP_KEY]);
/** This many of the pane's own commands stand above the group, so it is in sight without scrolling; the rest follow it. */
const OWN_ABOVE = 3;
/** The group stands after the first of the pane's own commands, before the long lists. */
export function placePickUp(groups: readonly PaletteGroup[], items: PaletteItem[]): PaletteGroup[] {
  if (!items[0]) return [...groups];
  const at = groups.reduce((last, g, i) => (g.key && OWN.has(g.key) ? i + 1 : last), 0);
  const own = groups.find((g) => g.key === OWN_GROUP_KEY), long = own && own.items.length > OWN_ABOVE + 1 ? own : undefined;
  const above = groups.slice(0, at).map((g) => (g === long ? { ...g, items: g.items.slice(0, OWN_ABOVE) } : g));
  const more = long ? [{ ...long, key: `${OWN_GROUP_KEY}:more`, title: `More ${long.title[0]!.toLowerCase()}${long.title.slice(1)}`, items: long.items.slice(OWN_ABOVE) }] : [];
  return [...above, { kind: items[0].kind, key: PICK_UP_GROUP_KEY, title: PICK_UP_TITLE, items }, ...more, ...groups.slice(at)];
}
