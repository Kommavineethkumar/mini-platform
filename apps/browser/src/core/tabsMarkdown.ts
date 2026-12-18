// The person's open tabs and bookmarks as one Markdown list (the worker's `browser.tabs.export.v1`).
// Pure: no DOM, no ctx. Page titles, group names and folder names are untrusted text, so they are cut down, flattened to one
// line, stripped of invisible characters and escaped, and no address can leave its link. Tabs come before bookmarks, so tabs
// win the budget.
import { identityOf, labelOf, type ProjectProfile } from "./identity";
import type { BookmarksState, TabsState } from "./types";
import { hostOf, isWebUrl } from "./url";

/** How many characters the person's own list may take, and the shorter budget for an agent or another app (agent loops keep step output at about 16,000). */
export const EXPORT_CHARS_PERSON = 200_000;
export const EXPORT_CHARS_AGENT = 20_000;

const RAW_MAX = 2_000;
const LABEL_MAX = 200;
const HEADING_MAX = 100;
// Control, bidi and zero-width characters, and the invisible tag characters, as code point ranges for a character class.
const INVISIBLE_RANGES = [[0, 0x1f], [0x7f, 0x9f], [0xad], [0x61c], [0x180e], [0x200b, 0x200f], [0x2028, 0x202e], [0x2060, 0x206f], [0xfeff], [0xfff9, 0xfffb], [0xe0000, 0xe007f]];
// What would end a link's address early, or hide in it: space, parentheses, angle brackets, backslash, backtick, and the invisible ones.
const LINK_BREAKERS = [[0, 0x20], [0x28, 0x29], [0x3c], [0x3e], [0x5c], [0x60]];
const charClass = (ranges: number[][]) => new RegExp(`[${ranges.map(([a, b]) => `\\u{${a.toString(16)}}${b === undefined ? "" : `-\\u{${b.toString(16)}}`}`).join("")}]`, "gu");
const INVISIBLE = charClass(INVISIBLE_RANGES);
const BREAKS_LINK = charClass([...LINK_BREAKERS, ...INVISIBLE_RANGES]);

type Rec = Record<string, unknown>;
/** Stored state is untrusted: anything that is not an array counts as empty. */
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const rec = (v: unknown): Rec | null => (v && typeof v === "object" ? (v as Rec) : null);
const isHigh = (code: number) => code >= 0xd800 && code <= 0xdbff;

/** Untrusted text as one clean line: capped before any pattern runs, invisible characters turned into spaces, spaces collapsed. */
function flat(s: unknown): string {
  if (typeof s !== "string") return "";
  const capped = s.length > RAW_MAX ? s.slice(0, isHigh(s.charCodeAt(RAW_MAX - 1)) ? RAW_MAX - 1 : RAW_MAX) : s;
  return capped.replace(INVISIBLE, " ").replace(/\s+/g, " ").trim();
}

/** At most `n` units, with an ellipsis, never splitting a surrogate pair. */
function clip(s: string, n: number): string {
  if (s.length <= n) return s;
  const end = isHigh(s.charCodeAt(n - 2)) ? n - 2 : n - 1;
  return `${s.slice(0, end)}…`;
}

const esc = (s: string, chars: RegExp) => s.replace(chars, "\\$&");
const pct = (ch: string) => {
  const code = ch.charCodeAt(0);
  return code < 0x80 ? `%${code.toString(16).toUpperCase().padStart(2, "0")}` : encodeURIComponent(ch);
};

/** The text of a link: the page's title, else its host, else its address. */
const label = (title: unknown, url: string) => esc(clip(flat(title) || hostOf(url) || flat(url), LABEL_MAX), /[\\`*_[\]<>]/g);
const heading = (name: unknown, fallback: string) => esc(clip(flat(name), HEADING_MAX) || fallback, /[\\`*_[\]<>#]/g);
/** An address that stays one link: spaces, brackets that could close it, backslashes and invisible characters are percent-encoded. */
const dest = (url: string) => url.replace(BREAKS_LINK, pct);

/** A web address as a short clean string, or "" for anything else (including an address too long to be a real page). */
function address(v: unknown): string {
  if (typeof v !== "string" || v.length > RAW_MAX) return "";
  const url = v.trim();
  return isWebUrl(url) ? url : "";
}

/** Whether `markdownLink` can make a link for this address: a web page whose address is not too long. Cheap: it builds no text. */
export const canMarkdownLink = (url: unknown): boolean => address(url) !== "";

/** One Markdown link for one page, or "" when the address is not a web page. */
export function markdownLink(title: unknown, url: unknown): string {
  const u = address(url);
  return u ? `[${label(title, u)}](${dest(u)})` : "";
}

interface Entry { top: string; section: string; head: string | null; line: string; kind: "tab" | "bookmark" }

const OPEN = "# Open tabs";
const MARKS = "# Bookmarks";

/**
 * Pinned tabs, each group in stored order, other tabs, then bookmarks with no folder and each folder in stored order.
 * Left out: private tabs, the agent's tabs, snoozed tabs (as the tabs widget), pages that are not on the web, and a bookmark
 * made in a private tab unless `privateBookmarks`. The list stops at the first entry that would pass `max` characters: that
 * entry and every later one count in `cut`, so the text is always a clean prefix.
 * With `profiles` (the project profile list; null when it could not be read), the tabs of each project profile come after the
 * personal ones, under the project's name: `Project`, `Project · Pinned` and `Project · Group`, one project after another in
 * the order of the list, then the tabs whose profile is not on this computer. Without it, every tab is listed as personal.
 */
export function tabsMarkdown(
  tabState: Pick<TabsState, "tabs" | "groups"> | undefined | null,
  bookmarkState: Pick<BookmarksState, "folders" | "items"> | undefined | null,
  opts: { privateBookmarks?: boolean; max?: number; now?: number; profiles?: readonly ProjectProfile[] | null } = {},
): { message: string; markdown: string; tabs: number; bookmarks: number; cut: number } {
  const now = opts.now ?? Date.now();
  const max = opts.max ?? EXPORT_CHARS_PERSON;
  const entries: Entry[] = [];
  const add = (kind: Entry["kind"], top: string, section: string, head: string | null, title: unknown, url: string) =>
    entries.push({ top, section, head: head === null ? null : `## ${head}`, kind, line: `- ${markdownLink(title, url)}` });

  const tabs = list(tabState?.tabs).flatMap((t) => {
    const r = rec(t);
    if (!r || r.private || r.agent || (typeof r.snoozedUntil === "number" && r.snoozedUntil > now)) return [];
    const url = address(r.url);
    return url ? [{ r, url }] : [];
  });
  const groups: { id: string; name: unknown }[] = [];
  for (const g of list(tabState?.groups)) {
    const r = rec(g);
    if (r && typeof r.id === "string" && !groups.some((x) => x.id === r.id)) groups.push({ id: r.id, name: r.name });
  }
  const known = new Set(groups.map((g) => g.id));

  // One run of sections for a set of tabs: pinned, each group in stored order, then the rest. `label` is the project's
  // cleaned name, or null for the personal tabs.
  const addTabs = (subset: typeof tabs, scope: string, label: string | null) => {
    const named = (rest: string) => (label === null ? rest : `${label} · ${rest}`);
    for (const t of subset.filter((x) => x.r.pinned)) add("tab", OPEN, `${scope}pinned`, named("Pinned"), t.r.title, t.url);
    for (const g of groups) {
      for (const t of subset.filter((x) => !x.r.pinned && x.r.group === g.id)) add("tab", OPEN, `${scope}group:${g.id}`, named(heading(g.name, "Group")), t.r.title, t.url);
    }
    for (const t of subset.filter((x) => !x.r.pinned && !(typeof x.r.group === "string" && known.has(x.r.group)))) {
      add("tab", OPEN, `${scope}other`, label ?? "Other tabs", t.r.title, t.url);
    }
  };

  const profiles = opts.profiles ?? null;
  const projectKeyOf = (r: Rec): string | null => {
    if (!profiles) return null;
    const id = identityOf({ private: false, agent: false, profile: typeof r.profile === "string" ? r.profile : undefined });
    return id.kind === "project" ? id.key : null;
  };
  const keyed = tabs.map((t) => ({ t, key: projectKeyOf(t.r) }));
  addTabs(keyed.filter((x) => x.key === null).map((x) => x.t), "", null);
  if (profiles) {
    const listed = new Set(profiles.map((p) => p.key));
    const bucket = (match: (key: string) => boolean, scope: string, project: ProjectProfile | null) => {
      const subset = keyed.filter((x) => x.key !== null && match(x.key)).map((x) => x.t);
      if (!subset.length) return;
      const name = project ? labelOf({ kind: "project", key: project.key }, [project]).label : "Missing project profile";
      addTabs(subset, scope, heading(name, "Project"));
    };
    for (const p of profiles) bucket((k) => k === p.key, `project:${p.key}:`, p);
    bucket((k) => !listed.has(k), "project:missing:", null);
  }

  const marks = list(bookmarkState?.items).flatMap((b) => {
    const r = rec(b);
    if (!r || (r.private && !opts.privateBookmarks)) return [];
    const url = address(r.url);
    return url ? [{ r, url }] : [];
  });
  const folders = new Map<string, string>();
  for (const f of list(bookmarkState?.folders)) {
    const r = rec(f);
    if (r && typeof r.id === "string" && !folders.has(r.id)) folders.set(r.id, heading(r.name, "Folder"));
  }
  for (const m of marks.filter((x) => typeof x.r.folder !== "string" || !folders.has(x.r.folder))) add("bookmark", MARKS, "loose", null, m.r.title, m.url);
  for (const [id, name] of folders) for (const m of marks.filter((x) => x.r.folder === id)) add("bookmark", MARKS, `folder:${id}`, name, m.r.title, m.url);

  let out = "";
  let top = "";
  let section = "";
  const shown = { tab: 0, bookmark: 0 };
  for (const e of entries) {
    const newTop = e.top !== top;
    const newSection = newTop || e.section !== section;
    let piece = "";
    if (newTop) piece += (out ? "\n\n" : "") + e.top;
    if (newSection && e.head !== null) piece += (out || piece ? "\n\n" : "") + e.head;
    piece += (newSection ? "\n\n" : "\n") + e.line;
    if (out.length + piece.length > max) break;
    out += piece;
    top = e.top;
    section = e.section;
    shown[e.kind]++;
  }
  const cut = entries.length - shown.tab - shown.bookmark;
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const message = !shown.tab && !shown.bookmark && !cut
    ? "Nothing to list yet."
    : `${count(shown.tab, "tab")} and ${count(shown.bookmark, "bookmark")}, as Markdown.${cut ? ` ${cut} more ${cut === 1 ? "was" : "were"} left out because the list was too long.` : ""}`;
  return { message, markdown: out, tabs: shown.tab, bookmarks: shown.bookmark, cut };
}
