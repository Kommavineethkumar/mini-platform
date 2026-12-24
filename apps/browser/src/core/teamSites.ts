// Notes the team keeps on whole sites: "resets every night at 2", "use the shared card here". Somebody writes one, and a teammate who
// opens the site finds it in a line over the page. The pure part: what may leave this computer, what is believed of what comes in, and
// which notes belong to an address. The changes are in ../teamSites.ts, the dialog in ui/TeamSiteDialog.tsx, the line in
// ui/TeamSiteNote.tsx.
//
// Only the site goes, never the page it was written on. Whether a note fits the page in front is worked out here, from notes that are
// on this computer already, so opening a site tells nobody anything.
//
// It lives in the reading list's room (core/teamPages.ts), one entry for each note (`s:<id>`).
import type { CollabEntry } from "@mini/types";
import { plainLine } from "./readLater";
import { isObj, isPerson, isText, isTime, teamOffer, type Person, type Refusal } from "./teamPages";

export const TEAM_SITES_MAX = 100;
export const SITE_NOTE_MAX = 280;

/** `site` is an origin ("https://staging.example.com"). `at` is when it was last changed; past `until` nobody sees it any more. */
export interface TeamSiteNote { v: 1; site: string; text: string; at: number; until?: number; by: Person }
export interface TeamSiteRow extends TeamSiteNote { id: string; mine: boolean; pending: boolean }

const ID = /^s:[A-Za-z0-9_-]{4,64}$/;
export const cleanSiteNote = (s: string): string => plainLine(s).slice(0, SITE_NOTE_MAX).trim();

/** The site of a page, as the team would get it, or why it cannot be shared. */
export function siteOffer(p: { url: string; private?: boolean }): { site: string; nearby: boolean } | Refusal {
  const offer = teamOffer({ url: p.url, title: "", private: p.private });
  return typeof offer === "string" ? offer : { site: new URL(offer.url).origin, nearby: offer.nearby };
}
const isSite = (v: unknown): v is string => { const o = typeof v === "string" && v.length <= 300 ? siteOffer({ url: v }) : "notWeb"; return typeof o === "object" && o.site === v; };
const isNote = (v: unknown): v is TeamSiteNote => isObj(v) && v.v === 1 && isSite(v.site) && isText(v.text, SITE_NOTE_MAX) && v.text !== "" && cleanSiteNote(v.text) === v.text
  && isTime(v.at) && (v.until === undefined || isTime(v.until)) && isPerson(v.by);

/** What is wrong with a note on a site, null when nothing is, or undefined when the id is not one of theirs. */
export function teamSiteProblem(id: string, value: unknown): string | null | undefined {
  if (!id.startsWith("s:")) return undefined;
  return ID.test(id) && isNote(value) ? null : "That is not a note on a site.";
}

/** The notes, newest first, counting only what the Portal says their writer wrote as themselves. Those past their day are here too. */
export function teamSiteRows(entries: readonly CollabEntry<unknown>[], me: string | undefined): TeamSiteRow[] {
  const out: TeamSiteRow[] = [];
  for (const e of entries) if (ID.test(e.id) && isNote(e.value) && e.value.by.id === e.by) out.push({ ...e.value, id: e.id, mine: e.by === me, pending: !!e.pending });
  return out.sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
}

export const stillOn = (n: { until?: number }, now: number): boolean => n.until === undefined || n.until > now;
const bare = (host: string) => host.replace(/^www\./, "");
/** The site's name as people say it: no scheme, no "www.". */
export const siteName = (site: string): string => bare(new URL(site).host);
/** The notes for the page at an address: on its own site, or on one that this is a part of ("example.com" speaks for "docs.example.com"). */
export function notesOn(rows: readonly TeamSiteRow[], url: string, now: number): TeamSiteRow[] {
  if (!rows.length || !/^https?:/i.test(url)) return [];
  let at: URL;
  try { at = new URL(url); } catch { return []; }
  const host = bare(at.hostname);
  return rows.filter((r) => {
    if (!stillOn(r, now)) return false;
    const site = new URL(r.site), on = bare(site.hostname);
    return (host === on || host.endsWith(`.${on}`)) && at.port === site.port;
  });
}

export type Lasts = "always" | "today" | "week";
export const LASTS: readonly { value: Lasts; label: string }[] = [
  { value: "always", label: "Until it’s removed" },
  { value: "today", label: "Until the end of today" },
  { value: "week", label: "For a week" },
];
/** When a note written now goes away by itself. Both end with a day, as people mean them. */
export function untilOf(lasts: Lasts, now: number): number | undefined {
  if (lasts === "always") return undefined;
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + (lasts === "today" ? 1 : 8)).getTime();
}
/** "until the end of today", "until 6 January". Empty for a note that stays. */
export function untilWords(until: number | undefined, now: number): string {
  if (until === undefined) return "";
  const last = new Date(until - 1), today = new Date(now);
  return last.toDateString() === today.toDateString() ? "until the end of today" : `until ${last.toLocaleDateString(undefined, { day: "numeric", month: "long" })}`;
}
/** My notes that have run out: nobody sees them any more, so they can go. */
export const runOut = (rows: readonly TeamSiteRow[], now: number): string[] => rows.filter((r) => r.mine && !stillOn(r, now)).map((r) => r.id);
