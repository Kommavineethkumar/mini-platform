// "This page is out of date": what the team is told of a page that nobody should go by any more, and which one to use instead. A teammate
// who opens the old page finds it in a line over the page. The pure part: what may leave this computer, what is believed of what comes
// in, and which page an address leads to in the end. The changes are in ../teamOld.ts, the dialog in ui/TeamOldDialog.tsx, the line in
// ui/TeamOldNote.tsx, the list in ui/TeamOldPages.tsx.
//
// Both addresses go through what a page of the reading list goes through (core/teamPages.ts `teamOffer`). Whether the page in front is one
// of these is worked out here, from marks that are on this computer already, so opening an old page tells nobody anything.
//
// It lives in the reading list's room, one entry for each mark (`o:<id>`), and says nothing about the page's place on any list.
import type { CollabEntry } from "@mini/types";
import { laterKey, laterTitle, plainLine } from "./readLater";
import { TITLE_MAX, isObj, isPerson, isText, isTime, teamUrl, type Person } from "./teamPages";

export const TEAM_OLD_MAX = 100;
export const OLD_WHY_MAX = 200;

export interface Address { url: string; title: string }
/** `to` is the page to use instead, when there is one. `at` is when it was last changed. */
export interface TeamOld extends Address { v: 1; why?: string; to?: Address; at: number; by: Person }
export interface TeamOldRow extends TeamOld { id: string; mine: boolean; pending: boolean }

const ID = /^o:[A-Za-z0-9_-]{4,64}$/;
export const cleanOldWhy = (s: string): string => plainLine(s).slice(0, OLD_WHY_MAX).trim();
/** Two addresses of one page. */
export const samePage = (a: string, b: string): boolean => laterKey(a) === laterKey(b);

const isAddress = (v: unknown): v is Address => isObj(v) && typeof v.url === "string" && teamUrl(v.url) === v.url && isText(v.title, TITLE_MAX) && laterTitle(v.title, "") === v.title;
const isOld = (v: unknown): v is TeamOld => isObj(v) && v.v === 1 && isAddress(v)
  && (v.why === undefined || (isText(v.why, OLD_WHY_MAX) && v.why !== "" && cleanOldWhy(v.why) === v.why))
  && (v.to === undefined || (isAddress(v.to) && !samePage(v.to.url, v.url))) && isTime(v.at) && isPerson(v.by);

/** What is wrong with a mark, null when nothing is, or undefined when the id is not one of theirs. */
export function teamOldProblem(id: string, value: unknown): string | null | undefined {
  if (!id.startsWith("o:")) return undefined;
  return ID.test(id) && isOld(value) ? null : "That does not say that a page is out of date.";
}

/** Newest first, counting only what the Portal says its writer wrote. Two people who marked one page at once make one row, the last word. */
export function teamOldRows(entries: readonly CollabEntry<unknown>[], me: string | undefined): TeamOldRow[] {
  const out: TeamOldRow[] = [], seen = new Set<string>();
  for (const e of entries) if (ID.test(e.id) && isOld(e.value) && e.value.by.id === e.by) out.push({ ...e.value, id: e.id, mine: e.by === me, pending: !!e.pending });
  return out.sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)).filter((r) => { const k = laterKey(r.url); return !seen.has(k) && !!seen.add(k); });
}

/** The mark on the page at an address, as the team would get that address. */
export function oldMark(rows: readonly TeamOldRow[], url: string): TeamOldRow | undefined {
  const clean = rows.length ? teamUrl(url) : null;
  return clean ? rows.find((r) => samePage(r.url, clean)) : undefined;
}

/** The page to use in the end: the newer one may itself have been replaced since. Undefined when none was given, or they lead round in a circle. */
export function newestPage(rows: readonly TeamOldRow[], row: TeamOldRow): Address | undefined {
  const been = new Set([laterKey(row.url)]);
  let to = row.to;
  while (to) {
    const key = laterKey(to.url);
    if (been.has(key)) return undefined;
    been.add(key);
    const next: TeamOldRow | undefined = rows.find((r) => laterKey(r.url) === key);
    if (!next?.to) return to;
    to = next.to;
  }
  return undefined;
}
