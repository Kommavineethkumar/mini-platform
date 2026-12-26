// Open links together (Labs, `labs.openlinks`; docs/design/open-links.md): where a tab group's links came from, kept on the group so it
// can offer the way back ("Back to Trip plan") and be found again when the same links are opened once more. Pure.
//
// It is ids and a name, never content: the app Mini named as the sender, the view params that open the thing again there, its title,
// and which tab was opened for which link. It is read back from storage through `readGroupFrom`, which keeps only what it knows.
import { bookmarkUrlKey } from "./bookmarks";

export interface GroupFrom {
  /** The app the links came from, as Mini named it: never something the data said. */
  appId: string;
  /** What opens the thing again in that app. */
  view: string;
  params: Record<string, unknown>;
  /** What it was called when its links were opened last. */
  title: string;
  /** Link (a short hash of its page) to the tab opened for it: a page that sends you on to another address is still that link's. */
  pages?: Record<string, string>;
}

/** The largest `view` and `params` together, as JSON bytes (CONTRACT § 3.8, `back`). */
export const GROUP_FROM_MAX_BYTES = 4096;
/** The most links a group remembers the tabs of; the ones opened first go first. */
export const GROUP_PAGES_MAX = 60;
const TITLE_MAX = 120;
const APP = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/, TAB = /^[A-Za-z0-9_-]{1,120}$/, KEY = /^[a-z0-9]{1,8}$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** One line, cut by whole characters. The rule of `groupNameLine` (sidebar.ts), which this cannot import: tabs.ts reads it. */
const oneLine = (s: string, max: number): string => {
  const chars = [...s.replace(/[\s\p{Cc}]+/gu, " ").trim()];
  return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : chars.join("");
};

/** The short name of a link's page, for `pages`. */
export function pageHash(url: string): string {
  let h = 2166136261;
  for (const c of bookmarkUrlKey(url)) h = Math.imul(h ^ (c.codePointAt(0) ?? 0), 16777619) >>> 0;
  return h.toString(36);
}

/** What a group may keep of `raw`, as a plain copy, or undefined when it does not read. Never throws. */
export function readGroupFrom(raw: unknown): GroupFrom | undefined {
  if (!isObj(raw) || typeof raw.appId !== "string" || !APP.test(raw.appId)) return undefined;
  if (typeof raw.view !== "string" || !raw.view.trim() || raw.view.length > 64 || !isObj(raw.params)) return undefined;
  let back: { view: string; params: Record<string, unknown> };
  try {
    const text = JSON.stringify({ view: raw.view, params: raw.params });
    if (text.length > GROUP_FROM_MAX_BYTES || new TextEncoder().encode(text).length > GROUP_FROM_MAX_BYTES) return undefined;
    back = JSON.parse(text);
  } catch { return undefined; }
  const pages = isObj(raw.pages) ? Object.entries(raw.pages).filter((e): e is [string, string] => KEY.test(e[0]) && typeof e[1] === "string" && TAB.test(e[1])).slice(-GROUP_PAGES_MAX) : [];
  return { appId: raw.appId, view: back.view, params: back.params, title: typeof raw.title === "string" ? oneLine(raw.title, TITLE_MAX) : "", ...(pages.length ? { pages: Object.fromEntries(pages) } : {}) };
}

/** JSON with every object's keys in order, so two params that say the same read the same. */
const stable = (v: unknown): string => Array.isArray(v) ? `[${v.map(stable).join(",")}]`
  : isObj(v) ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}` : JSON.stringify(v) ?? "null";

/** Whether two groups came from one place: the same app, view and params. What it is called and which tabs were opened do not count. */
export const sameGroupFrom = (a: GroupFrom | undefined, b: GroupFrom | undefined): boolean =>
  !!a && !!b && a.appId === b.appId && a.view === b.view && stable(a.params) === stable(b.params);

/** `from` with the tabs just opened for its links added. */
export const withPages = (from: GroupFrom, opened: readonly { url: string; id: string }[]): GroupFrom => {
  const all = Object.entries({ ...from.pages, ...Object.fromEntries(opened.map((o) => [pageHash(o.url), o.id])) }).slice(-GROUP_PAGES_MAX);
  return { ...from, ...(all.length ? { pages: Object.fromEntries(all) } : {}) };
};

/** The words of the way back: "Back to Trip plan". */
export const backWords = (from: Pick<GroupFrom, "title">): string => { const t = oneLine(from.title, 40); return t ? `Back to ${t}` : "Back to where it came from"; };
