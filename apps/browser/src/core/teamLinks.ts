// Short names a team gives to pages: "go/handbook" in the address bar opens the handbook, for everybody in the workspace or project.
// The pure part: what a name may be, what is believed of what comes in, and what the address bar offers for one that is typed. The
// changes are in ../teamLinks.ts, the dialog in ui/TeamLinkDialog.tsx, the list in ui/TeamLinks.tsx.
//
// A name is a teammate's words over an address they chose. So it counts only behind "go/", which a person has to type, and the row
// says which site it opens. It never answers for ordinary words or for a real address. What is typed is looked up here and told to nobody.
//
// It lives in the reading list's room (core/teamPages.ts), one entry for each name (`l:<name>`), so a name opens one page for all.
import type { CollabEntry } from "@mini/types";
import type { Suggestion } from "./suggest";
import { laterKey, laterTitle } from "./readLater";
import { TITLE_MAX, isObj, isPerson, isText, isTime, teamPageName, teamUrl, type Person } from "./teamPages";
import { hostOf, unicodeHost } from "./url";

export const TEAM_LINKS_MAX = 200;
export const LINK_NAME_MAX = 40;
/** At most this many names under a part of one. */
const LINKS_SHOWN = 6;

/** `at` is when it was last pointed somewhere, and `by` who did that. */
export interface TeamLink { v: 1; url: string; title: string; at: number; by: Person }
export interface TeamLinkRow extends TeamLink { id: string; name: string; mine: boolean; pending: boolean }

/** The name in what somebody typed: small letters and digits of any script, with a dash between words. Empty when nothing is left. */
export function linkName(typed: string): string {
  return typed.normalize("NFC").trim().toLowerCase().replace(/^(https?:\/\/)?go\//, "")
    .replace(/[\s/._]+/g, "-").replace(/[^\p{L}\p{M}\p{N}-]+/gu, "").replace(/-{2,}/g, "-").slice(0, LINK_NAME_MAX).replace(/^[-\p{M}]+|-+$/gu, "");
}
export const linkId = (name: string): string => `l:${name}`;
/** As people say and type it. */
export const linkWords = (name: string): string => `go/${name}`;

const isLink = (v: unknown): v is TeamLink => isObj(v) && v.v === 1 && typeof v.url === "string" && teamUrl(v.url) === v.url
  && isText(v.title, TITLE_MAX) && laterTitle(v.title, "") === v.title && isTime(v.at) && isPerson(v.by);
const nameOf = (id: string): string | null => { const n = id.slice(2); return id.startsWith("l:") && n !== "" && linkName(n) === n ? n : null; };

/** What is wrong with a short name, null when nothing is, or undefined when the id is not one of theirs. */
export function teamLinkProblem(id: string, value: unknown): string | null | undefined {
  if (!id.startsWith("l:")) return undefined;
  return nameOf(id) && isLink(value) ? null : "That is not a short link.";
}

/** The names from a to z, counting only what the Portal says their writer wrote as themselves. */
export function teamLinkRows(entries: readonly CollabEntry<unknown>[], me: string | undefined): TeamLinkRow[] {
  const out: TeamLinkRow[] = [];
  for (const e of entries) {
    const name = nameOf(e.id);
    if (name && isLink(e.value) && e.value.by.id === e.by) out.push({ ...e.value, id: e.id, name, mine: e.by === me, pending: !!e.pending });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** The names a page has. */
export const linksTo = (rows: readonly TeamLinkRow[], url: string): TeamLinkRow[] => { const key = laterKey(url); return rows.filter((r) => laterKey(r.url) === key); };

/** The part after "go/" as it is typed, or null for anything else. Two words, or a path behind the name, are not a name. */
const typedName = (text: string): string | null => /^(?:https?:\/\/)?go\/([^\s/?#]*)\/?$/i.exec(text.trim())?.[1]?.normalize("NFC").toLowerCase() ?? null;
/** The page a typed "go/name" opens, or undefined when the team has no such name: then the text is what it always was. */
export function linkFor(text: string, rows: readonly TeamLinkRow[]): TeamLinkRow | undefined {
  const name = typedName(text);
  return name ? rows.find((r) => r.name === linkName(name)) : undefined;
}
/**
 * What the address bar offers for "go/…": the name itself, then those that start with it, then those that hold it. Enter takes the first
 * (`link`) when it is or starts with what was typed.
 */
export function linkSuggestions(text: string, rows: readonly TeamLinkRow[]): Suggestion[] {
  const typed = rows.length ? typedName(text) : null;
  if (typed === null) return [];
  const rank = (r: TeamLinkRow) => (r.name === typed ? 0 : r.name.startsWith(typed) ? 1 : r.name.includes(typed) ? 2 : 3), exact = linkFor(text, rows);
  const takes = (r: TeamLinkRow, i: number) => r === exact || (i === 0 && !!typed && r.name.startsWith(typed));
  return [...rows].filter((r) => r === exact || rank(r) < 3).sort((a, b) => Number(b === exact) - Number(a === exact) || rank(a) - rank(b) || a.name.localeCompare(b.name)).slice(0, LINKS_SHOWN)
    .map((r, i) => ({ kind: "team", title: linkWords(r.name), url: r.url, label: "From the team", sub: `${teamPageName(r)} · ${unicodeHost(hostOf(r.url))}`, score: 0, ...(takes(r, i) ? { link: true as const } : {}) }));
}
