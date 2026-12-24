// "Choose a team item" for an app (CONTRACT § 5, "Shared items"; `mini.shared.pick`): the app asks, Mini's window lists what the team has in
// the workspace or project that app works in, and the app gets the one item the person presses. It never gets the list, how long it is,
// what was typed there, or why nothing was chosen. Shared by `@mini/sdk` and the shell. Pure.
import { parseSharedItem } from "./sharedItem";

/** The most the app's own words over the list may hold, in characters; more is cut. */
export const PICK_TITLE_MAX = 60;

/** The start of every link to an item, and the longest one (itemLink.ts, which is read whole by whoever opens one: this file is in every app). */
const LINK = "mini://open?", LINK_MAX = 2048;

/** The item the person chose. */
export interface PickedItem {
  /** The link to it, `mini://open?…`: put it in text a teammate reads. Mini draws it as the item, and it opens only for people of that place. */
  link: string;
  /** What it is called now, on this computer. */
  title: string;
  /** Its app's name in words, to show after the title. */
  app: string;
}

/** One line of plain text, cut to `max` characters; undefined when nothing is left. */
const line = (raw: unknown, max?: number): string | undefined => {
  const t = parseSharedItem({ key: "n", title: raw })?.title;
  return (max && t ? [...t].slice(0, max).join("").trim() : t) || undefined;
};

/** What the app wants over the list, or undefined for Mini's own words. */
export const pickTitle = (raw: unknown): string | undefined => line(raw, PICK_TITLE_MAX);

/** `item` of `shared.picked`, or null: nothing was chosen, or it does not read as an item. */
export function parsePickedItem(raw: unknown): PickedItem | null {
  const { link, title, app } = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const called = line(title), named = line(app);
  return typeof link === "string" && link.startsWith(LINK) && link.length <= LINK_MAX && called && named ? { link, title: called, app: named } : null;
}
