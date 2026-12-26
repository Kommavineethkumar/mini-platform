// "Open now": what is already open, found by its name, so the launcher takes the person to it instead of opening another copy.
// Typing "go to", "switch" or "open" lists all of it, the one used last first. Pure: openNowLive.ts reads the window and acts.
import { GO_TO_OPEN } from "../../state/shortcutsModel";
import { titleMatch, type PaletteItem } from "../../state/rank";
import type { CrossHit } from "../../state/crossSearch";
import { teamOf, type TeamRowData } from "../../state/teamFind";
import { ALIAS_GROUP_KEY, ASKED_GROUP_KEY, NAMED_GROUP_KEY } from "../picker/rows";
import type { PaletteGroup } from "./bar";
import { LINK_GROUP_KEY } from "./linkRow";
import { PASTED_GROUP_KEY } from "./pasteCall";
import { PINNED_GROUP_KEY } from "./pins";

export const OPEN_NOW_GROUP_KEY = "launcher:open-now";
/** Rows for a name that was typed, and for the whole list. */
export const NAMED_MAX = 3, LIST_MAX = 10;
const PREFIX = "open-now:";

export interface OpenView {
  /** `view`: in this window. `hidden`: in this window, running behind the others. `resting`: open, with nothing running for it. */
  at: "view" | "hidden" | "resting" | "window" | "row";
  /** The view's id in this window; for a window its id; for a tab or a session its row's id. */
  id: string;
  appId: string;
  viewId?: string;
  app: string;
  /** What it shows; empty when the app says no more than its own name, or keeps it private. */
  title: string;
  /** `title` is the line under the app's own name ("2 to pay"), which says little before the name. */
  line?: boolean;
  /** Where it is, in words. */
  where: string;
  /** When it was last in front (ms). */
  used: number;
  /** The one the person is in. */
  front?: boolean;
  /** For a page of Mini's own, which has no app icon. */
  icon?: string;
  /** The app's own name for what the view shows (a note's id, a tab's), so the same thing found by its app is not listed twice. */
  row?: string | null;
  /** The key of the team's item it shows, so that item's own row is not listed beside it. */
  shared?: string;
}
export interface OpenRowData { appId?: string; open: OpenView; found?: PaletteItem }
export const openOf = (it: PaletteItem | undefined): OpenView | null => (it?.id.startsWith(PREFIX) ? (it.data as OpenRowData).open : null);
/** What stands behind an open row or a team's row: the same thing as another list found it. */
const behind = (it: PaletteItem | undefined): PaletteItem | undefined => (it?.id.startsWith(PREFIX) || it?.kind === "shared" ? (it.data as { found?: PaletteItem }).found : undefined);
/** The thing its own app found for the same row, for its preview and what can be done with it; any other row is itself. */
export const foundOf = <T extends PaletteItem | undefined>(it: T): T | PaletteItem => { const b = behind(it); return b ? foundOf(b) : it; };
/** The team's item a row is, or that an open view shows (state/teamFind.ts). */
export const teamBehind = (it: PaletteItem | undefined): TeamRowData | null => teamOf(it) ?? (openOf(it) ? teamOf(behind(it)) : null);

/** "go to", "switch to", "switch" and "open", and what follows. `list`: nothing but the open views was asked for. `sure`: with a
 *  name after it, "open" may as well begin the name of something else ("Open file"); the others are about what is open. */
export function readGo(typed: string): { list: boolean; sure: boolean; rest: string } | null {
  const m = /^\s*(go\s+to|switch(?:\s+to)?|open)(?:\s+(\S.*?))?\s*$/i.exec(typed);
  return m ? { list: !m[2], sure: !m[2] || !/^open$/i.test(m[1] ?? ""), rest: m[2] ?? "" } : null;
}

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
/** An app often gives its own name as its title, and what it shows as the line under it. */
export const saysMore = (app: string, ...said: (string | undefined)[]): string => said.find((t) => t?.trim() && !same(t, app))?.trim() ?? "";
/** "Q3 plan · Notes", "Bills · 2 to pay", or the app alone. */
export const openName = (v: Pick<OpenView, "app" | "title" | "line">): string => (!v.title ? v.app : v.line ? `${v.app} · ${v.title}` : `${v.title} · ${v.app}`);

const row = (v: OpenView, title: string): PaletteItem => ({
  id: `${PREFIX}${v.at}:${v.id}`, kind: "view", title, sub: v.where, ...(v.icon ? { icon: v.icon } : {}),
  data: { appId: v.appId, open: v } satisfies OpenRowData,
});

/**
 * The rows for what was typed. With the whole list asked for, the view the person is in stands last: the first row is where
 * Return goes back to. A name lists only what it clearly names, and never the view that is in front.
 */
export function openNowItems(views: readonly OpenView[], typed: string): PaletteItem[] {
  const go = readGo(typed), words = (go ? go.rest : typed).trim();
  const last = [...views].sort((a, b) => Number(!!a.front) - Number(!!b.front) || b.used - a.used);
  if (go?.list) return last.some((v) => !v.front && v.at !== "row") ? last.filter((v) => v.at !== "row").slice(0, LIST_MAX).map((v) => row(v, openName(v))) : [];
  if (words.length < 2) return [];
  return last.filter((v) => !v.front && (go || (v.at !== "row" && v.at !== "resting")))
    .map((v) => ({ v, n: Math.max(titleMatch(words, v.title), titleMatch(words, openName(v)), titleMatch(words, v.app)) }))
    .filter((x) => x.n >= 2).sort((a, b) => b.n - a.n)
    .slice(0, go ? LIST_MAX : NAMED_MAX).map(({ v }) => row(v, `Go to ${openName(v)}`));
}

/** The thing its app found is the one this view shows. Where the view does not say, the only thing of that name is. */
const shows = (v: OpenView, hit: Partial<CrossHit & TeamRowData> | undefined, hits: readonly Partial<CrossHit>[]): boolean =>
  !!hit?.ref && hit.appId === v.appId && !hit.decision && (v.shared && (hit.team || v.shared === hit.ref) ? v.shared === hit.ref : typeof v.row === "string" ? v.row === hit.ref
    : !!v.title && same(hit.title ?? "", v.title) && hits.filter((h) => h.appId === v.appId && same(h.title ?? "", v.title)).length === 1);

/** Groups that stand for exactly what was typed, or for what the person asked to see first. */
export const ALWAYS_FIRST: ReadonlySet<string> = new Set([ALIAS_GROUP_KEY, ASKED_GROUP_KEY, NAMED_GROUP_KEY, LINK_GROUP_KEY, PASTED_GROUP_KEY, "address"]);
export const ANSWERS: ReadonlySet<string> = new Set(["calc", "quicklink"]);
/** Rows that only say the typed words again, so the words name them whatever they are. */
const ECHOES: ReadonlySet<string> = new Set(["agent:ask", "web:search", "verb:note", "verb:task"]);

/** Put `group` in: first of all when `lead`, else just under a first row that the words name better than they name it (under all
 *  of its group, when only `part` of the words is a name). */
export function placeFirst(groups: readonly PaletteGroup[], group: PaletteGroup, query: string, lead: boolean, part?: string): PaletteGroup[] {
  const under = groups.findIndex((g) => !(ANSWERS.has(g.kind) || ALWAYS_FIRST.has(g.key ?? "") || (!lead && g.key === PINNED_GROUP_KEY)));
  const at = under < 0 ? groups.length : under;
  const head = groups[at], first = head?.items[0];
  const mine = Math.max(...group.items.map((i) => { const v = openOf(i); return v ? Math.max(titleMatch(part ?? query, v.title), titleMatch(part ?? query, v.app)) : 0; }));
  // An app of that very name opens what is open already, so it does not outrank it; anything else the words spell out does.
  if (lead || !head || !first || first.kind === "app" || ECHOES.has(first.id) || titleMatch(query, first.title) <= mine) return [...groups.slice(0, at), group, ...groups.slice(at)];
  if (part) return [...groups.slice(0, at + 1), group, ...groups.slice(at + 1)];
  const more: PaletteGroup[] = head.items.length > 1 ? [{ ...head, key: `${head.key ?? head.kind}:rest`, items: head.items.slice(1) }] : [];
  return [...groups.slice(0, at), { ...head, items: [first] }, group, ...more, ...groups.slice(at + 1)];
}

/** The rows in their group, and the same things out of the others: each keeps what its app found, for its actions. */
export function placeOpenNow(groups: readonly PaletteGroup[], items: readonly PaletteItem[], typed: string): PaletteGroup[] {
  if (!items.length) return [...groups];
  const all = groups.flatMap((g) => g.items), hits = all.map((i) => i.data as Partial<CrossHit> | undefined).filter((h): h is Partial<CrossHit> => !!h?.ref);
  const gone = new Set<PaletteItem>();
  const mine = items.map((it) => {
    const v = openOf(it), found = v && all.find((i) => !gone.has(i) && shows(v, i.data as Partial<CrossHit> | undefined, hits));
    if (!found) return it;
    gone.add(found);
    return { ...it, data: { ...(it.data as OpenRowData), found } };
  });
  // The command that lists them has nothing left to do here.
  const go = readGo(typed), lists = go && all.find((i) => i.id === `command:${GO_TO_OPEN}`);
  if (lists) gone.add(lists);
  const rest = gone.size ? groups.map((g) => ({ ...g, items: g.items.filter((i) => !gone.has(i)) })).filter((g) => g.items.length) : groups;
  return placeFirst(rest, { kind: "view", key: OPEN_NOW_GROUP_KEY, title: "Open now", items: mine }, typed, !!go?.sure, go?.rest || undefined);
}
