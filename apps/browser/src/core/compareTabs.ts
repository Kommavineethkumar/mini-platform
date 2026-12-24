// "Compare these pages": which tabs may be compared, and which are ticked when it opens. Pure, so that the rules are tested without a
// page: only the person's own open web pages, never an agent's, and private tabs only from a private tab and only with each other.
import type { PageKind } from "./compareFacts";
import { MAX_PAGES, MIN_PAGES } from "./compareRows";
import type { PageAt } from "./findInTabs";
import type { Tab } from "./types";

type Comparable = Pick<Tab, "url" | "agent" | "private" | "snoozedUntil" | "peek">;
/** The one rule for a tab, asked again just before it is read. */
export const mayCompare = (t: Comparable | undefined, privately: boolean): boolean =>
  !!t && !t.agent && !t.peek && !t.snoozedUntil && !!t.private === privately && /^https?:\/\//i.test(t.url);

export const comparable = (tabs: readonly Tab[], privately: boolean): Tab[] => tabs.filter((t) => mayCompare(t, privately));
/** Offered in the menus once there are two pages to compare. */
export const canCompare = (tabs: readonly Tab[], front: Pick<Tab, "private"> | null | undefined): boolean => {
  let n = 0;
  for (const t of tabs) if (mayCompare(t, !!front?.private) && ++n >= MIN_PAGES) return true;
  return false;
};

export interface Choice {
  tab: Tab;
  /** `open`: it can be read now. `asleep`: it has to be opened first. `not`: another view holds it, or its engine cannot give its text. */
  at: "open" | "asleep" | "not";
}
export function choicesOf(tabs: readonly Tab[], privately: boolean, pageAt: (id: string) => PageAt): Choice[] {
  return comparable(tabs, privately).map((tab) => {
    const at = tab.sleeping ? "none" : pageAt(tab.id);
    return { tab, at: at === "here" ? "open" : at === "none" ? "asleep" : "not" };
  });
}

/** An address without what tells one page of a kind from another: "/homes/123-high-street" and "/homes/9" are two of one kind. */
export function addressShape(url: string): string {
  try {
    const u = new URL(url), parts = u.pathname.split("/").filter(Boolean);
    if (!parts.length) return "";
    return [u.hostname.replace(/^www\./, ""), parts.length, ...parts.slice(0, -1).map((p) => (/\d/.test(p) ? "#" : p.toLowerCase()))].join("/");
  } catch { return ""; }
}

/**
 * Asleep tabs that belong with the front one, by its group or else by its part of the site, where there are at least two: one press
 * opens them all. Pages go to sleep a few minutes after they were last looked at, so this is how most comparisons start.
 */
export function asleepLike(choices: readonly Choice[], frontId: string | undefined, room: number): { by: "group" | "site"; ids: string[] } | null {
  const front = choices.find((c) => c.tab.id === frontId)?.tab;
  if (!front) return null;
  const asleep = choices.filter((c) => c.at === "asleep").map((c) => c.tab).sort((a, b) => b.lastActive - a.lastActive), shape = addressShape(front.url);
  const pick = (by: "group" | "site", ids: string[]) => (Math.min(ids.length, room) >= 2 ? { by, ids: ids.slice(0, room) } : null);
  return front.group ? pick("group", asleep.filter((t) => t.group === front.group).map((t) => t.id)) : shape ? pick("site", asleep.filter((t) => addressShape(t.url) === shape).map((t) => t.id)) : null;
}

/** How many tabs are looked at for their kind when it opens, the ones used last first. */
export const LOOK_AT = 12;
export const toLookAt = (choices: readonly Choice[], frontId: string | undefined): string[] =>
  choices.filter((c) => c.at === "open").sort((a, b) => Number(b.tab.id === frontId) - Number(a.tab.id === frontId) || b.tab.lastActive - a.tab.lastActive).slice(0, LOOK_AT).map((c) => c.tab.id);

/**
 * The tabs that are ticked when it opens: the front tab with the others of its group, else those that are about the same kind of
 * thing, else those on the same part of the same site. Alone it stays the only tick, and the person chooses.
 */
export function suggested(choices: readonly Choice[], frontId: string | undefined, kinds: ReadonlyMap<string, PageKind | null>): string[] {
  const open = choices.filter((c) => c.at === "open").map((c) => c.tab);
  const recent = [...open].sort((a, b) => b.lastActive - a.lastActive);
  const front = open.find((t) => t.id === frontId) ?? recent[0];
  if (!front) return [];
  const take = (list: Tab[]): string[] | null => {
    if (list.length < MIN_PAGES) return null;
    const keep = new Set([front, ...recent.filter((t) => t !== front && list.includes(t))].slice(0, MAX_PAGES).map((t) => t.id));
    return open.filter((t) => keep.has(t.id)).map((t) => t.id);
  };
  const kind = kinds.get(front.id), shape = addressShape(front.url);
  return (front.group && take(open.filter((t) => t.group === front.group)))
    || (kind && take(open.filter((t) => kinds.get(t.id) === kind)))
    || (shape && take(open.filter((t) => addressShape(t.url) === shape)))
    || [front.id];
}
