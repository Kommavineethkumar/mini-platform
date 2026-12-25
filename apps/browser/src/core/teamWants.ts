// "Does anyone have the link to…?": what somebody on the team looks for, and the pages teammates gave for it. The pure part: what is
// believed of what comes in, and which answers belong to which ask. The changes are in ../teamWants.ts, the dialogs in
// ui/TeamWantDialog.tsx, the list in ui/TeamWants.tsx.
//
// An ask is only what a person typed for the team, never what they searched for, and that somebody has a page is told only when they
// press Share on it: the tabs that may be meant are worked out on their own computer, for them alone.
//
// It lives in the reading list's room (core/teamPages.ts): one entry for each ask (`a:<id>`) and one for each answer (`b:<ask>:<id>`).
import type { CollabEntry } from "@mini/types";
import { laterKey, laterTitle, plainLine } from "./readLater";
import { TITLE_MAX, isObj, isPerson, isText, isTime, teamPageName, teamUrl, type Person } from "./teamPages";

export const TEAM_WANTS_MAX = 50;
/** For one ask. */
export const TEAM_FINDS_MAX = 10;
export const WANT_MAX = 200;

/** `at` is when it was last changed. */
export interface TeamWant { v: 1; want: string; at: number; by: Person }
export interface TeamFind { v: 1; url: string; title: string; at: number; by: Person }
export interface TeamFindRow extends TeamFind { id: string; mine: boolean; pending: boolean }
export interface TeamWantRow extends TeamWant { id: string; mine: boolean; pending: boolean; /** The first given stands first. */ finds: readonly TeamFindRow[] }

const WANT_ID = /^a:[A-Za-z0-9_-]{4,64}$/, FIND_ID = /^b:([A-Za-z0-9_-]{4,64}):[A-Za-z0-9_-]{4,64}$/;
/** `want` is the ask's own entry id, `a:<want>`. */
export const findEntryId = (want: string, id: string) => `b:${want.slice(2)}:${id}`;
/** The entry id of the ask that an answer is for, or undefined for any other entry. */
export const wantOfFind = (entry: string): string | undefined => { const want = FIND_ID.exec(entry)?.[1]; return want && `a:${want}`; };

export const cleanWant = (s: string): string => plainLine(s).slice(0, WANT_MAX).replace(/[\ud800-\udbff]$/, "").trim();
const isWant = (v: unknown): v is TeamWant => isObj(v) && v.v === 1 && isText(v.want, WANT_MAX) && v.want !== "" && cleanWant(v.want) === v.want && isTime(v.at) && isPerson(v.by);
const isFind = (v: unknown): v is TeamFind => isObj(v) && v.v === 1 && typeof v.url === "string" && teamUrl(v.url) === v.url && isText(v.title, TITLE_MAX) && laterTitle(v.title, "") === v.title && isTime(v.at) && isPerson(v.by);

/** What is wrong with an ask or an answer, null when nothing is, or undefined when the id is not one of theirs. */
export function teamWantProblem(id: string, value: unknown): string | null | undefined {
  if (id.startsWith("a:")) return WANT_ID.test(id) && isWant(value) ? null : "That is not something the team was asked for.";
  if (id.startsWith("b:")) return FIND_ID.test(id) && isFind(value) ? null : "That is not a page for something the team was asked for.";
  return undefined;
}

/** What is asked for, newest first, each with its answers. Only what the Portal says its writer wrote as themselves; a page given twice shows once. */
export function teamWantRows(entries: readonly CollabEntry<unknown>[], me: string | undefined): TeamWantRow[] {
  const finds = new Map<string, TeamFindRow[]>(), wants: TeamWantRow[] = [];
  for (const e of entries) {
    const want = wantOfFind(e.id);
    if (want && isFind(e.value) && e.value.by.id === e.by) finds.set(want, [...(finds.get(want) ?? []), { ...e.value, id: e.id, mine: e.by === me, pending: !!e.pending }]);
  }
  for (const e of entries) {
    if (!WANT_ID.test(e.id) || !isWant(e.value) || e.value.by.id !== e.by) continue;
    const seen = new Set<string>(), first = (finds.get(e.id) ?? []).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
    wants.push({ ...e.value, id: e.id, mine: e.by === me, pending: !!e.pending, finds: first.filter((f) => { const k = laterKey(f.url); return !seen.has(k) && !!seen.add(k); }) });
  }
  return wants.sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
}

/** My answers to asks that are gone long enough. */
export const spentFinds = (entries: readonly CollabEntry<unknown>[], me: string, now: number, after = 3_600_000): string[] => {
  const wants = new Set(entries.filter((e) => e.id.startsWith("a:")).map((e) => e.id));
  return entries.filter((e) => { const on = wantOfFind(e.id); return !!on && !wants.has(on) && e.by === me && isFind(e.value) && now - e.value.at > after; }).map((e) => e.id);
};

const SMALL = new Set(["the", "for", "and", "our", "with", "from", "page", "link", "where", "that", "this", "does", "anyone", "have", "site"]);
const wordsOf = (s: string): string[] => s.toLowerCase().normalize("NFKC").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !SMALL.has(w));
/** One word, whatever it ends in: "ferry" and "ferries". */
function alike(a: string, b: string): boolean {
  let same = 0;
  while (same < a.length && a[same] === b[same]) same++;
  return same === Math.min(a.length, b.length) ? same > 2 : same > 3 && same >= Math.min(a.length, b.length) - 1;
}
/** Which of the person's own open pages may be meant, the likeliest first: those that share a word with the ask. For their eyes only. */
export function mayBeMeant<T extends { url: string; title: string }>(want: string, pages: readonly T[], most = 4): T[] {
  const asked = [...new Set(wordsOf(want))], seen = new Set<string>();
  return pages.map((p) => { const has = wordsOf(`${p.title} ${p.url}`); return { p, hits: asked.filter((w) => has.some((h) => alike(w, h))).length }; })
    .filter((x) => x.hits > 0).sort((a, b) => b.hits - a.hits).map((x) => x.p)
    .filter((p) => { const k = laterKey(p.url); return !seen.has(k) && !!seen.add(k); }).slice(0, most);
}

const cut = (s: string) => (s.length > 40 ? `${s.slice(0, 39)}…` : s);
/** What is new about asks, in one line: an answer to one's own first, then what others look for. Null when nothing is. */
export function wantNewsWords(finds: readonly TeamFindRow[], wants: readonly TeamWantRow[]): string | null {
  const [f] = finds, [w] = wants;
  if (f) return finds.length === 1 ? `${f.by.name || "A teammate"} found “${cut(teamPageName(f))}” for you` : `Teammates found ${finds.length} pages for you`;
  if (w) return wants.length === 1 ? `${w.by.name || "A teammate"} is looking for “${cut(w.want)}”` : `Teammates are looking for ${wants.length} pages`;
  return null;
}
